import json, os, random, time
from datetime import datetime, timezone
from confluent_kafka import Producer
from dotenv import load_dotenv

load_dotenv()
TOPIC = os.getenv("INPUT_TOPIC", "nimo_raw_telemetry")
CONF = {
    "bootstrap.servers": os.getenv("KAFKA_BOOTSTRAP_SERVERS", "20.219.168.118:9093"),
    "security.protocol": os.getenv("KAFKA_SECURITY_PROTOCOL", "SASL_PLAINTEXT"),
    "sasl.mechanism": os.getenv("KAFKA_SASL_MECHANISM", "SCRAM-SHA-512"),
    "sasl.username": os.getenv("KAFKA_USERNAME", "nimo"),
    "sasl.password": os.getenv("KAFKA_PASSWORD"),
}
VEHICLES = [
    {"vehicle_id": "DL01AB1234", "vehicle_type": "car", "weather": "rain", "base_speed": 74.0, "drive_mins": 49.0},
    {"vehicle_id": "JH10CD5678", "vehicle_type": "truck", "weather": "clear", "base_speed": 78.0, "drive_mins": 139.0},
    {"vehicle_id": "MH02EF9012", "vehicle_type": "suv", "weather": "fog", "base_speed": 34.0, "drive_mins": 24.0},
]

def build_packet(v: dict, count: int) -> dict:
    v["drive_mins"] += 0.0083
    if count % 20 == 0:
        return {"vehicle_id": v["vehicle_id"], "speed_kmh": round(v["base_speed"], 1), "malformed_test": True}
    scenario = random.choices(["CRUISING", "HARSH_BRAKE", "SHARP_TURN"], weights=[0.65, 0.2, 0.15])[0]
    speed = round(max(10.0, v["base_speed"] + random.uniform(-4.5, 4.5)), 1)
    ax, ay, az = round(random.uniform(-0.12, 0.12), 3), round(random.uniform(-0.12, 0.12), 3), round(random.uniform(0.97, 1.03), 3)
    if scenario == "HARSH_BRAKE": ax = round(random.uniform(-0.82, -0.52), 3)
    elif scenario == "SHARP_TURN": ay = round(random.choice([-1, 1]) * random.uniform(0.38, 0.66), 3)
    return {
        "vehicle_id": v["vehicle_id"], "vehicle_type": v["vehicle_type"], "weather": v["weather"],
        "speed_kmh": speed, "accel_x": ax, "accel_y": ay, "accel_z": az,
        "drive_duration_mins": round(v["drive_mins"], 1), "timestamp": datetime.now(timezone.utc).isoformat(),
    }

def main():
    producer = Producer(CONF)
    print(f"[drivex-sim] Streaming 2 Hz telemetry to {TOPIC}...")
    count = 0
    while True:
        count += 1
        v = VEHICLES[count % len(VEHICLES)]
        producer.produce(TOPIC, key=v["vehicle_id"], value=json.dumps(build_packet(v, count)))
        producer.poll(0)
        if count % 20 == 0: print(f"[drivex-sim] Emitted {count} packets...")
        time.sleep(0.5)

if __name__ == "__main__":
    main()
