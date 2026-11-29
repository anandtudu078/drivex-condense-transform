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
NUMERIC_FIELDS = ("speed_kmh", "accel_x", "accel_y", "accel_z")

# Producers such as the drivex-data-simulator describe the same signals under
# different names and units. Aliases are resolved onto the canonical contract
# fields before validation, so the required-field check stays authoritative and
# nothing downstream has to know which producer a record came from.
GRAVITY_MPS2 = 9.80665


def _to_g(value: float) -> float:
    """m/s² → g, the unit the contract and the alert thresholds use."""
    return value / GRAVITY_MPS2


def _to_g_vertical(value: float) -> float:
    """Vertical acceleration m/s² → g including gravity (1.0 g at rest).

    Produces the contract's convention where accel_z ≈ 1.0 while stationary, so
    g_net = sqrt(ax² + ay² + (az - 1)²) stays near zero for a normal drive.
    """
    return 1.0 + value / GRAVITY_MPS2


# target -> ((source path, converter), ...). The first source that yields a
# value wins, and sources are only consulted when the target is missing or None.
FIELD_ALIASES = {
    "vehicle_id": (
        ("asset_id", None),
        ("device_id", None),
        ("truck_id", None),
    ),
    "accel_x": (("longitudinal_acceleration_mps2", _to_g),),
    "accel_y": (("lateral_acceleration_mps2", _to_g),),
    "accel_z": (("vertical_acceleration_mps2", _to_g_vertical),),
    "lat": (("location.latitude", None),),
    "lon": (("location.longitude", None),),
}

# Simulators report a coarse class ("heavy_vehicle"); the scorer switches on the
# contract's vehicle_type strings, so map the common ones across.
ASSET_TYPE_ALIASES = {
    "heavy_vehicle": "truck",
    "light_vehicle": "car",
    "two_wheeler": "2w",
    "motorcycle": "2w",
    "bus": "van",
    "car": "car",
    "truck": "truck",
    "suv": "suv",
    "van": "van",
}

# Alert thresholds — shared with the API's compound scorer.
OVERSPEED_KMH = 85.0
HIGH_G = 0.45
FATIGUE_MINS = 120.0
ENGINE_TEMP_C = 105.0
BATTERY_V = 12.0

# A trip that has not been heard from for this long is treated as a new trip
# when its id shows up again, so an overnight break is not counted as driving.
TRIP_IDLE_RESET_S = 6 * 3600.0

BASE_THRESHOLDS = {
    "car": {"brake": -0.45, "corner": 0.40, "crash": 2.50},
    "truck": {"brake": -0.32, "corner": 0.28, "crash": 2.20},
    "2w": {"brake": -0.38, "corner": 0.35, "crash": 2.00},
    "suv": {"brake": -0.42, "corner": 0.38, "crash": 2.30},
    "van": {"brake": -0.40, "corner": 0.34, "crash": 2.15},
}

running = True


def handle_shutdown(signum, frame):
    global running
    running = False


try:
    signal.signal(signal.SIGINT, handle_shutdown)
    signal.signal(signal.SIGTERM, handle_shutdown)
except ValueError:  # imported from a non-main thread (tests, notebooks)
    pass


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


def send_dlq(producer, raw_bytes, reason, msg=None):
    payload = {
        "reason": reason,
        "raw_payload": raw_bytes.decode("utf-8", errors="replace") if raw_bytes else "",
        "ingest_ts_ms": int(time.time() * 1000),
    }
    if msg is not None:
        payload.update({
            "source_topic": msg.topic(),
            "partition": msg.partition(),
            "offset": msg.offset(),
        })
        if msg.key():
            payload["key"] = msg.key().decode("utf-8", errors="replace")
    producer.produce(DLQ_TOPIC, value=json.dumps(payload).encode("utf-8"))
    producer.poll(0)


def _finite_number(value) -> bool:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return False
    return math.isfinite(float(value))


def _lookup(payload: dict, path: str):
    """Resolve a possibly nested source path such as 'location.latitude'."""
    node = payload
    for part in path.split("."):
        if not isinstance(node, dict):
            return None
        node = node.get(part)
    return node


def normalize_payload(payload: dict) -> dict:
    """Map producer-specific field names and units onto the contract fields.

    Runs after JSON parsing and before validate_payload(). A source is only
    used when the target field is missing or None, canonical values are never
    converted twice, and the raw message written to the DLQ stays unmodified.
    """
    if not isinstance(payload, dict):
        return payload

    normalized = dict(payload)
    for target, sources in FIELD_ALIASES.items():
        if normalized.get(target) is not None:
            continue
        for path, convert in sources:
            value = _lookup(payload, path)
            if value is None:
                continue
            # A value of the wrong type is passed through untouched so the
            # existing validators report it (INVALID_ACCEL_X) instead of this
            # function raising and killing the consumer loop.
            normalized[target] = (
                convert(value) if convert is not None and _finite_number(value) else value
            )
            break

    if normalized.get("vehicle_type") is None:
        asset_type = str(payload.get("asset_type") or "").strip().lower()
        mapped_type = ASSET_TYPE_ALIASES.get(asset_type)
        if mapped_type:
            normalized["vehicle_type"] = mapped_type

    return normalized


class TripClock:
    """Wall-clock drive time for producers that send a trip id but no duration.

    The transform is stateless between records, so the only signal available is
    how long this process has been seeing a given trip. Each trip starts at zero
    when first observed and accumulates while records keep arriving.
    """

    def __init__(self, idle_reset_s: float = TRIP_IDLE_RESET_S) -> None:
        self.idle_reset_s = idle_reset_s
        self._started: dict[str, tuple[float, float]] = {}

    def minutes_for(self, trip_id: str, now: float | None = None) -> float:
        now = time.monotonic() if now is None else now
        started, last_seen = self._started.get(trip_id, (now, now))
        if now - last_seen > self.idle_reset_s:
            started = now
        self._started[trip_id] = (started, now)
        return round(max(0.0, now - started) / 60.0, 1)

    def reset(self) -> None:
        self._started.clear()


TRIP_CLOCK = TripClock()


def derive_drive_duration(
    payload: dict, clock: TripClock | None = None, now: float | None = None
) -> dict:
    """Fill in drive time for producers that only report which trip is active.

    A duration the producer does send is never overridden. Records with no
    trip id are left untouched, matching the previous behaviour for producers
    that cannot report fatigue at all.
    """
    if not isinstance(payload, dict) or payload.get("drive_duration_mins") is not None:
        return payload

    trip_id = payload.get("trip_id")
    if not isinstance(trip_id, str) or not trip_id.strip():
        return payload

    updated = dict(payload)
    updated["drive_duration_mins"] = (clock or TRIP_CLOCK).minutes_for(
        trip_id.strip(), now
    )
    return updated


def validate_payload(payload: dict) -> str | None:
    """Return a DLQ reason, or None when the record is safe to transform."""
    if not isinstance(payload, dict):
        return "NOT_AN_OBJECT"
    missing = REQUIRED_FIELDS.difference(payload.keys())
    if missing:
        return f"MISSING_REQUIRED_FIELDS: {', '.join(sorted(missing))}"

    vehicle_id = payload.get("vehicle_id")
    if not isinstance(vehicle_id, str) or not vehicle_id.strip():
        return "INVALID_VEHICLE_ID"

    for field in NUMERIC_FIELDS:
        if not _finite_number(payload.get(field)):
            return f"INVALID_{field.upper()}"

    # OBD-II fields are optional for producers that do not expose them, but
    # when present they must be usable numbers rather than strings.
    for field in ("engine_temp_c", "battery_v"):
        value = payload.get(field)
        if value is not None and not _finite_number(value):
            return f"INVALID_{field.upper()}"
    dtc = payload.get("dtc_code")
    if dtc is not None and not isinstance(dtc, str):
        return "INVALID_DTC_CODE"

    return None


def should_alert(enriched: dict) -> bool:
    """Routing predicate: severity or any threshold-based risk flag."""
    return enriched.get("severity") in ("WARNING", "CRITICAL") or bool(enriched.get("risk_flags"))


def evaluate_telemetry(data: dict) -> dict:
    vehicle = str(data.get("vehicle_type", "car")).lower()
    weather = str(data.get("weather", "dry")).lower()
    weather_mult = 0.80 if weather == "rain" else 0.92 if weather == "fog" else 1.00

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
    elif speed > OVERSPEED_KMH:
        severity = "WARNING"
        event_type = "OVERSPEED"
    elif drive_mins >= FATIGUE_MINS:
        severity = "WARNING"
        event_type = "FATIGUE_CHECK"

    driving_flags = []
    if speed > OVERSPEED_KMH:
        driving_flags.append(f"OVERSPEED_{speed:.0f}KMH")
    if g_net > HIGH_G:
        driving_flags.append(f"HIGH_G_{g_net:.2f}")
    if drive_mins >= FATIGUE_MINS:
        driving_flags.append(f"FATIGUE_{drive_mins:.0f}MIN")

    engine_temp = data.get("engine_temp_c")
    battery = data.get("battery_v")
    health_flags = []
    if _finite_number(engine_temp) and float(engine_temp) > ENGINE_TEMP_C:
        health_flags.append(f"ENGINE_OVERHEAT_{float(engine_temp):.0f}C")
    if _finite_number(battery) and float(battery) < BATTERY_V:
        health_flags.append(f"LOW_BATTERY_{float(battery):.1f}V")

    driving_alert = severity in ("WARNING", "CRITICAL") or bool(driving_flags)
    if not driving_alert and health_flags:
        severity = "WARNING"
        event_type = (
            "ENGINE_OVERHEAT"
            if _finite_number(engine_temp) and float(engine_temp) > ENGINE_TEMP_C
            else "LOW_BATTERY"
        )

    risk_flags = driving_flags + health_flags
    alert_category = "SAFETY" if driving_alert else "PREDICTIVE_HEALTH" if health_flags else None

    return {
        **data,
        "vehicle_type": vehicle,
        "weather": weather,
        "g_net": g_net,
        "severity": severity,
        "event_type": event_type,
        "risk_flags": risk_flags,
        "alert_category": alert_category,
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
            except (UnicodeDecodeError, json.JSONDecodeError) as exc:
                send_dlq(producer, raw_val, f"INVALID_SCHEMA: {exc}", msg)
                continue

            # Aliases are resolved before validation; genuinely malformed
            # records still fail the same checks and reach the DLQ.
            payload = normalize_payload(payload)
            payload = derive_drive_duration(payload)

            reason = validate_payload(payload)
            if reason:
                send_dlq(producer, raw_val, reason, msg)
                continue

            try:
                enriched = evaluate_telemetry(payload)
            except (ValueError, TypeError) as exc:
                send_dlq(producer, raw_val, f"INVALID_SCHEMA: {exc}", msg)
                continue

            key = str(enriched["vehicle_id"]).encode("utf-8")
            out_bytes = json.dumps(enriched).encode("utf-8")

            producer.produce(CLEAN_TOPIC, key=key, value=out_bytes)
            if should_alert(enriched):
                alert = {**enriched, "alert_reasons": enriched["risk_flags"] or [enriched["event_type"]]}
                producer.produce(ALERT_TOPIC, key=key, value=json.dumps(alert).encode("utf-8"))

            producer.poll(0)
    finally:
        producer.flush(5.0)
        consumer.close()


if __name__ == "__main__":
    main()
