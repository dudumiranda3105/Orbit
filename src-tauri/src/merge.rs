use crate::{
    db::{
        games::{self, NewSource},
        Db,
    },
    AppResult,
};
use rusqlite::{params, OptionalExtension};

pub fn attach(
    db: &Db,
    mut src: NewSource,
    name: &str,
    appid: Option<u32>,
) -> AppResult<(i64, i64)> {
    let mut conn = db.conn();
    let tx = conn.transaction()?;
    src.name = name.into();
    src.steam_appid = appid.map(i64::from).or(src.steam_appid);
    if !src.no_merge && src.game_id.is_none() {
        src.game_id = tx
            .query_row(
                "SELECT id FROM games g WHERE
(g.steam_appid=?1 OR (norm_name=?2 AND norm_name<>'' AND (?1 IS NULL OR steam_appid IS NULL)))
AND NOT EXISTS(SELECT 1 FROM sources WHERE game_id=g.id AND no_merge=1)
ORDER BY CASE WHEN steam_appid=?1 THEN 0 ELSE 1 END,id LIMIT 1",
                params![src.steam_appid, games::norm_name(name)],
                |r| r.get(0),
            )
            .optional()?;
    }
    let id = games::upsert_in(&tx, &src)?;
    let game: i64 = tx.query_row("SELECT game_id FROM sources WHERE id=?", [id], |r| r.get(0))?;
    if let Some(app) = src.steam_appid {
        tx.execute(
            "UPDATE games SET steam_appid=? WHERE id=? AND steam_appid IS NULL",
            params![app, game],
        )?;
    }
    tx.commit()?;
    Ok((game, id))
}

pub fn split(db: &Db, id: i64) -> AppResult<i64> {
    let mut conn = db.conn();
    let tx = conn.transaction()?;
    let (old, kind): (i64, String) =
        tx.query_row("SELECT game_id,kind FROM sources WHERE id=?", [id], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })?;
    let count: i64 = tx.query_row("SELECT count(*) FROM sources WHERE game_id=?", [old], |r| {
        r.get(0)
    })?;
    if count < 2 {
        return Err(crate::AppError::Parse(
            "O jogo tem apenas uma origem".into(),
        ));
    }
    tx.execute("INSERT INTO games(name,norm_name,steam_appid) SELECT name,norm_name,steam_appid FROM games WHERE id=?",[old])?;
    let new = tx.last_insert_rowid();
    tx.execute(
        "UPDATE sources SET game_id=?,no_merge=1 WHERE id=?",
        [new, id],
    )?;
    tx.execute("UPDATE sessions SET game_id=? WHERE source_id=?", [new, id])?;
    tx.execute("UPDATE achievements SET game_id=? WHERE game_id=? AND id IN (SELECT achievement_id FROM unlocks WHERE origin=?)",params![new,old,kind])?;
    if kind == "steam" {
        tx.execute(
            "UPDATE steam_playtime SET game_id=? WHERE game_id=?",
            [new, old],
        )?;
        tx.execute(
            "UPDATE steam_deltas SET game_id=? WHERE game_id=?",
            [new, old],
        )?;
    }
    tx.commit()?;
    Ok(new)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn steam_and_emu_with_same_appid_become_one_game() {
        let db = Db::open_in_memory().unwrap();
        let a = attach(&db, NewSource::new("steam", "42", "A"), "A", Some(42)).unwrap();
        let b = attach(&db, NewSource::new("emu", "codex:42", "B"), "B", Some(42)).unwrap();
        assert_eq!(a.0, b.0);
    }
    #[test]
    fn same_name_with_trademark_merges() {
        let db = Db::open_in_memory().unwrap();
        let a = attach(
            &db,
            NewSource::new("folder", "a", ""),
            "Call of Duty® 4",
            None,
        )
        .unwrap();
        let b = attach(&db, NewSource::new("gog", "b", ""), "Call of Duty 4", None).unwrap();
        assert_eq!(a.0, b.0);
    }
    #[test]
    fn split_source_is_not_merged_again() {
        let db = Db::open_in_memory().unwrap();
        let s = NewSource::new("steam", "42", "A");
        let (old, id) = attach(&db, s.clone(), "A", Some(42)).unwrap();
        attach(&db, NewSource::new("emu", "e", "A"), "A", Some(42)).unwrap();
        db.conn()
            .execute(
                "INSERT INTO achievements(game_id,api_name,name) VALUES (?,?,?)",
                params![old, "X", "X"],
            )
            .unwrap();
        crate::db::achievements::record_unlock(&db, old, "X", 42, "steam").unwrap();
        let new = split(&db, id).unwrap();
        assert_ne!(new, old);
        assert_eq!(attach(&db, s, "A", Some(42)).unwrap(), (new, id));
        assert_eq!(
            crate::db::achievements::for_game(&db, new).unwrap().len(),
            1
        );
        assert_eq!(
            attach(&db, NewSource::new("gog", "g", "A"), "A", None)
                .unwrap()
                .0,
            old
        );
    }
}
