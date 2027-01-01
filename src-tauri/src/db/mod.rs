use crate::AppResult;
use rusqlite::Connection;
use std::path::Path;
use std::sync::{Mutex, MutexGuard};

pub mod achievements;
pub mod backup;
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
    (include_str!("icon_cdn.sql"), None),
    ("ALTER TABLE games ADD COLUMN icon TEXT;", Some(("games", "icon"))),
    // hidden = 1: conquista secreta na Steam; a tela esconde a descrição até ser ganha.
    (
        "ALTER TABLE achievements ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;",
        Some(("achievements", "hidden")),
    ),
    (include_str!("unlock_origins.sql"), None),
    (RETRO, Some(("games", "platform"))),
];

/// Refaz a tabela `sources`; precisa de cuidado próprio em `migrate_upto`.
const RETRO: &str = include_str!("retro.sql");

pub struct Db {
    conn: Mutex<Connection>,
}

impl Db {
    pub fn open(path: &Path) -> AppResult<Db> {
        let existed = path.try_exists()?;
        let conn = Connection::open(path)?;
        let version = supported_version(&conn)?;
        if existed && version < MIGRATIONS.len() && path.metadata()?.len() > 0 {
            backup::automatic(&conn, path, "antes-da-migracao")?;
        }
        Self::init(conn)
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
    migrate_upto(conn, MIGRATIONS.len())
}

fn supported_version(conn: &Connection) -> AppResult<usize> {
    let version = conn.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))?;
    if !(0..=MIGRATIONS.len() as i64).contains(&version) {
        return Err(crate::AppError::Parse(
            "Este banco é de uma versão incompatível do Orbit. Abra-o com a versão mais recente do app.".into(),
        ));
    }
    Ok(version as usize)
}

fn migrate_upto(conn: &mut Connection, end: usize) -> AppResult<()> {
    let current = supported_version(conn)?;
    for (i, (sql, creates)) in MIGRATIONS[..end].iter().enumerate().skip(current) {
        // Apagar `sources` com as chaves ligadas zeraria o `source_id` das sessões. O SQLite só
        // aceita desligar fora de uma transação.
        let rebuild = *sql == RETRO;
        if rebuild {
            conn.pragma_update(None, "foreign_keys", false)?;
        }
        let done = apply(conn, i + 1, sql, *creates, rebuild);
        if rebuild {
            conn.pragma_update(None, "foreign_keys", true)?;
        }
        done?;
    }
    Ok(())
}

/// Uma migração numa transação: ou entra inteira, ou o banco fica como estava.
fn apply(
    conn: &mut Connection,
    version: usize,
    sql: &str,
    creates: Option<(&str, &str)>,
    check_keys: bool,
) -> AppResult<()> {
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
        // Há bancos com órfãos antigos: só uma quebra nova impede a migração.
        let before = if check_keys { broken_keys(&tx)? } else { Default::default() };
        tx.execute_batch(sql)?;
        if check_keys && !broken_keys(&tx)?.is_subset(&before) {
            return Err(crate::AppError::Parse("A atualização do banco quebraria ligações.".into()));
        }
    }
    tx.pragma_update(None, "user_version", version as i64)?;
    tx.commit()?;
    Ok(())
}

type BrokenKey = (String, Option<i64>, String, i64);

fn broken_keys(conn: &Connection) -> AppResult<std::collections::HashSet<BrokenKey>> {
    let mut st = conn.prepare("PRAGMA foreign_key_check")?;
    let rows = st
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?
        .collect::<Result<_, _>>()?;
    Ok(rows)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merges_case_aliases_without_losing_unlocks() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(MIGRATIONS[0].0).unwrap();
        // Um banco na versão 3 já tem esta coluna, que a migração 10 copia.
        conn.execute_batch(MIGRATIONS[1].0).unwrap();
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
            assert_eq!(db.user_version().unwrap(), 10);
        }
        let db = Db::open(&path).unwrap();
        assert_eq!(db.user_version().unwrap(), 10);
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
        assert_eq!(db.user_version().unwrap(), 10);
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
        assert_eq!(Db::open(&path).unwrap().user_version().unwrap(), 10);
    }

    #[test]
    fn old_icon_addresses_move_to_the_new_cdn() {
        const NEW: &str = "https://shared.fastly.steamstatic.com/community_assets/images/apps/";
        const CF: &str = "https://cdn.cloudflare.steamstatic.com/steamcommunity/public/images/apps/";
        const AKAMAI: &str = "https://steamcdn-a.akamaihd.net/steamcommunity/public/images/apps/";
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("orbit.db");
        let mixed = format!("C:\\icons\\{CF}10/a.jpg");
        {
            // Banco na versão 5: cria pelo caminho normal e volta o contador.
            drop(Db::open(&path).unwrap());
            let conn = Connection::open(&path).unwrap();
            conn.pragma_update(None, "user_version", 5).unwrap();
            conn.execute("INSERT INTO games(id,name,norm_name) VALUES(1,'A','a')", []).unwrap();
            for (name, icon, gray) in [
                ("cf", format!("{CF}10/a.jpg"), format!("{AKAMAI}10/b.jpg")),
                ("local", "C:\\icons\\a.png".into(), mixed.clone()),
            ] {
                conn.execute(
                    "INSERT INTO achievements(game_id,api_name,name,icon,icon_gray) VALUES(1,?1,?1,?2,?3)",
                    [name, icon.as_str(), gray.as_str()],
                )
                .unwrap();
            }
            conn.execute("INSERT INTO achievements(game_id,api_name,name) VALUES(1,'none','none')", [])
                .unwrap();
        }
        let db = Db::open(&path).unwrap();
        assert_eq!(db.user_version().unwrap(), 10);
        let rows = achievements::for_game(&db, 1).unwrap();
        let find = |n: &str| rows.iter().find(|r| r.api_name == n).unwrap();
        assert_eq!(find("cf").icon, Some(format!("{NEW}10/a.jpg")));
        assert_eq!(find("cf").icon_gray, Some(format!("{NEW}10/b.jpg")));
        assert_eq!(find("local").icon.as_deref(), Some("C:\\icons\\a.png"));
        assert_eq!(find("local").icon_gray, Some(mixed));
        assert_eq!(find("none").icon, None);
    }

    #[test]
    fn version_six_gains_the_icon_column_and_keeps_the_games() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("orbit.db");
        {
            drop(Db::open(&path).unwrap());
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch("ALTER TABLE games DROP COLUMN icon;").unwrap();
            conn.pragma_update(None, "user_version", 6).unwrap();
            conn.execute("INSERT INTO games(id,name,norm_name) VALUES(1,'A','a')", []).unwrap();
        }
        let db = Db::open(&path).unwrap();
        assert_eq!(db.user_version().unwrap(), 10);
        let row = games::get(&db, 1).unwrap();
        assert_eq!((row.name.as_str(), row.icon), ("A", None));
    }

    #[test]
    fn version_seven_gains_the_hidden_column_and_keeps_the_achievements() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("orbit.db");
        {
            drop(Db::open(&path).unwrap());
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(
                "ALTER TABLE achievements DROP COLUMN hidden;
                 INSERT INTO games(id,name,norm_name) VALUES(1,'A','a');
                 INSERT INTO achievements(id,game_id,api_name,name) VALUES(1,1,'x','X');
                 INSERT INTO unlocks VALUES(1,10,'emu',1);
                 DROP TABLE unlock_origins;",
            )
            .unwrap();
            conn.pragma_update(None, "user_version", 7).unwrap();
        }
        let db = Db::open(&path).unwrap();
        assert_eq!(db.user_version().unwrap(), 10);
        let row = &achievements::for_game(&db, 1).unwrap()[0];
        assert_eq!((row.name.as_str(), row.hidden, row.unlocked_at), ("X", false, Some(10)));
        assert_eq!(row.origins.len(), 1);
        assert_eq!((row.origins[0].origin.as_str(), row.origins[0].unlocked_at), ("emu", 10));
    }

    #[test]
    fn version_eight_fills_the_origins_once_and_ignores_orphan_unlocks() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("orbit.db");
        {
            drop(Db::open(&path).unwrap());
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(
                "PRAGMA foreign_keys=OFF;
                 DROP TABLE IF EXISTS unlock_origins;
                 INSERT INTO games(id,name,norm_name) VALUES(1,'A','a');
                 INSERT INTO achievements(id,game_id,api_name,name) VALUES(1,1,'x','X');
                 INSERT INTO unlocks VALUES(1,10,'emu',1),(99,20,'steam',1);
                 PRAGMA user_version=8;",
            )
            .unwrap();
        }
        let rows = |db: &Db| -> Vec<(i64, String, i64)> {
            db.conn()
                .prepare("SELECT achievement_id, origin, unlocked_at FROM unlock_origins")
                .unwrap()
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
                .unwrap()
                .collect::<Result<_, _>>()
                .unwrap()
        };
        let db = Db::open(&path).unwrap();
        assert_eq!(db.user_version().unwrap(), 10);
        assert_eq!(rows(&db), [(1, "emu".to_string(), 10)]);
        db.conn().execute("DELETE FROM unlock_origins", []).unwrap();
        drop(db);
        assert!(rows(&Db::open(&path).unwrap()).is_empty());
    }

    /// Banco como o instalado hoje, com sessões, origens, conquistas, donos e um órfão antigo.
    fn version_nine() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.pragma_update(None, "foreign_keys", true).unwrap();
        migrate_upto(&mut conn, 9).unwrap();
        conn.execute_batch(
            "INSERT INTO games(id,name,norm_name) VALUES(1,'A','a'),(2,'B','b');
             INSERT INTO sources(id,game_id,kind,store_id,install_dir,exe_path,installed,launch_uri,no_merge,steam_origin,exe_user)
               VALUES(5,1,'steam','10','C:\\a','C:\\a\\a.exe',1,'steam://rungameid/10',0,'own,family',1),
                     (9,2,'emu','RUNE:2',NULL,NULL,0,NULL,1,'own',0);
             INSERT INTO sessions(id,game_id,source_id,started_at,ended_at) VALUES(1,1,5,0,60),(2,2,9,0,60);
             INSERT INTO achievements(id,game_id,api_name,name) VALUES(1,1,'x','X'),(2,2,'y','Y');
             INSERT INTO unlocks VALUES(1,10,'steam',1),(2,20,'emu',0);
             INSERT INTO unlock_origins VALUES(1,'steam',10),(2,'emu',20);
             INSERT INTO steam_family_owners(steam_id,name) VALUES('7','Ana');
             INSERT INTO game_family_owners VALUES(1,'7');
             PRAGMA foreign_keys=OFF;
             INSERT INTO unlocks VALUES(99,1,'steam',1);
             PRAGMA foreign_keys=ON;",
        )
        .unwrap();
        conn
    }

    /// Todas as linhas, como texto, para comparar antes e depois.
    fn dump(conn: &Connection) -> Vec<String> {
        let tables = [
            "games(id,name,norm_name,steam_appid,cover,icon,created_at)",
            "sources(id,game_id,kind,store_id,install_dir,exe_path,installed,launch_uri,no_merge,steam_origin,exe_user)",
            "sessions(id,game_id,source_id,started_at,ended_at)",
            "achievements(id,game_id,api_name,name,hidden)",
            "unlocks(achievement_id,unlocked_at,origin,notified)",
            "unlock_origins(achievement_id,origin,unlocked_at)",
            "game_family_owners(game_id,steam_id)",
        ];
        let mut out = vec![];
        for table in tables {
            let (name, cols) = table.trim_end_matches(')').split_once('(').unwrap();
            let quoted = cols.split(',').map(|c| format!("quote({c})")).collect::<Vec<_>>().join("||','||");
            let mut st = conn.prepare(&format!("SELECT {quoted} FROM {name} ORDER BY 1")).unwrap();
            let rows = st.query_map([], |r| r.get::<_, String>(0)).unwrap();
            out.extend(rows.map(|r| format!("{name}:{}", r.unwrap())));
        }
        out
    }

    #[test]
    fn retro_migration_keeps_every_row_and_runs_once() {
        let conn = version_nine();
        let before = dump(&conn);
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("orbit.db");
        conn.execute("VACUUM INTO ?1", [path.to_str().unwrap()]).unwrap();
        for _ in 0..2 {
            let db = Db::open(&path).unwrap();
            assert_eq!(db.user_version().unwrap(), 10);
            assert_eq!(dump(&db.conn()), before);
            let conn = db.conn();
            let keys: bool = conn.pragma_query_value(None, "foreign_keys", |r| r.get(0)).unwrap();
            assert!(keys);
            let index: i64 = conn
                .query_row("SELECT count(*) FROM sqlite_master WHERE name='idx_sources_game' AND tbl_name='sources'", [], |r| r.get(0))
                .unwrap();
            assert_eq!(index, 1);
        }
        let db = Db::open(&path).unwrap();
        db.conn().execute("INSERT INTO sources(game_id,kind,store_id) VALUES(1,'retro','1')", []).unwrap();
        assert!(db.conn().execute("INSERT INTO sources(game_id,kind,store_id) VALUES(1,'retro','1')", []).is_err());
        assert!(db.conn().execute("INSERT INTO sources(game_id,kind,store_id) VALUES(1,'xbox','1')", []).is_err());
        db.conn().execute("UPDATE games SET platform='Mega Drive' WHERE id=1", []).unwrap();
        // O `ON DELETE SET NULL` das sessões continua valendo na tabela refeita.
        db.conn().execute("DELETE FROM sources WHERE id=5", []).unwrap();
        let source: Option<i64> =
            db.conn().query_row("SELECT source_id FROM sessions WHERE id=1", [], |r| r.get(0)).unwrap();
        assert_eq!(source, None);
    }

    #[test]
    fn a_failed_retro_migration_changes_nothing() {
        let mut conn = version_nine();
        // Faz falhar no fim, depois de a tabela antiga já ter sido apagada.
        conn.execute_batch("CREATE VIEW preso AS SELECT id FROM sources;").unwrap();
        let before = dump(&conn);
        assert!(migrate(&mut conn).is_err());
        assert_eq!(dump(&conn), before);
        let version: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0)).unwrap();
        assert_eq!(version, 9);
        let keys: bool = conn.pragma_query_value(None, "foreign_keys", |r| r.get(0)).unwrap();
        assert!(keys);
        let leftovers: i64 = conn
            .query_row("SELECT count(*) FROM pragma_table_info('games') WHERE name='platform'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(leftovers, 0);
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
