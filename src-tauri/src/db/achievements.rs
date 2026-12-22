use super::Db;
use crate::{AppError, AppResult};
use rusqlite::{params, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SchemaAch {
    pub api_name: String,
    pub name: String,
    pub description: String,
    pub icon: Option<String>,
    pub icon_gray: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UnlockOutcome {
    New,
    Earlier,
    AlreadyKnown,
}

#[derive(Debug, Clone, PartialEq)]
pub struct AchRow {
    pub id: i64,
    pub game_id: i64,
    pub api_name: String,
    pub name: String,
    pub description: String,
    pub icon: Option<String>,
    pub icon_gray: Option<String>,
    pub global_pct: Option<f64>,
    pub unlocked_at: Option<i64>,
    pub origin: Option<String>,
    pub notified: bool,
}

const SELECT: &str = "SELECT a.id, a.game_id, a.api_name, a.name, a.description, a.icon, a.icon_gray,
        a.global_pct, u.unlocked_at, u.origin, COALESCE(u.notified, 0)
    FROM achievements a";

fn map_row(r: &Row) -> rusqlite::Result<AchRow> {
    Ok(AchRow {
        id: r.get(0)?,
        game_id: r.get(1)?,
        api_name: r.get(2)?,
        name: r.get(3)?,
        description: r.get(4)?,
        icon: r.get(5)?,
        icon_gray: r.get(6)?,
        global_pct: r.get(7)?,
        unlocked_at: r.get(8)?,
        origin: r.get(9)?,
        notified: r.get(10)?,
    })
}

/// Cria ou atualiza as conquistas do jogo. Não mexe em `global_pct` nem em desbloqueios.
pub fn upsert_schema(db: &Db, game_id: i64, list: &[SchemaAch]) -> AppResult<()> {
    let mut conn = db.conn();
    let tx = conn.transaction()?;
    for a in list {
        tx.execute(
            "INSERT INTO achievements (game_id, api_name, name, description, icon, icon_gray)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(game_id, api_name COLLATE NOCASE) DO UPDATE SET
               name = excluded.name, description = excluded.description,
               icon = excluded.icon, icon_gray = excluded.icon_gray",
            params![game_id, a.api_name, a.name, a.description, a.icon, a.icon_gray],
        )?;
    }
    tx.commit()?;
    Ok(())
}

/// Guarda a data mais antiga vista. Quando a data recuar (`Earlier`), `notified` fica como estava.
pub fn record_unlock(db: &Db, game_id: i64, api_name: &str, unlocked_at: i64, origin: &str) -> AppResult<UnlockOutcome> {
    let mut conn = db.conn();
    let tx = conn.transaction()?;
    let ach_id: i64 = tx
        .query_row(
            "SELECT id FROM achievements WHERE game_id = ?1 AND api_name COLLATE NOCASE = ?2",
            params![game_id, api_name],
            |r| r.get(0),
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("conquista {api_name} do jogo {game_id}")))?;
    let known: Option<i64> = tx
        .query_row("SELECT unlocked_at FROM unlocks WHERE achievement_id = ?1", params![ach_id], |r| r.get(0))
        .optional()?;
    let outcome = match known {
        None => {
            tx.execute(
                "INSERT INTO unlocks (achievement_id, unlocked_at, origin, notified) VALUES (?1, ?2, ?3, 0)",
                params![ach_id, unlocked_at, origin],
            )?;
            UnlockOutcome::New
        }
        Some(old) if unlocked_at < old => {
            tx.execute(
                "UPDATE unlocks SET unlocked_at = ?2 WHERE achievement_id = ?1",
                params![ach_id, unlocked_at],
            )?;
            UnlockOutcome::Earlier
        }
        Some(_) => UnlockOutcome::AlreadyKnown,
    };
    tx.commit()?;
    Ok(outcome)
}

pub fn for_game(db: &Db, game_id: i64) -> AppResult<Vec<AchRow>> {
    let conn = db.conn();
    let sql = format!(
        "{SELECT} LEFT JOIN unlocks u ON u.achievement_id = a.id WHERE a.game_id = ?1 ORDER BY a.id"
    );
    let mut st = conn.prepare(&sql)?;
    let rows = st.query_map(params![game_id], map_row)?.collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

/// Desbloqueios mais recentes primeiro, opcionalmente só de uma origem.
pub fn recent(db: &Db, limit: i64, origin: Option<&str>) -> AppResult<Vec<AchRow>> {
    let conn = db.conn();
    let sql = format!(
        "{SELECT} JOIN games g ON g.id = a.game_id
         JOIN unlocks u ON u.achievement_id = a.id
         WHERE (?1 IS NULL OR u.origin = ?1) ORDER BY u.unlocked_at DESC, a.id DESC LIMIT ?2"
    );
    let mut st = conn.prepare(&sql)?;
    let rows = st.query_map(params![origin, limit], map_row)?.collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn mark_notified(db: &Db, achievement_id: i64) -> AppResult<()> {
    db.conn().execute("UPDATE unlocks SET notified = 1 WHERE achievement_id = ?1", params![achievement_id])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::games::{self, NewSource, GameFilter};

    fn setup() -> (Db, i64) {
        let db = Db::open_in_memory().unwrap();
        games::upsert_source(&db, &NewSource::new("steam", "1", "G")).unwrap();
        let g = games::list(&db, &GameFilter::default()).unwrap()[0].id;
        upsert_schema(&db, g, &[sch("A"), sch("B")]).unwrap();
        (db, g)
    }

    fn sch(n: &str) -> SchemaAch {
        SchemaAch {
            api_name: n.into(),
            name: format!("Nome {n}"),
            description: "desc".into(),
            icon: Some("i.png".into()),
            icon_gray: None,
        }
    }

    #[test]
    fn timeline_ignores_missing_games_before_limiting_results() {
        let (db, game) = setup();
        record_unlock(&db, game, "A", 10, "steam").unwrap();
        db.conn().execute_batch("PRAGMA foreign_keys=OFF;
            INSERT INTO achievements(id,game_id,api_name,name) VALUES(99,4,'old','old');
            INSERT INTO unlocks VALUES(99,20,'steam',1);
            PRAGMA foreign_keys=ON;").unwrap();
        for origin in [None, Some("steam")] {
            let rows = recent(&db, -1, origin).unwrap();
            assert_eq!(rows.len(), 1);
            assert_eq!(recent(&db, 1, origin).unwrap()[0].game_id, game);
        }
        assert_eq!(crate::stats::unlocks_by_origin(&db).unwrap(), vec![("steam".into(), 1)]);
    }

    fn date_of(db: &Db, g: i64, api: &str) -> Option<i64> {
        for_game(db, g).unwrap().into_iter().find(|a| a.api_name == api).unwrap().unlocked_at
    }

    #[test]
    fn record_unlock_keeps_earliest_date() {
        let (db, g) = setup();
        assert_eq!(record_unlock(&db, g, "A", 2000, "steam").unwrap(), UnlockOutcome::New);
        assert_eq!(record_unlock(&db, g, "A", 1000, "steam").unwrap(), UnlockOutcome::Earlier);
        assert_eq!(date_of(&db, g, "A"), Some(1000));
        assert_eq!(record_unlock(&db, g, "A", 3000, "steam").unwrap(), UnlockOutcome::AlreadyKnown);
        assert_eq!(date_of(&db, g, "A"), Some(1000));
    }

    #[test]
    fn earlier_keeps_notified_flag() {
        let (db, g) = setup();
        record_unlock(&db, g, "A", 2000, "steam").unwrap();
        let id = for_game(&db, g).unwrap()[0].id;
        mark_notified(&db, id).unwrap();
        record_unlock(&db, g, "A", 1000, "steam").unwrap();
        assert!(for_game(&db, g).unwrap()[0].notified);
    }

    #[test]
    fn new_unlock_starts_unnotified() {
        let (db, g) = setup();
        record_unlock(&db, g, "A", 2000, "emu").unwrap();
        let a = &for_game(&db, g).unwrap()[0];
        assert!(!a.notified);
        assert_eq!(a.origin.as_deref(), Some("emu"));
    }

    #[test]
    fn unknown_achievement_is_not_found() {
        let (db, g) = setup();
        assert!(matches!(
            record_unlock(&db, g, "ZZZ", 1, "steam"),
            Err(crate::AppError::NotFound(_))
        ));
    }

    #[test]
    fn upsert_schema_is_idempotent_and_updates_text() {
        let (db, g) = setup();
        let mut a = sch("A");
        a.name = "Novo".into();
        upsert_schema(&db, g, &[a]).unwrap();
        let rows = for_game(&db, g).unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows.iter().find(|r| r.api_name == "A").unwrap().name, "Novo");
    }

    #[test]
    fn for_game_lists_locked_and_unlocked() {
        let (db, g) = setup();
        record_unlock(&db, g, "A", 5, "steam").unwrap();
        let rows = for_game(&db, g).unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows.iter().filter(|r| r.unlocked_at.is_some()).count(), 1);
    }

    #[test]
    fn recent_orders_limits_and_filters_by_origin() {
        let (db, g) = setup();
        record_unlock(&db, g, "A", 100, "steam").unwrap();
        record_unlock(&db, g, "B", 200, "emu").unwrap();
        let all = recent(&db, 10, None).unwrap();
        assert_eq!(all.iter().map(|r| r.api_name.as_str()).collect::<Vec<_>>(), ["B", "A"]);
        assert_eq!(recent(&db, 1, None).unwrap().len(), 1);
        let steam = recent(&db, 10, Some("steam")).unwrap();
        assert_eq!(steam.len(), 1);
        assert_eq!(steam[0].api_name, "A");
    }
}
