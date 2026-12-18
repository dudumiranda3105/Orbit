use std::ffi::OsStr;
use std::fs;
use std::path::{Path, PathBuf};

use crate::error::AppResult;

/// Palavras que, num nome de arquivo, indicam que o `.exe` não é o jogo.
const EXCLUDED: &[&str] = &[
    "setup", "unins", "install", "crash", "report", "redist", "vcredist", "directx", "dxsetup",
    "dotnet", "ue4prereq", "launcherhelper",
];

/// Níveis de subpasta percorridos abaixo da pasta do jogo (0 é a própria pasta).
const MAX_LEVEL: usize = 3;

/// Uma subpasta de jogos e o que foi encontrado nela.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FolderGame {
    pub dir: PathBuf,
    pub exe: Option<PathBuf>,
    pub suggested_name: String,
}

/// Uma entrada por subpasta direta de `root`, em ordem alfabética.
/// Subpastas com nome que não é UTF-8 são puladas.
pub fn scan_games_folder(root: &Path) -> AppResult<Vec<FolderGame>> {
    let mut games = Vec::new();
    for entry in fs::read_dir(root)?.flatten() {
        let Ok(file_type) = entry.file_type() else { continue };
        if !file_type.is_dir() {
            continue;
        }
        let dir = entry.path();
        if dir.file_name().and_then(OsStr::to_str).is_none() {
            continue;
        }
        games.push(FolderGame {
            exe: pick_main_exe(&dir),
            suggested_name: suggest_name(&dir),
            dir,
        });
    }
    games.sort_by(|a, b| a.dir.cmp(&b.dir));
    Ok(games)
}

/// O maior `.exe` até 3 níveis de subpasta que não seja instalador, desinstalador ou pré-requisito.
/// Tamanho em bytes; pastas ilegíveis e entradas que não são UTF-8 são puladas.
pub fn pick_main_exe(dir: &Path) -> Option<PathBuf> {
    let mut best: Option<(u64, PathBuf)> = None;
    collect_exes(dir, 0, &mut best);
    best.map(|(_, path)| path)
}

fn collect_exes(dir: &Path, level: usize, best: &mut Option<(u64, PathBuf)>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let Ok(file_type) = entry.file_type() else { continue };
        let path = entry.path();
        if file_type.is_dir() {
            if level < MAX_LEVEL {
                collect_exes(&path, level + 1, best);
            }
        } else if file_type.is_file() && is_candidate(&entry.file_name()) {
            let Ok(meta) = entry.metadata() else { continue };
            let size = meta.len();
            if best.as_ref().is_none_or(|(s, _)| size > *s) {
                *best = Some((size, path));
            }
        }
    }
}

fn is_candidate(name: &OsStr) -> bool {
    let Some(name) = name.to_str() else { return false };
    let lower = name.to_lowercase();
    lower.ends_with(".exe") && !EXCLUDED.iter().any(|word| lower.contains(word))
}

/// Nome sugerido: sem `[...]` e `(...)`, sem sufixos de versão (`v1.2.3`, `Build 123`, `Update 4`),
/// com pontos e sublinhados trocados por espaço e espaços repetidos removidos.
/// Mantém acentos e a capitalização original.
pub fn suggest_name(dir: &Path) -> String {
    let raw = dir.file_name().and_then(OsStr::to_str).unwrap_or("");
    let stripped = strip_brackets(raw);
    let words: Vec<&str> = stripped.split_whitespace().collect();
    let mut kept: Vec<&str> = Vec::new();
    let mut i = 0;
    while i < words.len() {
        let word = words[i];
        let next_is_number = words
            .get(i + 1)
            .is_some_and(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_digit()));
        if is_version_word(word) {
            i += 1;
        } else if (word.eq_ignore_ascii_case("build") || word.eq_ignore_ascii_case("update")) && next_is_number {
            i += 2;
        } else {
            kept.push(word);
            i += 1;
        }
    }
    let spaced: String = kept
        .join(" ")
        .chars()
        .map(|c| if c == '.' || c == '_' { ' ' } else { c })
        .collect();
    spaced
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .trim_matches(|c: char| c == '-' || c.is_whitespace())
        .to_string()
}

/// `v` seguido de número, com pontos opcionais: `v1`, `v1.2`, `v1.5.78`.
fn is_version_word(word: &str) -> bool {
    let rest = word.strip_prefix(['v', 'V']).unwrap_or("");
    rest.chars().next().is_some_and(|c| c.is_ascii_digit())
        && rest.chars().all(|c| c.is_ascii_digit() || c == '.')
}

/// Remove o conteúdo de `[...]` e `(...)`, inclusive os próprios delimitadores.
fn strip_brackets(text: &str) -> String {
    let mut out = String::new();
    let mut square = 0usize;
    let mut round = 0usize;
    for c in text.chars() {
        match c {
            '[' => square += 1,
            ']' => square = square.saturating_sub(1),
            '(' => round += 1,
            ')' => round = round.saturating_sub(1),
            _ if square == 0 && round == 0 => out.push(c),
            _ => {}
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write_file(path: &Path, size: usize) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, vec![0u8; size]).unwrap();
    }

    #[test]
    fn picks_biggest_real_exe() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("Jogo");
        write_file(&dir.join("setup.exe"), 9000);
        write_file(&dir.join("unins000.exe"), 8000);
        write_file(&dir.join("Game.exe"), 3000);
        write_file(&dir.join("bin").join("Game-Win64-Shipping.exe"), 5000);

        let exe = pick_main_exe(&dir).expect("deveria achar um exe");

        assert_eq!(exe, dir.join("bin").join("Game-Win64-Shipping.exe"));
    }

    #[test]
    fn folder_without_exe_has_none() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("Vazio");
        write_file(&dir.join("leiame.txt"), 10);

        assert_eq!(pick_main_exe(&dir), None);
    }

    #[test]
    fn suggest_name_cleans_release_tags() {
        let name = suggest_name(Path::new(
            "D:/Jogos/Call.of.Duty.4.Modern.Warfare-[FitGirl Repack]",
        ));
        assert_eq!(name, "Call of Duty 4 Modern Warfare");
    }

    #[test]
    fn suggest_name_drops_version_suffix() {
        let name = suggest_name(Path::new("D:/Jogos/Hollow Knight v1.5.78"));
        assert_eq!(name, "Hollow Knight");
    }

    #[test]
    fn suggest_name_drops_brackets_build_update_and_extra_spaces() {
        let name = suggest_name(Path::new("D:/Jogos/  Ação   Total 2 (GOG) [DODI] Build 123 Update 4 "));
        assert_eq!(name, "Ação Total 2");
    }

    #[test]
    fn handles_accents_and_spaces() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("Ação Total 2");
        write_file(&dir.join("jogo ação.exe"), 100);

        assert_eq!(suggest_name(&dir), "Ação Total 2");
        assert_eq!(pick_main_exe(&dir), Some(dir.join("jogo ação.exe")));
    }

    #[test]
    fn scan_returns_one_entry_per_subfolder() {
        let tmp = tempfile::tempdir().unwrap();
        write_file(&tmp.path().join("Alfa").join("a.exe"), 10);
        write_file(&tmp.path().join("Beta").join("leiame.txt"), 10);
        write_file(&tmp.path().join("solto.txt"), 10);

        let games = scan_games_folder(tmp.path()).unwrap();

        assert_eq!(games.len(), 2);
        assert_eq!(games[0].dir, tmp.path().join("Alfa"));
        assert_eq!(games[0].exe, Some(tmp.path().join("Alfa").join("a.exe")));
        assert_eq!(games[0].suggested_name, "Alfa");
        assert_eq!(games[1].dir, tmp.path().join("Beta"));
        assert_eq!(games[1].exe, None);
    }
}
