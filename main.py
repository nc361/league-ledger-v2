import json
import os
import secrets
import sqlite3
from pathlib import Path
from fastapi import FastAPI, Request, HTTPException
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from pydantic import BaseModel

DB_PATH = Path(__file__).resolve().parent / "data" / "llppd.db"

ECOSYSTEM_DIR = Path(os.environ.get("SPORTS_ECOSYSTEM_DIR", Path.home() / ".sports_ecosystem"))
TOKEN_FILE = ECOSYSTEM_DIR / "ecosystem_token"

def get_or_create_ecosystem_token() -> str:
    env_tok = os.environ.get("ECOSYSTEM_TOKEN", "").strip()
    if env_tok:
        return env_tok
    ECOSYSTEM_DIR.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(ECOSYSTEM_DIR, 0o700)
    except Exception:
        pass
    if TOKEN_FILE.exists():
        tok = TOKEN_FILE.read_text().strip()
        if tok:
            return tok
    tok = secrets.token_hex(32)
    TOKEN_FILE.write_text(tok + "\n")
    try:
        os.chmod(TOKEN_FILE, 0o600)
    except Exception:
        pass
    return tok

ECOSYSTEM_TOKEN = get_or_create_ecosystem_token()

app = FastAPI(title="League Ledger")

@app.middleware("http")
async def ecosystem_token_middleware(request: Request, call_next):
    path = request.url.path
    q_token = request.query_params.get("token", "")
    if q_token and secrets.compare_digest(q_token, ECOSYSTEM_TOKEN):
        clean_url = str(request.url.remove_query_params("token"))
        resp = RedirectResponse(url=clean_url, status_code=302)
        resp.set_cookie(
            key="ll_eco_token",
            value=ECOSYSTEM_TOKEN,
            httponly=True,
            samesite="lax",
            max_age=31536000,
        )
        return resp
    if path.startswith("/api/"):
        hdr_tok = request.headers.get("X-Ecosystem-Token", "")
        ck_tok = request.cookies.get("ll_eco_token", "")
        valid_hdr = bool(hdr_tok) and secrets.compare_digest(hdr_tok, ECOSYSTEM_TOKEN)
        valid_ck = bool(ck_tok) and secrets.compare_digest(ck_tok, ECOSYSTEM_TOKEN)
        if not (valid_hdr or valid_ck):
            return JSONResponse(status_code=401, content={"detail": "Invalid or missing X-Ecosystem-Token"})
    return await call_next(request)

app.mount("/static", StaticFiles(directory="static"), name="static")
templates = Jinja2Templates(directory="templates")

VALID_SPORTS = {
    "nhl": "NHL",
    "mlb": "MLB",
    "mls": "MLS",
    "favorites": "Favorites"
}

def get_db():
    conn = sqlite3.connect(DB_PATH, timeout=15.0)
    conn.row_factory = sqlite3.Row
    return conn

class NotePayload(BaseModel):
    note_text: str

class OverridePayload(BaseModel):
    field_name: str
    field_value: str

@app.get("/", response_class=HTMLResponse)
async def home(request: Request):
    return templates.TemplateResponse(
        request=request,
        name="index.html",
        context={"ecosystem_token": ECOSYSTEM_TOKEN},
    )

@app.get("/sport/{league}", response_class=HTMLResponse)
async def sport_hub(request: Request, league: str):
    key = league.lower()
    if key not in VALID_SPORTS:
        raise HTTPException(status_code=404, detail="League not found")
    return templates.TemplateResponse(
        request=request,
        name="sport.html",
        context={
            "league_key": key,
            "league_name": VALID_SPORTS[key],
            "ecosystem_token": ECOSYSTEM_TOKEN,
        },
    )

@app.get("/api/{league}/scores")
async def api_scores(league: str):
    key = league.lower()
    conn = get_db()
    teams = {}
    for r in conn.execute("SELECT * FROM teams WHERE sport = ?", (key,)).fetchall():
        d = dict(r)
        d["stats"] = json.loads(d["stats_json"]) if d.get("stats_json") else {}
        teams[d["team_code"]] = d

    games = [
        dict(r)
        for r in conn.execute(
            "SELECT * FROM games WHERE sport = ? ORDER BY game_date DESC", (key,)
        ).fetchall()
    ]
    conn.close()
    for g in games:
        g["home_info"] = teams.get(g["home_team"], {})
        g["away_info"] = teams.get(g["away_team"], {})
        g["meta"] = json.loads(g["box_score_json"]) if g.get("box_score_json") else {}
    return {"games": games}

@app.get("/api/{league}/standings")
async def api_standings(league: str):
    key = league.lower()
    conn = get_db()
    rows = []
    for r in conn.execute(
        """
        SELECT * FROM teams
        WHERE sport = ?
        ORDER BY conference ASC, playoff_seed ASC, win_pct DESC
        """,
        (key,)
    ).fetchall():
        d = dict(r)
        d["stats"] = json.loads(d["stats_json"]) if d.get("stats_json") else {}
        rows.append(d)
    conn.close()
    return {"teams": rows}

@app.get("/api/{league}/teams")
async def api_teams(league: str):
    key = league.lower()
    conn = get_db()
    teams = [
        dict(r)
        for r in conn.execute(
            "SELECT * FROM teams WHERE sport = ? ORDER BY city ASC, name ASC", (key,)
        ).fetchall()
    ]
    inj_counts = dict(
        conn.execute(
            """
            SELECT team_code, COUNT(*) FROM players
            WHERE sport = ? AND injury_status IS NOT NULL AND injury_status != ''
            GROUP BY team_code
            """,
            (key,)
        ).fetchall()
    )
    conn.close()
    for t in teams:
        t["stats"] = json.loads(t["stats_json"]) if t.get("stats_json") else {}
        t["injured_count"] = inj_counts.get(t["team_code"], 0)
    return {"teams": teams}

@app.get("/api/{league}/players")
async def api_players(league: str):
    key = league.lower()
    conn = get_db()
    players = [
        dict(r)
        for r in conn.execute(
            "SELECT * FROM players WHERE sport = ? ORDER BY full_name ASC", (key,)
        ).fetchall()
    ]
    notes = dict(
        conn.execute(
            "SELECT player_ext_id, note_text FROM player_notes WHERE sport = ?", (key,)
        ).fetchall()
    )
    overrides_rows = conn.execute(
        "SELECT player_ext_id, field_name, field_value FROM player_overrides WHERE sport = ?",
        (key,)
    ).fetchall()
    conn.close()

    overrides_map = {}
    for row in overrides_rows:
        overrides_map.setdefault(row["player_ext_id"], {})[row["field_name"]] = row["field_value"]

    for p in players:
        pid = p["player_ext_id"]
        p["bio"] = json.loads(p["bio_json"]) if p.get("bio_json") else {}
        p["stats"] = json.loads(p["stats_json"]) if p.get("stats_json") else {}
        p["note_text"] = notes.get(pid, "")
        p["has_note"] = bool(p["note_text"].strip())
        p["overrides"] = overrides_map.get(pid, {})

    return {"players": players}

@app.post("/api/{league}/players/{player_id}/note")
async def save_player_note(league: str, player_id: str, payload: NotePayload):
    key = league.lower()
    words = payload.note_text.strip().split()
    trimmed = " ".join(words[:120]) if len(words) > 120 else payload.note_text.strip()

    conn = get_db()
    conn.execute(
        """
        INSERT INTO player_notes (sport, player_ext_id, note_text, updated_at)
        VALUES (?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(sport, player_ext_id) DO UPDATE SET
            note_text = excluded.note_text,
            updated_at = CURRENT_TIMESTAMP
        """,
        (key, player_id, trimmed)
    )
    conn.commit()
    conn.close()
    return {"ok": True, "note_text": trimmed, "word_count": len(trimmed.split()) if trimmed else 0}

@app.post("/api/{league}/players/{player_id}/override")
async def save_player_override(league: str, player_id: str, payload: OverridePayload):
    key = league.lower()
    conn = get_db()
    if not payload.field_value.strip():
        conn.execute(
            "DELETE FROM player_overrides WHERE sport = ? AND player_ext_id = ? AND field_name = ?",
            (key, player_id, payload.field_name)
        )
    else:
        conn.execute(
            """
            INSERT INTO player_overrides (sport, player_ext_id, field_name, field_value, updated_at)
            VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(sport, player_ext_id, field_name) DO UPDATE SET
                field_value = excluded.field_value,
                updated_at = CURRENT_TIMESTAMP
            """,
            (key, player_id, payload.field_name, payload.field_value.strip())
        )
    conn.commit()
    conn.close()
    return {"ok": True}


# ==========================================
# STAGE 5: FAVORITES & SETTINGS BACKEND
# ==========================================
from typing import Dict, Literal

DEFAULT_SETTINGS = {
    "outer_bg": "#121417",
    "box_bg": "#1e2229",
    "text_color": "#f3f4f6",
    "units": "imperial",               # "imperial" or "metric"
    "timezone": "America/Chicago",
    "favorites_enabled": "1",          # "1" or "0"
    "favorites_mode": "combined",      # "combined" (max 100) or "per_league" (max 25 each)
    "app_port": "4181",
}

def init_stage5_tables():
    conn = get_db()
    conn.execute("""
        CREATE TABLE IF NOT EXISTS app_settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        )
    """)
    for k, v in DEFAULT_SETTINGS.items():
        conn.execute(
            "INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)",
            (k, v),
        )
    conn.execute("""
        CREATE TABLE IF NOT EXISTS favorites (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            sport TEXT NOT NULL CHECK (sport IN ('nba', 'nfl', 'wnba')),
            entity_type TEXT NOT NULL CHECK (entity_type IN ('player', 'team')),
            entity_id TEXT NOT NULL,
            display_name TEXT NOT NULL,
            subtitle TEXT DEFAULT '',
            sort_order INTEGER DEFAULT 0,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(sport, entity_type, entity_id)
        )
    """)
    conn.commit()
    conn.close()

init_stage5_tables()

class SettingsUpdate(BaseModel):
    settings: Dict[str, str]

class FavoriteToggle(BaseModel):
    sport: Literal["nba", "nfl", "wnba"]
    entity_type: Literal["player", "team"]
    entity_id: str
    display_name: str
    subtitle: str = ""

@app.get("/api/settings")
async def read_settings():
    conn = get_db()
    rows = conn.execute("SELECT key, value FROM app_settings").fetchall()
    conn.close()
    return {row["key"]: row["value"] for row in rows}

@app.post("/api/settings")
async def update_settings(payload: SettingsUpdate):
    conn = get_db()
    if payload.settings.get("favorites_mode") == "per_league":
        over_cap = conn.execute("""
            SELECT sport, COUNT(*) as cnt
            FROM favorites
            GROUP BY sport
            HAVING cnt > 25
        """).fetchall()
        if over_cap:
            conn.close()
            details = ", ".join(f"{r['sport'].upper()} ({r['cnt']}/25)" for r in over_cap)
            raise HTTPException(
                status_code=400,
                detail=f"Trim favorites before switching to per-league mode: {details}"
            )
    for key, value in payload.settings.items():
        conn.execute(
            """
            INSERT INTO app_settings (key, value) VALUES (?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value
            """,
            (key, str(value)),
        )
    conn.commit()
    rows = conn.execute("SELECT key, value FROM app_settings").fetchall()
    conn.close()
    write_ecosystem_beacon()
    return {row["key"]: row["value"] for row in rows}

@app.get("/api/favorites")
async def list_favorites():
    conn = get_db()
    rows = conn.execute("""
        SELECT id, sport, entity_type, entity_id, display_name, subtitle, created_at
        FROM favorites
        ORDER BY sort_order ASC, created_at DESC
    """).fetchall()
    conn.close()
    return [dict(r) for r in rows]

@app.post("/api/favorites/toggle")
async def toggle_favorite(item: FavoriteToggle):
    sport_key = item.sport.lower()
    conn = get_db()
    existing = conn.execute(
        """
        SELECT id FROM favorites
        WHERE sport = ? AND entity_type = ? AND entity_id = ?
        """,
        (sport_key, item.entity_type, item.entity_id),
    ).fetchone()

    if existing:
        conn.execute("DELETE FROM favorites WHERE id = ?", (existing["id"],))
        conn.commit()
        conn.close()
        return {"status": "removed", "entity_id": item.entity_id}

    mode_row = conn.execute(
        "SELECT value FROM app_settings WHERE key = 'favorites_mode'"
    ).fetchone()
    mode = mode_row["value"] if mode_row else "combined"

    if mode == "per_league":
        count = conn.execute(
            "SELECT COUNT(*) as cnt FROM favorites WHERE sport = ?",
            (sport_key,),
        ).fetchone()["cnt"]
        if count >= 25:
            conn.close()
            raise HTTPException(
                status_code=400,
                detail=f"{sport_key.upper()} favorites limit reached (25/25)."
            )
    else:
        count = conn.execute("SELECT COUNT(*) as cnt FROM favorites").fetchone()["cnt"]
        if count >= 100:
            conn.close()
            raise HTTPException(
                status_code=400,
                detail="Combined favorites limit reached (100/100)."
            )

    conn.execute(
        """
        INSERT INTO favorites (sport, entity_type, entity_id, display_name, subtitle)
        VALUES (?, ?, ?, ?, ?)
        """,
        (sport_key, item.entity_type, item.entity_id, item.display_name, item.subtitle),
    )
    conn.commit()
    conn.close()
    return {"status": "added", "entity_id": item.entity_id}


import asyncio
import subprocess
import threading
import time
from datetime import datetime, timezone

_SYNC_LOCK = threading.Lock()

def _get_last_sync_local_date():
    try:
        conn = get_db()
        row = conn.execute("SELECT value FROM app_settings WHERE key = 'last_sync_at'").fetchone()
        conn.close()
        if not row or not row["value"]:
            return None
        raw = row["value"].strip().replace("Z", "+00:00")
        dt = datetime.fromisoformat(raw)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone().date()
    except Exception:
        return None

def run_batch_sync_blocking(reason="manual"):
    script_path = Path(__file__).resolve().parent / "scripts" / "sync_all.sh"
    if not script_path.exists():
        return {"status": "error", "last_sync_at": None, "detail": "scripts/sync_all.sh not found"}
    if not _SYNC_LOCK.acquire(blocking=False):
        return {"status": "busy", "last_sync_at": None, "detail": "Sync already in progress"}
    try:
        print(f"[Sync] Starting {reason} sync at {datetime.now().astimezone().isoformat()}")
        proc = subprocess.run(["bash", str(script_path)], capture_output=True, text=True, timeout=180)
        conn = get_db()
        row = conn.execute("SELECT value FROM app_settings WHERE key = 'last_sync_at'").fetchone()
        conn.commit()
        conn.close()
        return {
            "status": "ok" if proc.returncode == 0 else "error",
            "last_sync_at": row["value"] if row else None
        }
    finally:
        _SYNC_LOCK.release()

@app.post("/api/sync")
async def trigger_batch_sync():
    res = await asyncio.to_thread(run_batch_sync_blocking, "manual")
    if res.get("detail") == "scripts/sync_all.sh not found":
        raise HTTPException(status_code=404, detail=res["detail"])
    return res

def _has_internet() -> bool:
    import urllib.request
    try:
        req = urllib.request.Request("http://gstatic.com", method="HEAD")
        with urllib.request.urlopen(req, timeout=3.0) as resp:
            return resp.status == 204
    except Exception:
        return False

async def _smart_auto_sync_watcher():
    await asyncio.sleep(8)
    target_hour = int(os.environ.get("AUTO_SYNC_HOUR", 6))
    last_wall = time.time()
    last_mono = time.monotonic()
    first_check = True
    while True:
        try:
            now_local = datetime.now().astimezone()
            today = now_local.date()
            last_sync_day = _get_last_sync_local_date()
            now_wall = time.time()
            now_mono = time.monotonic()
            woke_from_sleep = ((now_wall - last_wall) - (now_mono - last_mono)) > 120
            last_wall, last_mono = now_wall, now_mono
            in_docker = is_running_in_docker()
            should_sync = False
            reason = ""
            if last_sync_day != today:
                if not in_docker and first_check:
                    should_sync, reason = True, "desktop-startup"
                elif now_local.hour >= target_hour:
                    should_sync, reason = True, "laptop-wake" if woke_from_sleep else "daily-6am"
                elif not in_docker and woke_from_sleep:
                    should_sync, reason = True, "laptop-wake"
            if should_sync:
                online = await asyncio.to_thread(_has_internet)
                if online:
                    first_check = False
                    await asyncio.to_thread(run_batch_sync_blocking, reason)
                else:
                    print(f"[Sync] Waiting for internet connection before running {reason} sync...")
            else:
                first_check = False
        except Exception as exc:
            print("[Sync] Watcher error:", exc)
        await asyncio.sleep(60)

@app.on_event("startup")
async def _start_sync_watcher():
    asyncio.create_task(_smart_auto_sync_watcher())


import io
import socket
import qrcode
import qrcode.image.svg

def get_lan_ip() -> str:
    for env_key in ("HOST_IP", "LAN_IP"):
        override = os.environ.get(env_key, "").strip()
        if override:
            return override
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            return s.getsockname()[0]
    except Exception:
        return "127.0.0.1"

@app.get("/api/lan-qr")
async def get_lan_qr():
    ip = get_lan_ip()
    _, public_port = get_configured_ports()
    url = f"http://{ip}:{public_port}/?token={ECOSYSTEM_TOKEN}"
    qr = qrcode.QRCode(border=2, box_size=8)
    qr.add_data(url)
    qr.make(fit=True)
    img = qr.make_image(image_factory=qrcode.image.svg.SvgPathImage)
    buf = io.BytesIO()
    img.save(buf)
    return {"url": url, "ip": ip, "svg": buf.getvalue().decode("utf-8")}


import os
from datetime import datetime, timezone

ECOSYSTEM_DIR = Path(os.environ.get("SPORTS_ECOSYSTEM_DIR", Path.home() / ".sports_ecosystem"))
BEACON_FILE = ECOSYSTEM_DIR / "league-ledger-b.json"

def is_running_in_docker() -> bool:
    return os.environ.get("IN_DOCKER") == "1" or Path("/.dockerenv").exists()

def clamp_port(val, default=4181) -> int:
    try:
        n = int(val)
        return n if 4000 <= n <= 4999 else default
    except Exception:
        return default

def get_configured_ports() -> tuple[int, int]:
    conn = get_db()
    row = conn.execute("SELECT value FROM app_settings WHERE key = 'app_port'").fetchone()
    conn.close()
    db_port = clamp_port(row["value"] if row else 4181, 4181)
    internal_port = clamp_port(os.environ.get("PORT", db_port), db_port)
    public_port = clamp_port(os.environ.get("PUBLIC_PORT", internal_port), internal_port)
    return internal_port, public_port

def write_ecosystem_beacon():
    try:
        ECOSYSTEM_DIR.mkdir(parents=True, exist_ok=True)
        internal_port, public_port = get_configured_ports()
        ip = get_lan_ip()
        payload = {
            "id": "league-ledger-b",
            "name": "League Ledger Vol. 2 (NHL • MLB • MLS)",
            "sports": ["NHL", "MLB", "MLS"],
            "port": internal_port,
            "public_port": public_port,
            "lan_url": f"http://{ip}:{public_port}",
            "local_url": f"http://127.0.0.1:{public_port}",
            "in_docker": is_running_in_docker(),
            "updated_at": datetime.now(timezone.utc).isoformat()
        }
        BEACON_FILE.write_text(json.dumps(payload, indent=2))
    except Exception as exc:
        print("Beacon write skipped:", exc)

def _ping_local_port(port: int, timeout_sec: float = 0.05) -> bool:
    try:
        with socket.create_connection(("127.0.0.1", int(port)), timeout=timeout_sec):
            return True
    except Exception:
        return False

@app.get("/api/ecosystem")
async def list_ecosystem_apps():
    write_ecosystem_beacon()
    apps = []
    now_ts = time.time()
    if ECOSYSTEM_DIR.exists():
        for f in sorted(ECOSYSTEM_DIR.glob("*.json")):
            try:
                is_self = (f.name == BEACON_FILE.name)
                data = json.loads(f.read_text())
                data["is_self"] = is_self
                p = int(data.get("public_port") or data.get("port") or 0)
                online = True if is_self else (p > 0 and _ping_local_port(p, 0.05))
                if not online and (now_ts - f.stat().st_mtime) > 86400:
                    f.unlink(missing_ok=True)
                    continue
                data["online"] = online
                apps.append(data)
            except Exception:
                continue
    _, public_port = get_configured_ports()
    return {
        "apps": apps,
        "in_docker": is_running_in_docker(),
        "public_port": public_port
    }

@app.get("/api/net-status")
async def check_net_status():
    import urllib.request
    probe_url = "http://" + "gstatic.com" + "/generate_204"
    try:
        req = urllib.request.Request(probe_url, method="HEAD")
        with urllib.request.urlopen(req, timeout=2.5) as resp:
            if resp.status == 204:
                return {"online": True, "captive_portal": False}
            return {"online": False, "captive_portal": True}
    except Exception:
        return {"online": False, "captive_portal": False}

from fastapi.responses import Response

@app.get("/manifest.webmanifest")
async def pwa_manifest():
    _, public_port = get_configured_ports()
    return {
        "name": "League Ledger",
        "short_name": "LeagueLedger",
        "start_url": "/",
        "display": "standalone",
        "background_color": "#1e2229",
        "theme_color": "#1e2229",
        "description": f"Local NHL, MLB & MLS Fantasy & Pickem Ledger (Port {public_port})",
        "icons": [
            {"src": "/static/icon-192.png", "sizes": "192x192", "type": "image/png"},
            {"src": "/static/icon-512.png", "sizes": "512x512", "type": "image/png"}
        ]
    }

@app.get("/sw.js")
async def service_worker():
    js = "self.addEventListener('install', () => self.skipWaiting()); self.addEventListener('activate', e => e.waitUntil(self.clients.claim())); self.addEventListener('fetch', () => {});"
    return Response(content=js, media_type="application/javascript")

write_ecosystem_beacon()

import atexit

def _clean_shutdown_checkpoint():
    try:
        if DB_PATH.exists():
            conn = sqlite3.connect(DB_PATH, timeout=5.0)
            conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
            conn.close()
    except Exception:
        pass

atexit.register(_clean_shutdown_checkpoint)

@app.on_event("shutdown")
async def _on_fastapi_shutdown():
    _clean_shutdown_checkpoint()

if __name__ == "__main__":
    import uvicorn
    from scripts.port_helper import resolve_launch_state
    _, port = resolve_launch_state()
    os.environ["PORT"] = str(port)
    write_ecosystem_beacon()
    uvicorn.run("main:app", host="0.0.0.0", port=port, reload=False)
