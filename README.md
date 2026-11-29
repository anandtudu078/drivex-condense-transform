# DriveX Fleet Control

Real-time fleet safety for the DriveX Condense Kafka stream. DriveX turns 2 Hz vehicle telemetry into a live map, compound risk scores, OBD-II health alerts, dispatcher interventions and an in-cab driver co-pilot — all on one WebSocket feed.

**Two roles, one stream:**

- **Manager Hub** — fleet map, vehicle matrix, deep inspector, alerts, triage log, voice commands and dispatch interventions.
- **Driver Co-Pilot** — in-cab HUD with speed vs. safe limit, safety score, fatigue countdown, hands-free audio warnings and closed-loop acknowledgment.

---

## Contents

- [Architecture](#architecture)
- [Repository layout](#repository-layout)
- [Prerequisites](#prerequisites)
- [Quick start: demo mode](#quick-start-demo-mode)
- [Credentials and configuration](#credentials-and-configuration)
- [Live Kafka setup](#live-kafka-setup)
- [Telemetry contract](#telemetry-contract)
- [Risk, health and routing](#risk-health-and-routing)
- [API and WebSocket](#api-and-websocket)
- [Driver Co-Pilot rules](#driver-co-pilot-rules)
- [Simulator](#simulator)
- [Tests and build](#tests-and-build)
- [Containers](#containers)
- [Troubleshooting](#troubleshooting)
- [Security notes](#security-notes)
- [License](#license)

---

## Architecture

```mermaid
flowchart LR
    SIM[15-vehicle simulator<br/>2 Hz] -->|INPUT_TOPIC| RAW[(nimo_raw_telemetry)]
    RAW --> TX[Transform<br/>main.py]
    TX -->|valid records| CLEAN[(nimo_clean_telemetry)]
    TX -->|severity / risk flags| ALERT[(nimo_critical_alerts)]
    TX -->|invalid records| DLQ[(nimo_dlq_telemetry)]

    CLEAN --> API[FastAPI bridge]
    ALERT --> API
    DLQ --> API

    API <-->|REST + /ws/telemetry| UI[React dashboard<br/>Manager Hub / Driver Co-Pilot]
    API -->|POST /api/intervene| CMD[(nimo_dispatch_commands)]
    UI -->|Acknowledge & Slow Down| API

    subgraph Demo mode
      DEMO[Synthetic feed] --> API
    end
```

The transform owns validation and enrichment. The API owns scoring, state, dispatch publishing and the browser fan-out. The frontend never talks to Kafka and never receives credentials.

---

## Repository layout

```text
.
├── main.py                     # Kafka transform: validate → clean / alert / DLQ
├── backend/
│   ├── main.py                 # FastAPI bridge, risk scoring, dispatch, WebSocket
│   ├── risk.py                 # Compound safety score and dispatch directives
│   ├── corridors.py            # Five Indian corridor geometries
│   └── tests/                  # Transform and risk tests
├── simulator/producer.py       # 15-vehicle 2 Hz Kafka producer
├── frontend/                   # React + Vite + Leaflet dashboard
│   ├── src/components/         # Manager and Driver surfaces
│   ├── src/lib/driver.ts       # Safe-limit and fatigue math
│   └── src/lib/config.ts       # VITE_* runtime configuration
├── .env.example                # Complete configuration template
├── requirements.txt            # Runtime API/transform dependencies
└── requirements-dev.txt        # Adds pytest
```

---

## Prerequisites

- **Python 3.11+**
- **Node.js 20+** and npm
- A Kafka broker with SASL credentials for live mode (optional — demo mode needs no broker)
- Git Bash, PowerShell or a POSIX shell

---

## Quick start: demo mode

Demo mode runs a synthetic 15-vehicle feed inside the API. It needs **no Kafka credentials** and exercises health alerts, DLQ events, risk scoring and dispatch acknowledgments.

```bash
# 1. Install Python dependencies
python -m venv .venv
source .venv/bin/activate          # Windows Git Bash: source .venv/Scripts/activate
pip install -r requirements-dev.txt

# 2. Optional configuration (empty KAFKA_PASSWORD = demo mode)
cp .env.example .env

# 3. Start the API (from the repository root)
python -m uvicorn backend.main:app --reload --port 8000
```

In a second terminal:

```bash
cd frontend
npm ci
npm run dev
```

Open **http://localhost:5173**. Vite proxies `/api`, `/health` and `/ws` to `http://localhost:8000`, so no frontend `.env` is required.

Confirm the mode:

```bash
curl http://localhost:8000/health
# { "status": "ok", "mode": "demo", ... }
```

Demo behavior:

- All 15 vehicles are ingested immediately, then updated every second.
- Alerts and malformed packets are injected continuously so the UI never looks empty.
- Dispatch commands are kept in memory (`transport: "memory"`, `status: "QUEUED"`); no Kafka producer is created.
- `DEMO_MODE=1` forces demo mode even if a password is present.

---

## Credentials and configuration

### Security first

- **Never commit real credentials.** `.env` and `.env.*` are gitignored; only `.env.example` is tracked.
- **Never use a `VITE_` prefix for a secret.** Vite inlines every `VITE_*` value into the browser bundle.
- Kafka credentials are only used by the transform, simulator and API.
- If a password is ever committed, rotate it immediately and remove it from Git history.

### Kafka credentials

Copy `.env.example` to `.env` and fill these values with the credentials issued for your environment:

```dotenv
KAFKA_BOOTSTRAP_SERVERS=<broker-host>:9093
KAFKA_SECURITY_PROTOCOL=SASL_PLAINTEXT
KAFKA_SASL_MECHANISM=SCRAM-SHA-512
KAFKA_USERNAME=<kafka-username>
KAFKA_PASSWORD=<kafka-password>
```

| Variable | Required for live | Default in code | Notes |
|---|---|---|---|
| `KAFKA_BOOTSTRAP_SERVERS` | Yes | `20.219.168.118:9093` | Set explicitly; the fallback is a development convenience, not a guarantee. |
| `KAFKA_SECURITY_PROTOCOL` | Yes | `SASL_PLAINTEXT` | Use `SASL_SSL` if your broker requires TLS. |
| `KAFKA_SASL_MECHANISM` | Yes | `SCRAM-SHA-512` | Match the broker (`SCRAM-SHA-256`, `PLAIN`, etc.). |
| `KAFKA_USERNAME` | Yes | `nimo` | Use the username issued to you. |
| `KAFKA_PASSWORD` | Yes | *(none)* | No password is committed. Without it the API cannot run live. |

> The repository intentionally contains **no production password**. Ask the environment owner/hackathon organizer for the current broker password and write it only to your local `.env`.

### Runtime configuration

| Variable | Used by | Default | Purpose |
|---|---|---|---|
| `DEMO_MODE` | API | auto | `1` = synthetic feed; `0` = Kafka. Unset + empty password ⇒ demo. |
| `INPUT_TOPIC` | simulator, transform | `nimo_raw_telemetry` | Raw telemetry input. |
| `CLEAN_TOPIC` | transform, API | `nimo_clean_telemetry` | Accepted telemetry. |
| `ALERT_TOPIC` | transform, API | `nimo_critical_alerts` | Severity/health alerts. |
| `DLQ_TOPIC` | transform, API | `nimo_dlq_telemetry` | Quarantined records. |
| `DISPATCH_TOPIC` | API | `nimo_dispatch_commands` | Dispatcher and driver-ack commands. |
| `CONSUMER_GROUP` | transform | `nimo_drivex_transform` | Transform consumer group. |
| `BACKEND_CONSUMER_GROUP` | API | `nimo_drivex_api_bridge` | API consumer group. |
| `WS_HEARTBEAT_SECONDS` | API | `5` | WebSocket heartbeat interval. |

### Frontend configuration

The defaults are correct for local development. Create `frontend/.env` only if you need to override them:

| Variable | Default | Purpose |
|---|---|---|
| `VITE_API_BASE` | *(empty)* | Absolute API origin; empty means same origin / Vite proxy. |
| `VITE_WS_PATH` | `/ws/telemetry` | WebSocket path. |
| `VITE_BACKEND_ORIGIN` | `http://localhost:8000` | Vite dev proxy target (not exposed to the browser). |
| `VITE_DEV_SERVER_PORT` | `5173` | Dev server port. |
| `VITE_UI_TICK_MS` | `1000` | Clock/relative-time refresh. |
| `VITE_STALE_MS` | `15000` | Silence threshold before reconnect. |

### Demo vs. live behavior

| | Demo mode | Live mode |
|---|---|---|
| Data source | In-process synthetic fleet | Kafka `CLEAN_TOPIC` / `ALERT_TOPIC` / `DLQ_TOPIC` |
| Kafka password | Not needed | Required |
| `DEMO_MODE` | `1`, or unset with empty password | `0` |
| `/health` | `"mode": "demo"` | `"mode": "kafka"` |
| Dispatch | In-memory fallback (`QUEUED`) | Published to `DISPATCH_TOPIC` (`PUBLISHED`); falls back to memory if delivery fails |

---

## Live Kafka setup

1. **Configure credentials** in `.env` and set `DEMO_MODE=0`.
2. **Confirm the topics exist** (or that broker auto-create is enabled):
   `nimo_raw_telemetry`, `nimo_clean_telemetry`, `nimo_critical_alerts`, `nimo_dlq_telemetry`, `nimo_dispatch_commands`.
3. **Start the transform.** `main.py` does **not** load `.env` itself; export the variables first:

   ```bash
   set -a
   source .env
   set +a
   python main.py
   ```

   Expected log: `[drivex-transform] Listening on nimo_raw_telemetry as nimo_drivex_transform...`

4. **Start the API** (loads `.env` automatically):

   ```bash
   source .venv/bin/activate        # Windows: source .venv/Scripts/activate
   DEMO_MODE=0 python -m uvicorn backend.main:app --reload --port 8000
   ```

5. **Start the simulator** (optional if real vehicles are publishing):

   ```bash
   python simulator/producer.py
   ```

   Expected log: `[drivex-sim] Streaming 15 vehicles at 2 Hz to nimo_raw_telemetry...`

6. **Start the frontend**:

   ```bash
   cd frontend
   npm ci
   npm run dev
   ```

7. **Verify ingestion**:

   ```bash
   curl http://localhost:8000/health
   # "mode": "kafka", "ingestion": { "running": true, "last_message_at": ... }

   curl http://localhost:8000/api/snapshot | head
   ```

All four pipeline stages use the same `KAFKA_*` settings. If the API reports `mode: demo` after setting credentials, the password is empty or `DEMO_MODE=0` is being overridden by an empty `KAFKA_PASSWORD`.

---

## Telemetry contract

Required fields on `INPUT_TOPIC`:

| Field | Type | Example | Notes |
|---|---|---|---|
| `vehicle_id` | string | `UP32QR3344` | Non-empty plate/ID. |
| `speed_kmh` | number | `73.4` | Finite number. |
| `accel_x` | number | `-0.12` | Longitudinal acceleration in g. |
| `accel_y` | number | `0.04` | Lateral acceleration in g. |
| `accel_z` | number | `1.01` | Vertical acceleration in g. |

Recommended fields:

| Field | Type | Purpose |
|---|---|---|
| `vehicle_type` | string | `CAR`, `SUV`, `TRUCK`, `VAN`, `BIKE`; selects risk thresholds. |
| `weather` | string | `clear`, `rain`, `fog`, `snow`, `storm`, `hail`. |
| `trip_id` | string | With no `drive_duration_mins`, the transform derives one from how long the trip has been streaming. |
| `drive_duration_mins` | number | Fatigue and co-pilot break countdown. |
| `lat`, `lon` | number | Map position; otherwise corridor progress is used. |
| `heading_deg` | number | Marker heading. |
| `corridor`, `corridor_name` | string | Corridor metadata. |
| `corridor_progress` | number | `0..1` position along the matched corridor. |
| `engine_temp_c` | number | OBD-II coolant temperature. |
| `battery_v` | number | OBD-II system voltage. |
| `dtc_code` | string or null | `P0217` over-temperature, `P0562` low voltage. |
| `timestamp` | ISO 8601 string | Event time. |

Producers such as the data simulator are normalized before validation: `asset_id` (falling back to `device_id`, then `truck_id`) → `vehicle_id`, longitudinal/lateral/vertical acceleration in m/s² → `accel_x/y/z` in g, nested `location.latitude`/`longitude` → `lat`/`lon`, and `asset_type` → `vehicle_type`. Canonical values are never overwritten.

The transform adds `g_net`, `severity`, `event_type`, `risk_flags`, `alert_category` and `transform_ts_ms`. Invalid JSON, missing fields, non-finite numerics or bad optional OBD fields are routed to the DLQ with a reason such as `INVALID_SPEED_KMH` or `INVALID_DTC_CODE`.

---

## Risk, health and routing

Accepted telemetry is written to `CLEAN_TOPIC`. Records with warnings, critical severity, risk flags or health faults are also written to `ALERT_TOPIC`.

| Signal | Threshold | Event |
|---|---|---|
| Crash impact | Vehicle-specific net-g threshold | `CRASH_IMPACT` |
| Harsh brake | Vehicle-specific `accel_x` threshold and speed > 15 km/h | `HARSH_BRAKE` |
| Sharp corner | Vehicle-specific `accel_y` threshold and speed > 20 km/h | `SHARP_CORNER` |
| Overspeed | `speed_kmh > 85` | `OVERSPEED` |
| Fatigue | `drive_duration_mins >= 120` | `FATIGUE_CHECK` |
| Engine overheat | `engine_temp_c > 105` | `ENGINE_OVERHEAT`, `P0217` |
| Low battery | `battery_v < 12.0` | `LOW_BATTERY`, `P0562` |

Alert category is `SAFETY` when a driving event exists, otherwise `PREDICTIVE_HEALTH` for an OBD-only fault.

The API maintains a 30-frame rolling window per vehicle, computes `safety_score` (0–100), `risk_level` (`LOW` / `MODERATE` / `HIGH`), `risk_trend` (`RISING` / `STABLE` / `RECOVERING`) and `score_reasons`. Risk dispatch directives are generated server-side; the UI never invents a score.

---

## API and WebSocket

Base URL: `http://localhost:8000` (or through the Vite/nginx proxy).

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/health` | Mode, ingestion health, client count, stats. |
| `GET` | `/health/ready` | `200` when ingestion is running, `503` otherwise. |
| `GET` | `/api/snapshot` | Full fleet, alerts, DLQ, actions and active dispatches. |
| `GET` | `/api/routes` | Corridor geometry for the map/radar. |
| `GET` | `/api/vehicles/{id}/history?limit=180` | Speed/G/score history (max 240). |
| `POST` | `/api/vehicles/{id}/alert` | Queue a slowdown advisory (legacy action). |
| `POST` | `/api/intervene` | Publish a dispatch command and broadcast `DISPATCH_ACK`. |
| `WS` | `/ws/telemetry` | Initial snapshot, live updates and heartbeats. |
| `GET` | `/docs` | Interactive FastAPI documentation. |

### Dispatch and acknowledgment

```bash
# Manager dispatch
curl -X POST http://localhost:8000/api/intervene \
  -H "Content-Type: application/json" \
  -d '{
    "vehicle_id": "UP32QR3344",
    "action": "SLOWDOWN",
    "directive": "Reduce speed to 60 km/h and take a 15-minute break."
  }'

# Driver compliance from the Co-Pilot
curl -X POST http://localhost:8000/api/intervene \
  -H "Content-Type: application/json" \
  -d '{
    "vehicle_id": "UP32QR3344",
    "action": "DRIVER_ACKNOWLEDGED",
    "directive": "Driver acknowledged and reducing speed"
  }'
```

The response includes `transport` (`kafka` or `memory`), `status` (`PUBLISHED` or `QUEUED`), the command `id`, vehicle context and health snapshot. The API broadcasts a `DISPATCH_ACK` frame and records the command in `active_dispatches` and the Manager Hub triage log. Browser acknowledgment is immediate; Kafka publishing is best-effort with an in-memory fallback.

### WebSocket events

| `type` | Payload |
|---|---|
| `INITIAL_SNAPSHOT` | Current snapshot on connect. |
| `TELEMETRY_UPDATE` | Scored vehicle record + stats. |
| `CRITICAL_ALERT` | Alert with vehicle risk context. |
| `DLQ_EVENT` | Quarantined payload + reason. |
| `DRIVER_ALERT` | Legacy slowdown advisory. |
| `DISPATCH_ACK` | Dispatch command/acknowledgment. |
| `HEARTBEAT` | Timestamp + stats every `WS_HEARTBEAT_SECONDS`. |

Direct WebSocket URL: `ws://localhost:8000/ws/telemetry`; through Vite: `ws://localhost:5173/ws/telemetry`.

---

## Driver Co-Pilot rules

Select **Driver Co-Pilot** in the header. The HUD binds to the selected plate and follows the same live stream as the Manager Hub.

| Vehicle class | Base safe limit |
|---|---|
| `BIKE` | 60 km/h |
| `CAR` | 100 km/h |
| `SUV` | 90 km/h |
| `TRUCK` | 80 km/h |
| `VAN` | 85 km/h |

Weather narrows the limit: **rain ×0.8**, **fog ×0.7**, **snow/storm ×0.6**, **hail ×0.7**, clear/unknown ×1.0. Example: a truck in rain has a 64 km/h limit.

Other behavior:

- Safety ring shows the API's 0–100 score and `risk_trend`.
- Break countdown starts at 120 minutes of `drive_duration_mins`; negative time becomes “min overdue”.
- A Web Audio chime and spoken warning fire automatically when the selected vehicle becomes `HIGH` risk or receives a dispatch command.
- **Test Voice Pinch** primes browser audio; actual autoplay requires a user gesture in most browsers.
- **Acknowledge & Slow Down** posts `DRIVER_ACKNOWLEDGED` to `/api/intervene`; the compliance row appears in the Manager Hub triage log.
- **Voice ack** listens for “acknowledged” through browser speech recognition (microphone permission required).
- The Bluetooth bar is a status toggle (`Ready (Helmet / Cab HFP)` / `Muted`); it does not pair hardware itself.

### Spoken languages

The globe selector in the header switches the language used for **spoken** output and for **voice input**: English, हिन्दी (Hindi), Hinglish, தமிழ் (Tamil), తెలుగు (Telugu) and ਪੰਜਾਬੀ (Punjabi). The choice is saved in `localStorage` (`drivex.language`) and applies to both the Manager Hub voice commander and the in-cab co-pilot.

| Setting | Speech tag | Notes |
|---|---|---|
| English | `en-IN` | Default; Indian-English voice when installed |
| Hindi | `hi-IN` | Devanagari phrases |
| Hinglish | `hi-IN` | Hindi voice, Latin script (“speed kam karein”) |
| Tamil | `ta-IN` | Tamil script phrases |
| Telugu | `te-IN` | Telugu script phrases |
| Punjabi | `pa-IN` | Gurmukhi script phrases |

Voice commands are understood in English plus native keywords (for example “हाई रिस्क दिखाओ”, “అన్నీ చూపించు”, “ਸਾਰੇ ਦਿਖਾਓ”), so operators can mix languages. Only voice is localised — panel labels stay in English. Speech synthesis needs the matching system voice: Chrome/Edge/Android usually have Hindi and Tamil voices, Telugu and Punjabi may need the OS language pack installed; if a voice is missing the browser reads the text with its default voice.

> The demo fleet currently contains `CAR`, `SUV`, `VAN` and `TRUCK`. `BIKE` is fully supported by the selector, badge and limit table when a bike is present in the stream.

---

## Simulator

`simulator/producer.py` emits one record every 500 ms, round-robin across 15 vehicles (2 Hz fleet cadence). Per vehicle it maintains:

- speed, drive time and corridor progress (`0..1`), reflected at corridor ends;
- interpolated `lat`/`lon`/heading along five corridors;
- OBD-II engine temperature, battery voltage and DTC state;
- occasional harsh braking, sharp cornering, overspeed and fatigue events.

Every 20th tick it injects one malformed payload to exercise the DLQ path. It reads `KAFKA_*` and `INPUT_TOPIC` from `.env`/the environment and requires live broker credentials.

```bash
python simulator/producer.py
```

---

## Tests and build

```bash
# Backend transform + risk tests
source .venv/bin/activate
pytest backend/tests -q

# Frontend
cd frontend
npm run typecheck
npm test
npm run build
```

Current expected result: **27 backend tests**, **36 frontend tests**, clean typecheck, successful production build.

### End-to-end smoke test

`scripts/smoke_e2e.py` drives a running stack over real HTTP and a real WebSocket: health probes, routes, snapshot, history, `POST /api/intervene`, `POST /api/vehicles/{id}/alert`, and one socket session covering `INITIAL_SNAPSHOT`, telemetry, the client keepalive `PING`, `DISPATCH_ACK` and `HEARTBEAT`.

```bash
# local dev stack (uvicorn on :8000, Vite on :5173)
python scripts/smoke_e2e.py

# deployed stack (Vercel dashboard talking to Render)
python scripts/smoke_e2e.py \
  --api https://<service>.onrender.com \
  --web https://<project>.vercel.app \
  --ws  wss://<service>.onrender.com/ws/telemetry

# hold the socket open to prove a free Render instance does not idle out
python scripts/smoke_e2e.py --watch-seconds 1200 --api https://<service>.onrender.com ...
```

It exits non-zero if any check fails. Vehicle-dependent checks are reported as `SKIP` rather than failing when the fleet is empty, and a Kafka deployment that has ingested zero clean records is flagged explicitly.

---

## Containers

One image per pipeline stage, plus a compose file that wires them together.

| Image | Dockerfile | Serves |
|---|---|---|
| `drivex-transform` | `Dockerfile` | Kafka transform: validate → clean / alert / DLQ |
| `drivex-api` | `backend/Dockerfile` | FastAPI bridge, scoring, dispatch, `/ws/telemetry` |
| `drivex-web` | `frontend/Dockerfile` | nginx serving the SPA and proxying `/api` + `/ws` to the API |

All three read `KAFKA_*` from the environment (never baked into an image), and the web image knows no credentials at all.

### Whole pipeline with compose

```bash
docker compose up --build
# dashboard: http://localhost:8080   API: http://localhost:8000/health
```

Compose passes `.env` to the transform and API, and sets `BACKEND_UPSTREAM=api:8000` for nginx. Change the published port with `HTTP_SERVER_PORT`. Kafka itself stays external — point `KAFKA_BOOTSTRAP_SERVERS` at the shared broker.

### Individual images

```bash
docker build -t drivex-transform .
docker run --rm --env-file .env drivex-transform

docker build -t drivex-api -f backend/Dockerfile .
docker run --rm --env-file .env -p 8000:8000 drivex-api
```

`frontend/Dockerfile` builds the SPA and ships `nginx.conf` as `/etc/nginx/templates/default.conf.template`. The nginx entrypoint substitutes `${BACKEND_UPSTREAM}` at container start (scoped by `NGINX_ENVSUBST_FILTER` so nginx's own `$host`/`$uri` variables are untouched), so the same image works against any backend host:

```bash
docker build -t drivex-web ./frontend \
  --build-arg VITE_API_BASE="" --build-arg VITE_WS_PATH=/ws/telemetry
docker run --rm -p 8080:80 -e BACKEND_UPSTREAM=host.docker.internal:8000 drivex-web
```

Both the API and the web image expose a `HEALTHCHECK` (`/health` and `/healthz`). The API runs a single uvicorn worker on purpose: fleet state, rolling windows and dispatch history are in-process.

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| `/health` says `mode: demo` with credentials set | `KAFKA_PASSWORD` is empty, or `DEMO_MODE` is not `0`. Demo mode is forced when the password is missing. |
| `main.py` exits with `KeyError: 'KAFKA_BOOTSTRAP_SERVERS'` | The transform does not read `.env`; `source .env`/export the variables before running it. |
| API is live but no vehicles appear | The transform and API must point at the same broker and topics; check consumer groups and topic names. |
| `POST /api/intervene` returns 404 | Wait for the vehicle's first accepted telemetry frame, then use a plate from `/api/snapshot`. |
| Dashboard says “Stream offline” | Check the API on port 8000 and that `/ws/telemetry` upgrades through the proxy. |
| Dispatch returns `QUEUED` in live mode | Kafka delivery failed or credentials are missing; the command is kept in memory so the UI still works. Check API logs. |
| No chime/voice in the Co-Pilot | Click **Test Voice Pinch** first to unlock browser audio; check site sound permissions. |
| Voice ack is disabled | Use a browser with Speech Recognition support and allow microphone access. |
| Frontend calls the wrong host | Set `VITE_API_BASE`/`VITE_WS_PATH` at build time, or use the Vite/nginx proxy. |

---

## Security notes

- No authentication is implemented. The API has permissive CORS and is intended for local/demo use; put it behind an authenticated reverse proxy before exposing it publicly.
- Never expose Kafka credentials to the browser or bake them into the frontend image.
- Store credentials only in the deployment secret manager or an untracked `.env`.
- Rotate any credential that was ever committed or shared in a screenshot.
- The API keeps recent telemetry in memory only; restarting clears the fleet state.

---

## License

MIT. See [LICENSE](LICENSE).
