#!/usr/bin/env bash
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_DIR" || exit 1
[ ! -x "$PROJECT_DIR/venv/bin/python" ] && python3 -m venv "$PROJECT_DIR/venv" && "$PROJECT_DIR/venv/bin/pip" install -r "$PROJECT_DIR/requirements.txt"
PYTHON_BIN="$PROJECT_DIR/venv/bin/python"
mkdir -p "$PROJECT_DIR/data"
[ ! -f "$PROJECT_DIR/data/llppd.db" ] && "$PYTHON_BIN" "$PROJECT_DIR/scripts/init_db.py"

PROBE=$("$PYTHON_BIN" "$PROJECT_DIR/scripts/port_helper.py" 2>/dev/null || echo "START:4181")
STATE="${PROBE%%:*}"
PORT="${PROBE##*:}"
URL="http://127.0.0.1:${PORT}"

if [ "$STATE" != "RUNNING" ]; then
    PORT="$PORT" nohup "$PYTHON_BIN" "$PROJECT_DIR/main.py" > "$PROJECT_DIR/data/server.log" 2>&1 &
    for _ in {1..25}; do
        sleep 0.3
        curl -s "$URL/api/ecosystem" >/dev/null 2>&1 && break
    done
fi

if command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$URL" >/dev/null 2>&1 &
elif command -v open >/dev/null 2>&1; then
    open "$URL" >/dev/null 2>&1 &
fi
