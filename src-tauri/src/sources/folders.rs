use std::ffi::OsStr;
use std::fs;
use std::path::{Path, PathBuf};

use crate::error::AppResult;
use crate::tracker::normalized;

/// Palavras que, num nome de arquivo, indicam que o `.exe` não é o jogo.
const EXCLUDED: &[&str] = &[
    "setup", "unins", "install", "redist", "vcredist", "directx", "dxsetup", "dotnet", "ue4prereq",
    "launcherhelper", "crashuploader",
];

/// Utilitários de erro, comparados sem `_`, `-` e espaço. "crash" sozinho recusaria jogos.
const CRASH_TOOLS: &[&str] =
    &["crashhandler", "crashreport", "crashpad", "crashsender", "bugreport", "errorreport"];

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
    Ok(subfolders(root)?
        .into_iter()
        .map(|dir| FolderGame {
            exe: pick_main_exe(&dir),
            suggested_name: suggest_name(&dir),
            dir,
        })
        .collect())
}

/// Subpastas diretas de `root` que podem ser um jogo, em ordem, sem olhar dentro delas.
pub fn subfolders(root: &Path) -> AppResult<Vec<PathBuf>> {
    let mut dirs = Vec::new();
    for entry in fs::read_dir(root)?.flatten() {
        let Ok(file_type) = entry.file_type() else { continue };
        if !file_type.is_dir() {
            continue;
        }
        let dir = entry.path();
        let Some(name) = dir.file_name().and_then(OsStr::to_str) else { continue };
        if name.starts_with('$') || name.eq_ignore_ascii_case("System Volume Information") {
            continue;
        }
        dirs.push(dir);
    }
    dirs.sort();
    Ok(dirs)
}

#[cfg(test)]
fn find_appid(dir: &Path) -> Option<u32> {
    find_appid_except(dir, None)
}

/// Número da Steam que o jogo declara em `steam_appid.txt`, até 3 níveis de subpasta. Se houver
/// números diferentes, vale o mais perto do `.exe` principal; em empate, nenhum.
/// Não entra na pasta `except`.
pub fn find_appid_except(dir: &Path, except: Option<&Path>) -> Option<u32> {
    let mut found = Vec::new();
    collect_appids(dir, 0, except.map(normalized).as_deref(), &mut found);
    let (_, first) = found.first()?;
    if found.iter().all(|(_, id)| id == first) {
        return Some(*first);
    }
    let exe = pick_main_exe_except(dir, except)?;
    let home = exe.parent()?;
    let distance = |other: &Path| {
        let common = home.components().zip(other.components()).take_while(|(a, b)| a == b).count();
        home.components().count() + other.components().count() - 2 * common
    };
    let nearest = found.iter().map(|(at, _)| distance(at)).min()?;
    let mut ids = found.iter().filter(|(at, _)| distance(at) == nearest).map(|(_, id)| *id);
    let id = ids.next()?;
    ids.all(|other| other == id).then_some(id)
}

/// Números declarados direto nesta pasta (`steam_appid.txt` e o de `steam_settings`).
pub fn appids_in(dir: &Path) -> impl Iterator<Item = u32> {
    [dir.join("steam_appid.txt"), dir.join("steam_settings").join("steam_appid.txt")]
        .into_iter()
        .filter_map(|file| fs::read_to_string(file).ok())
        .filter_map(|text| text.trim_start_matches('\u{feff}').trim().parse().ok())
        .filter(|id| !matches!(id, 0 | 480))
}

/// Algum lugar da pasta (menos `except`) declara esse número.
pub fn declares_appid(dir: &Path, appid: u32, except: Option<&Path>) -> bool {
    let mut found = vec![];
    collect_appids(dir, 0, except, &mut found);
    found.iter().any(|(_, id)| *id == appid)
}

/// Junta `(pasta, número)`. O 0 e o 480 (jogo de teste da Steam) não identificam nada.
fn collect_appids(dir: &Path, level: usize, except: Option<&Path>, out: &mut Vec<(PathBuf, u32)>) {
    out.extend(appids_in(dir).map(|id| (dir.to_path_buf(), id)));
    if level == MAX_LEVEL {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        // `steam_settings` já foi lida como parte desta pasta.
        if entry.file_type().is_ok_and(|t| t.is_dir())
            && !entry.file_name().eq_ignore_ascii_case("steam_settings")
            && except != Some(normalized(&entry.path()).as_path())
        {
            collect_appids(&entry.path(), level + 1, except, out);
        }
    }
}

/// Tem algum `.exe`, mesmo que seja só instalador.
pub fn has_exe(dir: &Path) -> bool {
    has_exe_from(dir, 0)
}

fn has_exe_from(dir: &Path, level: usize) -> bool {
    let Ok(entries) = fs::read_dir(dir) else { return false };
    entries.flatten().any(|entry| {
        let Ok(file_type) = entry.file_type() else { return false };
        if file_type.is_dir() {
            level < MAX_LEVEL && has_exe_from(&entry.path(), level + 1)
        } else {
            file_type.is_file()
                && entry.path().extension().is_some_and(|e| e.eq_ignore_ascii_case("exe"))
        }
    })
}

/// O maior `.exe` até 3 níveis de subpasta que não seja instalador, desinstalador ou pré-requisito.
/// Tamanho em bytes; pastas ilegíveis e entradas que não são UTF-8 são puladas.
pub fn pick_main_exe(dir: &Path) -> Option<PathBuf> {
    pick_main_exe_except(dir, None)
}

/// Como `pick_main_exe`, sem entrar na pasta `except`.
pub fn pick_main_exe_except(dir: &Path, except: Option<&Path>) -> Option<PathBuf> {
    let mut best: Option<(u64, PathBuf)> = None;
    collect_exes(dir, 0, except.map(normalized).as_deref(), &mut best);
    best.map(|(_, path)| path)
}

fn collect_exes(dir: &Path, level: usize, except: Option<&Path>, best: &mut Option<(u64, PathBuf)>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let Ok(file_type) = entry.file_type() else { continue };
        let path = entry.path();
        if file_type.is_dir() {
            if level < MAX_LEVEL && except != Some(normalized(&path).as_path()) {
                collect_exes(&path, level + 1, except, best);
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
    let joined = lower.replace(['_', '-', ' '], "");
    lower.ends_with(".exe")
        && !EXCLUDED.iter().any(|word| lower.contains(word))
        && !CRASH_TOOLS.iter().any(|word| joined.contains(word))
}

/// Nome sugerido: sem `[...]` e `(...)`, sem sufixos de versão (`v1.2.3`, `Build 123`, `Update 4`),
/// com separadores (espaço, `_`, `-`, `.`) viram espaço e espaços repetidos saem.
/// Mantém acentos e a capitalização original. Se nada sobrar, devolve o nome da pasta.
pub fn suggest_name(dir: &Path) -> String {
    let raw = dir.file_name().and_then(OsStr::to_str).unwrap_or("");
    let words = words_of(&strip_brackets(raw));
    let mut kept: Vec<&str> = Vec::new();
    let mut i = 0;
    while i < words.len() {
        let word = words[i].as_str();
        let next_is_number = words
            .get(i + 1)
            .is_some_and(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_digit()));
        if (word.eq_ignore_ascii_case("build") || word.eq_ignore_ascii_case("update")) && next_is_number {
            i += 2;
        } else {
            kept.push(word);
            i += 1;
        }
    }
    let name = kept.join(" ");
    if name.is_empty() { raw.to_string() } else { name }
}

fn is_separator(c: char) -> bool {
    c.is_whitespace() || matches!(c, '_' | '-' | '.')
}

/// Quebra o texto em palavras nos separadores. Uma versão (`v` seguido de número, com
/// pontos entre números: `v1`, `v1.2`, `v1.5.78`) que começa uma palavra é descartada inteira.
fn words_of(text: &str) -> Vec<String> {
    let chars: Vec<char> = text.chars().collect();
    let mut words = Vec::new();
    let mut current = String::new();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if is_separator(c) {
            if !current.is_empty() {
                words.push(std::mem::take(&mut current));
            }
            i += 1;
        } else if current.is_empty()
            && matches!(c, 'v' | 'V')
            && chars.get(i + 1).is_some_and(|d| d.is_ascii_digit())
        {
            i = skip_version(&chars, i + 1);
        } else {
            current.push(c);
            i += 1;
        }
    }
    if !current.is_empty() {
        words.push(current);
    }
    words
}

/// Avança pelos números de uma versão começando em `i` (`1.5.78`) e devolve a posição seguinte.
fn skip_version(chars: &[char], mut i: usize) -> usize {
    loop {
        while i < chars.len() && chars[i].is_ascii_digit() {
            i += 1;
        }
        let dot_then_digit = chars.get(i).is_some_and(|c| *c == '.')
            && chars.get(i + 1).is_some_and(|d| d.is_ascii_digit());
        if dot_then_digit {
            i += 1;
        } else {
            return i;
        }
    }
}

/// Remove o conteúdo de `[...]` e `(...)`, inclusive os próprios delimitadores.
pub(crate) fn strip_brackets(text: &str) -> String {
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
    fn games_with_crash_or_report_in_the_name_are_games() {
        for name in ["Crash Bandicoot.exe", "CrashBandicootNSaneTrilogy.exe", "Reportage.exe", "Crashlands.exe"] {
            assert!(is_candidate(OsStr::new(name)), "{name}");
        }
    }

    #[test]
    fn crash_utilities_are_not_games() {
        for name in [
            "UnityCrashHandler64.exe", "UnityCrashHandler32.exe", "CrashReportClient.exe",
            "crash_handler.exe", "Crash-Report.exe", "crash reporter.exe", "crashpad_handler.exe",
            "CrashSender1403.exe", "BugReport.exe", "bug_report.exe", "ErrorReporter.exe",
            "CrashUploader.exe",
        ] {
            assert!(!is_candidate(OsStr::new(name)), "{name}");
        }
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
    fn suggest_name_strips_version_in_dotted_name() {
        assert_eq!(suggest_name(Path::new("D:/Jogos/Hollow.Knight.v1.5.78")), "Hollow Knight");
    }

    #[test]
    fn suggest_name_strips_version_after_hyphen() {
        assert_eq!(suggest_name(Path::new("D:/Jogos/Jogo-v1.2")), "Jogo");
    }

    #[test]
    fn suggest_name_strips_version_after_underscore() {
        assert_eq!(suggest_name(Path::new("D:/Jogos/Game_Name_v1.2")), "Game Name");
    }

    #[test]
    fn suggest_name_strips_build_number_in_dotted_name() {
        assert_eq!(suggest_name(Path::new("D:/Jogos/Game.Build.123")), "Game");
    }

    #[test]
    fn suggest_name_keeps_real_numbers() {
        assert_eq!(suggest_name(Path::new("D:/Jogos/Call of Duty 4")), "Call of Duty 4");
    }

    #[test]
    fn suggest_name_falls_back_to_folder_name_when_empty() {
        assert_eq!(suggest_name(Path::new("D:/Jogos/[GOG]")), "[GOG]");
    }

    fn write_id(path: &Path, id: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, id).unwrap();
    }

    #[test]
    fn appid_in_the_root_is_found_without_an_achievements_list() {
        let tmp = tempfile::tempdir().unwrap();
        write_id(&tmp.path().join("steam_appid.txt"), "\u{feff}620\r\n");
        assert_eq!(find_appid(tmp.path()), Some(620));
    }

    #[test]
    fn appid_is_found_up_to_three_folders_down() {
        let tmp = tempfile::tempdir().unwrap();
        let deep = tmp.path().join("a").join("b").join("c");
        write_id(&deep.join("steam_settings").join("steam_appid.txt"), "42");
        assert_eq!(find_appid(tmp.path()), Some(42));
        let tmp = tempfile::tempdir().unwrap();
        write_id(&tmp.path().join("a").join("b").join("c").join("d").join("steam_appid.txt"), "42");
        assert_eq!(find_appid(tmp.path()), None);
    }

    #[test]
    fn appid_480_and_zero_are_ignored() {
        let tmp = tempfile::tempdir().unwrap();
        write_id(&tmp.path().join("steam_appid.txt"), "480");
        write_id(&tmp.path().join("x").join("steam_appid.txt"), "0");
        assert_eq!(find_appid(tmp.path()), None);
        write_id(&tmp.path().join("y").join("steam_appid.txt"), "7");
        assert_eq!(find_appid(tmp.path()), Some(7));
    }

    #[test]
    fn different_appids_prefer_the_one_next_to_the_main_exe() {
        let tmp = tempfile::tempdir().unwrap();
        write_file(&tmp.path().join("bin").join("Game.exe"), 100);
        write_id(&tmp.path().join("bin").join("steam_appid.txt"), "10");
        write_id(&tmp.path().join("tools").join("steam_appid.txt"), "20");
        assert_eq!(find_appid(tmp.path()), Some(10));
    }

    #[test]
    fn different_appids_at_the_same_distance_give_none() {
        let tmp = tempfile::tempdir().unwrap();
        write_file(&tmp.path().join("Game.exe"), 100);
        write_id(&tmp.path().join("a").join("steam_appid.txt"), "10");
        write_id(&tmp.path().join("b").join("steam_appid.txt"), "20");
        assert_eq!(find_appid(tmp.path()), None);
        std::fs::remove_file(tmp.path().join("Game.exe")).unwrap();
        assert_eq!(find_appid(tmp.path()), None);
    }

    #[test]
    fn scan_skips_windows_system_folders() {
        let tmp = tempfile::tempdir().unwrap();
        write_file(&tmp.path().join("Alfa").join("a.exe"), 10);
        fs::create_dir_all(tmp.path().join("$RECYCLE.BIN")).unwrap();
        fs::create_dir_all(tmp.path().join("System Volume Information")).unwrap();

        let games = scan_games_folder(tmp.path()).unwrap();

        assert_eq!(games.len(), 1);
        assert_eq!(games[0].dir, tmp.path().join("Alfa"));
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
