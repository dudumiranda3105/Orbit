use super::Db;
use crate::{AppError, AppResult};
use rusqlite::{params, OptionalExtension};
use serde::{de::DeserializeOwned, Serialize};

pub fn get<T: DeserializeOwned>(db: &Db, key: &str) -> AppResult<Option<T>> {
    let raw: Option<String> = db
        .conn()
        .query_row("SELECT value FROM settings WHERE key = ?1", params![key], |r| r.get(0))
        .optional()?;
    match raw {
        None => Ok(None),
        Some(text) => serde_json::from_str(&text)
            .map(Some)
            .map_err(|e| AppError::Parse(format!("configuração '{key}' inválida: {e}"))),
    }
}

pub fn set<T: Serialize>(db: &Db, key: &str, value: &T) -> AppResult<()> {
    let text = serde_json::to_string(value).map_err(|e| AppError::Parse(e.to_string()))?;
    db.conn().execute(
        "INSERT INTO settings (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, text],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_and_overwrite() {
        let db = Db::open_in_memory().unwrap();
        assert_eq!(get::<String>(&db, "tema").unwrap(), None);
        set(&db, "tema", &"escuro".to_string()).unwrap();
        assert_eq!(get::<String>(&db, "tema").unwrap().as_deref(), Some("escuro"));
        set(&db, "tema", &"claro".to_string()).unwrap();
        assert_eq!(get::<String>(&db, "tema").unwrap().as_deref(), Some("claro"));
        set(&db, "ids", &vec![1, 2, 3]).unwrap();
        assert_eq!(get::<Vec<i32>>(&db, "ids").unwrap(), Some(vec![1, 2, 3]));
    }

    #[test]
    fn wrong_type_is_a_parse_error() {
        let db = Db::open_in_memory().unwrap();
        set(&db, "k", &"texto").unwrap();
        assert!(matches!(get::<i32>(&db, "k"), Err(crate::AppError::Parse(_))));
    }
}
