import json, os, socket, sqlite3, urllib.request
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DB_PATH = BASE_DIR / "data" / "llppd.db"
ECOSYSTEM_DIR = Path(os.environ.get("SPORTS_ECOSYSTEM_DIR", Path.home() / ".sports_ecosystem"))
SELF_ID = "league-ledger-b"
DEFAULT_PORT = 4181

def is_port_free(port: int) -> bool:
    for host in ("127.0.0.1", "0.0.0.0"):
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
                s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                s.bind((host, port))
        except OSError:
            return False
    return True

def is_self_running(port: int) -> bool:
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/ecosystem", timeout=0.4) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            return any(a.get("id") == SELF_ID and a.get("is_self") for a in data.get("apps", []))
    except Exception:
        return False

def get_reserved_ecosystem_ports() -> set:
    reserved = set()
    if not ECOSYSTEM_DIR.exists():
        return reserved
    for f in ECOSYSTEM_DIR.glob("*.json"):
        try:
            data = json.loads(f.read_text(encoding="utf-8"))
            if data.get("id") == SELF_ID:
                continue
            for k in ("port", "public_port"):
                v = int(data.get(k, 0))
                if 4000 <= v <= 4999:
                    reserved.add(v)
        except Exception:
            continue
    return reserved

def read_saved_port():
    if not DB_PATH.exists():
        return None
    try:
        conn = sqlite3.connect(DB_PATH, timeout=10.0)
        row = conn.execute("SELECT value FROM app_settings WHERE key = 'app_port'").fetchone()
        conn.close()
        if row and str(row[0]).isdigit() and 4000 <= int(row[0]) <= 4999:
            return int(row[0])
    except Exception:
        pass
    return None

def save_locked_port(port: int):
    try:
        DB_PATH.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(DB_PATH, timeout=10.0)
        conn.execute("CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT)")
        conn.execute(
            "INSERT INTO app_settings (key, value) VALUES ('app_port', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (str(port),)
        )
        conn.commit()
        conn.close()
    except Exception:
        pass

def hunt_open_port(preferred: int = DEFAULT_PORT) -> int:
    reserved = get_reserved_ecosystem_ports()
    candidates = list(range(preferred, 5000)) + list(range(4000, preferred))
    for p in candidates:
        if p not in reserved and is_port_free(p):
            return p
    for p in candidates:
        if is_port_free(p):
            return p
    return preferred

def resolve_launch_state():
    env_port = os.environ.get("PORT", "").strip()
    if env_port.isdigit() and 4000 <= int(env_port) <= 4999:
        p = int(env_port)
        return ("RUNNING" if is_self_running(p) else "START"), p
    saved = read_saved_port()
    if saved is not None:
        if is_self_running(saved):
            return "RUNNING", saved
        if is_port_free(saved):
            return "START", saved
        return "START", hunt_open_port(saved + 1 if saved < 4999 else 4000)
    chosen = hunt_open_port(DEFAULT_PORT)
    save_locked_port(chosen)
    return "START", chosen

if __name__ == "__main__":
    state, port = resolve_launch_state()
    print(f"{state}:{port}")
