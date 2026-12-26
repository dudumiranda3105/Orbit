use super::Db;
use crate::{AppError, AppResult};
use rusqlite::types::Value;
use rusqlite::{params, params_from_iter, OptionalExtension, Row};

use unicode_normalization::{char::is_combining_mark, UnicodeNormalization};

pub fn norm_name(s: &str) -> String {
    s.nfd()
        .flat_map(char::to_lowercase)
        .filter(|c| !is_combining_mark(*c) && c.is_alphanumeric())
        .map(|c| if c == 'ł' { 'l' } else { c })
        .collect()
}
pub fn minutes(db: &Db, game: i64) -> AppResult<i64> {
    Ok(db.conn().query_row(
        "SELECT COALESCE((SELECT minutes FROM steam_playtime WHERE game_id=?1),0)
+ COALESCE(sum(ended_at-started_at),0)/60 FROM sessions t LEFT JOIN sources s ON t.source_id=s.id
WHERE t.game_id=?1 AND (s.kind IS NULL OR s.kind!='steam')",
        [game],
        |r| r.get(0),
    )?)
}

/// Os mesmos minutos de `minutes`, de todos os jogos numa consulta só.
pub fn minutes_all(db: &Db) -> AppResult<std::collections::HashMap<i64, i64>> {
    let conn = db.conn();
    let mut st = conn.prepare(
        "SELECT g.id, COALESCE(p.minutes,0) + COALESCE(x.secs,0)/60 FROM games g
         LEFT JOIN steam_playtime p ON p.game_id=g.id
         LEFT JOIN (SELECT t.game_id, sum(t.ended_at-t.started_at) secs FROM sessions t
           LEFT JOIN sources s ON t.source_id=s.id
           WHERE s.kind IS NULL OR s.kind!='steam' GROUP BY t.game_id) x ON x.game_id=g.id",
    )?;
    let rows = st
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    Ok(rows)
}

#[derive(Debug, Clone)]
pub struct NewSource {
    /// Quando informado, a fonte entra nesse jogo em vez de criar um novo.
    pub game_id: Option<i64>,
    pub kind: String,
    pub store_id: String,
    pub name: String,
    pub steam_appid: Option<i64>,
    pub install_dir: Option<String>,
    pub exe_path: Option<String>,
    pub installed: bool,
    pub launch_uri: Option<String>,
    pub no_merge: bool,
    pub steam_origin: String,
}

impl NewSource {
    pub fn new(kind: &str, store_id: &str, name: &str) -> Self {
        NewSource {
            game_id: None,
            kind: kind.into(),
            store_id: store_id.into(),
            name: name.into(),
            steam_appid: None,
            install_dir: None,
            exe_path: None,
            installed: true,
            launch_uri: None,
            no_merge: false,
            steam_origin: "own".into(),
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct GameFilter {
    pub search: Option<String>,
    pub include_hidden: bool,
    pub finished: Option<bool>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct GameRow {
    pub id: i64,
    pub name: String,
    pub norm_name: String,
    pub steam_appid: Option<i64>,
    pub cover: Option<String>,
    pub hero: Option<String>,
    pub logo: Option<String>,
    pub hidden: bool,
    pub finished: bool,
    pub rating: Option<i64>,
    pub favorite_rank: Option<i64>,
    pub created_at: i64,
    /// Endereço completo do ícone.
    pub icon: Option<String>,
}

/// `None` não mexe no campo; `Some(None)` limpa o campo.
#[derive(Debug, Clone, Default)]
pub struct GamePatch {
    pub name: Option<String>,
    pub steam_appid: Option<Option<i64>>,
    pub cover: Option<Option<String>>,
    pub hero: Option<Option<String>>,
    pub logo: Option<Option<String>>,
    pub hidden: Option<bool>,
    pub finished: Option<bool>,
    pub rating: Option<Option<i64>>,
    pub favorite_rank: Option<Option<i64>>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct SourceRow {
    pub id: i64,
    pub game_id: i64,
    pub kind: String,
    pub store_id: String,
    pub install_dir: Option<String>,
    pub exe_path: Option<String>,
    pub installed: bool,
    pub launch_uri: Option<String>,
    pub no_merge: bool,
    pub steam_origin: String,
}

const GAME_COLS: &str = "id, name, norm_name, steam_appid, cover, hero, logo, hidden, finished, rating, favorite_rank, created_at, icon";

fn game_row(r: &Row) -> rusqlite::Result<GameRow> {
    Ok(GameRow {
        id: r.get(0)?,
        name: r.get(1)?,
        norm_name: r.get(2)?,
        steam_appid: r.get(3)?,
        cover: r.get(4)?,
        hero: r.get(5)?,
        logo: r.get(6)?,
        hidden: r.get(7)?,
        finished: r.get(8)?,
        rating: r.get(9)?,
        favorite_rank: r.get(10)?,
        created_at: r.get(11)?,
        icon: r.get(12)?,
    })
}

/// Cria (ou atualiza) a fonte `(kind, store_id)` e devolve o id dela.
/// Fonte nova sem `game_id` cria também o jogo. Fonte que já existe só atualiza os dados de instalação.
pub fn upsert_source(db: &Db, s: &NewSource) -> AppResult<i64> {
    let mut conn = db.conn();
    let tx = conn.transaction()?;
    let id = upsert_in(&tx, s)?;
    tx.commit()?;
    Ok(id)
}

pub(crate) fn upsert_in(tx: &rusqlite::Transaction<'_>, s: &NewSource) -> AppResult<i64> {
    let existing: Option<i64> = tx
        .query_row(
            "SELECT id FROM sources WHERE kind = ?1 AND store_id = ?2",
            params![s.kind, s.store_id],
            |r| r.get(0),
        )
        .optional()?;
    let id = match existing {
        Some(id) => {
            tx.execute(
                "UPDATE sources SET
                   install_dir = CASE WHEN exe_user = 1 THEN install_dir ELSE ?2 END,
                   exe_path = CASE WHEN exe_user = 1 THEN exe_path ELSE ?3 END,
                   installed = ?4, launch_uri = ?5,
                   steam_origin = CASE
                     WHEN steam_origin = 'history' THEN ?6
                     WHEN ?6 = 'history' THEN steam_origin
                     WHEN steam_origin = ?6 OR steam_origin = 'own,family' THEN steam_origin
                     ELSE 'own,family'
                   END
                 WHERE id = ?1",
                params![id, s.install_dir, s.exe_path, s.installed, s.launch_uri, s.steam_origin],
            )?;
            id
        }
        None => {
            let game_id = match s.game_id {
                Some(g) => g,
                None => {
                    tx.execute(
                        "INSERT INTO games (name, norm_name, steam_appid) VALUES (?1, ?2, ?3)",
                        params![s.name, norm_name(&s.name), s.steam_appid],
                    )?;
                    tx.last_insert_rowid()
                }
            };
            tx.execute(
                "INSERT INTO sources (game_id, kind, store_id, install_dir, exe_path, installed, launch_uri, no_merge, steam_origin)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![game_id, s.kind, s.store_id, s.install_dir, s.exe_path, s.installed, s.launch_uri, s.no_merge, s.steam_origin],
            )?;
            tx.last_insert_rowid()
        }
    };
    Ok(id)
}

pub fn list(db: &Db, f: &GameFilter) -> AppResult<Vec<GameRow>> {
    let conn = db.conn();
    let sql = format!(
        "SELECT {GAME_COLS} FROM games
         WHERE (?1 OR hidden = 0)
           AND (?2 IS NULL OR norm_name LIKE '%' || ?2 || '%')
           AND (?3 IS NULL OR finished = ?3)
         ORDER BY norm_name, id"
    );
    let search = f.search.as_deref().map(norm_name).filter(|s| !s.is_empty());
    let mut st = conn.prepare(&sql)?;
    let rows = st
        .query_map(params![f.include_hidden, search, f.finished], game_row)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn get(db: &Db, id: i64) -> AppResult<GameRow> {
    db.conn()
        .query_row(&format!("SELECT {GAME_COLS} FROM games WHERE id = ?1"), params![id], game_row)
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("jogo {id}")))
}

/// Altera só os campos informados, num único UPDATE (sem ler antes, para não perder escritas de outras threads).
pub fn update(db: &Db, id: i64, p: &GamePatch) -> AppResult<()> {
    let mut sets: Vec<&str> = Vec::new();
    let mut vals: Vec<Value> = Vec::new();
    let mut put = |col: &'static str, v: Value| {
        sets.push(col);
        vals.push(v);
    };
    if let Some(n) = &p.name {
        put("name = ?", n.clone().into());
        put("norm_name = ?", norm_name(n).into());
    }
    if let Some(v) = p.steam_appid {
        put("steam_appid = ?", v.into());
        // O ícone é do appid antigo. No SQLite, o lado direito ainda vê o valor de antes.
        put("icon = CASE WHEN steam_appid IS ? THEN icon END", v.into());
    }
    if let Some(v) = &p.cover { put("cover = ?", v.clone().into()); }
    if let Some(v) = &p.hero { put("hero = ?", v.clone().into()); }
    if let Some(v) = &p.logo { put("logo = ?", v.clone().into()); }
    if let Some(v) = p.hidden { put("hidden = ?", v.into()); }
    if let Some(v) = p.finished { put("finished = ?", v.into()); }
    if let Some(v) = p.rating { put("rating = ?", v.into()); }
    if let Some(v) = p.favorite_rank { put("favorite_rank = ?", v.into()); }
    if sets.is_empty() {
        get(db, id)?;
        return Ok(());
    }
    vals.push(id.into());
    let sql = format!("UPDATE games SET {} WHERE id = ?", sets.join(", "));
    let n = db.conn().execute(&sql, params_from_iter(vals))?;
    if n == 0 {
        return Err(AppError::NotFound(format!("jogo {id}")));
    }
    Ok(())
}

pub fn sources_of(db: &Db, game_id: i64) -> AppResult<Vec<SourceRow>> {
    let conn = db.conn();
    let mut st = conn.prepare(
        "SELECT id, game_id, kind, store_id, install_dir, exe_path, installed, launch_uri, no_merge, steam_origin
         FROM sources WHERE game_id = ?1 ORDER BY id",
    )?;
    let rows = st
        .query_map(params![game_id], |r| {
            Ok(SourceRow {
                id: r.get(0)?,
                game_id: r.get(1)?,
                kind: r.get(2)?,
                store_id: r.get(3)?,
                install_dir: r.get(4)?,
                exe_path: r.get(5)?,
                installed: r.get(6)?,
                launch_uri: r.get(7)?,
                no_merge: r.get(8)?,
                steam_origin: r.get(9)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn source_kinds(source: &SourceRow) -> Vec<String> {
    if source.kind != "steam" {
        return vec![source.kind.clone()];
    }
    let mut kinds = vec![];
    if source.steam_origin == "history" || source.steam_origin.split(',').any(|v| v == "own") {
        kinds.push("steam".into());
    }
    if source.steam_origin.split(',').any(|v| v == "family") {
        kinds.push("steam_family".into());
    }
    kinds
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn minutes_all_matches_minutes_per_game() {
        let db = Db::open_in_memory().unwrap();
        upsert_source(&db, &NewSource::new("steam", "1", "A")).unwrap();
        upsert_source(&db, &NewSource::new("gog", "3", "B")).unwrap();
        let (both, idle) = (game_id(&db, "A"), game_id(&db, "B"));
        let mut emu = NewSource::new("emu", "2", "A");
        emu.game_id = Some(both);
        upsert_source(&db, &emu).unwrap();
        db.conn()
            .execute_batch(&format!(
                "INSERT INTO steam_playtime VALUES ({both}, 100, 1);
                 INSERT INTO sessions(game_id, source_id, started_at, ended_at)
                   SELECT {both}, id, 0, 600 FROM sources WHERE kind = 'steam';
                 INSERT INTO sessions(game_id, source_id, started_at, ended_at)
                   SELECT {both}, id, 0, 1200 FROM sources WHERE kind = 'emu';"
            ))
            .unwrap();
        let all = minutes_all(&db).unwrap();
        // 100 da Steam + 20 do emulador; a sessão da Steam não conta de novo
        assert_eq!(all[&both], 120);
        for game in [both, idle] {
            assert_eq!(all[&game], minutes(&db, game).unwrap());
        }
    }

    pub fn game_id(db: &Db, name: &str) -> i64 {
        list(db, &GameFilter { include_hidden: true, ..Default::default() })
            .unwrap()
            .into_iter()
            .find(|g| g.name == name)
            .unwrap()
            .id
    }

    #[test]
    fn norm_name_ignores_case_marks_and_accents() {
        assert_eq!(norm_name("Call of Duty® 4"), norm_name("call of duty 4"));
        assert_eq!(norm_name("Call of Duty® 4"), "callofduty4");
        assert_eq!(norm_name("Říše ąğş"), "riseags");
        assert_eq!(norm_name("Ação Total 2"), "acaototal2");
        assert_eq!(norm_name("Game™: The - Sequel©"), "gamethesequel");
    }

    #[test]
    fn upsert_source_is_idempotent() {
        let db = Db::open_in_memory().unwrap();
        let a = upsert_source(&db, &NewSource::new("steam", "10", "Counter-Strike")).unwrap();
        let b = upsert_source(&db, &NewSource::new("steam", "10", "Counter-Strike")).unwrap();
        assert_eq!(a, b);
        assert_eq!(list(&db, &GameFilter::default()).unwrap().len(), 1);
    }

    #[test]
    fn upsert_source_combines_steam_own_and_family_origins() {
        let db = Db::open_in_memory().unwrap();
        let own = NewSource::new("steam", "10", "Counter-Strike");
        let own_id = upsert_source(&db, &own).unwrap();
        let mut family = NewSource::new("steam", "10", "Counter-Strike");
        family.steam_origin = "family".into();
        let family_id = upsert_source(&db, &family).unwrap();

        assert_eq!(own_id, family_id);
        let source = sources_of(&db, game_id(&db, "Counter-Strike")).unwrap()[0].clone();
        assert_eq!(source.steam_origin, "own,family");
        assert_eq!(
            source_kinds(&source),
            vec!["steam".to_string(), "steam_family".to_string()]
        );
    }

    #[test]
    fn upsert_source_keeps_exe_chosen_by_user() {
        let db = Db::open_in_memory().unwrap();
        let mut s = NewSource::new("folder", "d", "G");
        s.exe_path = Some("D:\\G\\auto.exe".into());
        s.install_dir = Some("D:\\G".into());
        let id = upsert_source(&db, &s).unwrap();
        db.conn()
            .execute(
                "UPDATE sources SET exe_user=1, exe_path='D:\\G\\bin\\mine.exe', install_dir='D:\\G\\bin' WHERE id=?",
                [id],
            )
            .unwrap();
        upsert_source(&db, &s).unwrap();
        let g = game_id(&db, "G");
        let src = &sources_of(&db, g).unwrap()[0];
        assert_eq!(src.exe_path.as_deref(), Some("D:\\G\\bin\\mine.exe"));
        assert_eq!(src.install_dir.as_deref(), Some("D:\\G\\bin"));
    }

    #[test]
    fn upsert_source_refreshes_install_info() {
        let db = Db::open_in_memory().unwrap();
        let mut s = NewSource::new("steam", "10", "CS");
        upsert_source(&db, &s).unwrap();
        s.installed = false;
        s.install_dir = Some("D:\\Jogos\\Ação 2".into());
        upsert_source(&db, &s).unwrap();
        let g = game_id(&db, "CS");
        let src = &sources_of(&db, g).unwrap()[0];
        assert!(!src.installed);
        assert_eq!(src.install_dir.as_deref(), Some("D:\\Jogos\\Ação 2"));
    }

    #[test]
    fn upsert_source_can_attach_to_existing_game() {
        let db = Db::open_in_memory().unwrap();
        upsert_source(&db, &NewSource::new("steam", "10", "CS")).unwrap();
        let g = game_id(&db, "CS");
        let mut s = NewSource::new("emu", "cs-emu", "CS");
        s.game_id = Some(g);
        upsert_source(&db, &s).unwrap();
        assert_eq!(sources_of(&db, g).unwrap().len(), 2);
        assert_eq!(list(&db, &GameFilter::default()).unwrap().len(), 1);
    }

    #[test]
    fn favorite_rank_is_unique() {
        let db = Db::open_in_memory().unwrap();
        upsert_source(&db, &NewSource::new("steam", "1", "A")).unwrap();
        upsert_source(&db, &NewSource::new("steam", "2", "B")).unwrap();
        let (a, b) = (game_id(&db, "A"), game_id(&db, "B"));
        let p = GamePatch { favorite_rank: Some(Some(1)), ..Default::default() };
        update(&db, a, &p).unwrap();
        assert!(update(&db, b, &p).is_err());
    }

    #[test]
    fn rating_must_be_between_1_and_5() {
        let db = Db::open_in_memory().unwrap();
        upsert_source(&db, &NewSource::new("steam", "1", "A")).unwrap();
        let a = game_id(&db, "A");
        let bad = GamePatch { rating: Some(Some(6)), ..Default::default() };
        assert!(update(&db, a, &bad).is_err());
        let ok = GamePatch { rating: Some(Some(5)), ..Default::default() };
        update(&db, a, &ok).unwrap();
        assert_eq!(get(&db, a).unwrap().rating, Some(5));
    }

    #[test]
    fn update_changes_name_and_norm_name_and_flags() {
        let db = Db::open_in_memory().unwrap();
        upsert_source(&db, &NewSource::new("steam", "1", "A")).unwrap();
        let a = game_id(&db, "A");
        let p = GamePatch {
            name: Some("Ação Total 2".into()),
            hidden: Some(true),
            finished: Some(true),
            cover: Some(Some("c.png".into())),
            ..Default::default()
        };
        update(&db, a, &p).unwrap();
        let g = get(&db, a).unwrap();
        assert_eq!(g.name, "Ação Total 2");
        assert_eq!(g.norm_name, "acaototal2");
        assert!(g.hidden && g.finished);
        assert_eq!(g.cover.as_deref(), Some("c.png"));
    }

    #[test]
    fn update_only_touches_given_fields() {
        let db = Db::open_in_memory().unwrap();
        upsert_source(&db, &NewSource::new("steam", "1", "A")).unwrap();
        let a = game_id(&db, "A");
        let patch = GamePatch { rating: Some(Some(4)), ..Default::default() };
        db.conn().execute("UPDATE games SET cover = 'novo.png' WHERE id = ?1", [a]).unwrap();
        update(&db, a, &patch).unwrap();
        let g = get(&db, a).unwrap();
        assert_eq!(g.rating, Some(4));
        assert_eq!(g.cover.as_deref(), Some("novo.png"));
    }

    #[test]
    fn update_clears_the_icon_only_when_the_appid_changes() {
        let db = Db::open_in_memory().unwrap();
        upsert_source(&db, &NewSource::new("steam", "1", "A")).unwrap();
        let a = game_id(&db, "A");
        db.conn().execute("UPDATE games SET steam_appid = 10, icon = 'i.ico'", []).unwrap();
        let patch = |appid| GamePatch { steam_appid: Some(appid), ..Default::default() };
        update(&db, a, &patch(Some(10))).unwrap();
        assert_eq!(get(&db, a).unwrap().icon.as_deref(), Some("i.ico"));
        update(&db, a, &patch(Some(20))).unwrap();
        assert_eq!(get(&db, a).unwrap().icon, None);
        db.conn().execute("UPDATE games SET icon = 'i.ico'", []).unwrap();
        update(&db, a, &patch(None)).unwrap();
        assert_eq!(get(&db, a).unwrap().icon, None);
    }

    #[test]
    fn update_with_empty_patch_checks_game_exists() {
        let db = Db::open_in_memory().unwrap();
        assert!(matches!(update(&db, 7, &GamePatch::default()), Err(crate::AppError::NotFound(_))));
    }

    #[test]
    fn get_missing_game_is_not_found() {
        let db = Db::open_in_memory().unwrap();
        assert!(matches!(get(&db, 42), Err(crate::AppError::NotFound(_))));
    }

    #[test]
    fn list_filters_hidden_search_and_finished() {
        let db = Db::open_in_memory().unwrap();
        upsert_source(&db, &NewSource::new("steam", "1", "Portal")).unwrap();
        upsert_source(&db, &NewSource::new("steam", "2", "Half-Life")).unwrap();
        let h = game_id(&db, "Half-Life");
        update(&db, h, &GamePatch { hidden: Some(true), ..Default::default() }).unwrap();
        assert_eq!(list(&db, &GameFilter::default()).unwrap().len(), 1);
        let all = GameFilter { include_hidden: true, ..Default::default() };
        assert_eq!(list(&db, &all).unwrap().len(), 2);
        let s = GameFilter { search: Some("half".into()), include_hidden: true, ..Default::default() };
        assert_eq!(list(&db, &s).unwrap().len(), 1);
        let f = GameFilter { finished: Some(true), include_hidden: true, ..Default::default() };
        assert_eq!(list(&db, &f).unwrap().len(), 0);
    }

    #[test]
    fn source_kind_is_checked() {
        let db = Db::open_in_memory().unwrap();
        assert!(upsert_source(&db, &NewSource::new("xbox", "1", "A")).is_err());
    }
}
