"""National corridor geometry used for map positions and route rendering.

Coordinates are approximate waypoints along real highway segments, in
(lat, lon) order. The same module powers the demo feed, the simulator and the
``/api/routes`` endpoint so the browser never needs its own copy.
"""

from __future__ import annotations

import math
from typing import Iterable, Sequence

Point = tuple[float, float]


def _corridor(cid: str, name: str, label: str, points: Iterable[Point]) -> dict:
    return {"id": cid, "name": name, "label": label, "waypoints": [list(p) for p in points]}


CORRIDORS: list[dict] = [
    _corridor(
        "nh48",
        "NH-48 Mumbai–Pune",
        "NH-48 · Mumbai–Pune",
        [
            (19.0760, 72.8777),  # Mumbai
            (18.9894, 73.1175),  # Navi Mumbai / Panvel
            (18.7856, 73.3433),  # Khopoli
            (18.7546, 73.4062),  # Lonavala
            (18.6298, 73.7997),  # Pimpri-Chinchwad
            (18.5204, 73.8567),  # Pune
        ],
    ),
    _corridor(
        "nh19",
        "NH-19 Dhanbad–Kolkata",
        "NH-19 · Dhanbad–Kolkata",
        [
            (23.7957, 86.4304),  # Dhanbad
            (23.6839, 86.9750),  # Asansol
            (23.5204, 87.3119),  # Durgapur
            (23.2324, 87.8615),  # Bardhaman
            (22.5726, 88.3639),  # Kolkata
        ],
    ),
    _corridor(
        "nh44",
        "NH-44 Delhi–Jaipur",
        "NH-44 · Delhi–Jaipur",
        [
            (28.6139, 77.2090),  # Delhi
            (28.4595, 77.0266),  # Gurugram
            (28.1990, 76.6183),  # Rewari
            (27.8884, 76.2829),  # Behror
            (27.7014, 76.1996),  # Kotputli
            (26.9124, 75.7873),  # Jaipur
        ],
    ),
    _corridor(
        "orr",
        "Bengaluru ORR",
        "Bengaluru ORR",
        [
            (12.8698, 77.5895),
            (12.9370, 77.6146),
            (12.9891, 77.6797),
            (12.9304, 77.7489),
            (12.8500, 77.7294),
            (12.8218, 77.6603),
            (12.8698, 77.5895),
        ],
    ),
    _corridor(
        "nh16",
        "NH-16 Chennai–Nellore",
        "NH-16 · Chennai–Nellore",
        [
            (13.0827, 80.2707),  # Chennai
            (13.4073, 80.1094),  # Gummidipoondi
            (13.7000, 80.0167),  # Sullurupeta
            (14.4426, 79.9864),  # Nellore
        ],
    ),
]


def _haversine_km(a: Point, b: Point) -> float:
    lat1, lon1 = math.radians(a[0]), math.radians(a[1])
    lat2, lon2 = math.radians(b[0]), math.radians(b[1])
    dlat, dlon = lat2 - lat1, lon2 - lon1
    h = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 6371.0 * 2 * math.asin(min(1.0, math.sqrt(h)))


def _bearing_deg(a: Point, b: Point) -> float:
    lat1, lat2 = math.radians(a[0]), math.radians(b[0])
    dlon = math.radians(b[1] - a[1])
    y = math.sin(dlon) * math.cos(lat2)
    x = math.cos(lat1) * math.sin(lat2) - math.sin(lat1) * math.cos(lat2) * math.cos(dlon)
    return (math.degrees(math.atan2(y, x)) + 360.0) % 360.0


def corridor_total_km(waypoints: Sequence[Point]) -> float:
    return sum(_haversine_km(waypoints[i], waypoints[i + 1]) for i in range(len(waypoints) - 1))


_LENGTHS: dict[str, float] = {c["id"]: corridor_total_km(c["waypoints"]) for c in CORRIDORS}


def corridor_by_id(cid: str) -> dict:
    for corridor in CORRIDORS:
        if corridor["id"] == cid:
            return corridor
    return CORRIDORS[0]


def corridor_length_km(cid: str) -> float:
    return _LENGTHS.get(cid, 1.0)


def point_at(cid: str, progress: float) -> tuple[float, float, float]:
    """Return (lat, lon, heading_deg) at ``progress`` in 0..1 along a corridor."""
    waypoints = [(float(p[0]), float(p[1])) for p in corridor_by_id(cid)["waypoints"]]
    if len(waypoints) < 2:
        lat, lon = waypoints[0]
        return lat, lon, 0.0

    total = _LENGTHS.get(cid, 1.0)
    target = max(0.0, min(1.0, progress)) * total
    travelled = 0.0
    for i in range(len(waypoints) - 1):
        a, b = waypoints[i], waypoints[i + 1]
        segment = _haversine_km(a, b)
        if travelled + segment >= target and segment > 0:
            t = (target - travelled) / segment
            lat = a[0] + (b[0] - a[0]) * t
            lon = a[1] + (b[1] - a[1]) * t
            return round(lat, 5), round(lon, 5), round(_bearing_deg(a, b), 1)
        travelled += segment

    lat, lon = waypoints[-1]
    return lat, lon, round(_bearing_deg(waypoints[-2], waypoints[-1]), 1)


def public_routes() -> list[dict]:
    """Route payload for the browser: waypoints only, no helper metadata."""
    return [
        {
            "id": c["id"],
            "name": c["name"],
            "label": c["label"],
            "waypoints": c["waypoints"],
        }
        for c in CORRIDORS
    ]
