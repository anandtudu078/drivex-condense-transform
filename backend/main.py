import asyncio, json, logging, math, os, random, threading, time, uuid
from collections import defaultdict, deque
from contextlib import asynccontextmanager, suppress
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Set

from confluent_kafka import Consumer, KafkaError, Producer
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

try:  # run as `uvicorn main:app` from backend/ or `backend.main:app` from root
    from .corridors import corridor_by_id, corridor_length_km, point_at, public_routes
    from .risk import build_dispatch, compute_risk_trend, evaluate_score, risk_level_for
except ImportError:
    from corridors import corridor_by_id, corridor_length_km, point_at, public_routes
    from risk import build_dispatch, compute_risk_trend, evaluate_score, risk_level_for

# Look next to this module first so `uvicorn backend.main:app` from the repo
# root still picks up backend/.env.
load_dotenv(Path(__file__).with_name(".env"))
load_dotenv()

log = logging.getLogger("drivex.api")

CLEAN_TOPIC = os.getenv("CLEAN_TOPIC", "nimo_clean_telemetry")
ALERT_TOPIC = os.getenv("ALERT_TOPIC", "nimo_critical_alerts")
DLQ_TOPIC = os.getenv("DLQ_TOPIC", "nimo_dlq_telemetry")
DISPATCH_TOPIC = os.getenv("DISPATCH_TOPIC", "nimo_dispatch_commands")
HEARTBEAT_INTERVAL_S = float(os.getenv("WS_HEARTBEAT_SECONDS", "5"))
MAX_BACKOFF_S = 30.0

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


def env_flag(name: str) -> bool:
    return os.getenv(name, "").strip().lower() in {"1", "true", "yes", "on"}


DEMO_MODE = env_flag("DEMO_MODE")
if not DEMO_MODE and not KAFKA_CONF["sasl.password"]:
    # Local development without broker credentials: stream synthetic data
    # instead of dying silently. /health reports mode="demo" so this is never
    # mistaken for a live Kafka feed.
    log.warning(
        "KAFKA_PASSWORD is not set; starting in DEMO_MODE. "
        "Set KAFKA_PASSWORD or DEMO_MODE=0 to read from Kafka."
    )
    DEMO_MODE = True


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class FleetState:
    def __init__(self) -> None:
        self.vehicles: Dict[str, Dict[str, Any]] = {}
        self.rolling: Dict[str, deque] = defaultdict(lambda: deque(maxlen=30))
        self.alerts: deque = deque(maxlen=25)
        self.dlq: deque = deque(maxlen=20)
        self.history: Dict[str, deque] = defaultdict(lambda: deque(maxlen=240))
        self.score_history: Dict[str, deque] = defaultdict(lambda: deque(maxlen=60))
        self.driver_actions: deque = deque(maxlen=50)
        self.active_dispatches: deque = deque(maxlen=50)
        self.stats = {"clean_count": 0, "alert_count": 0, "dlq_count": 0}
        self.clients: Set[WebSocket] = set()
        self.loop: asyncio.AbstractEventLoop | None = None
        self.stop_event = threading.Event()
        # Observability — surfaced by /health instead of a hardcoded "ok".
        self.mode = "demo" if DEMO_MODE else "kafka"
        self.ingestion_ok = False
        self.ingestion_error: str | None = None
        self.last_message_at: str | None = None
        self.started_at = utcnow()

    def fleet_summary(self) -> Dict[str, Any]:
        vehicles = list(self.vehicles.values())
        scores = [float(v.get("safety_score", 0) or 0) for v in vehicles]
        routes: Dict[str, int] = {}
        for vehicle in vehicles:
            name = vehicle.get("corridor_name") or vehicle.get("corridor") or "Unassigned"
            routes[name] = routes.get(name, 0) + 1
        return {
            "vehicles": len(vehicles),
            "average_health": round(sum(scores) / len(scores), 1) if scores else 0.0,
            "high_risk": sum(1 for v in vehicles if v.get("risk_level") == "HIGH"),
            "moderate_risk": sum(1 for v in vehicles if v.get("risk_level") == "MODERATE"),
            "low_risk": sum(1 for v in vehicles if v.get("risk_level") == "LOW"),
            "alerts": len(self.alerts),
            "dlq_errors": len(self.dlq),
            "routes": [{"name": name, "vehicles": count} for name, count in sorted(routes.items())],
        }

    def snapshot(self) -> Dict[str, Any]:
        return {"timestamp": utcnow().isoformat(), "stats": dict(self.stats),
                "fleet": self.fleet_summary(),
                "vehicles": list(self.vehicles.values()), "alerts": list(self.alerts),
                "dlq": list(self.dlq), "actions": list(self.driver_actions),
                "active_dispatches": list(self.active_dispatches)}

    def ingest_clean(self, data: Dict[str, Any]) -> Dict[str, Any]:
        self.stats["clean_count"] += 1
        vid = data.get("vehicle_id", "UNKNOWN")
        self.rolling[vid].append(data)
        sc, reasons = evaluate_score(self.rolling[vid], data)
        self.score_history[vid].append(sc)
        trend = compute_risk_trend(self.score_history[vid])
        risk = risk_level_for(sc)
        rec = {**data, "vehicle_id": vid, "safety_score": sc,
               "risk_level": risk,
               "risk_trend": trend,
               "score_reasons": reasons,
               "dispatch": build_dispatch(risk, reasons, data),
               "updated_at": utcnow().isoformat()}
        self.vehicles[vid] = rec
        self.history[vid].append({
            "t": rec["updated_at"],
            "speed_kmh": round(float(data.get("speed_kmh", 0) or 0), 1),
            "g_net": round(float(data.get("g_net", 0) or 0), 3),
            "safety_score": sc,
        })
        self.last_message_at = rec["updated_at"]
        return {"type": "TELEMETRY_UPDATE", "vehicle": rec, "stats": dict(self.stats)}

    def ingest_alert(self, data: Dict[str, Any]) -> Dict[str, Any]:
        self.stats["alert_count"] += 1
        now_iso = utcnow().isoformat()
        ent = {**data, "received_at": now_iso}
        vid = str(data.get("vehicle_id") or "")
        live = self.vehicles.get(vid)
        if live:
            ent.update({
                "safety_score": live.get("safety_score"),
                "risk_level": live.get("risk_level"),
                "risk_trend": live.get("risk_trend"),
                "score_reasons": live.get("score_reasons", []),
                "dispatch": live.get("dispatch"),
            })
        elif vid and "lat" in data and "lon" in data:
            self.rolling[vid].append(data)
            sc, reasons = evaluate_score(self.rolling[vid], data)
            self.score_history[vid].append(sc)
            trend = compute_risk_trend(self.score_history[vid])
            risk = risk_level_for(sc)
            rec = {
                **data,
                "vehicle_id": vid,
                "safety_score": sc,
                "risk_level": risk,
                "risk_trend": trend,
                "score_reasons": reasons or data.get("alert_reasons") or data.get("risk_flags") or [],
                "dispatch": build_dispatch(risk, reasons, data),
                "updated_at": now_iso,
            }
            self.vehicles[vid] = rec
            self.history[vid].append({
                "t": now_iso,
                "speed_kmh": round(float(data.get("speed_kmh", 0) or 0), 1),
                "g_net": round(float(data.get("g_net", 0) or 0), 3),
                "safety_score": sc,
            })
            ent.update({
                "safety_score": sc,
                "risk_level": risk,
                "risk_trend": trend,
                "score_reasons": rec["score_reasons"],
                "dispatch": rec["dispatch"],
            })
        self.alerts.appendleft(ent)
        self.last_message_at = now_iso
        return {"type": "CRITICAL_ALERT", "alert": ent, "stats": dict(self.stats)}

    def ingest_dlq(self, data: Dict[str, Any]) -> Dict[str, Any]:
        self.stats["dlq_count"] += 1
        ent = {**data, "received_at": utcnow().isoformat()}
        self.dlq.appendleft(ent)
        self.last_message_at = ent["received_at"]
        return {"type": "DLQ_EVENT", "dlq": ent, "stats": dict(self.stats)}

    async def _send(self, ws: WebSocket, raw: str, timeout: float = 2.0) -> WebSocket | None:
        try:
            await asyncio.wait_for(ws.send_text(raw), timeout=timeout)
            return None
        except Exception:
            return ws

    async def broadcast(self, msg: Dict[str, Any]) -> None:
        """Fan out without letting one slow client stall the rest."""
        clients = list(self.clients)
        if not clients:
            return
        raw = json.dumps(msg)
        stale = await asyncio.gather(*(self._send(ws, raw) for ws in clients))
        for ws in stale:
            if ws is not None:
                self.clients.discard(ws)


state = FleetState()

_dispatch_lock = threading.Lock()
_dispatch_producer: Producer | None = None
_dispatch_producer_error: str | None = None


def get_dispatch_producer() -> Producer | None:
    """Lazily build a producer; DEMO_MODE falls back to in-memory dispatch."""
    global _dispatch_producer, _dispatch_producer_error
    if DEMO_MODE:
        return None
    with _dispatch_lock:
        if _dispatch_producer is not None:
            return _dispatch_producer
        try:
            conf = {
                key: value
                for key, value in KAFKA_CONF.items()
                if key not in {"group.id", "auto.offset.reset", "enable.auto.commit"}
            }
            conf.update({"linger.ms": 5, "acks": "1"})
            _dispatch_producer = Producer(conf)
            _dispatch_producer_error = None
        except Exception as exc:  # missing config, bad security settings
            _dispatch_producer_error = f"{type(exc).__name__}: {exc}"
            log.warning("dispatch producer unavailable, using in-memory fallback: %s", exc)
        return _dispatch_producer


def publish_dispatch(command: Dict[str, Any]) -> None:
    """Publish to nimo_dispatch_commands, or mark a graceful offline fallback."""
    producer = get_dispatch_producer()
    if producer is None:
        command["transport"] = "memory"
        log.info("dispatch %s queued in memory (Kafka offline)", command["id"])
        return
    command["transport"] = "kafka"
    failures: list[str] = []

    def delivered(err, _msg) -> None:
        if err is not None:
            failures.append(str(err))

    try:
        producer.produce(
            DISPATCH_TOPIC,
            key=str(command["vehicle_id"]).encode("utf-8"),
            value=json.dumps(command).encode("utf-8"),
            callback=delivered,
        )
        producer.poll(0)
        remaining = producer.flush(1.0)
        if failures or remaining:
            command["transport"] = "memory"
            log.warning(
                "dispatch %s not delivered to Kafka (%s), kept in memory",
                command["id"], failures[0] if failures else f"{remaining} queued",
            )
    except Exception as exc:
        command["transport"] = "memory"
        log.warning("dispatch publish failed, kept in memory: %s", exc)


def kafka_worker() -> None:
    """Consume clean/alert/DLQ topics, surviving config and broker failures."""
    backoff = 1.0
    while not state.stop_event.is_set():
        consumer: Consumer | None = None
        try:
            consumer = Consumer(KAFKA_CONF)
            consumer.subscribe([CLEAN_TOPIC, ALERT_TOPIC, DLQ_TOPIC])
            # Creating a Consumer does not prove the broker is reachable.
            # Probe metadata so /health reports a real connection.
            consumer.list_topics(timeout=5)
            state.ingestion_ok = True
            state.ingestion_error = None
            backoff = 1.0
            log.info("kafka consumer connected: %s", KAFKA_CONF["bootstrap.servers"])

            while not state.stop_event.is_set():
                msg = consumer.poll(0.25)
                if msg is None:
                    continue
                if msg.error():
                    err = msg.error()
                    if err.code() != KafkaError._PARTITION_EOF:
                        log.warning("kafka poll error: %s", err)
                    continue

                topic = msg.topic()
                try:
                    data = json.loads(msg.value().decode("utf-8", errors="replace"))
                except Exception:
                    data = {"raw": msg.value().decode("utf-8", errors="replace")}

                env = None
                if topic == CLEAN_TOPIC:
                    env = state.ingest_clean(data)
                elif topic == ALERT_TOPIC:
                    env = state.ingest_alert(data)
                elif topic == DLQ_TOPIC:
                    env = state.ingest_dlq(data)
                if env and state.loop and state.clients:
                    asyncio.run_coroutine_threadsafe(state.broadcast(env), state.loop)
        except Exception as exc:  # config errors, broker outages, auth failures
            state.ingestion_ok = False
            state.ingestion_error = f"{type(exc).__name__}: {exc}"
            log.exception("kafka worker failed; retrying in %.0fs", backoff)
        finally:
            state.ingestion_ok = False
            if consumer is not None:
                with suppress(Exception):
                    consumer.close()

        if state.stop_event.is_set():
            break
        # threading.Event.wait doubles as an interruptible backoff sleep.
        state.stop_event.wait(backoff)
        backoff = min(backoff * 2, MAX_BACKOFF_S)


DEMO_FLEET = [
    {"vehicle_id": "DL01AB1234", "vehicle_type": "CAR", "weather": "rain", "base_speed": 74.0, "speed": 74.0, "drive_mins": 49.0, "corridor": "nh48", "progress": 0.32, "direction": 1},
    {"vehicle_id": "JH10CD5678", "vehicle_type": "TRUCK", "weather": "clear", "base_speed": 78.0, "speed": 78.0, "drive_mins": 139.0, "corridor": "nh19", "progress": 0.42, "direction": 1},
    {"vehicle_id": "MH02EF9012", "vehicle_type": "SUV", "weather": "fog", "base_speed": 34.0, "speed": 34.0, "drive_mins": 24.0, "corridor": "nh48", "progress": 0.78, "direction": -1},
    {"vehicle_id": "KA01GH3456", "vehicle_type": "CAR", "weather": "clear", "base_speed": 88.0, "speed": 88.0, "drive_mins": 71.0, "corridor": "orr", "progress": 0.55, "direction": 1},
    {"vehicle_id": "WB06IJ7890", "vehicle_type": "VAN", "weather": "rain", "base_speed": 66.0, "speed": 66.0, "drive_mins": 96.0, "corridor": "nh19", "progress": 0.66, "direction": -1},
    {"vehicle_id": "TN09KL2345", "vehicle_type": "TRUCK", "weather": "clear", "base_speed": 61.0, "speed": 61.0, "drive_mins": 132.0, "corridor": "nh16", "progress": 0.35, "direction": 1},
    {"vehicle_id": "GJ05MN6789", "vehicle_type": "SUV", "weather": "fog", "base_speed": 92.0, "speed": 92.0, "drive_mins": 62.0, "corridor": "nh48", "progress": 0.58, "direction": 1},
    {"vehicle_id": "HR26OP1122", "vehicle_type": "CAR", "weather": "clear", "base_speed": 81.0, "speed": 81.0, "drive_mins": 44.0, "corridor": "nh44", "progress": 0.28, "direction": 1},
    {"vehicle_id": "UP32QR3344", "vehicle_type": "TRUCK", "weather": "rain", "base_speed": 72.0, "speed": 72.0, "drive_mins": 151.0, "corridor": "nh44", "progress": 0.61, "direction": -1},
    {"vehicle_id": "RJ14ST5566", "vehicle_type": "VAN", "weather": "clear", "base_speed": 58.0, "speed": 58.0, "drive_mins": 37.0, "corridor": "nh44", "progress": 0.45, "direction": 1},
    {"vehicle_id": "TS07UV7788", "vehicle_type": "CAR", "weather": "fog", "base_speed": 88.0, "speed": 88.0, "drive_mins": 88.0, "corridor": "nh44", "progress": 0.72, "direction": -1},
    {"vehicle_id": "AP16WX9900", "vehicle_type": "SUV", "weather": "rain", "base_speed": 69.0, "speed": 69.0, "drive_mins": 58.0, "corridor": "nh16", "progress": 0.52, "direction": 1},
    {"vehicle_id": "MP09YZ1357", "vehicle_type": "TRUCK", "weather": "clear", "base_speed": 64.0, "speed": 64.0, "drive_mins": 117.0, "corridor": "nh19", "progress": 0.22, "direction": 1},
    {"vehicle_id": "OR02BC2468", "vehicle_type": "CAR", "weather": "fog", "base_speed": 76.0, "speed": 76.0, "drive_mins": 29.0, "corridor": "nh19", "progress": 0.81, "direction": -1},
    {"vehicle_id": "PB10DE8642", "vehicle_type": "VAN", "weather": "rain", "base_speed": 71.0, "speed": 71.0, "drive_mins": 124.0, "corridor": "nh48", "progress": 0.12, "direction": 1},
]

# Demo runs faster than real time so markers visibly travel the corridor.
DEMO_TIME_SCALE = 240.0
DEMO_TICK_S = 1.0


def demo_health(v: Dict[str, Any]) -> tuple[float, float, str | None]:
    """OBD state for the synthetic feed: normal readings with short faults."""
    hot = v.get("engine_hot", 0)
    if hot > 0:
        v["engine_hot"] = hot - 1
        temp = random.uniform(105.5, 116.0)
    elif random.random() < 0.008 + (0.008 if v.get("speed", 0) > 90 else 0.0):
        v["engine_hot"] = random.randint(4, 8)
        temp = random.uniform(105.5, 116.0)
    else:
        temp = v.get("engine_temp", random.uniform(85.0, 94.0)) + random.uniform(-0.8, 0.8)
        temp = min(96.0, max(84.0, temp))
    v["engine_temp"] = temp

    low = v.get("battery_low", 0)
    if low > 0:
        v["battery_low"] = low - 1
        battery = random.uniform(11.6, 12.1)
    elif random.random() < 0.01:
        v["battery_low"] = random.randint(4, 7)
        battery = random.uniform(11.6, 12.1)
    else:
        battery = v.get("battery_v", random.uniform(13.6, 14.2)) + random.uniform(-0.1, 0.1)
        battery = min(14.2, max(13.6, battery))
    v["battery"] = battery

    if temp > 105.0:
        dtc = "P0217"
    elif battery < 12.0:
        dtc = "P0562"
    else:
        dtc = None
    return round(temp, 1), round(battery, 2), dtc


def demo_packet(v: Dict[str, Any], tick: int) -> Dict[str, Any]:
    """Synthetic telemetry shaped exactly like the transform's clean topic."""
    v["drive_mins"] += 0.02
    scenario = random.choices(
        ["CRUISING", "HARSH_BRAKE", "SHARP_CORNER", "OVERSPEED"],
        weights=[0.68, 0.1, 0.09, 0.13],
    )[0]
    if scenario == "OVERSPEED":
        v["speed"] = max(v["speed"], random.uniform(92.0, 108.0))
    else:
        # Mean-revert to the driver's cruising speed so one burst does not
        # pin the vehicle above the threshold for the whole window.
        v["speed"] += (v["base_speed"] - v["speed"]) * 0.35 + random.uniform(-1.2, 1.2)
    v["speed"] = max(22.0, min(112.0, v["speed"]))
    speed = round(v["speed"], 1)

    # Advance along the corridor so the map shows real movement.
    total = max(corridor_length_km(v["corridor"]), 1.0)
    step = (speed / 3600.0 * DEMO_TICK_S * DEMO_TIME_SCALE) / total
    progress = v["progress"] + step * v["direction"]
    if progress > 1.0:
        progress, v["direction"] = 2.0 - progress, -1
    elif progress < 0.0:
        progress, v["direction"] = -progress, 1
    v["progress"] = max(0.0, min(1.0, progress))
    lat, lon, heading = point_at(v["corridor"], v["progress"])
    engine_temp, battery, dtc = demo_health(v)
    ax = round(random.uniform(-0.1, 0.1), 3)
    ay = round(random.uniform(-0.1, 0.1), 3)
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

    driving_alert = severity != "NORMAL"
    health_alert = engine_temp > 105.0 or battery < 12.0
    if health_alert and not driving_alert:
        severity = "WARNING"
        event = "ENGINE_OVERHEAT" if engine_temp > 105.0 else "LOW_BATTERY"
    alert_category = (
        "SAFETY" if driving_alert else "PREDICTIVE_HEALTH" if health_alert else None
    )

    return {
        "vehicle_id": v["vehicle_id"], "vehicle_type": v["vehicle_type"], "weather": v["weather"],
        "speed_kmh": speed, "accel_x": ax, "accel_y": ay, "accel_z": az,
        "g_net": round(math.sqrt(ax**2 + ay**2 + (az - 1.0) ** 2), 3),
        "drive_duration_mins": round(v["drive_mins"], 1),
        "lat": lat, "lon": lon, "heading_deg": heading,
        "corridor": v["corridor"], "corridor_name": corridor_by_id(v["corridor"])["name"],
        "route_corridor": corridor_by_id(v["corridor"])["name"],
        "corridor_progress": round(v["progress"], 4),
        "engine_temp_c": engine_temp, "battery_v": battery, "dtc_code": dtc,
        "severity": severity, "event_type": event, "alert_category": alert_category,
        "transform_ts_ms": int(time.time() * 1000),
        "timestamp": utcnow().isoformat(),
    }


async def demo_worker() -> None:
    """In-process stand-in for Kafka so the dashboard works with no broker."""
    state.ingestion_ok = True
    state.ingestion_error = None
    tick = 0
    for i, v in enumerate(DEMO_FLEET):
        state.ingest_clean(demo_packet(v, i))

    while not state.stop_event.is_set():
        tick += 1
        warnings = []
        for v in DEMO_FLEET:
            packet = demo_packet(v, tick)
            await state.broadcast(state.ingest_clean(packet))
            if packet["severity"] != "NORMAL":
                warnings.append(packet)
        # Alert topic stays readable: at most one alert per tick.
        if warnings and random.random() < 0.35:
            await state.broadcast(state.ingest_alert(random.choice(warnings)))
        if tick % 20 == 0:
            v = random.choice(DEMO_FLEET)
            reason, raw = random.choice([
                ("INVALID_VEHICLE_ID", {"vehicle_id": None, "speed_kmh": 71.2}),
                ("INVALID_SPEED_KMH", {"vehicle_id": v["vehicle_id"], "speed_kmh": "fast"}),
                ("INVALID_SCHEMA: Expecting value",
                 '{"vehicle_id": "' + v["vehicle_id"] + '", "speed_kmh": 72,'),
            ])
            await state.broadcast(state.ingest_dlq({
                "reason": reason,
                "raw_payload": raw if isinstance(raw, str) else json.dumps(raw),
                "ingest_ts_ms": int(time.time() * 1000),
            }))
        await asyncio.sleep(DEMO_TICK_S)


@asynccontextmanager
async def lifespan(app: FastAPI):
    state.loop = asyncio.get_running_loop()
    state.stop_event.clear()
    state.started_at = utcnow()
    state.mode = "demo" if DEMO_MODE else "kafka"
    demo_task: asyncio.Task | None = None
    worker: threading.Thread | None = None

    if DEMO_MODE:
        log.info("telemetry source: DEMO_MODE (synthetic feed)")
        demo_task = asyncio.create_task(demo_worker())
    else:
        worker = threading.Thread(target=kafka_worker, daemon=True)
        worker.start()
    try:
        yield
    finally:
        state.stop_event.set()
        if demo_task is not None:
            demo_task.cancel()
            with suppress(asyncio.CancelledError):
                await demo_task
        if worker is not None:
            worker.join(timeout=3)
        state.ingestion_ok = False


app = FastAPI(title="DriveX API", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_credentials=True, allow_methods=["*"], allow_headers=["*"])


@app.get("/health")
async def health():
    return {
        "status": "ok" if state.ingestion_ok else "degraded",
        "mode": state.mode,
        "ingestion": {
            "running": state.ingestion_ok,
            "last_message_at": state.last_message_at,
            "error": state.ingestion_error,
        },
        "clients": len(state.clients),
        "actions_sent": len(state.driver_actions),
        "uptime_s": int((utcnow() - state.started_at).total_seconds()),
        "stats": dict(state.stats),
    }


@app.get("/health/ready")
async def ready():
    if not state.ingestion_ok:
        raise HTTPException(status_code=503, detail={
            "status": "degraded",
            "mode": state.mode,
            "error": state.ingestion_error,
        })
    return {"status": "ready", "mode": state.mode}


@app.get("/api/snapshot")
async def get_snapshot():
    return state.snapshot()


@app.get("/api/routes")
async def get_routes():
    return {"routes": public_routes()}


@app.get("/api/vehicles/{vehicle_id}/history")
async def get_vehicle_history(vehicle_id: str, limit: int = 180):
    if vehicle_id not in state.vehicles:
        raise HTTPException(status_code=404, detail="unknown vehicle")
    capped = max(1, min(limit, 240))
    return {"vehicle_id": vehicle_id, "points": list(state.history[vehicle_id])[-capped:]}


class DriverAlertRequest(BaseModel):
    message: str | None = None


@app.post("/api/vehicles/{vehicle_id}/alert")
async def send_driver_alert(vehicle_id: str, payload: DriverAlertRequest | None = None):
    vehicle = state.vehicles.get(vehicle_id)
    if vehicle is None:
        raise HTTPException(status_code=404, detail="unknown vehicle")
    dispatch = vehicle.get("dispatch") or {}
    action = {
        "id": uuid.uuid4().hex[:12],
        "vehicle_id": vehicle_id,
        "kind": "SLOWDOWN",
        "status": "SENT",
        "message": (payload.message if payload and payload.message else
                    dispatch.get("directive") or
                    f"Slowdown advisory: reduce speed on {vehicle.get('corridor_name', 'the corridor')}."),
        "priority": dispatch.get("priority", "NONE"),
        "speed_kmh": vehicle.get("speed_kmh"),
        "corridor": vehicle.get("corridor"),
        "sent_at": utcnow().isoformat(),
    }
    state.driver_actions.appendleft(action)
    log.info("driver slowdown alert sent to %s", vehicle_id)
    await state.broadcast({"type": "DRIVER_ALERT", "action": action})
    return action


class InterveneRequest(BaseModel):
    vehicle_id: str
    directive: str | None = None
    action: str | None = None


@app.post("/api/intervene")
async def intervene(payload: InterveneRequest):
    """Publish a closed-loop dispatch command; never fails without Kafka."""
    vehicle = state.vehicles.get(payload.vehicle_id)
    if vehicle is None:
        raise HTTPException(status_code=404, detail="unknown vehicle")

    risk_dispatch = vehicle.get("dispatch") or {}
    action = (payload.action or "SLOWDOWN").strip().upper() or "SLOWDOWN"
    directive = (payload.directive or risk_dispatch.get("directive") or "").strip()
    if not directive:
        directive = (
            f"Reduce speed and monitor {vehicle.get('corridor_name', 'the corridor')} conditions."
        )

    now = utcnow().isoformat()
    command = {
        "id": uuid.uuid4().hex[:12],
        "type": "DISPATCH_COMMAND",
        "vehicle_id": payload.vehicle_id,
        "action": action,
        "kind": action,
        "directive": directive,
        "message": directive,
        "priority": risk_dispatch.get("priority", "NONE"),
        "status": "PENDING",
        "transport": "memory",
        "speed_kmh": vehicle.get("speed_kmh"),
        "corridor": vehicle.get("corridor"),
        "corridor_progress": vehicle.get("corridor_progress"),
        "engine_temp_c": vehicle.get("engine_temp_c"),
        "battery_v": vehicle.get("battery_v"),
        "dtc_code": vehicle.get("dtc_code"),
        "issued_at": now,
        "sent_at": now,
    }
    publish_dispatch(command)
    command["status"] = "PUBLISHED" if command["transport"] == "kafka" else "QUEUED"

    state.active_dispatches.appendleft(command)
    state.driver_actions.appendleft(command)
    log.info(
        "dispatch %s for %s via %s (%s)",
        command["id"], payload.vehicle_id, command["transport"], command["status"],
    )
    await state.broadcast({"type": "DISPATCH_ACK", "dispatch": command})
    return command


async def heartbeat_loop(ws: WebSocket) -> None:
    try:
        while True:
            await asyncio.sleep(HEARTBEAT_INTERVAL_S)
            await ws.send_text(json.dumps({
                "type": "HEARTBEAT",
                "timestamp": utcnow().isoformat(),
                "stats": dict(state.stats),
            }))
    except asyncio.CancelledError:
        raise
    except Exception:
        return


@app.websocket("/ws/telemetry")
async def ws_telemetry(ws: WebSocket):
    await ws.accept()
    state.clients.add(ws)
    heartbeat = asyncio.create_task(heartbeat_loop(ws))
    try:
        await ws.send_text(json.dumps({"type": "INITIAL_SNAPSHOT", **state.snapshot()}))
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        heartbeat.cancel()
        with suppress(asyncio.CancelledError):
            await heartbeat
        state.clients.discard(ws)