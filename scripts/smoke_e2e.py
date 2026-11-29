#!/usr/bin/env python3
"""End-to-end smoke test for the DriveX API and dashboard.

Exercises the stack the way the browser does: health probes, the REST surface,
and one live WebSocket session (initial snapshot, telemetry, the client
keepalive PING, DISPATCH_ACK fan-out and HEARTBEAT). Vehicle-dependent checks
are skipped, not failed, when the fleet is empty, so the same script works
against a demo feed and a Kafka deployment waiting for telemetry.

Local dev stack (uvicorn on :8000, Vite on :5173):

    python scripts/smoke_e2e.py

Deployed stack (Vercel dashboard talking to Render):

    python scripts/smoke_e2e.py \
        --api https://drivex-condense-transform.onrender.com \
        --web https://drivex-condense-transform.vercel.app \
        --ws  wss://drivex-condense-transform.onrender.com/ws/telemetry

Hold the socket open to prove the backend does not idle out (Render's free
plan spins down after 15 minutes without inbound traffic; the dashboard's
keepalive is what prevents it):

    python scripts/smoke_e2e.py --watch-seconds 1200 ...

Exits non-zero when any check fails.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
import time
import urllib.error
import urllib.request

KEEPALIVE_FRAME = '{"type":"PING"}'
FRAME_TYPES = {
    "TELEMETRY_UPDATE",
    "CRITICAL_ALERT",
    "DLQ_EVENT",
    "HEARTBEAT",
    "DISPATCH_ACK",
    "DRIVER_ALERT",
}

results: list[tuple[str, str, str]] = []


def report(status: str, name: str, detail: object = "") -> None:
    results.append((status, name, str(detail)))
    line = f"{status:<5} {name}"
    print(line + (f"  -> {detail}" if detail != "" else ""))


def passed(name: str, ok: bool, detail: object = "") -> None:
    report("PASS" if ok else "FAIL", name, detail)


def http(method: str, url: str, body: dict | None = None) -> tuple[int, bytes]:
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(
        url, data=data, method=method, headers={"Content-Type": "application/json"}
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return response.status, response.read()
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read()


def get_json(url: str) -> tuple[int, object]:
    status, raw = http("GET", url)
    try:
        return status, json.loads(raw)
    except ValueError:
        return status, raw.decode("utf-8", "replace")


def post_json(url: str, body: dict) -> tuple[int, object]:
    status, raw = http("POST", url, body)
    try:
        return status, json.loads(raw)
    except ValueError:
        return status, raw.decode("utf-8", "replace")


async def probe(args: argparse.Namespace) -> None:
    try:
        import websockets
    except ImportError:
        report("FAIL", "websockets package available", "pip install -r requirements.txt")
        return

    status, health = get_json(f"{args.api}/health")
    mode = health.get("mode") if isinstance(health, dict) else None
    passed(
        "GET /health",
        status == 200 and isinstance(health, dict) and health.get("status") == "ok",
        f"{status} mode={mode} uptime={health.get('uptime_s')}s" if isinstance(health, dict) else status,
    )
    ingestion = health.get("ingestion", {}) if isinstance(health, dict) else {}
    passed(
        "ingestion loop running",
        bool(ingestion.get("running")) and not ingestion.get("error"),
        f"running={ingestion.get('running')} error={ingestion.get('error')}",
    )

    status, ready = get_json(f"{args.api}/health/ready")
    passed("GET /health/ready", status == 200, f"{status} {ready}")

    status, raw = http("GET", args.web + "/")
    html = raw.decode("utf-8", "replace") if isinstance(raw, bytes) else str(raw)
    passed(
        "dashboard document served",
        status == 200 and 'id="root"' in html,
        f"{status} {len(html)} bytes",
    )

    status, routes = get_json(f"{args.api}/api/routes")
    route_count = len(routes.get("routes", [])) if isinstance(routes, dict) else 0
    passed("GET /api/routes", status == 200 and route_count == 5, f"{status} routes={route_count}")

    status, snapshot = get_json(f"{args.api}/api/snapshot")
    vehicles = snapshot.get("vehicles", []) if isinstance(snapshot, dict) else []
    passed(
        "GET /api/snapshot",
        status == 200,
        f"{status} vehicles={len(vehicles)} clean={snapshot.get('stats', {}).get('clean_count') if isinstance(snapshot, dict) else '?'}",
    )
    if mode == "kafka" and not vehicles:
        report(
            "FAIL",
            "fleet populated from Kafka",
            "0 vehicles ingested: producer/transform not publishing, or wrong topics",
        )
    vehicle_id = vehicles[0]["vehicle_id"] if vehicles else None

    async with websockets.connect(
        args.ws, open_timeout=args.timeout, ping_interval=None, max_size=None
    ) as socket:
        first = json.loads(await asyncio.wait_for(socket.recv(), args.timeout))
        passed(
            "WS INITIAL_SNAPSHOT on connect",
            first.get("type") == "INITIAL_SNAPSHOT",
            f"type={first.get('type')} vehicles={len(first.get('vehicles', []))}",
        )

        # Other browsers may attach too, so track the count while this client is
        # connected rather than assuming the service starts empty.
        _, during_health = get_json(f"{args.api}/health")
        clients_during = during_health.get("clients") if isinstance(during_health, dict) else None

        if first.get("vehicles"):
            frame = None
            deadline = time.time() + args.timeout
            while frame is None and time.time() < deadline:
                frame = json.loads(await asyncio.wait_for(socket.recv(), args.timeout))
            record = (frame or {}).get("vehicle", {})
            passed(
                "WS telemetry frames streaming",
                (frame or {}).get("type") == "TELEMETRY_UPDATE" and "safety_score" in record,
                f"score={record.get('safety_score')} risk={record.get('risk_level')}",
            )
        else:
            report("SKIP", "WS telemetry frames streaming", "fleet is empty")

        await socket.send(KEEPALIVE_FRAME)
        follow = json.loads(await asyncio.wait_for(socket.recv(), args.timeout))
        passed(
            "keepalive PING accepted, stream continues",
            follow.get("type") in FRAME_TYPES,
            f"next frame type={follow.get('type')}",
        )

        status, heartbeat = None, None
        deadline = time.time() + args.heartbeat_wait
        while heartbeat is None and time.time() < deadline:
            frame = json.loads(await asyncio.wait_for(socket.recv(), args.timeout))
            if frame.get("type") == "HEARTBEAT":
                heartbeat = frame
        passed(
            "WS HEARTBEAT within expected interval",
            heartbeat is not None,
            f"ts={heartbeat.get('timestamp')}" if heartbeat else f"none in {args.heartbeat_wait}s",
        )

        if vehicle_id:
            status, history = get_json(f"{args.api}/api/vehicles/{vehicle_id}/history?limit=10")
            points = history.get("points", []) if isinstance(history, dict) else []
            passed("GET /api/vehicles/{id}/history", status == 200 and bool(points), f"{status} points={len(points)}")

            status, command = post_json(
                f"{args.api}/api/intervene",
                {"vehicle_id": vehicle_id, "action": "SLOWDOWN", "directive": "smoke test: reduce speed"},
            )
            ok = status == 200 and isinstance(command, dict) and command.get("status") in {"QUEUED", "PUBLISHED"}
            passed("POST /api/intervene", ok, f"{status} transport={command.get('transport')} status={command.get('status')}")

            ack, deadline = None, time.time() + args.timeout
            while ack is None and time.time() < deadline:
                frame = json.loads(await asyncio.wait_for(socket.recv(), args.timeout))
                if frame.get("type") == "DISPATCH_ACK":
                    ack = frame
            passed(
                "WS DISPATCH_ACK fan-out",
                ack is not None,
                f"action={(ack or {}).get('dispatch', {}).get('action')}",
            )

            status, alert = post_json(
                f"{args.api}/api/vehicles/{vehicle_id}/alert", {"message": "smoke test advisory"}
            )
            passed("POST /api/vehicles/{id}/alert", status == 200, f"{status} status={(alert or {}).get('status') if isinstance(alert, dict) else '?'}")
        else:
            for name in (
                "GET /api/vehicles/{id}/history",
                "POST /api/intervene",
                "WS DISPATCH_ACK fan-out",
                "POST /api/vehicles/{id}/alert",
            ):
                report("SKIP", name, "fleet is empty")

        status, _ = get_json(f"{args.api}/api/vehicles/SMOKE-UNKNOWN/history")
        passed("unknown vehicle returns 404", status == 404, status)

        if args.watch_seconds:
            await watch_stream(socket, args.watch_seconds, args.stale_seconds)

    await asyncio.sleep(1)
    clients = None
    deadline = time.time() + 10
    while time.time() < deadline:
        _, after = get_json(f"{args.api}/health")
        clients = after.get("clients") if isinstance(after, dict) else None
        if isinstance(clients, int) and isinstance(clients_during, int) and clients < clients_during:
            break
        await asyncio.sleep(1)
    passed(
        "backend releases the client on close",
        isinstance(clients, int) and isinstance(clients_during, int) and clients < clients_during,
        f"clients={clients} while_connected={clients_during}",
    )


async def watch_stream(socket, seconds: float, stale_seconds: float) -> None:
    """Hold the socket open, mirroring the dashboard's keepalive cadence."""
    started = time.time()
    last_frame = started
    max_gap = 0.0
    frames = 0
    next_ping = started + 30
    closed: str | None = None
    print(f"\n... watching the stream for {seconds:.0f}s (keepalive every 30s)")
    while time.time() - started < seconds:
        if time.time() >= next_ping:
            await socket.send(KEEPALIVE_FRAME)
            next_ping += 30
        try:
            await asyncio.wait_for(socket.recv(), 5)
            now = time.time()
            frames += 1
            max_gap = max(max_gap, now - last_frame)
            last_frame = now
        except asyncio.TimeoutError:
            continue
        except Exception as exc:  # connection dropped mid-watch
            closed = f"{type(exc).__name__}: {exc}"
            break
    elapsed = time.time() - started
    passed(
        f"stream stayed open for {elapsed:.0f}s",
        closed is None,
        closed or f"frames={frames} max gap={max_gap:.1f}s",
    )
    passed(
        "no silence gap beyond the stale threshold",
        closed is None and max_gap <= stale_seconds,
        f"max gap={max_gap:.1f}s threshold={stale_seconds}s",
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="DriveX end-to-end smoke test")
    parser.add_argument("--api", default="http://127.0.0.1:8000", help="REST/WS backend origin")
    parser.add_argument("--web", default="http://127.0.0.1:5173", help="dashboard origin")
    parser.add_argument(
        "--ws",
        default="ws://127.0.0.1:5173/ws/telemetry",
        help="WebSocket URL (default goes through the Vite proxy)",
    )
    parser.add_argument("--timeout", type=float, default=20.0, help="per-receive timeout (cold starts need more)")
    parser.add_argument("--heartbeat-wait", type=float, default=10.0)
    parser.add_argument("--watch-seconds", type=float, default=0)
    parser.add_argument("--stale-seconds", type=float, default=15.0, help="VITE_STALE_MS equivalent")
    args = parser.parse_args()

    asyncio.run(probe(args))

    failed = [r for r in results if r[0] == "FAIL"]
    skipped = [r for r in results if r[0] == "SKIP"]
    print(f"\n{len(results) - len(failed) - len(skipped)}/{len(results) - len(skipped)} checks passed"
          + (f", {len(skipped)} skipped" if skipped else ""))
    for status, name, detail in failed:
        print(f"  FAILED: {name} ({detail})")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
