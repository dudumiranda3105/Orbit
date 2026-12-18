use std::collections::HashMap;
use std::path::{Path, PathBuf};

use keyvalues_parser::Value;
use winreg::enums::HKEY_CURRENT_USER;
use winreg::RegKey;

use crate::error::{AppError, AppResult};

const STEAM_ID64_BASE: u64 = 76_561_197_960_265_728;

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
    pub account_name: String,
    pub most_recent: bool,
    pub timestamp: u64,
    pub avatar_path: Option<PathBuf>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LocalSteamPlaytime {
    pub playtime_minutes: u32,
    pub last_played: Option<i64>,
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
    let vdf = match std::fs::read_to_string(steam_dir.join("steamapps").join("libraryfolders.vdf")) {
        Ok(text) => text,
        // Steam recém-instalada, nunca aberta: ainda não há bibliotecas.
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e.into()),
    };
    let mut games = Vec::new();

    for library in library_paths(&vdf)? {
        let steamapps = library.join("steamapps");
        if !steamapps.is_dir() {
            continue;
        }
        let Ok(entries) = std::fs::read_dir(&steamapps) else { continue };
        for entry in entries {
            let Ok(entry) = entry else { continue };
            let path = entry.path();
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

fn obj_str(obj: &keyvalues_parser::Obj<'_>, target: &str) -> Option<String> {
    obj.iter()
        .find(|(k, _)| k.eq_ignore_ascii_case(target))
        .and_then(|(_, vals)| vals.first())
        .and_then(|v| v.get_str())
        .map(str::to_string)
}

fn obj_child<'a>(
    obj: &'a keyvalues_parser::Obj<'a>,
    target: &str,
) -> Option<&'a keyvalues_parser::Obj<'a>> {
    obj.iter()
        .find(|(k, _)| k.eq_ignore_ascii_case(target))
        .and_then(|(_, vals)| vals.first())
        .and_then(|v| v.get_obj())
}

/// Lista todas as contas locais da Steam em `<steam_dir>/config/loginusers.vdf`,
/// ordenadas pela conta mais recente/AutoLogin primeiro e depois pelo timestamp.
pub fn list_users(steam_dir: &Path) -> Vec<LocalSteamUser> {
    let Ok(text) = std::fs::read_to_string(steam_dir.join("config").join("loginusers.vdf")) else {
        return Vec::new();
    };
    let Ok(vdf) = keyvalues_parser::parse(&text) else {
        return Vec::new();
    };
    let Some(root) = vdf.value.get_obj() else {
        return Vec::new();
    };
    let users = obj_child(root, "users").unwrap_or(root);
    let avatar_dir = steam_dir.join("config").join("avatarcache");

    let mut list = Vec::new();
    for (key, values) in users.iter() {
        if key.is_empty() || !key.chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        for value in values {
            let Some(obj) = value.get_obj() else {
                continue;
            };
            let account_name = obj_str(obj, "AccountName").unwrap_or_default();
            let persona_name = obj_str(obj, "PersonaName")
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| account_name.clone());
            let most_recent = obj_str(obj, "MostRecent").as_deref() == Some("1")
                || obj_str(obj, "AutoLogin").as_deref() == Some("1");
            let timestamp = obj_str(obj, "timestamp")
                .and_then(|t| t.parse::<u64>().ok())
                .unwrap_or(0);
            let avatar_candidate = avatar_dir.join(format!("{key}.png"));
            let avatar_path = avatar_candidate.is_file().then_some(avatar_candidate);
            list.push(LocalSteamUser {
                steam_id: key.to_string(),
                persona_name,
                account_name,
                most_recent,
                timestamp,
                avatar_path,
            });
        }
    }
    list.sort_by(|a, b| {
        b.most_recent
            .cmp(&a.most_recent)
            .then_with(|| b.timestamp.cmp(&a.timestamp))
            .then_with(|| a.steam_id.cmp(&b.steam_id))
    });
    list
}

/// Detecta o usuário local principal/mais recente da Steam a partir de `loginusers.vdf`.
/// O app usa `list_users`; esta função só serve de referência nos testes.
#[cfg(test)]
pub fn detect_user(steam_dir: &Path) -> Option<LocalSteamUser> {
    list_users(steam_dir).into_iter().next()
}

/// Lê o tempo de jogo (`Playtime`, em minutos) e `LastPlayed` salvos localmente para uma conta Steam
/// em `<steam_dir>/userdata/<account_id_32>/config/localconfig.vdf`.
pub fn account_playtime(steam_dir: &Path, steam_id: &str) -> HashMap<u32, LocalSteamPlaytime> {
    let mut map = HashMap::new();
    let Some(account32) = steam_id
        .trim()
        .parse::<u64>()
        .ok()
        .and_then(|id64| id64.checked_sub(STEAM_ID64_BASE))
    else {
        return map;
    };
    let path = steam_dir
        .join("userdata")
        .join(account32.to_string())
        .join("config")
        .join("localconfig.vdf");
    let Ok(text) = std::fs::read_to_string(path) else {
        return map;
    };
    let Ok(vdf) = keyvalues_parser::parse(&text) else {
        return map;
    };
    let Some(root) = vdf.value.get_obj() else {
        return map;
    };
    let Some(apps) = obj_child(root, "Software")
        .and_then(|s| obj_child(s, "Valve"))
        .and_then(|v| obj_child(v, "Steam"))
        .and_then(|s| obj_child(s, "apps"))
    else {
        return map;
    };
    for (key, values) in apps.iter() {
        let Ok(appid) = key.parse::<u32>() else {
            continue;
        };
        for value in values {
            let Some(obj) = value.get_obj() else {
                continue;
            };
            let playtime_minutes = obj_str(obj, "Playtime")
                .and_then(|v| v.parse::<u32>().ok())
                .unwrap_or(0);
            let last_played = obj_str(obj, "LastPlayed")
                .and_then(|v| v.parse::<i64>().ok())
                .filter(|&t| t > 0);
            if playtime_minutes > 0 || last_played.is_some() {
                map.insert(
                    appid,
                    LocalSteamPlaytime {
                        playtime_minutes,
                        last_played,
                    },
                );
            }
        }
    }
    map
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
    fn missing_libraryfolders_means_no_games() {
        let tmp = tempfile::tempdir().unwrap();
        let steam_dir = tmp.path().join("Steam");
        fs::create_dir_all(steam_dir.join("steamapps")).unwrap();

        assert!(installed_games(&steam_dir).unwrap().is_empty());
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

    #[test]
    fn list_users_returns_all_accounts_sorted_with_avatar() {
        let tmp = tempfile::tempdir().unwrap();
        let steam_dir = tmp.path().join("Steam");
        fs::create_dir_all(steam_dir.join("config").join("avatarcache")).unwrap();
        let av = steam_dir
            .join("config")
            .join("avatarcache")
            .join("76561199078333878.png");
        fs::write(&av, b"png").unwrap();
        fs::write(
            steam_dir.join("config").join("loginusers.vdf"),
            r#"
"users"
{
    "76561198246739894"
    {
        "AccountName"   "akenaton711"
        "PersonaName"   "Akenaton71"
        "AutoLogin"     "0"
        "timestamp"     "1795571305"
    }
    "76561199078333878"
    {
        "AccountName"   "ysoftzx"
        "PersonaName"   "iSoft"
        "AutoLogin"     "1"
        "timestamp"     "1797610391"
    }
    "76561199701613661"
    {
        "AccountName"   "dudinha_018"
        "PersonaName"   "Dudinha"
        "AutoLogin"     "0"
        "timestamp"     "1794608464"
    }
}
"#,
        )
        .unwrap();

        let users = list_users(&steam_dir);
        assert_eq!(users.len(), 3);
        assert_eq!(users[0].steam_id, "76561199078333878");
        assert_eq!(users[0].persona_name, "iSoft");
        assert_eq!(users[0].account_name, "ysoftzx");
        assert!(users[0].most_recent);
        assert_eq!(users[0].avatar_path.as_deref(), Some(av.as_path()));
        assert_eq!(users[1].steam_id, "76561198246739894");
        assert_eq!(users[2].steam_id, "76561199701613661");
    }

    #[test]
    fn account_playtime_reads_localconfig_vdf() {
        let tmp = tempfile::tempdir().unwrap();
        let steam_dir = tmp.path().join("Steam");
        let cfg_dir = steam_dir
            .join("userdata")
            .join("1118068150")
            .join("config");
        fs::create_dir_all(&cfg_dir).unwrap();
        fs::write(
            cfg_dir.join("localconfig.vdf"),
            r#"
"UserLocalConfigStore"
{
    "Software"
    {
        "Valve"
        {
            "Steam"
            {
                "apps"
                {
                    "526870"
                    {
                        "LastPlayed"    "1795119624"
                        "Playtime"      "942"
                    }
                    "418370"
                    {
                        "Playtime"      "660"
                    }
                }
            }
        }
    }
}
"#,
        )
        .unwrap();

        let pt = account_playtime(&steam_dir, "76561199078333878");
        assert_eq!(
            pt.get(&526870),
            Some(&LocalSteamPlaytime {
                playtime_minutes: 942,
                last_played: Some(1795119624)
            })
        );
        assert_eq!(
            pt.get(&418370),
            Some(&LocalSteamPlaytime {
                playtime_minutes: 660,
                last_played: None
            })
        );
    }
}
