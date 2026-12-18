//! Leitor do `achievements.ini` do CODEX e do RUNE (mesmo formato).
#![allow(dead_code)]

use std::path::Path;

use crate::error::{AppError, AppResult};

use super::{read_text, EmuUnlock};

/// Lê as seções `[<api>]` com `Achieved=1`; ignora `[SteamAchievements]`.
pub fn read_file(path: &Path) -> AppResult<Vec<EmuUnlock>> {
    // CRLF vira LF para o parser não depender do tratamento de fim de linha.
    let text = read_text(path)?.replace("\r\n", "\n");
    let ini = ini::Ini::load_from_str(&text)
        .map_err(|e| AppError::Parse(format!("achievements.ini: {e}")))?;
    let mut out = Vec::new();
    for (section, props) in ini.iter() {
        let Some(api) = section else {
            continue;
        };
        if api == "SteamAchievements" || props.get("Achieved").map(str::trim) != Some("1") {
            continue;
        }
        let unlocked_at = props
            .get("UnlockTime")
            .and_then(|s| s.trim().parse::<i64>().ok())
            .unwrap_or(0);
        out.push(EmuUnlock { api_name: api.to_string(), unlocked_at });
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::AppError;
    use std::fs;
    use std::path::PathBuf;

    fn fixture() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/emu/codex/7940/achievements.ini")
    }

    fn write_tmp(content: &[u8]) -> (tempfile::TempDir, PathBuf) {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("achievements.ini");
        fs::write(&file, content).unwrap();
        (tmp, file)
    }

    #[test]
    fn codex_reads_achieved_with_time() {
        let got = read_file(&fixture()).unwrap();
        assert_eq!(
            got,
            vec![EmuUnlock { api_name: "ACH_WIN".into(), unlocked_at: 1734480000 }]
        );
    }

    #[test]
    fn codex_handles_bom_and_crlf() {
        let content = "\u{feff}[ACH_WIN]\r\nAchieved=1\r\nUnlockTime=1734480000\r\n\r\n[SteamAchievements]\r\nCount=1\r\n";
        let (_tmp, file) = write_tmp(content.as_bytes());
        let got = read_file(&file).unwrap();
        assert_eq!(
            got,
            vec![EmuUnlock { api_name: "ACH_WIN".into(), unlocked_at: 1734480000 }]
        );
    }

    #[test]
    fn codex_missing_unlock_time_is_zero() {
        let (_tmp, file) = write_tmp(b"[ACH_WIN]\r\nAchieved=1\r\n");
        let got = read_file(&file).unwrap();
        assert_eq!(got, vec![EmuUnlock { api_name: "ACH_WIN".into(), unlocked_at: 0 }]);
    }

    #[test]
    fn codex_skips_achieved_zero() {
        let (_tmp, file) = write_tmp(b"[ACH_A]\nAchieved=0\nUnlockTime=0\n");
        assert!(read_file(&file).unwrap().is_empty());
    }

    #[test]
    fn codex_empty_file_gives_no_unlocks() {
        let (_tmp, file) = write_tmp(b"");
        assert!(read_file(&file).unwrap().is_empty());
    }

    #[test]
    fn half_written_ini_is_an_error_not_a_panic() {
        let (_tmp, file) = write_tmp(b"[ACH_WIN\nAchieved=1\nUnlockTi");
        let r = read_file(&file);
        assert!(matches!(r, Err(AppError::Parse(_))), "{r:?}");
    }
}
