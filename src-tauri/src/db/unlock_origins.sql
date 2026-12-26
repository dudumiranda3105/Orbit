-- Cada lugar em que a conquista foi ganha; `unlocks` continua com uma linha por conquista.
CREATE TABLE IF NOT EXISTS unlock_origins (
    achievement_id INTEGER NOT NULL REFERENCES achievements(id) ON DELETE CASCADE,
    origin TEXT NOT NULL,
    unlocked_at INTEGER NOT NULL,
    PRIMARY KEY (achievement_id, origin)
);

-- Há bancos com desbloqueios órfãos: eles ficam de fora.
INSERT OR IGNORE INTO unlock_origins (achievement_id, origin, unlocked_at)
SELECT u.achievement_id, u.origin, u.unlocked_at
FROM unlocks u JOIN achievements a ON a.id = u.achievement_id;
