use crate::AppResult;
use rusqlite::Connection;
use std::path::Path;
use std::sync::{Mutex, MutexGuard};

pub mod achievements;
pub mod folders;
pub mod games;
pub mod profile;
pub mod sessions;
pub mod settings;

/// Cada migração é um script SQL; `PRAGMA user_version` guarda quantas já rodaram.
const MIGRATIONS: &[&str] = &[include_str!("schema.sql")];

pub struct Db {
    conn: Mutex<Connection>,
}

impl Db {
    pub fn open(path: &Path) -> AppResult<Db> {
        Self::init(Connection::open(path)?)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> AppResult<Db> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(mut conn: Connection) -> AppResult<Db> {
        conn.pragma_update(None, "foreign_keys", true)?;
        // Em banco em memória o WAL não se aplica e o SQLite devolve "memory"; é esperado.
        conn.pragma_update_and_check(None, "journal_mode", "WAL", |_| Ok(()))?;
        migrate(&mut conn)?;
        Ok(Db { conn: Mutex::new(conn) })
    }

    /// Um pânico em outra thread não deve travar o app para sempre.
    pub(crate) fn conn(&self) -> MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(|e| e.into_inner())
    }

    #[cfg(test)]
    pub fn user_version(&self) -> AppResult<i64> {
        Ok(self.conn().pragma_query_value(None, "user_version", |r| r.get(0))?)
    }
}

fn migrate(conn: &mut Connection) -> AppResult<()> {
    let current = conn.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))? as usize;
    for (i, sql) in MIGRATIONS.iter().enumerate().skip(current) {
        let tx = conn.transaction()?;
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", (i + 1) as i64)?;
        tx.commit()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrations_run_once() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("orbit.db");
        {
            let db = Db::open(&path).unwrap();
            assert_eq!(db.user_version().unwrap(), 1);
        }
        let db = Db::open(&path).unwrap();
        assert_eq!(db.user_version().unwrap(), 1);
    }

    #[test]
    fn db_is_send_and_sync() {
        fn check<T: Send + Sync>() {}
        check::<Db>();
    }

    #[test]
    fn foreign_keys_are_enforced() {
        let db = Db::open_in_memory().unwrap();
        let r = db.conn().execute(
            "INSERT INTO sessions(game_id, started_at, ended_at) VALUES (999, 1, 2)",
            [],
        );
        assert!(r.is_err());
    }
}
