#!/usr/bin/env python3
"""
Download personal Strava activities via the Strava v3 API and build a glowing
overlap-density heatmap GeoJSON custom layer for 3D Terrain Viewer.

Environment variables:
  STRAVA_CLIENT_ID      (also accepts STRAVA_CLINET_ID)
  STRAVA_CLIENT_SECRET
  STRAVA_REFRESH_TOKEN  (optional; otherwise cached in .cache/strava-tokens.json)

Usage:
  python3 scripts/strava_heatmap.py
  python3 scripts/strava_heatmap.py --sport BackcountrySki,Hike --output ski-heatmap.geojson
  python3 scripts/strava_heatmap.py --after 2024-01-01 --cell-size 25

In Strava API settings (https://www.strava.com/settings/api), set:
  Authorization Callback Domain: localhost
"""

from __future__ import annotations

import argparse
import datetime as dt
import http.server
import json
import math
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from collections import defaultdict
from pathlib import Path
from typing import Any

CACHE_DIR = Path(".cache")
TOKEN_CACHE = CACHE_DIR / "strava-tokens.json"
ACTIVITY_CACHE = CACHE_DIR / "strava-activities.json"
STRAVA_AUTH_URL = "https://www.strava.com/oauth/authorize"
STRAVA_TOKEN_URL = "https://www.strava.com/oauth/token"
STRAVA_API = "https://www.strava.com/api/v3"

RAD = math.pi / 180.0
M_PER_DEG = 111320.0


def decode_polyline(encoded: str) -> list[tuple[float, float]]:
    """Decode a Google/Strava encoded polyline into [(lng, lat), ...]."""
    coords: list[tuple[float, float]] = []
    index = 0
    lat = 0
    lng = 0
    length = len(encoded)
    while index < length:
        for is_lng in (False, True):
            shift = 0
            result = 0
            while index < length:
                b = ord(encoded[index]) - 63
                index += 1
                result |= (b & 0x1F) << shift
                shift += 5
                if b < 0x20:
                    break
            delta = ~(result >> 1) if (result & 1) else (result >> 1)
            if is_lng:
                lng += delta
            else:
                lat += delta
        coords.append((round(lng * 1e-5, 5), round(lat * 1e-5, 5)))
    return coords


def post_json(url: str, data: dict[str, Any]) -> dict[str, Any]:
    body = urllib.parse.urlencode(data).encode("utf-8")
    req = urllib.request.Request(url, data=body, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {exc.code} from {url}: {detail}") from exc


def get_json(url: str, access_token: str) -> tuple[Any, dict[str, str]]:
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {access_token}"})
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            headers = {k.lower(): v for k, v in resp.headers.items()}
            return json.loads(resp.read().decode("utf-8")), headers
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {exc.code} from {url}: {detail}") from exc


def oauth_via_browser(client_id: str, client_secret: str, port: int) -> dict[str, Any]:
    redirect_uri = f"http://localhost:{port}/callback"
    params = urllib.parse.urlencode(
        {
            "client_id": client_id,
            "response_type": "code",
            "redirect_uri": redirect_uri,
            "approval_prompt": "auto",
            "scope": "read,activity:read_all",
        }
    )
    auth_url = f"{STRAVA_AUTH_URL}?{params}"
    code_holder: dict[str, str | None] = {"code": None, "error": None}

    class CallbackHandler(http.server.BaseHTTPRequestHandler):
        def do_GET(self) -> None:  # noqa: N802
            parsed = urllib.parse.urlparse(self.path)
            if parsed.path != "/callback":
                self.send_response(404)
                self.end_headers()
                return
            qs = urllib.parse.parse_qs(parsed.query)
            code_holder["code"] = (qs.get("code") or [None])[0]
            code_holder["error"] = (qs.get("error") or [None])[0]
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            msg = (
                "<h2>Strava authorization complete!</h2><p>You can close this tab and return to the terminal.</p>"
                if code_holder["code"]
                else f"<h2>Authorization failed</h2><p>{code_holder['error']}</p>"
            )
            self.wfile.write(msg.encode("utf-8"))

        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

    server = http.server.HTTPServer(("127.0.0.1", port), CallbackHandler)
    print(f"\nOpening Strava authorization in your browser (callback: {redirect_uri})...")
    print(f"If it does not open automatically, visit:\n  {auth_url}\n")
    try:
        webbrowser.open(auth_url)
    except Exception:
        pass

    while code_holder["code"] is None and code_holder["error"] is None:
        server.handle_request()
    server.server_close()

    if code_holder["error"] or not code_holder["code"]:
        raise RuntimeError(f"Strava OAuth cancelled or failed: {code_holder['error']}")

    return post_json(
        STRAVA_TOKEN_URL,
        {
            "client_id": client_id,
            "client_secret": client_secret,
            "code": code_holder["code"],
            "grant_type": "authorization_code",
        },
    )


def save_tokens(tokens: dict[str, Any]) -> None:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    TOKEN_CACHE.write_text(json.dumps(tokens, indent=2), encoding="utf-8")
    try:
        os.chmod(TOKEN_CACHE, 0o600)
    except OSError:
        pass


def get_access_token(client_id: str, client_secret: str, port: int) -> str:
    tokens: dict[str, Any] = {}
    if TOKEN_CACHE.exists():
        try:
            tokens = json.loads(TOKEN_CACHE.read_text(encoding="utf-8"))
        except Exception:
            tokens = {}

    if not tokens.get("refresh_token") and os.environ.get("STRAVA_REFRESH_TOKEN"):
        tokens["refresh_token"] = os.environ["STRAVA_REFRESH_TOKEN"]

    now = int(time.time())
    if tokens.get("access_token") and int(tokens.get("expires_at", 0)) > now + 120:
        return str(tokens["access_token"])

    if tokens.get("refresh_token"):
        print("Refreshing Strava access token...")
        tokens = post_json(
            STRAVA_TOKEN_URL,
            {
                "client_id": client_id,
                "client_secret": client_secret,
                "grant_type": "refresh_token",
                "refresh_token": tokens["refresh_token"],
            },
        )
        save_tokens(tokens)
        return str(tokens["access_token"])

    tokens = oauth_via_browser(client_id, client_secret, port)
    save_tokens(tokens)
    return str(tokens["access_token"])


def load_cached_activities() -> dict[int, dict[str, Any]]:
    if not ACTIVITY_CACHE.exists():
        return {}
    try:
        raw = json.loads(ACTIVITY_CACHE.read_text(encoding="utf-8"))
        return {int(a["id"]): a for a in raw if isinstance(a, dict) and "id" in a}
    except Exception:
        return {}


def save_cached_activities(activities: dict[int, dict[str, Any]]) -> None:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    ACTIVITY_CACHE.write_text(json.dumps(list(activities.values())), encoding="utf-8")


def sync_activities(access_token: str, full_refresh: bool = False) -> list[dict[str, Any]]:
    cached = {} if full_refresh else load_cached_activities()
    after_ts = 0
    if cached:
        latest = max(
            (
                int(dt.datetime.fromisoformat(str(a["start_date"]).replace("Z", "+00:00")).timestamp())
                for a in cached.values()
                if a.get("start_date")
            ),
            default=0,
        )
        # Overlap by 1 day to catch recently edited activities.
        after_ts = max(0, latest - 86400)

    page = 1
    fetched = 0
    while True:
        qs = {"per_page": 200, "page": page}
        if after_ts:
            qs["after"] = after_ts
        url = f"{STRAVA_API}/athlete/activities?{urllib.parse.urlencode(qs)}"
        batch, headers = get_json(url, access_token)
        if not batch:
            break
        for act in batch:
            cached[int(act["id"])] = {
                "id": int(act["id"]),
                "name": act.get("name", ""),
                "sport_type": act.get("sport_type") or act.get("type") or "",
                "start_date": act.get("start_date", ""),
                "distance": act.get("distance", 0),
                "total_elevation_gain": act.get("total_elevation_gain", 0),
                "summary_polyline": (act.get("map") or {}).get("summary_polyline") or "",
            }
        fetched += len(batch)
        usage = headers.get("x-ratelimit-usage", "")
        print(f"  Page {page}: +{len(batch)} activities (total cached: {len(cached)}){f' [rate: {usage}]' if usage else ''}")
        if len(batch) < 200:
            break
        page += 1

    if fetched:
        save_cached_activities(cached)
    return list(cached.values())


def resample_segment(a: tuple[float, float], b: tuple[float, float], max_step_m: float) -> list[tuple[float, float]]:
    cos_lat = math.cos(((a[1] + b[1]) * 0.5) * RAD)
    dist = math.hypot((b[0] - a[0]) * M_PER_DEG * cos_lat, (b[1] - a[1]) * M_PER_DEG)
    if dist <= max_step_m:
        return [a, b]
    steps = max(2, int(math.ceil(dist / max_step_m)))
    return [
        (
            round(a[0] + (b[0] - a[0]) * k / steps, 5),
            round(a[1] + (b[1] - a[1]) * k / steps, 5),
        )
        for k in range(steps + 1)
    ]


def build_heatmap_geojson(
    tracks: list[dict[str, Any]],
    cell_size_m: float = 25.0,
    layer_name: str = "Strava Heatmap",
) -> dict[str, Any]:
    """Compute spatial overlap density across tracks and emit a heatmap GeoJSON FeatureCollection."""
    d_lat = cell_size_m / M_PER_DEG
    cell_activities: dict[tuple[int, int], set[int]] = defaultdict(set)
    decoded_tracks: list[tuple[dict[str, Any], list[tuple[float, float]]]] = []

    for track in tracks:
        pts: list[tuple[float, float]] = track.get("coords") or []
        if not pts and track.get("summary_polyline"):
            pts = decode_polyline(track["summary_polyline"])
        if len(pts) < 2:
            continue
        decoded_tracks.append((track, pts))
        act_id = int(track["id"])
        for i in range(len(pts) - 1):
            for lng, lat in resample_segment(pts[i], pts[i + 1], cell_size_m * 0.75):
                cos_lat = max(0.1, math.cos(lat * RAD))
                d_lng = d_lat / cos_lat
                cx = int(math.floor(lng / d_lng))
                cy = int(math.floor(lat / d_lat))
                cell_activities[(cx, cy)].add(act_id)

    if not decoded_tracks:
        return {"type": "FeatureCollection", "name": layer_name, "style": "heatmap", "features": []}

    raw_counts = {cell: len(ids) for cell, ids in cell_activities.items()}

    # Smooth 3x3 neighborhood so parallel GPS tracks ~15-25 m apart reinforce each other.
    smoothed: dict[tuple[int, int], float] = {}
    for (cx, cy), center_count in raw_counts.items():
        val = float(center_count)
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                if dx == 0 and dy == 0:
                    continue
                nb = raw_counts.get((cx + dx, cy + dy))
                if nb:
                    weight = 0.45 if (dx == 0 or dy == 0) else 0.2
                    val += nb * weight
        smoothed[(cx, cy)] = val

    # Use 98th percentile for normalization so a single doorstep doesn't crush the rest of the map.
    all_vals = sorted(smoothed.values())
    p98 = all_vals[min(len(all_vals) - 1, int(len(all_vals) * 0.98))]
    max_log = math.log1p(max(1.0, p98 - 1.0))

    features: list[dict[str, Any]] = []
    for track, pts in decoded_tracks:
        # Group consecutive segments sharing the same quantized heat bucket.
        run_coords: list[list[float]] = [[pts[0][0], pts[0][1]]]
        run_bucket: float | None = None
        run_count = 1

        def flush() -> None:
            if len(run_coords) < 2 or run_bucket is None:
                return
            features.append(
                {
                    "type": "Feature",
                    "properties": {
                        "name": track.get("name") or "Activity",
                        "activity": track.get("sport_type") or "",
                        "date": str(track.get("start_date") or "")[:10],
                        "count": run_count,
                        "heat": run_bucket,
                    },
                    "geometry": {"type": "LineString", "coordinates": list(run_coords)},
                }
            )

        for i in range(len(pts) - 1):
            a, b = pts[i], pts[i + 1]
            mid_lng = (a[0] + b[0]) * 0.5
            mid_lat = (a[1] + b[1]) * 0.5
            cos_lat = max(0.1, math.cos(mid_lat * RAD))
            cx = int(math.floor(mid_lng / (d_lat / cos_lat)))
            cy = int(math.floor(mid_lat / d_lat))
            density = smoothed.get((cx, cy), 1.0)
            count = raw_counts.get((cx, cy), 1)
            heat = 0.0 if max_log <= 0 else min(1.0, math.log1p(max(0.0, density - 1.0)) / max_log)
            bucket = round(heat * 10) / 10.0

            if run_bucket is None:
                run_bucket = bucket
                run_count = count
                run_coords.append([b[0], b[1]])
            elif bucket == run_bucket:
                run_count = max(run_count, count)
                run_coords.append([b[0], b[1]])
            else:
                flush()
                run_coords = [[a[0], a[1]], [b[0], b[1]]]
                run_bucket = bucket
                run_count = count
        flush()

    # Draw hotter segments on top of cooler ones.
    features.sort(key=lambda f: f["properties"]["heat"])
    return {
        "type": "FeatureCollection",
        "name": layer_name,
        "style": "heatmap",
        "features": features,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Download Strava activities via API and generate a heatmap GeoJSON custom layer.")
    parser.add_argument("--output", "-o", default="strava-heatmap.geojson", help="Output GeoJSON path (default: strava-heatmap.geojson)")
    parser.add_argument("--name", default="Strava Heatmap", help="Layer display name")
    parser.add_argument("--sport", default="", help="Comma-separated sport types to include (e.g. BackcountrySki,Hike,TrailRun)")
    parser.add_argument("--after", default="", help="Only include activities on/after YYYY-MM-DD")
    parser.add_argument("--before", default="", help="Only include activities on/before YYYY-MM-DD")
    parser.add_argument("--cell-size", type=float, default=25.0, help="Spatial overlap grid size in metres (default: 25)")
    parser.add_argument("--port", type=int, default=8765, help="Localhost port for OAuth callback (default: 8765)")
    parser.add_argument("--full-refresh", action="store_true", help="Re-download all activities instead of incremental sync")
    args = parser.parse_args()

    client_id = os.environ.get("STRAVA_CLIENT_ID") or os.environ.get("STRAVA_CLINET_ID")
    client_secret = os.environ.get("STRAVA_CLIENT_SECRET")
    if not client_id or not client_secret:
        print("Error: set STRAVA_CLIENT_ID and STRAVA_CLIENT_SECRET environment variables.", file=sys.stderr)
        return 1

    access_token = get_access_token(client_id, client_secret, args.port)
    print("Syncing Strava activities...")
    activities = sync_activities(access_token, full_refresh=args.full_refresh)

    sports = {s.strip().lower() for s in args.sport.split(",") if s.strip()} if args.sport else None
    filtered = []
    for act in activities:
        if not act.get("summary_polyline"):
            continue
        if sports and str(act.get("sport_type", "")).lower() not in sports:
            continue
        day = str(act.get("start_date", ""))[:10]
        if args.after and day < args.after:
            continue
        if args.before and day > args.before:
            continue
        filtered.append(act)

    print(f"Building heatmap from {len(filtered)} activities (cell size: {args.cell_size:.0f} m)...")
    geojson = build_heatmap_geojson(filtered, cell_size_m=args.cell_size, layer_name=args.name)
    out = Path(args.output)
    out.write_text(json.dumps(geojson, separators=(",", ":")), encoding="utf-8")
    size_mb = out.stat().st_size / (1024 * 1024)
    print(f"Wrote {out} ({len(geojson['features'])} heatmap segments, {size_mb:.2f} MB).")
    print("Drag and drop this file onto 3D Terrain Viewer (or use Custom layers -> + Import layer).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
