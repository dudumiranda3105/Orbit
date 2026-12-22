CREATE TABLE IF NOT EXISTS steam_family_owners (
    steam_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    avatar TEXT,
    updated_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS game_family_owners (
    game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    steam_id TEXT NOT NULL REFERENCES steam_family_owners(steam_id) ON DELETE CASCADE,
    PRIMARY KEY (game_id, steam_id)
);
CREATE INDEX IF NOT EXISTS idx_game_family_owners_game ON game_family_owners(game_id);
