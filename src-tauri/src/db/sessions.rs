use super::Db;
use crate::AppResult;
use rusqlite::params;

#[derive(Debug, Clone, PartialEq)]
pub struct SessionRow {
    pub id: i64,
    pub game_id: i64,
    pub source_id: Option<i64>,
    pub started_at: i64,
    pub ended_at: i64,
}

pub fn insert(db: &Db, game_id: i64, source_id: Option<i64>, start: i64, end: i64) -> AppResult<()> {
    db.conn().execute(
        "INSERT INTO sessions (game_id, source_id, started_at, ended_at) VALUES (?1, ?2, ?3, ?4)",
        params![game_id, source_id, start, end],
    )?;
    Ok(())
}

/// Sessões que começaram em `[from, to)`, da mais antiga para a mais nova.
pub fn between(db: &Db, from: i64, to: i64) -> AppResult<Vec<SessionRow>> {
    let conn = db.conn();
    let mut st = conn.prepare(
        "SELECT id, game_id, source_id, started_at, ended_at FROM sessions
         WHERE started_at >= ?1 AND started_at < ?2 ORDER BY started_at, id",
    )?;
    let rows = st
        .query_map(params![from, to], |r| {
            Ok(SessionRow {
                id: r.get(0)?,
                game_id: r.get(1)?,
                source_id: r.get(2)?,
                started_at: r.get(3)?,
                ended_at: r.get(4)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::games::{self, GameFilter, NewSource};

    #[test]
    fn insert_and_between() {
        let db = Db::open_in_memory().unwrap();
        let src = games::upsert_source(&db, &NewSource::new("steam", "1", "G")).unwrap();
        let g = games::list(&db, &GameFilter::default()).unwrap()[0].id;
        insert(&db, g, Some(src), 100, 200).unwrap();
        insert(&db, g, None, 300, 400).unwrap();
        insert(&db, g, None, 900, 950).unwrap();
        let r = between(&db, 100, 500).unwrap();
        assert_eq!(r.len(), 2);
        assert_eq!(r[0].started_at, 100);
        assert_eq!(r[0].source_id, Some(src));
        assert_eq!(r[1].source_id, None);
    }

    #[test]
    fn session_needs_existing_game() {
        let db = Db::open_in_memory().unwrap();
        assert!(insert(&db, 99, None, 1, 2).is_err());
    }
}
