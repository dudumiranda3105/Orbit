//! Leitor do `achievements.json` do Goldberg Steam Emulator.
#![allow(dead_code)]

use std::path::Path;

use serde_json::Value;

use crate::error::{AppError, AppResult};

use super::{read_text, EmuUnlock};

/// Lê só as conquistas com `"earned": true`.
pub fn read_file(path: &Path) -> AppResult<Vec<EmuUnlock>> {
    let text = read_text(path)?;
    let value: Value = serde_json::from_str(&text)
        .map_err(|e| AppError::Parse(format!("achievements.json: {e}")))?;
    let obj = value
        .as_object()
        .ok_or_else(|| AppError::Parse("achievements.json: raiz não é um objeto".into()))?;
    Ok(obj
        .iter()
        .filter(|(_, v)| v.get("earned").and_then(Value::as_bool) == Some(true))
        .map(|(api, v)| EmuUnlock {
            api_name: api.clone(),
            unlocked_at: v.get("earned_time").and_then(Value::as_i64).unwrap_or(0),
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::AppError;
    use std::fs;
    use std::path::PathBuf;

    fn fixture() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/emu/goldberg/7940/achievements.json")
    }

    #[test]
    fn goldberg_reads_only_earned() {
        let got = read_file(&fixture()).unwrap();
        assert_eq!(
            got,
            vec![EmuUnlock { api_name: "ACH_WIN".into(), unlocked_at: 1734480000 }]
        );
    }

    #[test]
    fn goldberg_strips_utf8_bom() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("achievements.json");
        let original = fs::read(fixture()).unwrap();
        let mut with_bom = vec![0xEF, 0xBB, 0xBF];
        with_bom.extend_from_slice(&original);
        fs::write(&file, with_bom).unwrap();
        let got = read_file(&file).unwrap();
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].api_name, "ACH_WIN");
    }

    #[test]
    fn half_written_file_is_an_error_not_a_panic() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("achievements.json");
        fs::write(&file, r#"{ "ACH_WIN": { "earned": true, "earned_ti"#).unwrap();
        let r = read_file(&file);
        assert!(matches!(r, Err(AppError::Parse(_))), "{r:?}");
    }

    #[test]
    fn empty_file_is_an_error_not_a_panic() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("achievements.json");
        fs::write(&file, b"").unwrap();
        let r = read_file(&file);
        assert!(matches!(r, Err(AppError::Parse(_))), "{r:?}");
    }
}
