from backend.main import FleetState
from backend.risk import (
    build_dispatch,
    compute_risk_trend,
    evaluate_score,
    risk_level_for,
    score_reasons,
)


def packet(**overrides):
    base = {
        "vehicle_id": "DL01AB1234",
        "vehicle_type": "CAR",
        "weather": "clear",
        "speed_kmh": 70.0,
        "accel_x": 0.0,
        "accel_y": 0.0,
        "accel_z": 1.0,
        "g_net": 0.05,
        "drive_duration_mins": 40.0,
        "severity": "NORMAL",
        "event_type": "CRUISE",
    }
    base.update(overrides)
    return base


def test_wet_overspeed_compound_penalty():
    dry = packet(speed_kmh=92.0, event_type="OVERSPEED", severity="WARNING")
    wet = packet(speed_kmh=92.0, weather="rain", event_type="OVERSPEED", severity="WARNING")

    dry_score, dry_reasons = evaluate_score([dry, dry, dry], dry)
    wet_score, wet_reasons = evaluate_score([wet, wet, wet], wet)

    assert wet_score < dry_score
    assert any("Wet-road overspeed (92 km/h in RAIN)" == reason for reason in wet_reasons)
    assert any("Overspeed (92 km/h)" == reason for reason in dry_reasons)


def test_fatigue_multiplies_event_penalty_and_is_reported():
    rested = packet(event_type="HARSH_BRAKE", severity="WARNING", accel_x=-0.64)
    tired = packet(
        event_type="HARSH_BRAKE",
        severity="WARNING",
        accel_x=-0.64,
        drive_duration_mins=140.0,
    )

    rested_score, _ = evaluate_score([rested, rested, rested], rested)
    tired_score, tired_reasons = evaluate_score([tired, tired, tired], tired)

    assert tired_score < rested_score
    assert "Harsh braking (0.64g)" in tired_reasons
    assert "Driver fatigue (140 mins)" in tired_reasons


def test_fatigue_reason_is_reported_at_exactly_the_limit():
    reasons = score_reasons(packet(drive_duration_mins=120.0))
    assert "Driver fatigue (120 mins)" in reasons


def test_elevated_g_force_is_a_reason():
    reasons = score_reasons(packet(g_net=0.62, event_type="SHARP_CORNER", accel_y=0.62))
    assert any(reason.startswith("Elevated g-force (0.62g)") for reason in reasons)


def test_risk_trend_buckets():
    assert compute_risk_trend([85] * 30 + [60] * 30) == "RISING"
    assert compute_risk_trend([60] * 30 + [85] * 30) == "RECOVERING"
    assert compute_risk_trend([80] * 40) == "STABLE"
    assert compute_risk_trend([100] * 5) == "STABLE"


def test_dispatch_directives_by_risk():
    low = build_dispatch("LOW", [], packet())
    assert low == {"action": "NONE", "directive": "", "priority": "NONE"}

    high_candidate = packet(
        speed_kmh=96.0,
        weather="rain",
        drive_duration_mins=135.0,
        event_type="OVERSPEED",
        severity="WARNING",
    )
    high = build_dispatch("HIGH", score_reasons(high_candidate), high_candidate)
    assert high["action"] == "CAB_VOICE_ALERT"
    assert high["priority"] == "IMMEDIATE"
    assert "under 60 km/h" in high["directive"]
    assert "15-minute rest" in high["directive"]

    moderate = build_dispatch("MODERATE", ["Overspeed (90 km/h)"], packet(speed_kmh=90.0))
    assert moderate["priority"] == "SCHEDULED"


def test_health_telemetry_lowers_score_and_builds_reasons():
    healthy = packet()
    hot = packet(engine_temp_c=112.0, battery_v=13.9, dtc_code="P0217")

    healthy_score, _ = evaluate_score([healthy] * 30, healthy)
    hot_score, hot_reasons = evaluate_score([hot] * 30, hot)

    assert hot_score < healthy_score
    assert any(reason.startswith("Engine overheating (112°C") for reason in hot_reasons)
    directive = build_dispatch("HIGH", hot_reasons, hot)["directive"]
    assert "cool down" in directive
    assert "P0217" in directive


def test_low_battery_is_scored_and_dispatched():
    cold = packet(battery_v=11.7, engine_temp_c=90.0, dtc_code="P0562")
    score, reasons = evaluate_score([cold] * 30, cold)
    assert any(reason.startswith("Low battery (11.7 V") for reason in reasons)
    directive = build_dispatch("MODERATE", reasons, cold)["directive"]
    assert "service point" in directive
    assert score < 100


def test_intervene_queues_command_when_kafka_is_offline(monkeypatch):
    import asyncio
    import backend.main as api

    monkeypatch.setattr(api, "DEMO_MODE", True)
    api.state.vehicles.clear()
    api.state.active_dispatches.clear()
    api.state.ingest_clean(packet())

    command = asyncio.run(
        api.intervene(
            api.InterveneRequest(
                vehicle_id="DL01AB1234", directive="Cool down at the next bay", action="SLOWDOWN"
            )
        )
    )

    assert command["transport"] == "memory"
    assert command["status"] == "QUEUED"
    assert command["directive"] == "Cool down at the next bay"
    assert api.state.snapshot()["active_dispatches"][0]["id"] == command["id"]

    api.state.vehicles.clear()
    api.state.active_dispatches.clear()


def test_risk_level_thresholds():
    assert risk_level_for(50) == "HIGH"
    assert risk_level_for(70) == "MODERATE"
    assert risk_level_for(96) == "LOW"


def test_fleet_state_enriches_records_history_and_snapshot():
    state = FleetState()
    for _ in range(3):
        state.ingest_clean(packet(speed_kmh=93.0, weather="rain", event_type="OVERSPEED"))

    record = state.vehicles["DL01AB1234"]
    assert record["risk_level"] in {"HIGH", "MODERATE", "LOW"}
    assert "risk_trend" in record
    assert isinstance(record["score_reasons"], list)
    assert record["dispatch"]["action"] in {"NONE", "CAB_VOICE_ALERT"}

    point = state.history["DL01AB1234"][-1]
    assert {"t", "speed_kmh", "g_net", "safety_score"} <= set(point)

    alert = state.ingest_alert({"vehicle_id": "DL01AB1234", "severity": "WARNING"})
    assert alert["alert"]["dispatch"] == record["dispatch"]
    assert alert["alert"]["safety_score"] == record["safety_score"]

    snapshot = state.snapshot()
    assert snapshot["fleet"]["vehicles"] == 1
    assert snapshot["fleet"]["average_health"] == record["safety_score"]
    assert len(snapshot["fleet"]["routes"]) == 1
