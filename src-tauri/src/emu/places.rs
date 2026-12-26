//! Pastas onde os emuladores costumam gravar as conquistas.

use std::path::{Path, PathBuf};

use crate::db::{folders, settings, Db};
use crate::tracker::normalized;
use crate::AppResult;

/// Chave em `settings` com os lugares que a pessoa mandou o Orbit não procurar mais.
const IGNORED: &str = "autoFolderIgnored";

pub fn known_places() -> Vec<PathBuf> {
    let var = |name| std::env::var_os(name).map(PathBuf::from);
    places(var("APPDATA"), var("PUBLIC"))
}

fn places(appdata: Option<PathBuf>, public: Option<PathBuf>) -> Vec<PathBuf> {
    let mut out = vec![];
    if let Some(dir) = appdata {
        out.extend(["Goldberg SteamEmu Saves", "GSE Saves"].map(|name| dir.join(name)));
    }
    if let Some(dir) = public {
        let steam = dir.join("Documents").join("Steam");
        out.extend(["CODEX", "RUNE"].map(|name| steam.join(name)));
    }
    out
}

fn auto_key(id: i64) -> String {
    format!("autoFolder:{id}")
}

pub fn is_auto(db: &Db, id: i64) -> AppResult<bool> {
    Ok(settings::get(db, &auto_key(id))?.unwrap_or(false))
}

fn ignored(db: &Db) -> AppResult<Vec<String>> {
    Ok(settings::get(db, IGNORED)?.unwrap_or_default())
}

/// Mesmo caminho, sem ligar para maiúsculas nem para o tipo de barra.
pub fn same(a: &str, b: &str) -> bool {
    normalized(Path::new(a)) == normalized(Path::new(b))
}

/// Cadastra os lugares que existem e devolve só os ids novos.
pub fn register(db: &Db, places: &[PathBuf]) -> AppResult<Vec<i64>> {
    let mut new = vec![];
    for place in places.iter().filter(|p| p.is_dir()) {
        let Some(path) = place.to_str() else { continue };
        // Pastas antes da lista de ignoradas: `forget` grava a lista antes de a linha sair.
        let games = folders::list(db, "games")?;
        let watched = folders::list(db, "achievements")?;
        let dir = normalized(place);
        // Dentro de uma já observada, ou em volta de uma que a pessoa desligou.
        if games.iter().any(|f| same(&f.path, path))
            || watched.iter().any(|f| {
                let folder = normalized(Path::new(&f.path));
                dir.starts_with(&folder) || (!f.enabled && folder.starts_with(&dir))
            })
            || ignored(db)?.iter().any(|p| same(p, path))
        {
            continue;
        }
        let id = folders::add(db, "achievements", path)?;
        settings::set(db, &auto_key(id), &true)?;
        new.push(id);
    }
    Ok(new)
}

/// Antes de tirar uma pasta: se ela foi achada sozinha, o Orbit não a procura mais.
pub fn forget(db: &Db, id: i64) -> AppResult<()> {
    if !is_auto(db, id)? {
        return Ok(());
    }
    if let Some(folder) = folders::list(db, "achievements")?.into_iter().find(|f| f.id == id) {
        let mut list = ignored(db)?;
        if !list.iter().any(|p| same(p, &folder.path)) {
            list.push(folder.path);
            settings::set(db, IGNORED, &list)?;
        }
    }
    settings::set(db, &auto_key(id), &false)
}

/// Cadastro feito pela pessoa: o caminho volta a valer.
pub fn allow(db: &Db, path: &str) -> AppResult<()> {
    let mut list = ignored(db)?;
    let before = list.len();
    list.retain(|p| !same(p, path));
    if list.len() != before {
        settings::set(db, IGNORED, &list)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn setup() -> (Db, tempfile::TempDir, Vec<PathBuf>) {
        let tmp = tempfile::tempdir().unwrap();
        let list = places(Some(tmp.path().join("appdata")), Some(tmp.path().join("public")));
        (Db::open_in_memory().unwrap(), tmp, list)
    }
    fn paths(db: &Db) -> Vec<String> {
        folders::list(db, "achievements").unwrap().into_iter().map(|f| f.path).collect()
    }

    #[test]
    fn lists_the_four_usual_places() {
        let got = places(Some("C:\\A".into()), Some("C:\\P".into()));
        assert_eq!(
            got,
            [
                "C:\\A\\Goldberg SteamEmu Saves",
                "C:\\A\\GSE Saves",
                "C:\\P\\Documents\\Steam\\CODEX",
                "C:\\P\\Documents\\Steam\\RUNE",
            ]
            .map(PathBuf::from)
        );
        assert!(places(None, None).is_empty());
    }

    #[test]
    fn registers_only_what_exists_and_only_once() {
        let (db, _tmp, list) = setup();
        fs::create_dir_all(&list[0]).unwrap();
        fs::create_dir_all(&list[3]).unwrap();
        let ids = register(&db, &list).unwrap();
        assert_eq!(ids.len(), 2);
        assert!(ids.iter().all(|&id| is_auto(&db, id).unwrap()));
        assert_eq!(paths(&db), [list[0].to_str().unwrap(), list[3].to_str().unwrap()]);
        assert!(register(&db, &list).unwrap().is_empty());
        assert_eq!(paths(&db).len(), 2);
    }

    #[test]
    fn removed_automatic_folder_does_not_come_back_until_added_by_hand() {
        let (db, _tmp, list) = setup();
        fs::create_dir_all(&list[3]).unwrap();
        let id = register(&db, &list).unwrap()[0];
        forget(&db, id).unwrap();
        folders::remove(&db, id).unwrap();
        assert!(!is_auto(&db, id).unwrap());
        // Outra escrita do mesmo caminho também vale.
        let other = vec![PathBuf::from(list[3].to_str().unwrap().replace('\\', "/").to_uppercase())];
        assert!(register(&db, &other).unwrap().is_empty());
        allow(&db, list[3].to_str().unwrap()).unwrap();
        assert_eq!(register(&db, &list).unwrap().len(), 1);
    }

    #[test]
    fn skips_a_place_around_a_folder_that_was_turned_off() {
        let (db, _tmp, list) = setup();
        let inner = list[3].join("1451810");
        fs::create_dir_all(&inner).unwrap();
        let id = folders::add(&db, "achievements", inner.to_str().unwrap()).unwrap();
        folders::set_enabled(&db, id, false).unwrap();
        assert!(register(&db, &list).unwrap().is_empty());
        folders::set_enabled(&db, id, true).unwrap();
        assert_eq!(register(&db, &list).unwrap().len(), 1);
    }

    #[test]
    fn removing_a_manual_folder_ignores_nothing() {
        let (db, _tmp, list) = setup();
        fs::create_dir_all(&list[3]).unwrap();
        let id = folders::add(&db, "achievements", list[3].to_str().unwrap()).unwrap();
        forget(&db, id).unwrap();
        folders::remove(&db, id).unwrap();
        assert_eq!(register(&db, &list).unwrap().len(), 1);
    }

    #[test]
    fn skips_places_inside_a_registered_folder_or_used_as_another_kind() {
        let (db, tmp, list) = setup();
        fs::create_dir_all(&list[0]).unwrap();
        fs::create_dir_all(&list[3]).unwrap();
        let id = folders::add(&db, "achievements", tmp.path().join("public").to_str().unwrap()).unwrap();
        folders::set_enabled(&db, id, false).unwrap();
        folders::add(&db, "games", &list[0].to_str().unwrap().to_uppercase()).unwrap();
        assert!(register(&db, &list).unwrap().is_empty());
        assert_eq!(paths(&db).len(), 1);
    }
}
