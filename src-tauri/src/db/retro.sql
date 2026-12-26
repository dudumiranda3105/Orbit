-- O CHECK de `kind` não muda no lugar: a tabela `sources` é refeita, com os mesmos ids.
-- Roda com as chaves estrangeiras desligadas (ver `migrate`).
CREATE TABLE sources_new (
    id INTEGER PRIMARY KEY,
    game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('steam', 'epic', 'gog', 'emu', 'folder', 'manual', 'retro')),
    store_id TEXT NOT NULL,
    install_dir TEXT,
    exe_path TEXT,
    installed INTEGER NOT NULL DEFAULT 1,
    launch_uri TEXT,
    no_merge INTEGER NOT NULL DEFAULT 0,
    steam_origin TEXT NOT NULL DEFAULT 'own',
    exe_user INTEGER NOT NULL DEFAULT 0,
    UNIQUE (kind, store_id)
);
INSERT INTO sources_new (id, game_id, kind, store_id, install_dir, exe_path, installed, launch_uri, no_merge, steam_origin, exe_user)
SELECT id, game_id, kind, store_id, install_dir, exe_path, installed, launch_uri, no_merge, steam_origin, exe_user FROM sources;
DROP TABLE sources;
ALTER TABLE sources_new RENAME TO sources;
CREATE INDEX idx_sources_game ON sources(game_id);

-- Console do jogo retrô.
ALTER TABLE games ADD COLUMN platform TEXT;
