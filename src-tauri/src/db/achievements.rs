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
    pub hidden: bool,
    /// Onde foi ganha, com a origem mostrada (`origin`) primeiro.
    pub origins: Vec<UnlockOrigin>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnlockOrigin {
    pub origin: String,
    pub unlocked_at: i64,
}

/// Quanto maior, mais forte: é a origem que aparece na tela.
pub(crate) fn origin_rank(origin: &str) -> u8 {
    match origin {
        "steam" => 3,
        "gog" => 2,
        "emu" | "retro" => 1,
        _ => 0,
    }
}

const SELECT: &str = "SELECT a.id, a.game_id, a.api_name, a.name, a.description, a.icon, a.icon_gray,
        a.global_pct, u.unlocked_at, u.origin, COALESCE(u.notified, 0), a.hidden,
        (SELECT group_concat(o.origin || ':' || o.unlocked_at) FROM unlock_origins o WHERE o.achievement_id = a.id)
    FROM achievements a";

/// Lê o "origem:data,origem:data" da consulta.
fn parse_origins(list: Option<String>) -> Vec<UnlockOrigin> {
    let mut origins: Vec<UnlockOrigin> = list
        .iter()
        .flat_map(|l| l.split(','))
        .filter_map(|item| {
            let (origin, at) = item.split_once(':')?;
            Some(UnlockOrigin { origin: origin.into(), unlocked_at: at.parse().ok()? })
        })
        .collect();
    origins.sort_by_key(|o| std::cmp::Reverse(origin_rank(&o.origin)));
    origins
}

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
        hidden: r.get(11)?,
        origins: parse_origins(r.get(12)?),
    })
}

/// Base atual dos ícones de conquista da Steam.
pub const STEAM_ICON_BASE: &str = "https://shared.fastly.steamstatic.com/community_assets/images/apps/";
/// Endereços antigos, que respondem 404 em jogos novos (a migração `icon_cdn.sql` troca os mesmos).
const OLD_ICON_BASES: [&str; 2] = [
    "https://cdn.cloudflare.steamstatic.com/steamcommunity/public/images/apps/",
    "https://steamcdn-a.akamaihd.net/steamcommunity/public/images/apps/",
];

/// Troca o endereço antigo de um ícone pelo atual; o resto (caminhos locais) passa intacto.
pub fn icon_url(url: &str) -> String {
    OLD_ICON_BASES
        .iter()
        .find_map(|old| url.strip_prefix(old))
        .map(|rest| format!("{STEAM_ICON_BASE}{rest}"))
        .unwrap_or_else(|| url.to_string())
}

/// Cria ou atualiza as conquistas do jogo. Não mexe em `global_pct`, `hidden` nem em desbloqueios.
/// Valor vazio (ou nome igual à chave) não apaga o que já havia: o schema local da pasta de jogos
/// é regravado a cada sincronização.
pub fn upsert_schema(db: &Db, game_id: i64, list: &[SchemaAch]) -> AppResult<()> {
    let mut conn = db.conn();
    let tx = conn.transaction()?;
    for a in list {
        tx.execute(
            "INSERT INTO achievements (game_id, api_name, name, description, icon, icon_gray)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(game_id, api_name COLLATE NOCASE) DO UPDATE SET
               name = CASE WHEN excluded.name = excluded.api_name AND achievements.name <> achievements.api_name
                 THEN achievements.name ELSE excluded.name END,
               description = coalesce(nullif(excluded.description, ''), achievements.description),
               icon = coalesce(excluded.icon, achievements.icon),
               icon_gray = coalesce(excluded.icon_gray, achievements.icon_gray)",
            params![
                game_id,
                a.api_name,
                a.name,
                a.description,
                a.icon.as_deref().map(icon_url),
                a.icon_gray.as_deref().map(icon_url)
            ],
        )?;
    }
    tx.commit()?;
    Ok(())
}

/// Guarda a data mais antiga vista, da conquista e de cada origem. Data 0 é desconhecida: fica 0 na
/// origem, a conquista mostra a hora em que foi vista, e uma data real a substitui. O resultado vale para a conquista
/// inteira. Quando a data recuar (`Earlier`), `notified` fica como estava.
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
    let known: Option<(i64, String)> = tx
        .query_row("SELECT unlocked_at, origin FROM unlocks WHERE achievement_id = ?1", params![ach_id], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .optional()?;
    tx.execute(
        "INSERT INTO unlock_origins (achievement_id, origin, unlocked_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(achievement_id, origin) DO UPDATE SET unlocked_at = excluded.unlocked_at
         WHERE excluded.unlocked_at > 0
           AND (unlock_origins.unlocked_at = 0 OR excluded.unlocked_at < unlock_origins.unlocked_at)",
        params![ach_id, origin, unlocked_at],
    )?;
    if known.as_ref().is_some_and(|(_, shown)| origin_rank(origin) > origin_rank(shown)) {
        tx.execute("UPDATE unlocks SET origin = ?2 WHERE achievement_id = ?1", params![ach_id, origin])?;
    }
    let outcome = match known {
        None => {
            tx.execute(
                "INSERT INTO unlocks (achievement_id, unlocked_at, origin, notified) VALUES (?1, ?2, ?3, 0)",
                params![ach_id, if unlocked_at > 0 { unlocked_at } else { chrono::Utc::now().timestamp() }, origin],
            )?;
            UnlockOutcome::New
        }
        Some((old, _)) if unlocked_at > 0 && unlocked_at < old => {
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

    #[test]
    fn schema_icons_are_stored_with_the_new_address() {
        let db = Db::open_in_memory().unwrap();
        let g = crate::db::games::upsert_source(&db, &crate::db::games::NewSource::new("steam", "10", "A")).unwrap();
        let mut a = sch("A");
        a.icon = Some("https://steamcdn-a.akamaihd.net/steamcommunity/public/images/apps/10/a.jpg".into());
        a.icon_gray = Some("https://cdn.cloudflare.steamstatic.com/steamcommunity/public/images/apps/10/b.jpg".into());
        upsert_schema(&db, g, &[a]).unwrap();
        let row = &for_game(&db, g).unwrap()[0];
        let base = "https://shared.fastly.steamstatic.com/community_assets/images/apps/10";
        assert_eq!(row.icon, Some(format!("{base}/a.jpg")));
        assert_eq!(row.icon_gray, Some(format!("{base}/b.jpg")));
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
    fn upsert_schema_does_not_erase_with_empty_values() {
        let (db, g) = setup();
        let mut a = sch("A");
        a.name = "A".into();
        a.description = String::new();
        a.icon = None;
        upsert_schema(&db, g, &[a]).unwrap();
        let row = &for_game(&db, g).unwrap()[0];
        assert_eq!((row.name.as_str(), row.description.as_str()), ("Nome A", "desc"));
        assert_eq!(row.icon.as_deref(), Some("i.png"));
        assert!(!row.hidden);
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

    fn origins_of(a: &AchRow) -> Vec<(&str, i64)> {
        a.origins.iter().map(|o| (o.origin.as_str(), o.unlocked_at)).collect()
    }

    fn changes(db: &Db) -> i64 {
        db.conn().query_row("SELECT total_changes()", [], |r| r.get(0)).unwrap()
    }

    #[test]
    fn steam_after_emulator_counts_once_and_shows_steam() {
        let (db, g) = setup();
        assert_eq!(record_unlock(&db, g, "A", 1000, "emu").unwrap(), UnlockOutcome::New);
        mark_notified(&db, for_game(&db, g).unwrap()[0].id).unwrap();
        assert_eq!(record_unlock(&db, g, "A", 2000, "steam").unwrap(), UnlockOutcome::AlreadyKnown);
        let a = &for_game(&db, g).unwrap()[0];
        assert_eq!((a.origin.as_deref(), a.unlocked_at, a.notified), (Some("steam"), Some(1000), true));
        assert_eq!(origins_of(a), [("steam", 2000), ("emu", 1000)]);
        assert_eq!(recent(&db, -1, None).unwrap().len(), 1);
        assert_eq!(recent(&db, -1, Some("steam")).unwrap().len(), 1);
        assert!(recent(&db, -1, Some("emu")).unwrap().is_empty());
    }

    #[test]
    fn emulator_after_steam_keeps_steam_and_the_earliest_date() {
        let (db, g) = setup();
        record_unlock(&db, g, "A", 2000, "steam").unwrap();
        assert_eq!(record_unlock(&db, g, "A", 1000, "emu").unwrap(), UnlockOutcome::Earlier);
        record_unlock(&db, g, "A", 3000, "gog").unwrap();
        let a = &for_game(&db, g).unwrap()[0];
        assert_eq!((a.origin.as_deref(), a.unlocked_at), (Some("steam"), Some(1000)));
        assert_eq!(origins_of(a), [("steam", 2000), ("gog", 3000), ("emu", 1000)]);
    }

    #[test]
    fn repeating_an_origin_keeps_its_earliest_date_and_writes_nothing() {
        let (db, g) = setup();
        record_unlock(&db, g, "A", 1000, "emu").unwrap();
        record_unlock(&db, g, "A", 2000, "steam").unwrap();
        let before = changes(&db);
        record_unlock(&db, g, "A", 1000, "emu").unwrap();
        record_unlock(&db, g, "A", 5000, "steam").unwrap();
        assert_eq!(changes(&db), before);
        assert_eq!(origins_of(&for_game(&db, g).unwrap()[0]), [("steam", 2000), ("emu", 1000)]);
    }
}
