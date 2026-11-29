"""Compound contextual risk scoring for the DriveX fleet.

Pure functions only: the state engine (``backend/main.py``) feeds a vehicle's
30-packet sliding window in and stores the returned score, reasons, trend and
dispatch directive on the live record. Keeping this module side-effect free
makes every penalty rule directly testable.
"""

from __future__ import annotations

import math
from statistics import mean
from typing import Any, Iterable, Sequence

WET_WEATHER = {"RAIN", "FOG", "SNOW", "STORM", "HAIL"}
FATIGUE_MINS = 120.0
OVERSPEED_KMH = 85.0


def _num(value: Any, default: float = 0.0) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return default
    return number if math.isfinite(number) else default


def _optional_num(value: Any) -> float | None:
    """Numeric value, or None for missing/non-numeric telemetry."""
    if value is None:
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def _g_net(packet: dict) -> float:
    if "g_net" in packet:
        return _num(packet.get("g_net"))
    ax, ay, az = _num(packet.get("accel_x")), _num(packet.get("accel_y")), _num(packet.get("accel_z"), 1.0)
    return math.sqrt(ax**2 + ay**2 + (az - 1.0) ** 2)


def risk_level_for(score: float) -> str:
    if score < 65:
        return "HIGH"
    if score < 85:
        return "MODERATE"
    return "LOW"


def score_reasons(latest: dict) -> list[str]:
    """Human-readable penalty factors for the latest packet."""
    reasons: list[str] = []
    speed = _num(latest.get("speed_kmh"))
    weather = str(latest.get("weather", "")).upper()
    wet = weather in WET_WEATHER
    duration = _num(latest.get("drive_duration_mins"))
    event = str(latest.get("event_type", "")).upper()
    ax, ay = _num(latest.get("accel_x")), _num(latest.get("accel_y"))
    g_net = _g_net(latest)

    if wet and speed > 80:
        reasons.append(f"Wet-road overspeed ({speed:.0f} km/h in {weather})")
    elif speed > OVERSPEED_KMH:
        reasons.append(f"Overspeed ({speed:.0f} km/h)")

    if event == "HARSH_BRAKE":
        reasons.append(f"Harsh braking ({abs(ax):.2f}g)")
    elif event in ("SHARP_CORNER", "SHARP_TURN"):
        reasons.append(f"Sharp cornering ({abs(ay):.2f}g)")
    elif event == "CRASH_IMPACT":
        reasons.append(f"Crash-level impact ({g_net:.2f}g)")

    if duration >= FATIGUE_MINS:
        reasons.append(f"Driver fatigue ({duration:.0f} mins)")
    if g_net > 0.45 and event not in ("HARSH_BRAKE", "CRASH_IMPACT"):
        reasons.append(f"Elevated g-force ({g_net:.2f}g)")

    engine_temp = _optional_num(latest.get("engine_temp_c"))
    battery = _optional_num(latest.get("battery_v"))
    dtc = latest.get("dtc_code")
    hot = engine_temp is not None and engine_temp > 105.0
    low = battery is not None and battery < 12.0
    if hot:
        suffix = f" · {dtc}" if dtc else ""
        reasons.append(f"Engine overheating ({engine_temp:.0f}°C{suffix})")
    if low:
        suffix = f" · {dtc}" if dtc and not hot else ""
        reasons.append(f"Low battery ({battery:.1f} V{suffix})")
    if dtc and not hot and not low:
        reasons.append(f"Active fault code {dtc}")

    return reasons


def evaluate_score(window: Iterable[dict], latest: dict) -> tuple[int, list[str]]:
    """Return a 0–100 safety score for the sliding window and its reasons.

    Penalties compound across three contextual dimensions:
      * speed, amplified on wet tarmac
      * event severity, amplified by fatigue and weather
      * raw g-force and sustained drive time

    The window average is scaled so a stationary 30-packet behaviour maps to
    a stable score instead of accumulating until every vehicle hits zero.
    """
    packets = list(window)
    reasons = score_reasons(latest)
    if not packets:
        return 100, reasons

    penalty = 0.0
    for packet in packets:
        speed = _num(packet.get("speed_kmh"))
        weather = str(packet.get("weather", "")).upper()
        wet = weather in WET_WEATHER
        duration = _num(packet.get("drive_duration_mins"))
        fatigued = duration >= FATIGUE_MINS
        event = str(packet.get("event_type", "")).upper()
        severity = str(packet.get("severity", "")).upper()
        g_net = _g_net(packet)

        wet_multiplier = 1.35 if wet else 1.0
        if speed > 100:
            penalty += 4.0 * wet_multiplier
        elif speed > 90:
            penalty += 2.5 * wet_multiplier
        elif speed > 85:
            penalty += 1.2 * wet_multiplier
        elif speed > 80:
            penalty += 0.6 * wet_multiplier

        if g_net > 1.2:
            penalty += 8.0
        elif g_net > 0.45:
            penalty += 1.5

        if event == "HARSH_BRAKE":
            base = 6.0 if severity == "CRITICAL" else 3.5
            penalty += base * (1.5 if fatigued else 1.0) * wet_multiplier
        elif event in ("SHARP_CORNER", "SHARP_TURN"):
            base = 5.0 if severity == "CRITICAL" else 2.5
            penalty += base * (1.5 if fatigued else 1.0) * (1.2 if wet else 1.0)
        elif event == "OVERSPEED":
            penalty += 2.0 * (1.2 if wet else 1.0) * (1.2 if fatigued else 1.0)
        elif event == "CRASH_IMPACT":
            penalty += 20.0

        # Predictive maintenance: sustained heat / low voltage degrades health.
        engine_temp = _optional_num(packet.get("engine_temp_c"))
        battery = _optional_num(packet.get("battery_v"))
        if engine_temp is not None:
            if engine_temp > 110.0:
                penalty += 4.0
            elif engine_temp > 105.0:
                penalty += 2.5
        if battery is not None:
            if battery < 11.8:
                penalty += 3.0
            elif battery < 12.0:
                penalty += 2.0

    score = 100.0 - (penalty / len(packets)) * 10.0

    duration = _num(latest.get("drive_duration_mins"))
    # Same inclusive boundary as score_reasons / build_dispatch / the transform,
    # so 120.0 minutes is fatigued everywhere rather than only in some views.
    if duration >= FATIGUE_MINS:
        score -= min(16.0, (duration - FATIGUE_MINS) * 0.3)

    # Active fault conditions are immediate penalties, not just window noise.
    latest_temp = _optional_num(latest.get("engine_temp_c"))
    latest_battery = _optional_num(latest.get("battery_v"))
    if latest_temp is not None and latest_temp > 105.0:
        score -= min(8.0, 4.0 + (latest_temp - 105.0) * 0.4)
    if latest_battery is not None and latest_battery < 12.0:
        score -= 4.0

    return max(0, min(100, round(score))), reasons


def compute_risk_trend(score_history: Sequence[int]) -> str:
    """Compare the last 30 scores with the 30 before them.

    RISING means risk is increasing (scores falling), RECOVERING means the
    driver is improving, and STABLE means the deltas stay inside ±2 points.
    """
    history = list(score_history)
    if len(history) < 20:
        return "STABLE"
    recent = history[-30:]
    prior = history[-60:-30] if len(history) > 30 else history[:-30]
    if not prior:
        mid = max(1, len(history) // 2)
        prior, recent = history[:mid], history[mid:]
    if not recent or not prior:
        return "STABLE"

    delta = mean(recent) - mean(prior)
    if delta <= -2.0:
        return "RISING"
    if delta >= 2.0:
        return "RECOVERING"
    return "STABLE"


def build_dispatch(risk: str, reasons: Sequence[str], latest: dict) -> dict:
    """Closed-loop dispatcher directive; LOW risk returns a NONE action."""
    if risk == "LOW":
        return {"action": "NONE", "directive": "", "priority": "NONE"}

    speed = _num(latest.get("speed_kmh"))
    weather = str(latest.get("weather", "")).upper()
    duration = _num(latest.get("drive_duration_mins"))
    wet = weather in WET_WEATHER
    engine_temp = _optional_num(latest.get("engine_temp_c"))
    battery = _optional_num(latest.get("battery_v"))
    dtc = latest.get("dtc_code")

    if engine_temp is not None and engine_temp > 105.0:
        directive = (
            f"Pull over at the next safe bay and cool down; engine temperature is "
            f"{engine_temp:.0f}°C."
        )
        if dtc:
            directive += f" Fault code {dtc}."
    elif battery is not None and battery < 12.0:
        directive = (
            f"Route to the nearest service point; battery is at {battery:.1f} V "
            "and may not restart."
        )
        if dtc:
            directive += f" Fault code {dtc}."
    elif wet and speed > 80:
        directive = "Reduce speed to under 60 km/h due to wet tarmac"
        directive += ", and schedule a 15-minute rest." if duration >= FATIGUE_MINS else "."
    elif duration >= FATIGUE_MINS:
        directive = (
            f"Pull over and schedule a 15-minute rest; drive time is {duration:.0f} minutes."
        )
    elif speed > OVERSPEED_KMH:
        directive = "Reduce speed to under 80 km/h and maintain a 3-second following gap."
    elif any("Harsh braking" in reason for reason in reasons):
        directive = "Maintain a 3-second following gap and ease braking pressure."
    elif any("Sharp cornering" in reason for reason in reasons):
        directive = "Reduce entry speed into curves and avoid abrupt steering."
    else:
        directive = "Acknowledge the alert and monitor the vehicle for the next 5 minutes."

    return {
        "action": "CAB_VOICE_ALERT",
        "directive": directive,
        "priority": "IMMEDIATE" if risk == "HIGH" else "SCHEDULED",
    }
