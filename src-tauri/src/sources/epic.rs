//! Jogos instalados pelo Epic Games Launcher, lidos dos manifestos `.item`.

use std::path::{Path, PathBuf};

use crate::error::AppResult;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EpicGame {
    pub app_name: String,
    pub name: String,
    pub install_dir: PathBuf,
    pub exe: PathBuf,
    pub launch_uri: String,
}

/// Pasta padrão dos manifestos do Epic Games Launcher.
pub const DEFAULT_MANIFESTS_DIR: &str = r"C:\ProgramData\Epic\EpicGamesLauncher\Data\Manifests";

#[derive(serde::Deserialize)]
struct Manifest {
    #[serde(rename = "AppName")]
    app_name: Option<String>,
    #[serde(rename = "DisplayName")]
    display_name: Option<String>,
    #[serde(rename = "InstallLocation")]
    install_location: Option<String>,
    #[serde(rename = "LaunchExecutable")]
    launch_executable: Option<String>,
    #[serde(rename = "CatalogNamespace")]
    catalog_namespace: Option<String>,
    #[serde(rename = "CatalogItemId")]
    catalog_item_id: Option<String>,
    #[serde(rename = "bIsIncompleteInstall", default)]
    is_incomplete_install: bool,
}

/// Lê os `.item` da pasta. Pasta inexistente significa Epic não instalado (lista vazia).
/// Manifesto ilegível, malformado, incompleto ou sem campos essenciais é pulado.
pub fn installed_games(manifests_dir: &Path) -> AppResult<Vec<EpicGame>> {
    let entries = match std::fs::read_dir(manifests_dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e.into()),
    };

    let mut games = Vec::new();
    for entry in entries {
        let Ok(entry) = entry else { continue };
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("item") {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(&path) else { continue };
        let Ok(m) = serde_json::from_str::<Manifest>(&text) else { continue };
        if m.is_incomplete_install {
            continue;
        }
        let (Some(app_name), Some(install), Some(launch), Some(ns), Some(item)) = (
            m.app_name,
            m.install_location,
            m.launch_executable,
            m.catalog_namespace,
            m.catalog_item_id,
        ) else {
            continue;
        };
        let install_dir = PathBuf::from(install);
        games.push(EpicGame {
            name: m.display_name.unwrap_or_else(|| app_name.clone()),
            exe: install_dir.join(launch),
            install_dir,
            launch_uri: format!(
                "com.epicgames.launcher://apps/{ns}%3A{item}%3A{app_name}?action=launch&silent=true"
            ),
            app_name,
        });
    }
    games.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(games)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    fn fixtures() -> &'static Path {
        Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/epic"))
    }

    #[test]
    fn epic_reads_manifest_and_builds_launch_uri() {
        let games = installed_games(fixtures()).unwrap();
        let hades = games
            .iter()
            .find(|g| g.app_name == "fake-app-hades-01")
            .expect("manifesto do Hades lido");
        assert_eq!(hades.name, "Hades (fixture)");
        assert_eq!(hades.install_dir, PathBuf::from(r"D:\Jogos\Ação 2\Hades"));
        assert_eq!(
            hades.exe,
            PathBuf::from(r"D:\Jogos\Ação 2\Hades\Binaries\Win64\Hades.exe")
        );
        assert_eq!(
            hades.launch_uri,
            "com.epicgames.launcher://apps/fakens01%3Afakeitem0001%3Afake-app-hades-01?action=launch&silent=true"
        );
    }

    #[test]
    fn epic_skips_incomplete_installs() {
        let games = installed_games(fixtures()).unwrap();
        assert!(games.iter().all(|g| g.app_name != "fake-app-incomplete-02"));
    }

    #[test]
    fn epic_skips_malformed_manifests_without_failing_the_list() {
        let games = installed_games(fixtures()).unwrap();
        assert!(games.iter().all(|g| g.app_name != "fake-app-broken-03"));
        assert!(games.iter().any(|g| g.app_name == "fake-app-hades-01"));
    }

    #[test]
    fn epic_missing_folder_means_no_games() {
        let games = installed_games(Path::new(r"Z:\nao-existe-orbit")).unwrap();
        assert!(games.is_empty());
    }
}
