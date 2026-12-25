from concurrent.futures import ThreadPoolExecutor, as_completed
import json
import requests

HEADERS = {"User-Agent": "LeagueLedger/2.0 (Local Personal Tracker)"}
HOST = "https://" + "site.web.api." + "espn.com"
OVERVIEW_PATH = "/apis/common/v3/sports/{sport_path}/athletes/{player_id}/overview"

SPORT_PATHS = {
    "nhl": "hockey/nhl",
    "mlb": "baseball/mlb",
    "mls": "soccer/usa.1",
}

def _fetch_one_player_ytd(sport_path, player_id):
    url = HOST + OVERVIEW_PATH.format(sport_path=sport_path, player_id=player_id)
    try:
        resp = requests.get(url, headers=HEADERS, timeout=10)
        if resp.status_code != 200:
            return player_id, {}
        data = resp.json()
        stats_block = data.get("statistics", {})
        labels = stats_block.get("labels", [])
        splits = stats_block.get("splits", [])
        if not labels or not splits:
            return player_id, {}

        chosen = None
        for sp in splits:
            if sp.get("stats") and "career" not in sp.get("displayName", "").lower():
                chosen = sp
                break
        if not chosen:
            chosen = splits[0] if splits[0].get("stats") else None
        if not chosen:
            return player_id, {}

        values = chosen.get("stats", [])
        season_label = chosen.get("displayName", "Season YTD")
        pairs = [{"label": lbl, "value": val} for lbl, val in zip(labels, values)]

        return player_id, {
            "season_label": season_label,
            "items": pairs[:12]
        }
    except Exception:
        return player_id, {}

def sync_ytd_stats_for_sport(cur, sport):
    sport_path = SPORT_PATHS.get(sport)
    if not sport_path:
        return 0

    rows = cur.execute(
        "SELECT player_ext_id FROM players WHERE sport = ? AND player_ext_id IS NOT NULL",
        (sport,)
    ).fetchall()
    player_ids = [r[0] for r in rows if r[0]]
    if not player_ids:
        return 0

    print(f"Fetching {sport.upper()} Year-to-Date stats for {len(player_ids)} players...")
    updated = 0
    with ThreadPoolExecutor(max_workers=12) as pool:
        futures = [pool.submit(_fetch_one_player_ytd, sport_path, pid) for pid in player_ids]
        for fut in as_completed(futures):
            pid, ytd_dict = fut.result()
            if ytd_dict:
                cur.execute(
                    "UPDATE players SET stats_json = ? WHERE sport = ? AND player_ext_id = ?",
                    (json.dumps(ytd_dict), sport, pid)
                )
                updated += 1
    print(f"  Updated YTD stats for {updated}/{len(player_ids)} {sport.upper()} players.")
    return updated
