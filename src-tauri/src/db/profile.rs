use super::Db;
use crate::AppResult;
use rusqlite::params;

#[derive(Debug, Clone, PartialEq)]
pub struct SetupItem {
    pub icon: String,
    pub name: String,
    pub kind: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ProfileRow {
    pub name: String,
    pub avatar: Option<String>,
    pub banner: Option<String>,
    pub bio: String,
    pub setup: Vec<SetupItem>,
}

#[derive(Debug, Clone, Default)]
pub struct ProfilePatch {
    pub name: Option<String>,
    pub avatar: Option<Option<String>>,
    pub banner: Option<Option<String>>,
    pub bio: Option<String>,
}

pub fn get(db: &Db) -> AppResult<ProfileRow> {
    let conn = db.conn();
    let (name, avatar, banner, bio) = conn.query_row(
        "SELECT name, avatar, banner, bio FROM profile WHERE id = 1",
        [],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )?;
    let mut st = conn.prepare("SELECT icon, name, kind FROM setup_items ORDER BY position, id")?;
    let setup = st
        .query_map([], |r| Ok(SetupItem { icon: r.get(0)?, name: r.get(1)?, kind: r.get(2)? }))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(ProfileRow { name, avatar, banner, bio, setup })
}

pub fn update(db: &Db, p: &ProfilePatch) -> AppResult<()> {
    let cur = get(db)?;
    db.conn().execute(
        "UPDATE profile SET name = ?1, avatar = ?2, banner = ?3, bio = ?4 WHERE id = 1",
        params![
            p.name.clone().unwrap_or(cur.name),
            p.avatar.clone().unwrap_or(cur.avatar),
            p.banner.clone().unwrap_or(cur.banner),
            p.bio.clone().unwrap_or(cur.bio),
        ],
    )?;
    Ok(())
}

/// Troca a lista inteira, guardando a ordem recebida.
pub fn set_setup(db: &Db, items: &[SetupItem]) -> AppResult<()> {
    let mut conn = db.conn();
    let tx = conn.transaction()?;
    tx.execute("DELETE FROM setup_items", [])?;
    for (pos, it) in items.iter().enumerate() {
        tx.execute(
            "INSERT INTO setup_items (icon, name, kind, position) VALUES (?1, ?2, ?3, ?4)",
            params![it.icon, it.name, it.kind, pos as i64],
        )?;
    }
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(n: &str) -> SetupItem {
        SetupItem { icon: "cpu".into(), name: n.into(), kind: "pc".into() }
    }

    #[test]
    fn default_profile_exists() {
        let db = Db::open_in_memory().unwrap();
        let p = get(&db).unwrap();
        assert!(!p.name.is_empty());
        assert!(p.setup.is_empty());
    }

    #[test]
    fn update_changes_only_given_fields() {
        let db = Db::open_in_memory().unwrap();
        update(&db, &ProfilePatch { name: Some("Dudu".into()), bio: Some("oi".into()), ..Default::default() }).unwrap();
        update(&db, &ProfilePatch { avatar: Some(Some("a.png".into())), ..Default::default() }).unwrap();
        let p = get(&db).unwrap();
        assert_eq!(p.name, "Dudu");
        assert_eq!(p.bio, "oi");
        assert_eq!(p.avatar.as_deref(), Some("a.png"));
        update(&db, &ProfilePatch { avatar: Some(None), ..Default::default() }).unwrap();
        assert_eq!(get(&db).unwrap().avatar, None);
    }

    #[test]
    fn set_setup_replaces_and_keeps_order() {
        let db = Db::open_in_memory().unwrap();
        set_setup(&db, &[item("RTX"), item("Ryzen")]).unwrap();
        set_setup(&db, &[item("Teclado"), item("Mouse"), item("Fone")]).unwrap();
        let names: Vec<_> = get(&db).unwrap().setup.into_iter().map(|s| s.name).collect();
        assert_eq!(names, ["Teclado", "Mouse", "Fone"]);
    }
}
