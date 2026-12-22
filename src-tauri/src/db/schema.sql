CREATE TABLE games (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    norm_name TEXT NOT NULL,
    steam_appid INTEGER,
    cover TEXT,
    hero TEXT,
    logo TEXT,
    hidden INTEGER NOT NULL DEFAULT 0,
    finished INTEGER NOT NULL DEFAULT 0,
    rating INTEGER CHECK (rating IS NULL OR rating BETWEEN 1 AND 5),
    favorite_rank INTEGER UNIQUE CHECK (favorite_rank IS NULL OR favorite_rank BETWEEN 1 AND 5),
    created_at INTEGER NOT NULL DEFAULT (CAST(strftime('%s', 'now') AS INTEGER))
);
CREATE INDEX idx_games_norm_name ON games(norm_name);

CREATE TABLE sources (
    id INTEGER PRIMARY KEY,
    game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('steam', 'epic', 'gog', 'emu', 'folder', 'manual')),
    store_id TEXT NOT NULL,
    install_dir TEXT,
    exe_path TEXT,
    installed INTEGER NOT NULL DEFAULT 1,
    launch_uri TEXT,
    no_merge INTEGER NOT NULL DEFAULT 0,
    steam_origin TEXT NOT NULL DEFAULT 'own',
    UNIQUE (kind, store_id)
);
CREATE INDEX idx_sources_game ON sources(game_id);

CREATE TABLE achievements (
    id INTEGER PRIMARY KEY,
    game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    api_name TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    icon TEXT,
    icon_gray TEXT,
    global_pct REAL,
    UNIQUE (game_id, api_name)
);

CREATE TABLE unlocks (
    achievement_id INTEGER NOT NULL UNIQUE REFERENCES achievements(id) ON DELETE CASCADE,
    unlocked_at INTEGER NOT NULL,
    origin TEXT NOT NULL,
    notified INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_unlocks_at ON unlocks(unlocked_at);

CREATE TABLE sessions (
    id INTEGER PRIMARY KEY,
    game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    source_id INTEGER REFERENCES sources(id) ON DELETE SET NULL,
    started_at INTEGER NOT NULL,
    ended_at INTEGER NOT NULL
);
CREATE INDEX idx_sessions_started ON sessions(started_at);

CREATE TABLE steam_playtime (
    game_id INTEGER NOT NULL UNIQUE REFERENCES games(id) ON DELETE CASCADE,
    minutes INTEGER NOT NULL,
    observed_at INTEGER NOT NULL
);

CREATE TABLE steam_deltas (
    game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    day TEXT NOT NULL,
    minutes INTEGER NOT NULL
);

CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    name TEXT NOT NULL,
    avatar TEXT,
    banner TEXT,
    bio TEXT NOT NULL DEFAULT ''
);
INSERT INTO profile (id, name) VALUES (1, 'Jogador');

CREATE TABLE setup_items (
    id INTEGER PRIMARY KEY,
    icon TEXT NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    position INTEGER NOT NULL
);

CREATE TABLE folders (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('games', 'achievements')),
    path TEXT NOT NULL UNIQUE,
    enabled INTEGER NOT NULL DEFAULT 1
);
