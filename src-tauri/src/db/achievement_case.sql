-- XML e Web API podem usar maiúsculas diferentes para a mesma chave.
CREATE TEMP TABLE ach_alias AS
SELECT id, max(id) OVER (PARTITION BY game_id, api_name COLLATE NOCASE) AS canonical
FROM achievements;

INSERT INTO unlocks(achievement_id, unlocked_at, origin, notified)
SELECT canonical, unlocked_at, origin, notified
FROM ach_alias JOIN unlocks ON achievement_id = id WHERE id <> canonical
ON CONFLICT(achievement_id) DO UPDATE SET
  origin = CASE WHEN excluded.unlocked_at < unlocked_at THEN excluded.origin ELSE origin END,
  unlocked_at = min(unlocked_at, excluded.unlocked_at),
  notified = max(notified, excluded.notified);

UPDATE achievements AS a SET global_pct = (
  SELECT max(b.global_pct) FROM achievements b JOIN ach_alias x ON b.id=x.id
  WHERE x.canonical=a.id
) WHERE global_pct IS NULL AND id IN (SELECT canonical FROM ach_alias WHERE id<>canonical);
DELETE FROM achievements WHERE id IN (SELECT id FROM ach_alias WHERE id<>canonical);
DROP TABLE ach_alias;
CREATE UNIQUE INDEX IF NOT EXISTS achievement_key ON achievements(game_id, api_name COLLATE NOCASE);
