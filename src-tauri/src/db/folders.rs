use super::Db;
use crate::{AppError, AppResult};
use rusqlite::params;

#[derive(Debug, Clone, PartialEq)]
pub struct FolderRow {
    pub id: i64,
    pub kind: String,
    pub path: String,
    pub enabled: bool,
}

pub fn list(db: &Db, kind: &str) -> AppResult<Vec<FolderRow>> {
    let conn = db.conn();
    let mut st = conn.prepare("SELECT id, kind, path, enabled FROM folders WHERE kind = ?1 ORDER BY id")?;
    let rows = st
        .query_map(params![kind], |r| {
            Ok(FolderRow { id: r.get(0)?, kind: r.get(1)?, path: r.get(2)?, enabled: r.get(3)? })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

/// Mesmo tipo e mesmo caminho devolve o id que já existe. Caminho já cadastrado com outro tipo é erro.
pub fn add(db: &Db, kind: &str, path: &str) -> AppResult<i64> {
    let conn = db.conn();
    conn.execute(
        "INSERT INTO folders (kind, path) VALUES (?1, ?2) ON CONFLICT(path) DO NOTHING",
        params![kind, path],
    )?;
    let (id, found): (i64, String) =
        conn.query_row("SELECT id, kind FROM folders WHERE path = ?1", params![path], |r| Ok((r.get(0)?, r.get(1)?)))?;
    if found != kind {
        return Err(AppError::Parse(format!("pasta já cadastrada como '{found}': {path}")));
    }
    Ok(id)
}

pub fn set_enabled(db: &Db, id: i64, enabled: bool) -> AppResult<()> {
    db.conn().execute("UPDATE folders SET enabled = ?2 WHERE id = ?1", params![id, enabled])?;
    Ok(())
}

pub fn remove(db: &Db, id: i64) -> AppResult<()> {
    db.conn().execute("DELETE FROM folders WHERE id = ?1", params![id])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn add_list_toggle_remove() {
        let db = Db::open_in_memory().unwrap();
        let a = add(&db, "games", "D:\\Jogos\\Ação 2").unwrap();
        add(&db, "achievements", "C:\\Users\\x\\AppData\\Goldberg").unwrap();
        let games = list(&db, "games").unwrap();
        assert_eq!(games.len(), 1);
        assert_eq!(games[0].path, "D:\\Jogos\\Ação 2");
        assert!(games[0].enabled);
        set_enabled(&db, a, false).unwrap();
        assert!(!list(&db, "games").unwrap()[0].enabled);
        remove(&db, a).unwrap();
        assert!(list(&db, "games").unwrap().is_empty());
        assert_eq!(list(&db, "achievements").unwrap().len(), 1);
    }

    #[test]
    fn add_same_path_twice_returns_same_id() {
        let db = Db::open_in_memory().unwrap();
        let a = add(&db, "games", "D:\\J").unwrap();
        let b = add(&db, "games", "D:\\J").unwrap();
        assert_eq!(a, b);
    }

    #[test]
    fn invalid_kind_is_rejected_with_check_error() {
        let db = Db::open_in_memory().unwrap();
        assert!(matches!(add(&db, "outro", "D:\\J"), Err(crate::AppError::Db(_))));
    }

    #[test]
    fn same_path_under_other_kind_is_an_error() {
        let db = Db::open_in_memory().unwrap();
        let a = add(&db, "games", "D:\\J").unwrap();
        assert!(matches!(add(&db, "achievements", "D:\\J"), Err(crate::AppError::Parse(_))));
        assert_eq!(list(&db, "games").unwrap()[0].id, a);
        assert!(list(&db, "achievements").unwrap().is_empty());
    }
}
