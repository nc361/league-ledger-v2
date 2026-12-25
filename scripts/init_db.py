import sqlite3
from pathlib import Path

DB_PATH = Path(__file__).resolve().parent.parent / "data" / "llppd.db"

def add_column_if_missing(cur, table, column, col_type):
    cur.execute(f"PRAGMA table_info({table})")
    cols = [row[1] for row in cur.fetchall()]
    if column not in cols:
        cur.execute(f"ALTER TABLE {table} ADD COLUMN {column} {col_type}")

def init_db():
    conn = sqlite3.connect(DB_PATH)
    cur = conn.cursor()

    cur.execute("PRAGMA journal_mode=WAL;")

    cur.executescript("""
    CREATE TABLE IF NOT EXISTS teams (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sport TEXT NOT NULL,
        team_code TEXT NOT NULL,
        city TEXT NOT NULL,
        name TEXT NOT NULL,
        conference TEXT,
        division TEXT,
        wins INTEGER DEFAULT 0,
        losses INTEGER DEFAULT 0,
        ties INTEGER DEFAULT 0,
        UNIQUE(sport, team_code)
    );

    CREATE TABLE IF NOT EXISTS players (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sport TEXT NOT NULL,
        player_ext_id TEXT,
        team_code TEXT,
        full_name TEXT NOT NULL,
        position TEXT,
        jersey_number TEXT,
        stats_json TEXT,
        UNIQUE(sport, player_ext_id)
    );

    CREATE TABLE IF NOT EXISTS games (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sport TEXT NOT NULL,
        game_ext_id TEXT,
        season TEXT NOT NULL,
        game_date TEXT NOT NULL,
        home_team TEXT NOT NULL,
        away_team TEXT NOT NULL,
        home_score INTEGER,
        away_score INTEGER,
        status TEXT DEFAULT 'scheduled',
        box_score_json TEXT,
        UNIQUE(sport, game_ext_id)
    );

    CREATE TABLE IF NOT EXISTS user_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS player_notes (
        sport TEXT NOT NULL,
        player_ext_id TEXT NOT NULL,
        note_text TEXT DEFAULT '',
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (sport, player_ext_id)
    );

    CREATE TABLE IF NOT EXISTS player_overrides (
        sport TEXT NOT NULL,
        player_ext_id TEXT NOT NULL,
        field_name TEXT NOT NULL,
        field_value TEXT NOT NULL,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (sport, player_ext_id, field_name)
    );

    CREATE TABLE IF NOT EXISTS sync_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sport TEXT NOT NULL,
        status TEXT NOT NULL,
        details TEXT,
        synced_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    INSERT OR IGNORE INTO user_settings (key, value) VALUES
        ('theme', 'dark_slate'),
        ('outer_bg', '#1e2229'),
        ('box_bg', '#2b303b'),
        ('text_color', '#f4f6f8'),
        ('units', 'imperial'),
        ('favorite_teams', '[]'),
        ('favorite_players', '[]'),
        ('favorites_mode', 'combined'),
        ('show_favorites_btn', 'false');
    """)

    # Add extended columns safely
    add_column_if_missing(cur, "teams", "logo_url", "TEXT")
    add_column_if_missing(cur, "teams", "win_pct", "REAL DEFAULT 0.0")
    add_column_if_missing(cur, "teams", "streak", "TEXT")
    add_column_if_missing(cur, "teams", "playoff_seed", "INTEGER")
    add_column_if_missing(cur, "teams", "stats_json", "TEXT")
    add_column_if_missing(cur, "teams", "ot_losses", "INTEGER DEFAULT 0")
    add_column_if_missing(cur, "teams", "points", "INTEGER DEFAULT 0")
    add_column_if_missing(cur, "teams", "is_indoor", "INTEGER DEFAULT 0")
    add_column_if_missing(cur, "games", "weather_summary", "TEXT")
    add_column_if_missing(cur, "games", "weather_bucket", "TEXT")
    cur.execute("""
    CREATE TABLE IF NOT EXISTS depth_chart_links (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sport TEXT NOT NULL,
        team_code TEXT NOT NULL,
        player_ext_id TEXT NOT NULL,
        group_label TEXT NOT NULL,
        slot_order INTEGER DEFAULT 0
    )
    """)

    add_column_if_missing(cur, "players", "injury_status", "TEXT")
    add_column_if_missing(cur, "players", "injury_detail", "TEXT")
    add_column_if_missing(cur, "players", "headshot_url", "TEXT")
    add_column_if_missing(cur, "players", "bio_json", "TEXT")

    add_column_if_missing(cur, "games", "venue", "TEXT")
    add_column_if_missing(cur, "games", "broadcast", "TEXT")

    conn.commit()
    conn.close()
    print(f"Database upgraded and ready at {DB_PATH}")

if __name__ == "__main__":
    init_db()
