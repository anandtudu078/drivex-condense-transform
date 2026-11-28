import json
import math
import os
import signal
import time
from confluent_kafka import Consumer, Producer, KafkaError

BOOTSTRAP_SERVERS = os.environ["KAFKA_BOOTSTRAP_SERVERS"]
SECURITY_PROTOCOL = os.environ.get("KAFKA_SECURITY_PROTOCOL", "SASL_PLAINTEXT")
SASL_MECHANISM = os.environ.get("KAFKA_SASL_MECHANISM", "SCRAM-SHA-512")
USERNAME = os.environ["KAFKA_USERNAME"]
PASSWORD = os.environ["KAFKA_PASSWORD"]
CONSUMER_GROUP = os.environ.get("CONSUMER_GROUP", "nimo_drivex_transform")

INPUT_TOPIC = os.environ.get("INPUT_TOPIC", "nimo_raw_telemetry")
CLEAN_TOPIC = os.environ.get("CLEAN_TOPIC", "nimo_clean_telemetry")
ALERT_TOPIC = os.environ.get("ALERT_TOPIC", "nimo_critical_alerts")
DLQ_TOPIC = os.environ.get("DLQ_TOPIC", "nimo_dlq_telemetry")

REQUIRED_FIELDS = {"vehicle_id", "speed_kmh", "accel_x", "accel_y", "accel_z"}

BASE_THRESHOLDS = {
    "car": {"brake": -0.45, "corner": 0.40, "crash": 2.50},
    "truck": {"brake": -0.32, "corner": 0.28, "crash": 2.20},
    "2w": {"brake": -0.38, "corner": 0.35, "crash": 2.00},
}

running = True


def handle_shutdown(signum, frame):
    global running
    running = False


signal.signal(signal.SIGINT, handle_shutdown)
signal.signal(signal.SIGTERM, handle_shutdown)


def build_kafka_clients():
    base_conf = {
        "bootstrap.servers": BOOTSTRAP_SERVERS,
        "security.protocol": SECURITY_PROTOCOL,
        "sasl.mechanism": SASL_MECHANISM,
        "sasl.username": USERNAME,
        "sasl.password": PASSWORD,
    }
    consumer_conf = {
        **base_conf,
        "group.id": CONSUMER_GROUP,
        "auto.offset.reset": "latest",
        "enable.auto.commit": True,
    }
    producer_conf = {
        **base_conf,
        "linger.ms": 2,
        "acks": "1",
    }
    return Consumer(consumer_conf), Producer(producer_conf)


def send_dlq(producer, raw_bytes, reason):
    dlq_payload = json.dumps({
        "reason": reason,
        "raw_payload": raw_bytes.decode("utf-8", errors="replace") if raw_bytes else "",
        "ingest_ts_ms": int(time.time() * 1000),
    }).encode("utf-8")
    producer.produce(DLQ_TOPIC, value=dlq_payload)
    producer.poll(0)


def evaluate_telemetry(data: dict) -> dict:
    vehicle = str(data.get("vehicle_type", "car")).lower()
    weather = str(data.get("weather", "dry")).lower()
    weather_mult = 0.80 if weather == "rain" else 1.00

    limits = BASE_THRESHOLDS.get(vehicle, BASE_THRESHOLDS["car"])
    brake_limit = limits["brake"] * weather_mult
    corner_limit = limits["corner"] * weather_mult
    crash_limit = limits["crash"]

    ax = float(data["accel_x"])
    ay = float(data["accel_y"])
    az = float(data["accel_z"])
    speed = float(data["speed_kmh"])
    drive_mins = float(data.get("drive_duration_mins", 0.0))

    g_net = round(math.sqrt(ax**2 + ay**2 + (az - 1.0) ** 2), 3)

    severity = "NORMAL"
    event_type = "CRUISE"

    if g_net >= crash_limit:
        severity = "CRITICAL"
        event_type = "CRASH_IMPACT"
    elif ax <= brake_limit and speed > 15.0:
        severity = "WARNING"
        event_type = "HARSH_BRAKE"
    elif abs(ay) >= corner_limit and speed > 20.0:
        severity = "WARNING"
        event_type = "SHARP_CORNER"
    elif drive_mins >= 120.0:
        severity = "WARNING"
        event_type = "FATIGUE_CHECK"

    return {
        **data,
        "vehicle_type": vehicle,
        "weather": weather,
        "g_net": g_net,
        "severity": severity,
        "event_type": event_type,
        "transform_ts_ms": int(time.time() * 1000),
    }


def main():
    consumer, producer = build_kafka_clients()
    consumer.subscribe([INPUT_TOPIC])
    print(f"[drivex-transform] Listening on {INPUT_TOPIC} as {CONSUMER_GROUP}...")

    try:
        while running:
            msg = consumer.poll(0.1)
            if msg is None:
                continue
            if msg.error():
                if msg.error().code() != KafkaError._PARTITION_EOF:
                    print(f"[kafka-error] {msg.error()}")
                continue

            raw_val = msg.value()
            try:
                payload = json.loads(raw_val.decode("utf-8"))
                if not isinstance(payload, dict) or not REQUIRED_FIELDS.issubset(payload.keys()):
                    send_dlq(producer, raw_val, "MISSING_REQUIRED_FIELDS")
                    continue
                enriched = evaluate_telemetry(payload)
            except (UnicodeDecodeError, json.JSONDecodeError, ValueError, TypeError) as exc:
                send_dlq(producer, raw_val, f"INVALID_SCHEMA: {exc}")
                continue

            key = str(enriched["vehicle_id"]).encode("utf-8")
            out_bytes = json.dumps(enriched).encode("utf-8")

            producer.produce(CLEAN_TOPIC, key=key, value=out_bytes)
            if enriched["severity"] in ("WARNING", "CRITICAL"):
                producer.produce(ALERT_TOPIC, key=key, value=out_bytes)

            producer.poll(0)
    finally:
        producer.flush(5.0)
        consumer.close()


if __name__ == "__main__":
    main()
