#!/usr/bin/env bash
cd "$(dirname "$0")" || exit 1
if [ ! -d "venv" ]; then
    python3 -m venv venv
    ./venv/bin/pip install -r requirements.txt
fi
APP_DIR="$(cd "$(dirname "$0")" && pwd)"
if [ -d "$HOME/Desktop" ] && [ ! -e "$HOME/Desktop/League Ledger Vol. 2.command" ]; then
    ln -s "$APP_DIR/launch.command" "$HOME/Desktop/League Ledger Vol. 2.command"
fi
./scripts/launch_app.sh
