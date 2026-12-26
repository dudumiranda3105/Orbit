//! Leitores de arquivos de conquistas de emuladores (Goldberg, CODEX, RUNE).

use rusqlite::OptionalExtension;
use std::fs;
use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::db::achievements::SchemaAch;
use crate::error::{AppError, AppResult};

pub mod codex;
pub mod goldberg;
pub mod places;

const MAX_DEPTH: usize = 4;
const BOM: &[u8] = &[0xEF, 0xBB, 0xBF];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Emulator {
    Goldberg,
    Codex,
    Rune,
}

impl Emulator {
    pub fn label(self) -> &'static str {
        match self {
            Emulator::Goldberg => "Goldberg",
            Emulator::Codex => "CODEX",
            Emulator::Rune => "RUNE",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EmuSave {
    pub emulator: Emulator,
    pub appid: u32,
    pub file: PathBuf,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EmuUnlock {
    pub api_name: String,
    pub unlocked_at: i64,
}

/// Procura saves de emulador até 4 níveis dentro de `root`.
pub fn discover(root: &Path) -> Vec<EmuSave> {
    let mut out = Vec::new();
    walk(root, root, 0, &mut out);
    out
}

fn walk(root: &Path, dir: &Path, depth: usize, out: &mut Vec<EmuSave>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let subdirs: Vec<PathBuf> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_dir() && !p.is_symlink())
        .collect();

    if let Some(appid) = dir
        .file_name()
        .and_then(|n| n.to_str())
        .and_then(|n| n.parse::<u32>().ok())
    {
        let json = dir.join("achievements.json");
        if json.is_file() {
            out.push(EmuSave { emulator: Emulator::Goldberg, appid, file: json });
        }
        let ini = dir.join("achievements.ini");
        if ini.is_file() {
            let emulator = if is_rune_dir(root, dir) { Emulator::Rune } else { Emulator::Codex };
            out.push(EmuSave { emulator, appid, file: ini });
        }
    }

    if depth < MAX_DEPTH {
        for sub in subdirs {
            walk(root, &sub, depth + 1, out);
        }
    }
}

fn is_rune_dir(root: &Path, dir: &Path) -> bool {
    let root_is_rune = root
        .file_name()
        .and_then(|s| s.to_str())
        .is_some_and(|s| s.eq_ignore_ascii_case("RUNE"));
    if root_is_rune {
        return true;
    }
    let rel = dir.strip_prefix(root).unwrap_or(dir);
    if rel.as_os_str().is_empty() {
        // A pasta configurada já é a do appid (ex.: `...\RUNE\1451810`): olha acima dela.
        return root.parent().is_some_and(has_rune_ancestor);
    }
    has_rune_ancestor(rel)
}

fn has_rune_ancestor(dir: &Path) -> bool {
    dir.components()
        .any(|c| c.as_os_str().to_str().is_some_and(|s| s.eq_ignore_ascii_case("RUNE")))
}

/// Lê as conquistas desbloqueadas de um save.
pub fn read_unlocks(save: &EmuSave) -> AppResult<Vec<EmuUnlock>> {
    match save.emulator {
        Emulator::Goldberg => goldberg::read_file(&save.file),
        Emulator::Codex | Emulator::Rune => codex::read_file(&save.file),
    }
}

/// Lê `steam_settings/achievements.json` e o appid de um jogo.
pub fn local_schema(game_dir: &Path) -> Option<(Option<u32>, Vec<SchemaAch>)> {
    let settings = game_dir.join("steam_settings");
    let list: Vec<Value> = serde_json::from_str(&read_text(&settings.join("achievements.json")).ok()?).ok()?;

    let appid = [settings.join("steam_appid.txt"), game_dir.join("steam_appid.txt")]
        .iter()
        .find_map(|p| read_text(p).ok().and_then(|t| t.trim().parse::<u32>().ok()));

    let mut out = Vec::new();
    for item in &list {
        let Some(api) = item.get("name").and_then(Value::as_str) else {
            continue;
        };
        let name = item
            .get("displayName")
            .and_then(pick_lang)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| api.to_string());
        let description = item.get("description").and_then(pick_lang).unwrap_or_default();
        out.push(SchemaAch {
            api_name: api.to_string(),
            name,
            description,
            icon: existing_path(&settings, item.get("icon")),
            icon_gray: existing_path(&settings, item.get("icongray")),
        });
    }
    Some((appid, out))
}

/// Texto puro, ou objeto por idioma: prefere brasileiro, depois português, depois inglês.
fn pick_lang(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => Some(s.clone()),
        Value::Object(map) => ["brazilian", "portuguese", "english"]
            .iter()
            .find_map(|k| map.get(*k).and_then(Value::as_str))
            .map(str::to_string),
        _ => None,
    }
}

fn existing_path(settings: &Path, rel: Option<&Value>) -> Option<String> {
    let rel = rel?.as_str()?;
    if rel.is_empty() {
        return None;
    }
    let file = Path::new(rel);
    if file.components().any(|c| !matches!(c, std::path::Component::Normal(_) | std::path::Component::CurDir)) {
        return None;
    }
    let p = settings.join(file);
    if !p.is_file() || !p.canonicalize().ok()?.starts_with(settings.canonicalize().ok()?) {
        return None;
    }
    Some(p.to_string_lossy().into_owned())
}

/// Apenas imagens copiadas para a pasta autorizada pelo protocolo asset.
pub fn store_schema(db: &crate::db::Db, game: i64, appid: Option<u32>, schema: &[SchemaAch]) -> AppResult<()> {
    {
        // Lista de um número que a pessoa trocou não volta.
        let conn = db.conn();
        let current: Option<u32> = conn
            .query_row("SELECT steam_appid FROM games WHERE id=?", [game], |r| r.get(0))
            .optional()?
            .flatten();
        let other = match (current, appid) {
            (Some(current), Some(appid)) => current != appid,
            (_, None) => !crate::merge::replaced_appids(&conn, game)?.is_empty(),
            _ => false,
        };
        if other {
            return Ok(());
        }
    }
    let database = db.conn().path().map(PathBuf::from);
    let cache = database.as_deref().and_then(Path::parent).map(|dir| {
        let key = appid.map(|id| id.to_string()).unwrap_or_else(|| format!("local-{game}"));
        dir.join("images").join("emu").join(key)
    });
    let copy = |path: &str| -> Option<String> {
        let dir = cache.as_ref()?;
        let src = Path::new(path);
        let ext = src.extension()?.to_str()?.to_ascii_lowercase();
        if !matches!(ext.as_str(), "jpg" | "jpeg" | "png" | "webp" | "gif" | "bmp" | "ico") {
            return None;
        }
        let dest = dir.join(src.file_name()?);
        let bytes = fs::read(src).ok()?;
        if fs::read(&dest).ok().as_ref() != Some(&bytes) {
            fs::create_dir_all(dir).ok()?;
            fs::write(&dest, bytes).ok()?;
        }
        dest.to_str().map(str::to_owned)
    };
    let mut rows = schema.to_vec();
    for item in &mut rows {
        item.icon = item.icon.as_deref().and_then(copy);
        item.icon_gray = item.icon_gray.as_deref().and_then(copy);
    }
    crate::db::achievements::upsert_schema(db, game, &rows)
}

/// Lê um arquivo de texto, tirando o BOM UTF-8 do início.
fn read_text(path: &Path) -> AppResult<String> {
    let raw = fs::read(path)?;
    let body: &[u8] = raw.strip_prefix(BOM).unwrap_or(&raw);
    std::str::from_utf8(body)
        .map(str::to_string)
        .map_err(|e| AppError::Parse(format!("{}: {e}", path.display())))
}

/// Procura saves dentro da pasta do jogo.
pub fn find_near_game(game_dir: &Path) -> Vec<EmuSave> {
    discover(game_dir)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::AppError;
    use std::fs;
    use std::path::Path;

    fn fixtures() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/emu")
    }

    fn real_fixtures() -> PathBuf {
        fixtures().join("real")
    }

    #[test]
    fn discover_finds_goldberg_and_codex_fixtures() {
        let real = real_fixtures();
        let found: Vec<_> = discover(&fixtures())
            .into_iter()
            .filter(|s| !s.file.starts_with(&real))
            .collect();
        assert_eq!(found.len(), 2, "{found:?}");
        assert!(found.iter().any(|s| s.emulator == Emulator::Goldberg && s.appid == 7940));
        assert!(found.iter().any(|s| s.emulator == Emulator::Codex && s.appid == 7940));
    }

    #[test]
    fn rune_is_detected_when_root_is_the_appid_folder_itself() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("RUNE").join("1451810");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("achievements.ini"), "[ACH_A]\nAchieved=1\n").unwrap();
        let found = discover(&dir);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].emulator, Emulator::Rune);
    }

    #[test]
    fn rune_is_detected_by_ancestor_folder() {
        let tmp = tempfile::tempdir().unwrap();
        let rune = tmp.path().join("RUNE").join("Jogos Ação").join("1234");
        fs::create_dir_all(&rune).unwrap();
        fs::write(rune.join("achievements.ini"), "[ACH_A]\nAchieved=1\n").unwrap();

        let codex = tmp.path().join("Outro").join("5678");
        fs::create_dir_all(&codex).unwrap();
        fs::write(codex.join("achievements.ini"), "[ACH_A]\nAchieved=1\n").unwrap();

        let mut found = discover(tmp.path());
        found.sort_by_key(|s| s.appid);
        assert_eq!(found.len(), 2, "{found:?}");
        assert_eq!(found[0].emulator, Emulator::Rune);
        assert_eq!(found[0].appid, 1234);
        assert_eq!(found[1].emulator, Emulator::Codex);
        assert_eq!(found[1].appid, 5678);
    }

    #[test]
    fn local_schema_prefers_brazilian_name() {
        let (appid, schema) = local_schema(&fixtures().join("game")).expect("schema");
        assert_eq!(appid, Some(7940));
        assert_eq!(schema.len(), 2);
        assert_eq!(schema[0].api_name, "ACH_WIN");
        assert_eq!(schema[0].name, "Vencedor");
        assert_eq!(schema[0].description, "Win the game");
        assert_eq!(schema[1].name, "Loser");
        assert_eq!(schema[1].description, "Lose the game");
    }

    #[test]
    fn paths_with_accents_and_spaces_work() {
        let tmp = tempfile::tempdir().unwrap();
        let game = tmp.path().join("Jogos Ação 2").join("Call of Duty® 4");
        let settings = game.join("steam_settings");
        fs::create_dir_all(settings.join("icons")).unwrap();
        fs::write(settings.join("icons").join("win.jpg"), b"x").unwrap();
        fs::write(
            settings.join("achievements.json"),
            r#"[{"name":"ACH_WIN","displayName":"Vitória","icon":"icons/win.jpg"}]"#,
        )
        .unwrap();

        let (appid, schema) = local_schema(&game).expect("schema");
        assert_eq!(appid, None);
        assert_eq!(schema[0].name, "Vitória");
        let icon = schema[0].icon.clone().expect("icon");
        assert!(Path::new(&icon).is_absolute());
        assert!(Path::new(&icon).exists());
        assert_eq!(schema[0].icon_gray, None);
        assert_eq!(schema[0].description, "");
    }

    #[test]
    fn half_written_file_is_an_error_not_a_panic() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("7940");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("achievements.json"), r#"{ "ACH_WIN": { "earned": tr"#).unwrap();
        let save = EmuSave {
            emulator: Emulator::Goldberg,
            appid: 7940,
            file: dir.join("achievements.json"),
        };
        let r = read_unlocks(&save);
        assert!(matches!(r, Err(AppError::Parse(_))), "{r:?}");
    }

    #[test]
    fn real_files_are_read_rune_empty_pc_save() {
        let found = discover(&real_fixtures().join("RUNE"));
        let save = found
            .iter()
            .find(|s| s.appid == 1451810)
            .expect("RUNE/1451810 save discovered");
        assert_eq!(save.emulator, Emulator::Rune);
        let unlocks = read_unlocks(save).expect("empty RUNE save reads cleanly");
        assert!(unlocks.is_empty(), "{unlocks:?}");
    }

    #[test]
    fn real_files_are_read_rune_with_progress_fields() {
        let found = discover(&real_fixtures());
        let save = found
            .iter()
            .find(|s| s.emulator == Emulator::Rune && s.appid == 7940)
            .expect("RUNE/7940 save discovered");
        let unlocks = read_unlocks(save).expect("RUNE save with progress fields reads cleanly");
        assert_eq!(
            unlocks,
            vec![EmuUnlock { api_name: "ACH_A".into(), unlocked_at: 1766000000 }]
        );
    }

    #[test]
    fn real_files_are_read_goldberg_with_extra_fields() {
        let found = discover(&real_fixtures());
        let save = found
            .iter()
            .find(|s| s.emulator == Emulator::Goldberg && s.appid == 7940)
            .expect("goldberg/7940 save discovered");
        let mut unlocks = read_unlocks(save).expect("Goldberg save with extra fields reads cleanly");
        unlocks.sort_by(|a, b| a.api_name.cmp(&b.api_name));
        assert_eq!(
            unlocks,
            vec![
                EmuUnlock { api_name: "ACH_FIRST_WIN".into(), unlocked_at: 1766000000 },
                EmuUnlock { api_name: "ACH_MARATHON".into(), unlocked_at: 1766003600 },
            ]
        );
    }
}

#[cfg(test)]
mod cache_tests {
    use super::*;
    #[test]
    fn copies_local_icons_into_app_data() {
        let root = tempfile::tempdir().unwrap();
        let game = root.path().join("game");
        let dir = game.join("steam_settings");
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("achievements.json"),
            r#"[{"name":"A","icon":"win.png","icongray":"missing.png"}]"#,
        )
        .unwrap();
        fs::write(dir.join("win.png"), b"first").unwrap();
        let db = crate::db::Db::open(&root.path().join("orbit.db")).unwrap();
        crate::db::games::upsert_source(
            &db,
            &crate::db::games::NewSource::new("folder", "1", "Game"),
        )
        .unwrap();
        let (_, schema) = local_schema(&game).unwrap();
        store_schema(&db, 1, Some(42), &schema).unwrap();
        let dest = root
            .path()
            .join("images")
            .join("emu")
            .join("42")
            .join("win.png");
        let rows = crate::db::achievements::for_game(&db, 1).unwrap();
        assert_eq!(rows[0].icon.as_deref(), dest.to_str());
        assert!(rows[0].icon_gray.is_none());
        assert_eq!(fs::read(&dest).unwrap(), b"first");
        let time = dest.metadata().unwrap().modified().unwrap();
        store_schema(&db, 1, Some(42), &schema).unwrap();
        assert_eq!(time, dest.metadata().unwrap().modified().unwrap());
        fs::write(dir.join("win.png"), b"other").unwrap();
        store_schema(&db, 1, Some(42), &schema).unwrap();
        assert_eq!(fs::read(dest).unwrap(), b"other");
    }
}
pub mod metadata;
