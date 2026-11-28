import asyncio, json, os, threading
from collections import defaultdict, deque
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Any, Dict, List, Set
from confluent_kafka import Consumer
from dotenv import load_dotenv
from fastapi import FastAPI, WebSocket
from fastapi.middleware.cors import CORSMiddleware

load_dotenv()
CLEAN_TOPIC = os.getenv("CLEAN_TOPIC", "nimo_clean_telemetry")
ALERT_TOPIC = os.getenv("ALERT_TOPIC", "nimo_critical_alerts")
DLQ_TOPIC = os.getenv("DLQ_TOPIC", "nimo_dlq_telemetry")

KAFKA_CONF = {
    "bootstrap.servers": os.getenv("KAFKA_BOOTSTRAP_SERVERS", "20.219.168.118:9093"),
    "security.protocol": os.getenv("KAFKA_SECURITY_PROTOCOL", "SASL_PLAINTEXT"),
    "sasl.mechanism": os.getenv("KAFKA_SASL_MECHANISM", "SCRAM-SHA-512"),
    "sasl.username": os.getenv("KAFKA_USERNAME", "nimo"),
    "sasl.password": os.getenv("KAFKA_PASSWORD"),
    "group.id": os.getenv("BACKEND_CONSUMER_GROUP", "nimo_drivex_api_bridge"),
    "auto.offset.reset": "latest",
    "enable.auto.commit": True,
}

class FleetState:
    def __init__(self) -> None:
        self.vehicles: Dict[str, Dict[str, Any]] = {}
        self.rolling: Dict[str, deque] = defaultdict(lambda: deque(maxlen=30))
        self.alerts: deque = deque(maxlen=25)
        self.dlq: deque = deque(maxlen=20)
        self.stats = {"clean_count": 0, "alert_count": 0, "dlq_count": 0}
        self.clients: Set[WebSocket] = set()
        self.loop: asyncio.AbstractEventLoop | None = None
        self.stop_event = threading.Event()

    def score(self, vid: str, latest: Dict[str, Any]) -> int:
        s = 100.0
        for p in self.rolling[vid]:
            evt, sev, spd = str(p.get("event_type", "")).upper(), str(p.get("severity", "")).upper(), float(p.get("speed_kmh", 0))
            if evt == "HARSH_BRAKE": s -= 7.0 if sev == "CRITICAL" else 3.5
            elif evt in ("SHARP_TURN", "SHARP_CORNER"): s -= 6.0 if sev == "CRITICAL" else 3.0
            if spd > 95.0: s -= 2.5
            elif spd > 80.0: s -= 1.0
        dur = float(latest.get("drive_duration_mins", 0))
        if dur > 120.0: s -= min(15.0, (dur - 120.0) * 0.25)
        return max(0, min(100, round(s)))

    def snapshot(self) -> Dict[str, Any]:
        return {"timestamp": datetime.now(timezone.utc).isoformat(), "stats": dict(self.stats),
                "vehicles": list(self.vehicles.values()), "alerts": list(self.alerts), "dlq": list(self.dlq)}

    async def broadcast(self, msg: Dict[str, Any]) -> None:
        if not self.clients: return
        raw, stale = json.dumps(msg), []
        for ws in list(self.clients):
            try: await ws.send_text(raw)
            except Exception: stale.append(ws)
        for ws in stale: self.clients.discard(ws)

state = FleetState()

def kafka_worker() -> None:
    consumer = Consumer(KAFKA_CONF)
    consumer.subscribe([CLEAN_TOPIC, ALERT_TOPIC, DLQ_TOPIC])
    try:
        while not state.stop_event.is_set():
            msg = consumer.poll(0.25)
            if msg is None or msg.error(): continue
            topic = msg.topic()
            try: data = json.loads(msg.value().decode("utf-8", errors="replace"))
            except Exception: data = {"raw": msg.value().decode("utf-8", errors="replace")}
            env = None
            if topic == CLEAN_TOPIC:
                state.stats["clean_count"] += 1
                vid = data.get("vehicle_id", "UNKNOWN")
                state.rolling[vid].append(data)
                sc = state.score(vid, data)
                rec = {**data, "vehicle_id": vid, "safety_score": sc,
                       "risk_level": "HIGH" if sc < 65 else "MODERATE" if sc < 85 else "LOW",
                       "updated_at": datetime.now(timezone.utc).isoformat()}
                state.vehicles[vid] = rec
                env = {"type": "TELEMETRY_UPDATE", "vehicle": rec, "stats": dict(state.stats)}
            elif topic == ALERT_TOPIC:
                state.stats["alert_count"] += 1
                ent = {**data, "received_at": datetime.now(timezone.utc).isoformat()}
                state.alerts.appendleft(ent)
                env = {"type": "CRITICAL_ALERT", "alert": ent, "stats": dict(state.stats)}
            elif topic == DLQ_TOPIC:
                state.stats["dlq_count"] += 1
                ent = {**data, "received_at": datetime.now(timezone.utc).isoformat()}
                state.dlq.appendleft(ent)
                env = {"type": "DLQ_EVENT", "dlq": ent, "stats": dict(state.stats)}
            if env and state.loop and state.clients:
                asyncio.run_coroutine_threadsafe(state.broadcast(env), state.loop)
    finally:
        consumer.close()

@asynccontextmanager
async def lifespan(app: FastAPI):
    state.loop = asyncio.get_running_loop()
    t = threading.Thread(target=kafka_worker, daemon=True)
    t.start()
    yield
    state.stop_event.set()
    t.join(timeout=3)

app = FastAPI(title="DriveX API", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_credentials=True, allow_methods=["*"], allow_headers=["*"])

@app.get("/health")
async def health(): return {"status": "ok", "stats": state.stats}

@app.get("/api/snapshot")
async def get_snapshot(): return state.snapshot()

@app.websocket("/ws/telemetry")
async def ws_telemetry(ws: WebSocket):
    await ws.accept()
    state.clients.add(ws)
    try:
        await ws.send_text(json.dumps({"type": "INITIAL_SNAPSHOT", **state.snapshot()}))
        while True: await ws.receive_text()
    except Exception: state.clients.discard(ws)
