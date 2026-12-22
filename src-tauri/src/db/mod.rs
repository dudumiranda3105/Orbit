use crate::AppResult;
use rusqlite::Connection;
use std::path::Path;
use std::sync::{Mutex, MutexGuard};

pub mod achievements;
pub mod family;
pub mod folders;
pub mod games;
pub mod profile;
pub mod sessions;
pub mod settings;

/// Cada migração é um script SQL; `PRAGMA user_version` guarda quantas já rodaram.
/// Cada item: o SQL e, opcionalmente, (tabela, coluna) que ele cria; se a coluna já existir, o SQL é pulado.
const MIGRATIONS: &[(&str, Option<(&str, &str)>)] = &[
    (include_str!("schema.sql"), None),
    // exe_user = 1: o usuário escolheu o executável; o sync não sobrescreve exe_path/install_dir.
    (
        "ALTER TABLE sources ADD COLUMN exe_user INTEGER NOT NULL DEFAULT 0;",
        Some(("sources", "exe_user")),
    ),
    (
        "ALTER TABLE sources ADD COLUMN steam_origin TEXT NOT NULL DEFAULT 'own';",
        Some(("sources", "steam_origin")),
    ),
    (include_str!("achievement_case.sql"), None),
    (include_str!("family_owners.sql"), None),
];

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
    for (i, (sql, creates)) in MIGRATIONS.iter().enumerate().skip(current) {
        let tx = conn.transaction()?;
        let exists = match creates {
            Some((table, column)) => tx
                .prepare(&format!("PRAGMA table_info({table})"))?
                .query_map([], |r| r.get::<_, String>(1))?
                .collect::<Result<Vec<_>, _>>()?
                .iter()
                .any(|c| c == column),
            None => false,
        };
        if !exists {
            tx.execute_batch(sql)?;
        }
        tx.pragma_update(None, "user_version", (i + 1) as i64)?;
        tx.commit()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merges_case_aliases_without_losing_unlocks() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(MIGRATIONS[0].0).unwrap();
        conn.execute_batch("PRAGMA user_version=3;
            INSERT INTO games(id,name,norm_name) VALUES(1,'Game','game');
            INSERT INTO achievements(id,game_id,api_name,name) VALUES(1,1,'ach','English'),(2,1,'ACH','Nome');
            INSERT INTO unlocks VALUES(1,10,'steam',1),(2,20,'emu',0);").unwrap();
        let db = Db::init(conn).unwrap();
        db.conn().execute_batch(MIGRATIONS[3].0).unwrap();
        let rows = achievements::for_game(&db, 1).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].unlocked_at, Some(10));
        assert!(rows[0].notified);
        achievements::record_unlock(&db, 1, "ach", 12, "steam").unwrap();
    }

    #[test]
    fn migrations_run_once() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("orbit.db");
        {
            let db = Db::open(&path).unwrap();
            assert_eq!(db.user_version().unwrap(), 5);
        }
        let db = Db::open(&path).unwrap();
        assert_eq!(db.user_version().unwrap(), 5);
    }

    #[test]
    fn database_created_with_first_schema_is_upgraded() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("orbit.db");
        {
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(MIGRATIONS[0].0).unwrap();
            conn.pragma_update(None, "user_version", 1).unwrap();
            conn.execute_batch(
                "INSERT INTO games(id,name,norm_name) VALUES(1,'A','a');
                 INSERT INTO sources(game_id,kind,store_id,exe_path) VALUES(1,'manual','x','C:\\a.exe');",
            )
            .unwrap();
        }
        let db = Db::open(&path).unwrap();
        assert_eq!(db.user_version().unwrap(), 5);
        let flag: i64 = db
            .conn()
            .query_row("SELECT exe_user FROM sources", [], |r| r.get(0))
            .unwrap();
        assert_eq!(flag, 0);
    }

    #[test]
    fn migration_tolerates_column_that_already_exists() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("orbit.db");
        {
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(MIGRATIONS[0].0).unwrap();
            conn.execute_batch("ALTER TABLE sources ADD COLUMN exe_user INTEGER NOT NULL DEFAULT 0;").unwrap();
            conn.pragma_update(None, "user_version", 1).unwrap();
        }
        assert_eq!(Db::open(&path).unwrap().user_version().unwrap(), 5);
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
