from ytd_helper import sync_ytd_stats_for_sport
import json
import sqlite3
import time
from datetime import datetime, timedelta
from pathlib import Path
import requests

SPORT_KEY = "nhl"
SPORT_PATH = "hockey/nhl"
IS_INDOOR_DEFAULT = 1

DB_PATH = Path(__file__).resolve().parent.parent / "data" / "llppd.db"
HEADERS = {"User-Agent": "LeagueLedger/2.0 (Local Personal Tracker)"}

HOST = "https://" + "site." + "api." + "espn.com"
BASE_SITE = f"{HOST}/apis/site/v2/sports/{SPORT_PATH}"
BASE_V2 = f"{HOST}/apis/v2/sports/{SPORT_PATH}"

TEAMS_URL = f"{BASE_SITE}/teams"
STANDINGS_URL = f"{BASE_V2}/standings"
SCOREBOARD_URL = f"{BASE_SITE}/scoreboard"
ROSTER_URL = f"{BASE_SITE}/teams/{{team_id}}/roster"


def fetch_json(url, params=None):
    resp = requests.get(url, params=params, headers=HEADERS, timeout=15)
    resp.raise_for_status()
    return resp.json()


def sync_teams_and_standings(cur):
    print(f"Fetching {SPORT_KEY.upper()} teams...")
    data = fetch_json(TEAMS_URL)
    sports = data.get("sports", [])
    leagues = sports[0].get("leagues", []) if sports else []
    raw_teams = leagues[0].get("teams", []) if leagues else []

    espn_id_map = {}
    id_to_code = {}
    for entry in raw_teams:
        t = entry.get("team", {})
        espn_id = str(t.get("id", ""))
        code = t.get("abbreviation", "").upper()
        if code == "UTAH":
            code = "UTA"
        city = t.get("location", "")
        name = t.get("name", "")
        logos = t.get("logos", [])
        logo_url = logos[0].get("href", "") if logos else ""

        if not code:
            continue

        espn_id_map[code] = espn_id
        if espn_id:
            id_to_code[espn_id] = code
        cur.execute("""
            INSERT INTO teams (sport, team_code, city, name, logo_url, is_indoor)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(sport, team_code) DO UPDATE SET
                city = excluded.city,
                name = excluded.name,
                logo_url = excluded.logo_url
        """, (SPORT_KEY, code, city, name, logo_url, IS_INDOOR_DEFAULT))

    print(f"Fetching {SPORT_KEY.upper()} standings...")
    try:
        st_data = fetch_json(STANDINGS_URL)
    except Exception as exc:
        print(f"  Standings fetch warning for {SPORT_KEY.upper()}: {exc}")
        return espn_id_map
    cur.execute("UPDATE players SET team_code = 'UTA' WHERE sport = 'nhl' AND team_code = 'UTAH'")
    cur.execute("DELETE FROM teams WHERE sport = 'nhl' AND team_code = 'UTAH'")

    def process_entries(conf_name, entries):
        for idx, item in enumerate(entries, start=1):
            team_info = item.get("team", {})
            t_id = str(team_info.get("id", ""))
            raw_code = team_info.get("abbreviation", "").upper()
            if raw_code in ("UTAH", "UTH", "ARI"):
                raw_code = "UTA"
            code = id_to_code.get(t_id) or raw_code
            if not code:
                continue

            stats_map = {}
            for s in item.get("stats", []):
                stats_map[s.get("name")] = s.get("displayValue", s.get("value"))

            wins = int(float(stats_map.get("wins", 0) or 0))
            losses = int(float(stats_map.get("losses", 0) or 0))
            ties = int(float(stats_map.get("ties", 0) or 0))
            ot_losses = int(float(stats_map.get("otLosses", 0) or 0))
            points = int(float(stats_map.get("points", 0) or 0))
            win_pct = float(stats_map.get("winPercent", 0.0) or 0.0)
            if win_pct == 0.0 and (wins + losses + ties + ot_losses) > 0:
                total_g = wins + losses + ties + ot_losses
                win_pct = round((wins + 0.5 * (ties + ot_losses)) / total_g, 3)

            streak = str(stats_map.get("streak", ""))
            seed_val = stats_map.get("playoffSeed")
            seed = int(float(seed_val)) if seed_val is not None else idx

            cur.execute("""
                UPDATE teams
                SET conference = ?, wins = ?, losses = ?, ties = ?, ot_losses = ?, points = ?,
                    win_pct = ?, streak = ?, playoff_seed = ?, stats_json = ?
                WHERE sport = ? AND team_code = ?
            """, (conf_name, wins, losses, ties, ot_losses, points, win_pct, streak, seed, json.dumps(stats_map), SPORT_KEY, code))

    for conf in st_data.get("children", []):
        conf_name = conf.get("name", "")
        if "standings" in conf:
            process_entries(conf_name, conf.get("standings", {}).get("entries", []))
        for div in conf.get("children", []):
            div_name = f"{conf_name} - {div.get('name', '')}".strip(" -")
            process_entries(div_name, div.get("standings", {}).get("entries", []))

    cur.execute("UPDATE players SET team_code = 'UTA' WHERE sport = 'nhl' AND team_code = 'UTAH'")
    cur.execute("DELETE FROM teams WHERE sport = 'nhl' AND team_code = 'UTAH'")
    return espn_id_map


def sync_games(cur):
    print(f"Fetching {SPORT_KEY.upper()} scoreboard (yesterday, today, tomorrow)...")
    today = datetime.now()
    dates = [
        (today - timedelta(days=1)).strftime("%Y%m%d"),
        today.strftime("%Y%m%d"),
        (today + timedelta(days=1)).strftime("%Y%m%d"),
    ]

    total_games = 0
    for d_str in dates:
        try:
            sb = fetch_json(SCOREBOARD_URL, params={"dates": d_str})
        except Exception as exc:
            print(f"  Scoreboard warning for {d_str}: {exc}")
            continue

        season_year = str(sb.get("season", {}).get("year", today.year))

        for ev in sb.get("events", []):
            game_id = str(ev.get("id", ""))
            game_date = ev.get("date", d_str)
            comps = ev.get("competitions", [])
            if not comps:
                continue
            comp = comps[0]

            status_type = comp.get("status", {}).get("type", {})
            state = status_type.get("state", "pre")
            detail = status_type.get("shortDetail", "")
            status_label = f"{state}|{detail}"

            venue_obj = comp.get("venue", {})
            venue = venue_obj.get("fullName", "")
            is_indoor_venue = 1 if (IS_INDOOR_DEFAULT == 1 or venue_obj.get("indoor")) else 0
            weather_summary = "NA" if is_indoor_venue else (ev.get("weather", {}).get("displayValue", "") or "Outdoor")
            weather_bucket = "INDOOR" if is_indoor_venue else "CLEAR"

            broadcasts = comp.get("broadcasts", [])
            broadcast = ""
            if broadcasts and broadcasts[0].get("names"):
                broadcast = ", ".join(broadcasts[0]["names"])

            home_team = ""
            away_team = ""
            home_score = None
            away_score = None

            for c in comp.get("competitors", []):
                abbr = c.get("team", {}).get("abbreviation", "").upper()
                score_raw = c.get("score")
                score_val = int(score_raw) if score_raw not in (None, "") else None
                if c.get("homeAway") == "home":
                    home_team = abbr
                    home_score = score_val
                else:
                    away_team = abbr
                    away_score = score_val

            cur.execute("""
                INSERT INTO games (sport, game_ext_id, season, game_date, home_team, away_team, home_score, away_score, status, venue, broadcast, weather_summary, weather_bucket)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(sport, game_ext_id) DO UPDATE SET
                    game_date = excluded.game_date,
                    home_team = excluded.home_team,
                    away_team = excluded.away_team,
                    home_score = excluded.home_score,
                    away_score = excluded.away_score,
                    status = excluded.status,
                    venue = excluded.venue,
                    broadcast = excluded.broadcast,
                    weather_summary = excluded.weather_summary,
                    weather_bucket = excluded.weather_bucket
            """, (SPORT_KEY, game_id, season_year, game_date, home_team, away_team, home_score, away_score, status_label, venue, broadcast, weather_summary, weather_bucket))
            total_games += 1

    return total_games


def _flatten_athletes(raw_athletes):
    flat = []
    for entry in raw_athletes:
        if "items" in entry and isinstance(entry["items"], list):
            flat.extend(entry["items"])
        else:
            flat.append(entry)
    return flat


def sync_rosters(cur, espn_id_map):
    print(f"Fetching {SPORT_KEY.upper()} rosters and injury statuses...")
    total_players = 0

    for code, espn_id in sorted(espn_id_map.items()):
        if not espn_id:
            continue
        try:
            r_data = fetch_json(ROSTER_URL.format(team_id=espn_id))
        except Exception as exc:
            print(f"  Warning: failed roster for {code}: {exc}")
            continue

        athletes = _flatten_athletes(r_data.get("athletes", []))
        for ath in athletes:
            p_id = str(ath.get("id", ""))
            full_name = ath.get("fullName", "")
            if not p_id or not full_name:
                continue

            pos = ath.get("position", {}).get("abbreviation", "")
            jersey = str(ath.get("jersey", ""))
            headshot = ath.get("headshot", {}).get("href", "")

            injuries = ath.get("injuries", [])
            injury_status = ""
            injury_detail = ""
            if injuries:
                injury_status = injuries[0].get("status", "Questionable")
                injury_detail = injuries[0].get("shortComment") or injuries[0].get("longComment") or injury_status

            bio = {
                "height_in": ath.get("height"),
                "display_height": ath.get("displayHeight", ""),
                "weight_lbs": ath.get("weight"),
                "display_weight": ath.get("displayWeight", ""),
                "age": ath.get("age"),
                "experience": ath.get("experience", {}).get("years", 0),
                "hand_or_foot": ath.get("hand", {}).get("displayValue", "") or ath.get("bats", {}).get("displayValue", ""),
            }

            cur.execute("""
                INSERT INTO players (sport, player_ext_id, team_code, full_name, position, jersey_number, injury_status, injury_detail, headshot_url, bio_json)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(sport, player_ext_id) DO UPDATE SET
                    team_code = excluded.team_code,
                    full_name = excluded.full_name,
                    position = excluded.position,
                    jersey_number = excluded.jersey_number,
                    injury_status = excluded.injury_status,
                    injury_detail = excluded.injury_detail,
                    headshot_url = excluded.headshot_url,
                    bio_json = excluded.bio_json
            """, (SPORT_KEY, p_id, code, full_name, pos, jersey, injury_status, injury_detail, headshot, json.dumps(bio)))
            total_players += 1

        time.sleep(0.12)

    return total_players


def main():
    conn = sqlite3.connect(DB_PATH)
    cur = conn.cursor()
    try:
        id_map = sync_teams_and_standings(cur)
        game_count = sync_games(cur)
        player_count = sync_rosters(cur, id_map)
        sync_ytd_stats_for_sport(cur, SPORT_KEY)

        summary = f"Synced {len(id_map)} teams, {game_count} games, {player_count} players."
        cur.execute("INSERT INTO sync_log (sport, status, details) VALUES (?, 'success', ?)", (SPORT_KEY, summary))
        conn.commit()
        print("Done!", summary)
    except Exception as e:
        conn.rollback()
        cur.execute("INSERT INTO sync_log (sport, status, details) VALUES (?, 'error', ?)", (SPORT_KEY, str(e)))
        conn.commit()
        print("Sync failed:", e)
        raise
    finally:
        conn.close()


if __name__ == "__main__":
    main()
