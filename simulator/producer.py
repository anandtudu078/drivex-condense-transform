"""DriveX 15-vehicle telemetry simulator.

Streams one record every 500 ms (2 Hz fleet cadence) round-robin across the
fleet, keeping per-vehicle speed, drive time and corridor progress continuous.
Every 20th tick it injects a schema-failing payload so the transform's
quarantine path stays exercised.
"""

import json
import os
import random
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

from confluent_kafka import Producer
from dotenv import load_dotenv

# Allow `python simulator/producer.py` from the repo root to reuse the
# corridor geometry instead of duplicating it.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from backend.corridors import corridor_by_id, corridor_length_km, point_at  # noqa: E402

load_dotenv()

TOPIC = os.getenv("INPUT_TOPIC", "nimo_raw_telemetry")
CONF = {
    "bootstrap.servers": os.getenv("KAFKA_BOOTSTRAP_SERVERS", "20.219.168.118:9093"),
    "security.protocol": os.getenv("KAFKA_SECURITY_PROTOCOL", "SASL_PLAINTEXT"),
    "sasl.mechanism": os.getenv("KAFKA_SASL_MECHANISM", "SCRAM-SHA-512"),
    "sasl.username": os.getenv("KAFKA_USERNAME", "nimo"),
    "sasl.password": os.getenv("KAFKA_PASSWORD"),
}

TICK_SECONDS = 0.5
TIME_SCALE = 600.0  # compress hours of corridor travel into a demo session
ENGINE_TEMP_C = 105.0
BATTERY_V = 12.0

VEHICLES = [
    {"vehicle_id": "DL01AB1234", "vehicle_type": "CAR", "weather": "rain", "base_speed": 74.0, "corridor": "nh48", "progress": 0.30, "direction": 1, "drive_mins": 49.0},
    {"vehicle_id": "JH10CD5678", "vehicle_type": "TRUCK", "weather": "clear", "base_speed": 78.0, "corridor": "nh19", "progress": 0.42, "direction": 1, "drive_mins": 139.0},
    {"vehicle_id": "MH02EF9012", "vehicle_type": "SUV", "weather": "fog", "base_speed": 34.0, "corridor": "nh48", "progress": 0.78, "direction": -1, "drive_mins": 24.0},
    {"vehicle_id": "KA01GH3456", "vehicle_type": "CAR", "weather": "clear", "base_speed": 88.0, "corridor": "orr", "progress": 0.55, "direction": 1, "drive_mins": 71.0},
    {"vehicle_id": "WB06IJ7890", "vehicle_type": "VAN", "weather": "rain", "base_speed": 66.0, "corridor": "nh19", "progress": 0.66, "direction": -1, "drive_mins": 96.0},
    {"vehicle_id": "TN09KL2345", "vehicle_type": "TRUCK", "weather": "clear", "base_speed": 61.0, "corridor": "nh16", "progress": 0.35, "direction": 1, "drive_mins": 132.0},
    {"vehicle_id": "GJ05MN6789", "vehicle_type": "SUV", "weather": "fog", "base_speed": 92.0, "corridor": "nh48", "progress": 0.58, "direction": 1, "drive_mins": 62.0},
    {"vehicle_id": "HR26OP1122", "vehicle_type": "CAR", "weather": "clear", "base_speed": 81.0, "corridor": "nh44", "progress": 0.28, "direction": 1, "drive_mins": 44.0},
    {"vehicle_id": "UP32QR3344", "vehicle_type": "TRUCK", "weather": "rain", "base_speed": 72.0, "corridor": "nh44", "progress": 0.61, "direction": -1, "drive_mins": 151.0},
    {"vehicle_id": "RJ14ST5566", "vehicle_type": "VAN", "weather": "clear", "base_speed": 58.0, "corridor": "nh44", "progress": 0.45, "direction": 1, "drive_mins": 37.0},
    {"vehicle_id": "TS07UV7788", "vehicle_type": "CAR", "weather": "fog", "base_speed": 88.0, "corridor": "nh44", "progress": 0.72, "direction": -1, "drive_mins": 88.0},
    {"vehicle_id": "AP16WX9900", "vehicle_type": "SUV", "weather": "rain", "base_speed": 69.0, "corridor": "nh16", "progress": 0.52, "direction": 1, "drive_mins": 58.0},
    {"vehicle_id": "MP09YZ1357", "vehicle_type": "TRUCK", "weather": "clear", "base_speed": 64.0, "corridor": "nh19", "progress": 0.22, "direction": 1, "drive_mins": 117.0},
    {"vehicle_id": "OR02BC2468", "vehicle_type": "CAR", "weather": "fog", "base_speed": 76.0, "corridor": "nh19", "progress": 0.81, "direction": -1, "drive_mins": 29.0},
    {"vehicle_id": "PB10DE8642", "vehicle_type": "VAN", "weather": "rain", "base_speed": 71.0, "corridor": "nh48", "progress": 0.12, "direction": 1, "drive_mins": 124.0},
]

MALFORMED_FORMS = ("NULL_ID", "STRING_SPEED", "CORRUPT_JSON")


def obd_reading(v: dict) -> tuple[float, float, str | None]:
    """Advance a vehicle's OBD-II state: mostly healthy, occasional faults."""
    hot = v.get("engine_hot", 0)
    if hot > 0:
        v["engine_hot"] = hot - 1
        temp = random.uniform(105.5, 116.0)
    elif random.random() < 0.02 + (0.02 if v.get("speed", 0) > 90 else 0.0):
        v["engine_hot"] = random.randint(2, 5)
        temp = random.uniform(105.5, 116.0)
    else:
        temp = v.get("engine_temp", random.uniform(85.0, 94.0)) + random.uniform(-0.9, 0.9)
        temp = min(96.0, max(84.0, temp))
    v["engine_temp"] = temp

    low = v.get("battery_low", 0)
    if low > 0:
        v["battery_low"] = low - 1
        battery = random.uniform(11.6, 12.1)
    elif random.random() < 0.025:
        v["battery_low"] = random.randint(2, 4)
        battery = random.uniform(11.6, 12.1)
    else:
        battery = v.get("battery_v", random.uniform(13.6, 14.2)) + random.uniform(-0.1, 0.1)
        battery = min(14.2, max(13.6, battery))
    v["battery"] = battery

    if temp > ENGINE_TEMP_C:
        dtc = "P0217"  # engine coolant over-temperature
    elif battery < BATTERY_V:
        dtc = "P0562"  # system voltage low
    else:
        dtc = None
    return round(temp, 1), round(battery, 2), dtc


def build_packet(v: dict) -> dict:
    # Each plate is emitted once every len(VEHICLES) ticks; keep drive time in
    # wall-clock minutes rather than inventing an hour per packet.
    v["drive_mins"] += (TICK_SECONDS * len(VEHICLES)) / 60.0

    scenario = random.choices(
        ["CRUISING", "HARSH_BRAKE", "SHARP_CORNER", "OVERSPEED"],
        weights=[0.72, 0.10, 0.08, 0.10],
    )[0]

    if scenario == "OVERSPEED":
        v["speed"] = max(v.get("speed", v["base_speed"]), random.uniform(90.0, 108.0))
    else:
        # Revert toward the driver's cruising speed after an overspeed burst.
        current = v.get("speed", v["base_speed"])
        v["speed"] = current + (v["base_speed"] - current) * 0.4 + random.uniform(-3.0, 3.0)
    v["speed"] = max(20.0, min(112.0, v["speed"]))
    speed = round(v["speed"], 1)

    ax = round(random.uniform(-0.12, 0.12), 3)
    ay = round(random.uniform(-0.12, 0.12), 3)
    az = round(random.uniform(0.97, 1.03), 3)
    if scenario == "HARSH_BRAKE":
        ax = round(random.uniform(-0.82, -0.52), 3)
    elif scenario == "SHARP_CORNER":
        ay = round(random.choice([-1, 1]) * random.uniform(0.38, 0.66), 3)
    elif scenario == "OVERSPEED":
        az = round(random.uniform(1.0, 1.04), 3)

    severity, event = "NORMAL", "CRUISE"
    if scenario == "HARSH_BRAKE":
        severity, event = "WARNING", "HARSH_BRAKE"
    elif scenario == "SHARP_CORNER":
        severity, event = "WARNING", "SHARP_CORNER"
    elif scenario == "OVERSPEED":
        severity, event = "WARNING", "OVERSPEED"
    if event == "CRUISE" and v["drive_mins"] >= 120.0:
        severity, event = "WARNING", "FATIGUE_CHECK"

    total = max(corridor_length_km(v["corridor"]), 1.0)
    dt_hours = (TICK_SECONDS * len(VEHICLES)) / 3600.0
    delta = (speed * dt_hours * TIME_SCALE) / total * v["direction"]
    progress = v["progress"] + delta
    # Reflect at either end so the vehicle turns around without teleporting.
    if progress > 1.0:
        progress, v["direction"] = 2.0 - progress, -1
    elif progress < 0.0:
        progress, v["direction"] = -progress, 1
    v["progress"] = max(0.0, min(1.0, progress))
    lat, lon, heading = point_at(v["corridor"], v["progress"])
    engine_temp, battery, dtc = obd_reading(v)

    return {
        "vehicle_id": v["vehicle_id"],
        "vehicle_type": v["vehicle_type"],
        "weather": v["weather"],
        "speed_kmh": speed,
        "accel_x": ax,
        "accel_y": ay,
        "accel_z": az,
        "g_net": round((ax**2 + ay**2 + (az - 1.0) ** 2) ** 0.5, 3),
        "drive_duration_mins": round(v["drive_mins"], 1),
        "lat": lat,
        "lon": lon,
        "heading_deg": heading,
        "corridor": v["corridor"],
        "corridor_name": corridor_by_id(v["corridor"])["name"],
        "route_corridor": corridor_by_id(v["corridor"])["name"],
        "corridor_progress": round(v["progress"], 4),
        "engine_temp_c": engine_temp,
        "battery_v": battery,
        "dtc_code": dtc,
        "severity": severity,
        "event_type": event,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


def malformed_payload(v: dict) -> bytes:
    form = random.choice(MALFORMED_FORMS)
    if form == "NULL_ID":
        payload = {"vehicle_id": None, "speed_kmh": round(v["speed"], 1),
                   "accel_x": 0.0, "accel_y": 0.0, "accel_z": 1.0}
        return json.dumps(payload).encode("utf-8")
    if form == "STRING_SPEED":
        payload = {"vehicle_id": v["vehicle_id"], "speed_kmh": "fast",
                   "accel_x": 0.0, "accel_y": 0.0, "accel_z": 1.0}
        return json.dumps(payload).encode("utf-8")
    return ('{"vehicle_id": "' + v["vehicle_id"] + '", "speed_kmh": 72,').encode("utf-8")


def main():
    producer = Producer(CONF)
    print(f"[drivex-sim] Streaming {len(VEHICLES)} vehicles at 2 Hz to {TOPIC}...")
    tick = 0
    try:
        while True:
            tick += 1
            v = VEHICLES[tick % len(VEHICLES)]

            if tick % 20 == 0:
                producer.produce(TOPIC, value=malformed_payload(v))
            else:
                producer.produce(
                    TOPIC,
                    key=v["vehicle_id"].encode("utf-8"),
                    value=json.dumps(build_packet(v)).encode("utf-8"),
                )
            producer.poll(0)

            if tick % 20 == 0:
                print(f"[drivex-sim] Tick {tick}: 1 malformed packet injected")
            time.sleep(TICK_SECONDS)
    finally:
        producer.flush(5.0)


if __name__ == "__main__":
    main()
