# League Ledger Vol. 2 (v1.0.0)

A self-hosted, local-first multi-sport (**NHL, MLB, and MLS**) fantasy and pick'em database dashboard built with Python, FastAPI, SQLite, and vanilla HTML/CSS/JavaScript.

## Download (v1.0.0)
- **[Download League Ledger Vol. 2 v1.0.0 (.zip)](https://github.com/nc361/league-ledger-v2/archive/refs/tags/v1.0.0.zip)** — Ready-to-run bundle for Windows, macOS, and Linux (extract and double-click `launch.bat` or `launch.command`, or run `./scripts/launch_app.sh`).
- **[Browse All Releases](https://github.com/nc361/league-ledger-v2/releases)**

## Screenshots

| Main Launcher | Teams & Playoff Odds |
| :---: | :---: |
| ![Main Launcher](docs/screenshots/launcher.png) | ![Teams View](docs/screenshots/teams.png) |

| Player YTD Stats & Notes | Settings & Ecosystem |
| :---: | :---: |
| ![Player Profiles](docs/screenshots/players.png) | ![Settings Modal](docs/screenshots/settings.png) |

## Features
- **Multi-League Hub:** Scores, standings, playoff odds badges, team overviews, and searchable player rosters across NHL, MLB, and MLS (including W-L-OTL & PTS for NHL, W-D-L & PTS for MLS, and RS/RA/DIFF splits for MLB).
- **Year-to-Date (YTD) Stats & Scouting Notes:** Season YTD stat lines on player profiles, custom role tags, and 120-word personal scouting notes.
- **Sport-Specific Standings & Outdoor Weather Context:** Tailored conference tables, team YTD stat pills, and outdoor vs. indoor venue weather tracking for MLB and MLS.
- **Favorites & Custom Themes:** Combined (up to 100) or per-league (up to 25) favorites with live dual-surface WCAG contrast protection.
- **Local Wi-Fi Security (`X-Ecosystem-Token`):** Auto-generated shared secret stored in `~/.sports_ecosystem/ecosystem_token` protects API endpoints and QR mobile pairing on open or untrusted Wi-Fi networks.
- **Dual-Mode Deployment & Ecosystem Discovery:** Single-click desktop launchers (`launch.command` on macOS, `launch.bat` on Windows, `scripts/launch_app.sh` on Linux), optional Docker/Compose support, LAN QR / PWA mobile launch, and `~/.sports_ecosystem/` companion app discovery.

## Quick Start (Desktop)
*(First launch automatically sets up the Python virtual environment and local SQLite database.)*
1. **Linux / macOS:** Run `./scripts/launch_app.sh` (or double-click `launch.command` on macOS).
2. **Windows:** Double-click `launch.bat`.
3. **Populate Sports Data:** Click **Sync Now** inside **Settings** (or run `./scripts/sync_all.sh` on Linux/macOS) to download teams, schedules, rosters, and YTD stats.

## Quick Start (Docker)
```bash
docker compose up -d --build

