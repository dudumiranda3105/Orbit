use std::collections::HashMap;

use rusqlite::params;
use serde::Serialize;

use crate::AppResult;

use super::Db;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FamilyOwner {
    pub steam_id: String,
    pub name: String,
    pub avatar: Option<String>,
}

pub fn upsert_owner(
    db: &Db,
    steam_id: &str,
    name: &str,
    avatar: Option<&str>,
    updated_at: i64,
) -> AppResult<()> {
    let name = if name.trim().is_empty() {
        steam_id
    } else {
        name.trim()
    };
    db.conn().execute(
        "INSERT INTO steam_family_owners (steam_id, name, avatar, updated_at)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(steam_id) DO UPDATE SET
           name = CASE
             WHEN excluded.name != excluded.steam_id OR steam_family_owners.name = steam_family_owners.steam_id
             THEN excluded.name
             ELSE steam_family_owners.name
           END,
           avatar = CASE
             WHEN excluded.updated_at >= steam_family_owners.updated_at
             THEN COALESCE(excluded.avatar, steam_family_owners.avatar)
             ELSE COALESCE(steam_family_owners.avatar, excluded.avatar)
           END,
           updated_at = MAX(steam_family_owners.updated_at, excluded.updated_at)",
        params![steam_id, name, avatar, updated_at],
    )?;
    Ok(())
}

pub fn add_game_owners(db: &Db, game_id: i64, steam_ids: &[String]) -> AppResult<()> {
    let conn = db.conn();
    for steam_id in steam_ids {
        conn.execute(
            "INSERT OR IGNORE INTO steam_family_owners (steam_id, name, avatar, updated_at)
             VALUES (?1, ?1, NULL, 0)",
            params![steam_id],
        )?;
        conn.execute(
            "INSERT OR IGNORE INTO game_family_owners (game_id, steam_id) VALUES (?1, ?2)",
            params![game_id, steam_id],
        )?;
    }
    Ok(())
}

pub fn for_game(db: &Db, game_id: i64) -> AppResult<Vec<FamilyOwner>> {
    let conn = db.conn();
    let mut stmt = conn.prepare(
        "SELECT o.steam_id, o.name, o.avatar
         FROM game_family_owners g
         JOIN steam_family_owners o ON o.steam_id = g.steam_id
         WHERE g.game_id = ?1
         ORDER BY LOWER(o.name), o.steam_id",
    )?;
    let rows = stmt
        .query_map([game_id], |r| {
            Ok(FamilyOwner {
                steam_id: r.get(0)?,
                name: r.get(1)?,
                avatar: r.get(2)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn all_by_game(db: &Db) -> AppResult<HashMap<i64, Vec<FamilyOwner>>> {
    let conn = db.conn();
    let mut stmt = conn.prepare(
        "SELECT g.game_id, o.steam_id, o.name, o.avatar
         FROM game_family_owners g
         JOIN steam_family_owners o ON o.steam_id = g.steam_id
         ORDER BY g.game_id, LOWER(o.name), o.steam_id",
    )?;
    let mut map: HashMap<i64, Vec<FamilyOwner>> = HashMap::new();
    let rows = stmt.query_map([], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            FamilyOwner {
                steam_id: r.get(1)?,
                name: r.get(2)?,
                avatar: r.get(3)?,
            },
        ))
    })?;
    for row in rows {
        let (game_id, owner) = row?;
        map.entry(game_id).or_default().push(owner);
    }
    Ok(map)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::games::{upsert_source, NewSource};

    #[test]
    fn stores_and_queries_family_owners_per_game() {
        let db = Db::open_in_memory().unwrap();
        upsert_source(&db, &NewSource::new("steam", "10", "Counter-Strike")).unwrap();
        let game_id = crate::db::games::list(&db, &Default::default()).unwrap()[0].id;

        add_game_owners(
            &db,
            game_id,
            &["76561198000000002".into(), "76561198000000001".into()],
        )
        .unwrap();
        upsert_owner(&db, "76561198000000001", "Zeca", Some("https://a/z.jpg"), 10).unwrap();
        upsert_owner(&db, "76561198000000002", "Ana", Some("https://a/a.jpg"), 10).unwrap();

        let owners = for_game(&db, game_id).unwrap();
        assert_eq!(owners.len(), 2);
        assert_eq!(owners[0].name, "Ana");
        assert_eq!(owners[1].name, "Zeca");
        assert_eq!(all_by_game(&db).unwrap()[&game_id], owners);
    }

    #[test]
    fn upsert_owner_keeps_real_name_and_avatar_when_placeholder_arrives() {
        let db = Db::open_in_memory().unwrap();
        upsert_owner(&db, "76561198000000001", "Dudu", Some("https://a/d.jpg"), 100).unwrap();
        upsert_owner(&db, "76561198000000001", "76561198000000001", None, 200).unwrap();
        upsert_owner(&db, "76561198000000001", "Dudu", Some("outdated-local.jpg"), 0).unwrap();

        upsert_source(&db, &NewSource::new("steam", "10", "CS")).unwrap();
        let game_id = crate::db::games::list(&db, &Default::default()).unwrap()[0].id;
        add_game_owners(&db, game_id, &["76561198000000001".into()]).unwrap();

        let owners = for_game(&db, game_id).unwrap();
        assert_eq!(owners[0].name, "Dudu");
        assert_eq!(owners[0].avatar.as_deref(), Some("https://a/d.jpg"));
    }
}
