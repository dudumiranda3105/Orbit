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

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LocalSteamUser {
    pub steam_id: String,
    pub persona_name: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CachedSteamArt {
    pub cover: Option<PathBuf>,
    pub hero: Option<PathBuf>,
    pub logo: Option<PathBuf>,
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
                Ok(game) if game.appid == 228980 => continue,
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

/// Detecta o usuário local da Steam a partir de `<steam_dir>/config/loginusers.vdf`,
/// preferindo a conta com `"MostRecent" == "1"` (ou a primeira disponível).
pub fn detect_user(steam_dir: &Path) -> Option<LocalSteamUser> {
    let text = std::fs::read_to_string(steam_dir.join("config").join("loginusers.vdf")).ok()?;
    let vdf = keyvalues_parser::parse(&text).ok()?;
    let root = vdf.value.get_obj()?;
    let users = root
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case("users"))
        .and_then(|(_, vals)| vals.first())
        .and_then(|v| v.get_obj())
        .unwrap_or(root);

    let get_field = |obj: &keyvalues_parser::Obj<'_>, target: &str| -> Option<String> {
        obj.iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(target))
            .and_then(|(_, vals)| vals.first())
            .and_then(|v| v.get_str())
            .map(str::to_string)
    };

    let mut fallback: Option<LocalSteamUser> = None;
    for (key, values) in users.iter() {
        if key.is_empty() || !key.chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        for value in values {
            let Some(obj) = value.get_obj() else {
                continue;
            };
            let persona_name = get_field(obj, "PersonaName")
                .or_else(|| get_field(obj, "AccountName"))
                .unwrap_or_default();
            let candidate = LocalSteamUser {
                steam_id: key.to_string(),
                persona_name,
            };
            if get_field(obj, "MostRecent").as_deref() == Some("1") {
                return Some(candidate);
            }
            if fallback.is_none() {
                fallback = Some(candidate);
            }
        }
    }
    fallback
}

/// Busca artes em cache local da Steam em `<steam_dir>/appcache/librarycache/<appid>/`
/// (incluindo 1 nível de subpastas hash) e no nível raiz de `librarycache/`.
pub fn cached_art(steam_dir: &Path, appid: u32) -> CachedSteamArt {
    let cache_root = steam_dir.join("appcache").join("librarycache");
    let app_dir = cache_root.join(appid.to_string());

    let mut search_dirs = Vec::new();
    if app_dir.is_dir() {
        search_dirs.push(app_dir.clone());
        if let Ok(entries) = std::fs::read_dir(&app_dir) {
            let mut subdirs: Vec<PathBuf> = entries
                .filter_map(Result::ok)
                .map(|e| e.path())
                .filter(|p| p.is_dir())
                .collect();
            subdirs.sort();
            search_dirs.extend(subdirs);
        }
    }

    let find_in_app = |names: &[&str]| -> Option<PathBuf> {
        for name in names {
            for dir in &search_dirs {
                let candidate = dir.join(name);
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
        None
    };

    let find_in_root = |names: &[String]| -> Option<PathBuf> {
        for name in names {
            for base in [&cache_root, &app_dir] {
                let candidate = base.join(name);
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
        None
    };

    let cover = find_in_app(&[
        "library_capsule.jpg",
        "library_600x900.jpg",
        "library_capsule_2x.jpg",
        "library_header.jpg",
    ])
    .or_else(|| {
        find_in_root(&[
            format!("{appid}_library_600x900.jpg"),
            format!("{appid}_header.jpg"),
        ])
    });

    let hero = find_in_app(&["library_hero.jpg"])
        .or_else(|| find_in_root(&[format!("{appid}_library_hero.jpg")]));

    let logo =
        find_in_app(&["logo.png"]).or_else(|| find_in_root(&[format!("{appid}_logo.png")]));

    CachedSteamArt { cover, hero, logo }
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

    #[test]
    fn skips_steamworks_common_redistributables() {
        let tmp = tempfile::tempdir().unwrap();
        let library = tmp.path().join("Jogos");
        let steam_dir = tmp.path().join("Steam");
        fs::create_dir_all(library.join("steamapps")).unwrap();
        let redist = SATISFACTORY_MANIFEST
            .replace("526870", "228980")
            .replace("Satisfactory", "Steamworks Common Redistributables");
        fs::write(
            library.join("steamapps").join("appmanifest_228980.acf"),
            redist,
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
            .replace("__LIBRARY_2__", &vdf_path(&tmp.path().join("ausente")));
        fs::write(steam_dir.join("steamapps").join("libraryfolders.vdf"), vdf).unwrap();

        let games = installed_games(&steam_dir).unwrap();
        assert_eq!(games.len(), 1);
        assert_eq!(games[0].appid, 526870);
    }

    #[test]
    fn detect_user_prefers_most_recent_entry() {
        let tmp = tempfile::tempdir().unwrap();
        let steam_dir = tmp.path().join("Steam");
        fs::create_dir_all(steam_dir.join("config")).unwrap();
        fs::write(
            steam_dir.join("config").join("loginusers.vdf"),
            r#"
"users"
{
    "76561198000000001"
    {
        "AccountName"       "antigo"
        "PersonaName"       "Jogador Antigo"
        "MostRecent"        "0"
    }
    "76561198000000002"
    {
        "AccountName"       "atual"
        "PersonaName"       "Dudu"
        "MostRecent"        "1"
    }
}
"#,
        )
        .unwrap();

        let user = detect_user(&steam_dir).unwrap();
        assert_eq!(user.steam_id, "76561198000000002");
        assert_eq!(user.persona_name, "Dudu");
    }

    #[test]
    fn cached_art_finds_assets_inside_hash_subfolders() {
        let tmp = tempfile::tempdir().unwrap();
        let steam_dir = tmp.path().join("Steam");
        let hash_dir = steam_dir
            .join("appcache")
            .join("librarycache")
            .join("4162040")
            .join("8f9a1b2c3d4e5f");
        fs::create_dir_all(&hash_dir).unwrap();
        let capsule = hash_dir.join("library_capsule.jpg");
        let hero = hash_dir.join("library_hero.jpg");
        let logo = hash_dir.join("logo.png");
        fs::write(&capsule, b"jpg-cover").unwrap();
        fs::write(&hero, b"jpg-hero").unwrap();
        fs::write(&logo, b"png-logo").unwrap();

        let art = cached_art(&steam_dir, 4162040);
        assert_eq!(art.cover.as_deref(), Some(capsule.as_path()));
        assert_eq!(art.hero.as_deref(), Some(hero.as_path()));
        assert_eq!(art.logo.as_deref(), Some(logo.as_path()));
    }
}
