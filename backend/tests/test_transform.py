import importlib.util
import os
from pathlib import Path

import pytest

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


# ----------------------------- normalization -------------------------------


def simulator_packet(**overrides):
    """The drivex-data-simulator contract: asset ids and SI-unit accelerations."""
    packet = {
        "schema_version": "1.0",
        "event_type": "driver_telemetry",
        "asset_id": "TRUCK_035",
        "asset_type": "heavy_vehicle",
        "device_id": "DMS_035",
        "speed_kmh": 42.0,
        "longitudinal_acceleration_mps2": 0.3,
        "lateral_acceleration_mps2": -0.16,
        "vertical_acceleration_mps2": 0.12,
        "location": {"latitude": 12.790328, "longitude": 77.463535},
    }
    packet.update(overrides)
    return packet


def test_simulator_payload_is_normalized_to_contract_fields():
    payload = transform.normalize_payload(simulator_packet())
    assert payload["vehicle_id"] == "TRUCK_035"
    assert payload["accel_x"] == pytest.approx(0.3 / 9.80665)
    assert payload["accel_y"] == pytest.approx(-0.16 / 9.80665)
    assert payload["accel_z"] == pytest.approx(1.0 + 0.12 / 9.80665)
    assert payload["lat"] == 12.790328
    assert payload["lon"] == 77.463535
    assert payload["vehicle_type"] == "truck"


def test_acceleration_mps2_is_converted_to_g():
    payload = transform.normalize_payload(
        simulator_packet(longitudinal_acceleration_mps2=-9.80665, vertical_acceleration_mps2=0.0)
    )
    assert payload["accel_x"] == pytest.approx(-1.0)
    assert payload["accel_z"] == pytest.approx(1.0)


def test_resting_simulator_record_is_not_a_high_g_alert():
    enriched = transform.evaluate_telemetry(transform.normalize_payload(simulator_packet()))
    assert enriched["g_net"] < 0.1
    assert enriched["severity"] == "NORMAL"
    assert transform.should_alert(enriched) is False


def test_canonical_g_values_are_not_converted():
    payload = transform.normalize_payload(raw_packet(accel_x=-0.5, accel_z=1.0))
    assert payload["accel_x"] == -0.5
    assert payload["accel_z"] == 1.0


def test_nested_location_is_mapped_to_lat_lon():
    payload = transform.normalize_payload(simulator_packet())
    assert (payload["lat"], payload["lon"]) == (12.790328, 77.463535)

    without = simulator_packet()
    without.pop("location")
    assert "lat" not in transform.normalize_payload(without)


def test_malformed_location_does_not_raise():
    payload = transform.normalize_payload(simulator_packet(location="not-an-object"))
    assert "lat" not in payload


def test_asset_type_is_mapped_to_vehicle_type():
    assert transform.normalize_payload(simulator_packet())["vehicle_type"] == "truck"
    assert (
        transform.normalize_payload(simulator_packet(asset_type="light_vehicle"))["vehicle_type"]
        == "car"
    )
    assert "vehicle_type" not in transform.normalize_payload(simulator_packet(asset_type="spaceship"))


def test_canonical_vehicle_type_wins_over_asset_type():
    payload = transform.normalize_payload(
        simulator_packet(vehicle_type="VAN", asset_type="heavy_vehicle")
    )
    assert payload["vehicle_type"] == "VAN"


def test_non_numeric_acceleration_is_not_converted_and_still_quarantined():
    payload = transform.normalize_payload(
        simulator_packet(longitudinal_acceleration_mps2="fast")
    )
    assert payload["accel_x"] == "fast"
    assert transform.validate_payload(payload) == "INVALID_ACCEL_X"


def test_simulator_payload_passes_validation_after_normalization():
    assert transform.validate_payload(transform.normalize_payload(simulator_packet())) is None


def test_simulator_payload_would_fail_without_normalization():
    reason = transform.validate_payload(simulator_packet())
    assert reason is not None and reason.startswith("MISSING_REQUIRED_FIELDS")
    assert "accel_x" in reason and "vehicle_id" in reason


def test_canonical_values_win_over_aliases():
    payload = transform.normalize_payload(
        raw_packet(asset_id="TRUCK_999", longitudinal_acceleration_mps2=9.9)
    )
    assert payload["vehicle_id"] == "DL01AB1234"
    assert payload["accel_x"] == 0.05


def test_none_target_is_treated_as_missing():
    payload = transform.normalize_payload(raw_packet(vehicle_id=None, asset_id="TRUCK_035"))
    assert payload["vehicle_id"] == "TRUCK_035"


def test_vehicle_id_falls_back_to_device_id_then_truck_id():
    payload = simulator_packet()
    payload.pop("asset_id")
    assert transform.normalize_payload(payload)["vehicle_id"] == "DMS_035"

    payload.pop("device_id")
    payload["truck_id"] = "TRK_001"
    assert transform.normalize_payload(payload)["vehicle_id"] == "TRK_001"


def test_normalization_does_not_mutate_the_source_payload():
    source = simulator_packet()
    transform.normalize_payload(source)
    assert "vehicle_id" not in source and "accel_x" not in source


def test_non_object_payload_passes_through_unchanged():
    assert transform.normalize_payload(["not", "an", "object"]) == ["not", "an", "object"]
    assert transform.validate_payload(transform.normalize_payload(["x"])) == "NOT_AN_OBJECT"


def test_field_still_missing_after_normalization_is_quarantined():
    payload = transform.normalize_payload(simulator_packet())
    payload.pop("accel_y")
    assert transform.validate_payload(payload) == "MISSING_REQUIRED_FIELDS: accel_y"


def test_invalid_values_after_normalization_still_quarantined():
    assert (
        transform.validate_payload(transform.normalize_payload(simulator_packet(speed_kmh="fast")))
        == "INVALID_SPEED_KMH"
    )
    assert (
        transform.validate_payload(
            transform.normalize_payload(simulator_packet(asset_id="   "))
        )
        == "INVALID_VEHICLE_ID"
    )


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
