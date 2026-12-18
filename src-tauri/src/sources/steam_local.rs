use std::path::{Path, PathBuf};

use keyvalues_parser::Value;
use winreg::enums::HKEY_CURRENT_USER;
use winreg::RegKey;

use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InstalledSteamGame {
    pub appid: u32,
    pub name: String,
    pub install_dir: PathBuf,
}

/// Pasta de instalação da Steam: registro (`HKCU\Software\Valve\Steam\SteamPath`) e,
/// se não houver, a pasta padrão.
pub fn find_steam_dir() -> Option<PathBuf> {
    let from_registry = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey("Software\\Valve\\Steam")
        .and_then(|key| key.get_value::<String, _>("SteamPath"))
        .ok()
        .map(PathBuf::from);

    from_registry
        .into_iter()
        .chain(std::iter::once(PathBuf::from(r"C:\Program Files (x86)\Steam")))
        .find(|dir| dir.is_dir())
}

/// Jogos instalados em todas as bibliotecas listadas em `steamapps/libraryfolders.vdf`.
/// Biblioteca que não existe mais e manifesto que não lê são pulados.
pub fn installed_games(steam_dir: &Path) -> AppResult<Vec<InstalledSteamGame>> {
    let vdf = std::fs::read_to_string(steam_dir.join("steamapps").join("libraryfolders.vdf"))?;
    let mut games = Vec::new();

    for library in library_paths(&vdf)? {
        let steamapps = library.join("steamapps");
        if !steamapps.is_dir() {
            continue;
        }
        for entry in std::fs::read_dir(&steamapps)? {
            let path = entry?.path();
            let is_manifest = path
                .file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.starts_with("appmanifest_") && name.ends_with(".acf"));
            if !is_manifest {
                continue;
            }
            match read_manifest(&path, &steamapps) {
                Ok(game) => games.push(game),
                Err(err) => eprintln!("manifesto da Steam ignorado ({}): {err}", path.display()),
            }
        }
    }

    Ok(games)
}

/// Caminhos das bibliotecas: entradas numéricas de `libraryfolders`, no formato novo
/// (bloco com `path`) ou no antigo (texto com o caminho).
fn library_paths(text: &str) -> AppResult<Vec<PathBuf>> {
    let vdf = keyvalues_parser::parse(text).map_err(|err| AppError::Parse(err.to_string()))?;
    let libraries = vdf
        .value
        .get_obj()
        .ok_or_else(|| AppError::Parse("libraryfolders.vdf sem bloco".into()))?;

    let mut paths = Vec::new();
    for (key, values) in libraries.iter() {
        if !key.chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        for value in values {
            let path = match value {
                Value::Str(path) => Some(path.to_string()),
                Value::Obj(obj) => obj
                    .get("path")
                    .and_then(|values| values.first())
                    .and_then(|value| value.get_str())
                    .map(str::to_string),
            };
            paths.extend(path.map(PathBuf::from));
        }
    }
    Ok(paths)
}

fn read_manifest(path: &Path, steamapps: &Path) -> AppResult<InstalledSteamGame> {
    let text = std::fs::read_to_string(path)?;
    let vdf = keyvalues_parser::parse(&text).map_err(|err| AppError::Parse(err.to_string()))?;
    let state = vdf
        .value
        .get_obj()
        .ok_or_else(|| AppError::Parse("appmanifest sem bloco AppState".into()))?;

    let field = |name: &str| {
        state
            .get(name)
            .and_then(|values| values.first())
            .and_then(|value| value.get_str())
            .map(str::to_string)
    };
    let missing = |name: &str| AppError::Parse(format!("appmanifest sem \"{name}\""));

    let appid = field("appid")
        .and_then(|appid| appid.parse::<u32>().ok())
        .ok_or_else(|| missing("appid"))?;
    let name = field("name").ok_or_else(|| missing("name"))?;
    let installdir = field("installdir").ok_or_else(|| missing("installdir"))?;

    Ok(InstalledSteamGame {
        appid,
        name,
        install_dir: steamapps.join("common").join(installdir),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    const LIBRARYFOLDERS_TEMPLATE: &str =
        include_str!("../../tests/fixtures/steam/libraryfolders.vdf");
    const SATISFACTORY_MANIFEST: &str =
        include_str!("../../tests/fixtures/steam/steamapps/appmanifest_526870.acf");

    /// Caminho com barras invertidas escapadas, como o VDF da Steam guarda.
    fn vdf_path(path: &Path) -> String {
        path.display().to_string().replace('\\', "\\\\")
    }

    #[test]
    fn reads_installed_games_and_skips_missing_libraries() {
        let tmp = tempfile::tempdir().unwrap();
        let library = tmp.path().join("Jogos Ação");
        let missing = tmp.path().join("pasta-que-nao-existe");
        let steam_dir = tmp.path().join("Steam");
        fs::create_dir_all(library.join("steamapps")).unwrap();
        fs::write(
            library.join("steamapps").join("appmanifest_526870.acf"),
            SATISFACTORY_MANIFEST,
        )
        .unwrap();
        fs::create_dir_all(steam_dir.join("steamapps")).unwrap();
        let vdf = LIBRARYFOLDERS_TEMPLATE
            .replace("__LIBRARY_1__", &vdf_path(&library))
            .replace("__LIBRARY_2__", &vdf_path(&missing));
        fs::write(steam_dir.join("steamapps").join("libraryfolders.vdf"), vdf).unwrap();

        let games = installed_games(&steam_dir).unwrap();

        assert_eq!(games.len(), 1);
        assert_eq!(games[0].appid, 526870);
        assert_eq!(games[0].name, "Satisfactory");
        assert!(games[0]
            .install_dir
            .ends_with(Path::new("steamapps").join("common").join("Satisfactory")));
    }

    #[test]
    fn skips_malformed_manifest_and_keeps_the_others() {
        let tmp = tempfile::tempdir().unwrap();
        let library = tmp.path().join("Jogos");
        let steam_dir = tmp.path().join("Steam");
        fs::create_dir_all(library.join("steamapps")).unwrap();
        fs::write(
            library.join("steamapps").join("appmanifest_1.acf"),
            "\"AppState\" { \"appid\" ",
        )
        .unwrap();
        fs::write(
            library.join("steamapps").join("appmanifest_526870.acf"),
            SATISFACTORY_MANIFEST,
        )
        .unwrap();
        fs::create_dir_all(steam_dir.join("steamapps")).unwrap();
        let vdf = LIBRARYFOLDERS_TEMPLATE
            .replace("__LIBRARY_1__", &vdf_path(&library))
            .replace("__LIBRARY_2__", &vdf_path(&tmp.path().join("sumida")));
        fs::write(steam_dir.join("steamapps").join("libraryfolders.vdf"), vdf).unwrap();

        let games = installed_games(&steam_dir).unwrap();

        assert_eq!(games.len(), 1);
        assert_eq!(games[0].appid, 526870);
    }

    #[test]
    fn find_steam_dir_does_not_panic() {
        let _ = find_steam_dir();
    }
}
