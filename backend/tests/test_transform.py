import importlib.util
import os
from pathlib import Path

# The transform reads its broker settings from the environment at import time.
os.environ.setdefault("KAFKA_BOOTSTRAP_SERVERS", "localhost:9092")
os.environ.setdefault("KAFKA_USERNAME", "test")
os.environ.setdefault("KAFKA_PASSWORD", "test")

TRANSFORM = Path(__file__).resolve().parents[2] / "main.py"
spec = importlib.util.spec_from_file_location("drivex_transform", TRANSFORM)
transform = importlib.util.module_from_spec(spec)
assert spec and spec.loader
spec.loader.exec_module(transform)


def raw_packet(**overrides):
    packet = {
        "vehicle_id": "DL01AB1234",
        "vehicle_type": "TRUCK",
        "weather": "clear",
        "speed_kmh": 70.0,
        "accel_x": 0.05,
        "accel_y": 0.02,
        "accel_z": 1.0,
        "drive_duration_mins": 45.0,
    }
    packet.update(overrides)
    return packet


# ----------------------------- validation / DLQ -----------------------------


def test_valid_payload_passes_validation():
    assert transform.validate_payload(raw_packet()) is None


def test_null_vehicle_id_is_quarantined():
    assert transform.validate_payload(raw_packet(vehicle_id=None)) == "INVALID_VEHICLE_ID"


def test_blank_vehicle_id_is_quarantined():
    assert transform.validate_payload(raw_packet(vehicle_id="   ")) == "INVALID_VEHICLE_ID"


def test_string_speed_is_quarantined():
    reason = transform.validate_payload(raw_packet(speed_kmh="fast"))
    assert reason == "INVALID_SPEED_KMH"


def test_missing_required_fields_are_reported():
    packet = raw_packet()
    packet.pop("accel_y")
    reason = transform.validate_payload(packet)
    assert reason is not None and reason.startswith("MISSING_REQUIRED_FIELDS")
    assert "accel_y" in reason


def test_non_finite_acceleration_is_quarantined():
    assert transform.validate_payload(raw_packet(accel_x=float("nan"))) == "INVALID_ACCEL_X"


def test_invalid_obd_values_are_quarantined():
    assert transform.validate_payload(raw_packet(engine_temp_c="hot")) == "INVALID_ENGINE_TEMP_C"
    assert transform.validate_payload(raw_packet(battery_v="low")) == "INVALID_BATTERY_V"
    assert transform.validate_payload(raw_packet(dtc_code=217)) == "INVALID_DTC_CODE"


def test_obd_fields_are_optional_and_pass_through():
    enriched = transform.evaluate_telemetry(
        raw_packet(
            engine_temp_c=91.4,
            battery_v=13.9,
            dtc_code=None,
            corridor_progress=0.42,
            lat=18.75,
            lon=73.4,
        )
    )
    assert enriched["engine_temp_c"] == 91.4
    assert enriched["battery_v"] == 13.9
    assert enriched["dtc_code"] is None
    assert enriched["corridor_progress"] == 0.42
    assert enriched["lat"] == 18.75
    assert enriched["lon"] == 73.4


# ------------------------------- routing -----------------------------------


def test_overspeed_is_flagged_and_routed_to_alerts():
    enriched = transform.evaluate_telemetry(raw_packet(speed_kmh=92.0))
    assert enriched["event_type"] == "OVERSPEED"
    assert enriched["severity"] == "WARNING"
    assert any(flag.startswith("OVERSPEED_") for flag in enriched["risk_flags"])
    assert transform.should_alert(enriched) is True


def test_cruise_within_limits_is_not_an_alert():
    enriched = transform.evaluate_telemetry(raw_packet())
    assert enriched["event_type"] == "CRUISE"
    assert enriched["severity"] == "NORMAL"
    assert transform.should_alert(enriched) is False


def test_high_g_is_routed_even_when_cruising():
    enriched = transform.evaluate_telemetry(raw_packet(g_net=0.5, accel_x=0.5))
    assert any(flag.startswith("HIGH_G_") for flag in enriched["risk_flags"])
    assert transform.should_alert(enriched) is True


def test_fatigue_threshold_is_routed():
    enriched = transform.evaluate_telemetry(raw_packet(drive_duration_mins=135.0))
    assert enriched["event_type"] == "FATIGUE_CHECK"
    assert transform.should_alert(enriched) is True


def test_harsh_brake_uses_weather_adjusted_threshold():
    dry = transform.evaluate_telemetry(raw_packet(accel_x=-0.40, speed_kmh=50.0, vehicle_type="car"))
    wet = transform.evaluate_telemetry(
        raw_packet(accel_x=-0.40, speed_kmh=50.0, vehicle_type="car", weather="rain")
    )
    assert dry["event_type"] == "CRUISE"
    assert wet["event_type"] == "HARSH_BRAKE"


def test_engine_overheat_is_a_predictive_health_alert():
    enriched = transform.evaluate_telemetry(
        raw_packet(engine_temp_c=112.0, battery_v=13.8, dtc_code="P0217")
    )
    assert enriched["severity"] == "WARNING"
    assert enriched["event_type"] == "ENGINE_OVERHEAT"
    assert enriched["alert_category"] == "PREDICTIVE_HEALTH"
    assert any(flag.startswith("ENGINE_OVERHEAT_") for flag in enriched["risk_flags"])
    assert transform.should_alert(enriched) is True


def test_low_battery_is_a_predictive_health_alert():
    enriched = transform.evaluate_telemetry(
        raw_packet(battery_v=11.7, engine_temp_c=90.0, dtc_code="P0562")
    )
    assert enriched["event_type"] == "LOW_BATTERY"
    assert enriched["alert_category"] == "PREDICTIVE_HEALTH"
    assert any(flag.startswith("LOW_BATTERY_") for flag in enriched["risk_flags"])


def test_driving_and_health_breach_is_tagged_safety():
    enriched = transform.evaluate_telemetry(
        raw_packet(speed_kmh=94.0, battery_v=11.7, dtc_code="P0562")
    )
    assert enriched["event_type"] == "OVERSPEED"
    assert enriched["alert_category"] == "SAFETY"
    assert any(flag.startswith("LOW_BATTERY_") for flag in enriched["risk_flags"])


def test_healthy_cruise_has_no_alert_category():
    enriched = transform.evaluate_telemetry(raw_packet(engine_temp_c=90.0, battery_v=13.9))
    assert enriched["alert_category"] is None
    assert transform.should_alert(enriched) is False
