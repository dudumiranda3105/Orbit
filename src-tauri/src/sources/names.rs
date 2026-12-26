//! Nomes prováveis de um jogo sem loja e a semelhança entre nomes, para achá-lo na Steam.

use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::ptr::null_mut;

use unicode_normalization::{char::is_combining_mark, UnicodeNormalization};
use windows_sys::Win32::Storage::FileSystem::{
    GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW,
};

use crate::db::games::norm_name;
use crate::tracker::normalized;

/// Abaixo desta semelhança o Orbit não sugere nada.
pub const CUT: f32 = 0.7;

/// Pastas que ficam dentro da pasta do jogo e não dizem o nome dele.
const TECHNICAL: &[&str] = &[
    "bin", "bin32", "bin64", "x64", "x86", "win32", "win64", "binaries", "game", "build", "retail",
    "shipping", "release", "windows", "windowsnoeditor",
];
/// Pastas que guardam muitos jogos ou arquivos: nunca são a pasta de um jogo.
const GENERAL: &[&str] = &[
    "Jogos", "Games", "OrbitGames", "Program Files", "Program Files (x86)", "Downloads", "Desktop",
    "Área de Trabalho", "Documentos", "Documents", "common", "steamapps",
];
/// Nomes que motores e lançadores gravam no lugar do nome do jogo (já normalizados).
const GENERIC: &[&str] = &[
    "game", "launcher", "start", "play", "run", "main", "app", "unity", "unityplayer",
    "unityplaybackengine", "unrealengine", "unrealgame", "ue4game", "bootstrappackagedgame",
];
/// Marcas de repacote que sobram no fim do nome de uma pasta.
const REPACK: &[&str] = &[
    "repack", "fitgirl", "dodi", "codex", "rune", "goldberg", "gog", "portable", "multi", "steamrip",
    "empress", "skidrow", "tenoke", "razor1911", "elamigos", "crack", "cracked",
];
/// Finais técnicos do nome de um `.exe`.
const TAILS: &[&str] = &[
    "shipping", "win64", "win32", "wingdk", "x64", "x86", "dx11", "dx12", "vulkan", "launcher",
];
/// Palavras que só dizem qual é a edição.
const EDITION: &[&str] = &[
    "edition", "deluxe", "goty", "complete", "ultimate", "gold", "definitive", "game", "of", "year",
];

/// `dir` e as pastas acima, no máximo `max`, parando antes da raiz do disco, das pastas gerais e
/// das pastas de jogos cadastradas (`stops`).
pub fn climb(dir: &Path, stops: &[PathBuf], max: usize) -> Vec<PathBuf> {
    let stops: Vec<PathBuf> = stops.iter().map(|p| normalized(p)).collect();
    dir.ancestors()
        .take(max + 1)
        .take_while(|d| {
            let general = folder_name(d)
                .is_none_or(|n| GENERAL.iter().any(|g| norm_name(g) == norm_name(n)));
            d.parent().is_some() && !general && !stops.contains(&normalized(d))
        })
        .map(Path::to_path_buf)
        .collect()
}

fn folder_name(dir: &Path) -> Option<&str> {
    dir.file_name().and_then(|n| n.to_str())
}

/// A pasta do jogo: a primeira, de `dir` para cima, que não é técnica.
pub fn game_folder(dir: &Path, stops: &[PathBuf]) -> Option<PathBuf> {
    climb(dir, stops, 4).into_iter().find(|d| {
        folder_name(d).is_some_and(|n| !TECHNICAL.contains(&n.to_ascii_lowercase().as_str()))
    })
}

/// Nomes prováveis do jogo deste `.exe`, do mais confiável para o menos, sem repetir.
pub fn candidate_names(exe: &Path, stops: &[PathBuf]) -> Vec<String> {
    match exe.parent() {
        Some(dir) => names_for(dir, Some(exe), stops),
        None => vec![],
    }
}

/// Como `candidate_names`, para quando só se conhece a pasta do jogo.
pub fn names_for(dir: &Path, exe: Option<&Path>, stops: &[PathBuf]) -> Vec<String> {
    let folder = game_folder(dir, stops).and_then(|d| folder_name(&d).map(clean));
    let product = exe.and_then(product_name).map(|n| clean(&n)).filter(|n| !is_generic(n));
    let file = exe.and_then(|e| e.file_stem()).and_then(|n| n.to_str()).map(from_file);
    unique([folder, product, file].into_iter().flatten())
}

/// Sem vazios e sem nomes que só mudam na escrita.
pub fn unique(names: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut seen = vec![];
    names
        .into_iter()
        .filter(|name| {
            let key = norm_name(name);
            let new = !key.is_empty() && !seen.contains(&key);
            seen.push(key);
            new
        })
        .collect()
}

fn is_generic(name: &str) -> bool {
    let name = norm_name(name);
    GENERIC.contains(&name.as_str()) || name.starts_with("microsoftwindows") && name != "microsoftwindows"
}

/// Tira colchetes, versões e marcas de repacote, sem mexer em números que são do nome.
fn clean(raw: &str) -> String {
    let mut text = drop_versions(&crate::sources::folders::strip_brackets(raw));
    if !text.trim().contains(' ') {
        text = text.replace(['_', '.'], " ");
    }
    let words: Vec<&str> = text.split_whitespace().collect();
    let mut kept: Vec<String> = vec![];
    let mut i = 0;
    while i < words.len() {
        let number = words.get(i + 1).is_some_and(|n| n.chars().all(|c| c.is_ascii_digit()));
        if number && ["build", "update"].iter().any(|w| words[i].eq_ignore_ascii_case(w)) {
            i += 2;
        } else {
            kept.push(words[i].to_string());
            i += 1;
        }
    }
    let is_mark = |w: &str| REPACK.contains(&w.to_ascii_lowercase().as_str());
    loop {
        let Some(last) = kept.last_mut() else { break };
        if let Some((head, tail)) = last.rsplit_once('-') {
            if is_mark(tail) || tail.is_empty() {
                let head = head.to_string();
                *last = head;
                continue;
            }
        }
        // Sozinha, a palavra é o nome do jogo (ex.: "Rune").
        if last.is_empty() || matches!(last.as_str(), "-" | "–" | ":") || (kept.len() > 1 && is_mark(&kept[kept.len() - 1])) {
            kept.pop();
            continue;
        }
        break;
    }
    kept.join(" ")
}

/// Apaga `v1`, `v1.2.3` e `1.38` que começam uma palavra.
fn drop_versions(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let digit = |i: usize| chars.get(i).is_some_and(char::is_ascii_digit);
    let mut out = String::new();
    let mut i = 0;
    while i < chars.len() {
        let starts = i == 0 || !chars[i - 1].is_alphanumeric();
        let v = matches!(chars[i], 'v' | 'V') && digit(i + 1);
        if starts && (v || digit(i)) {
            let mut end = if v { i + 1 } else { i };
            let mut dots = 0;
            while digit(end) || (chars.get(end) == Some(&'.') && digit(end + 1)) {
                dots += usize::from(chars[end] == '.');
                end += 1;
            }
            // Um número solto, ou seguido de letras (`1000xRESIST`), é do nome.
            if (v || dots > 0) && !chars.get(end).is_some_and(|c| c.is_alphanumeric()) {
                i = end;
                continue;
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

/// O nome que o arquivo sugere, sem os finais técnicos.
fn from_file(stem: &str) -> String {
    let mut name = stem;
    loop {
        name = name.trim_end_matches(['-', '_', '.', ' ']);
        let lower = name.to_ascii_lowercase();
        let Some(tail) = TAILS.iter().find(|t| lower.ends_with(*t)) else { break };
        name = &name[..name.len() - tail.len()];
    }
    let name = clean(name);
    if is_generic(&name) { String::new() } else { name }
}

fn wide(text: &std::ffi::OsStr) -> Vec<u16> {
    text.encode_wide().chain([0]).collect()
}

/// O `ProductName` do recurso de versão do Windows.
fn product_name(exe: &Path) -> Option<String> {
    let path = wide(exe.as_os_str());
    // SAFETY: `path` termina em zero e `handle` é opcional.
    let size = unsafe { GetFileVersionInfoSizeW(path.as_ptr(), null_mut()) };
    if size == 0 || size > 1 << 20 {
        return None;
    }
    // Em `u32` para o bloco ficar alinhado.
    let mut data = vec![0u32; (size as usize).div_ceil(4)];
    // SAFETY: `data` tem pelo menos `size` bytes.
    if unsafe { GetFileVersionInfoW(path.as_ptr(), 0, size, data.as_mut_ptr().cast()) } == 0 {
        return None;
    }
    let query = |key: &str| -> Option<(*const u16, usize)> {
        let key = wide(key.as_ref());
        let (mut at, mut len) = (null_mut(), 0u32);
        // SAFETY: `data` é o bloco lido acima; a resposta aponta para dentro dele.
        let ok = unsafe { VerQueryValueW(data.as_ptr().cast(), key.as_ptr(), &mut at, &mut len) };
        (ok != 0 && len > 0).then_some((at as *const u16, len as usize))
    };
    let declared = query("\\VarFileInfo\\Translation").filter(|(_, bytes)| *bytes >= 4).map(|(at, _)| {
        // SAFETY: a tradução tem ao menos dois `u16` (idioma e página de código).
        let (lang, page) = unsafe { (*at, *at.add(1)) };
        format!("{lang:04x}{page:04x}")
    });
    declared
        .into_iter()
        .chain(["040904b0".into(), "040904e4".into()])
        .find_map(|code| {
            let (at, len) = query(&format!("\\StringFileInfo\\{code}\\ProductName"))?;
            // SAFETY: `len` é o tamanho do texto em `u16`, dentro do bloco.
            let text = unsafe { std::slice::from_raw_parts(at, len) };
            let text = String::from_utf16_lossy(text).trim_end_matches('\0').trim().to_string();
            (!text.is_empty()).then_some(text)
        })
}

/// Palavras normalizadas para comparar; algarismo romano vira número.
pub fn words(name: &str) -> Vec<String> {
    const ROMAN: &[&str] = &[
        "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x", "xi", "xii", "xiii", "xiv", "xv",
        "xvi", "xvii", "xviii", "xix", "xx",
    ];
    let plain: String = name
        .nfd()
        .flat_map(char::to_lowercase)
        .filter(|c| !is_combining_mark(*c) && !matches!(c, '\'' | '’'))
        .collect();
    plain
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty() && *w != "the")
        .map(|w| match ROMAN.iter().position(|r| *r == w) {
            Some(i) => (i + 2).to_string(),
            None => w.to_string(),
        })
        .collect()
}

/// Os números soltos do nome, em ordem.
pub fn numbers(name: &str) -> Vec<String> {
    let mut found: Vec<String> =
        words(name).into_iter().filter(|w| w.chars().all(|c| c.is_ascii_digit())).collect();
    found.sort();
    found
}

/// De 0 a 1: quanto o resultado `b` parece ser o jogo chamado `a`. Número diferente reprova.
pub fn similarity(a: &str, b: &str) -> f32 {
    let score = closeness(a, b);
    if score < 1.0 && numbers(a) != numbers(b) { 0.0 } else { score }
}

/// Como `similarity`, sem a regra do número: só para pôr em ordem o que a pessoa vai escolher.
pub fn closeness(a: &str, b: &str) -> f32 {
    let (first, second) = (words(a), words(b));
    if first.is_empty() || second.is_empty() {
        return 0.0;
    }
    if first.concat() == second.concat() {
        return 1.0;
    }
    // Subtítulo a mais no resultado.
    if second.starts_with(&first) {
        return (0.9 - 0.03 * (second.len() - first.len()) as f32).max(0.71);
    }
    if first.starts_with(&second) && first[second.len()..].iter().all(|w| EDITION.contains(&w.as_str())) {
        return 0.85;
    }
    let common = first.iter().filter(|w| second.contains(w)).count();
    1.8 * common as f32 / (first.len() + second.len()) as f32
}

#[cfg(test)]
mod tests {
    use super::*;

    fn exe(root: &Path, rel: &str) -> PathBuf {
        let path = root.join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, "x").unwrap();
        path
    }

    #[test]
    fn climbs_over_technical_folders() {
        let tmp = tempfile::tempdir().unwrap();
        let game = exe(tmp.path(), "Far Cry 4/bin/FarCry4.exe");
        assert_eq!(candidate_names(&game, &[]), ["Far Cry 4"]);
        let game = exe(tmp.path(), "Resident Evil Requiem/re9.exe");
        assert_eq!(candidate_names(&game, &[]), ["Resident Evil Requiem", "re9"]);
    }

    #[test]
    fn general_and_registered_folders_are_stops() {
        let tmp = tempfile::tempdir().unwrap();
        for general in ["Jogos", "Downloads", "Área de Trabalho", "Program Files (x86)", "OrbitGames"] {
            let game = exe(tmp.path(), &format!("{general}/bin/Hades.exe"));
            assert_eq!(candidate_names(&game, &[]), ["Hades"], "{general}");
            assert_eq!(game_folder(game.parent().unwrap(), &[]), None);
        }
        let game = exe(tmp.path(), "Meus/x64/Hades.exe");
        let stops = [tmp.path().join("MEUS")];
        assert_eq!(game_folder(game.parent().unwrap(), &stops), None);
    }

    #[test]
    fn cleaning_keeps_real_numbers() {
        for name in ["Far Cry 4", "Resident Evil 2", "F1 23", "1000xRESIST", "Half-Life"] {
            assert_eq!(clean(name), name);
        }
        assert_eq!(clean("Far.Cry.4-[FitGirl Repack]"), "Far Cry 4");
        assert_eq!(clean("Hollow_Knight_v1.5.78"), "Hollow Knight");
        assert_eq!(clean("Hades 1.38 (GOG) Build 123"), "Hades");
        assert_eq!(clean("Hades-CODEX"), "Hades");
        assert_eq!(clean("Celeste Portable Repack"), "Celeste");
    }

    #[test]
    fn file_names_lose_technical_tails() {
        for (file, want) in [
            ("Hades-Win64-Shipping", "Hades"),
            ("Hades_x64", "Hades"),
            ("HadesLauncher", "Hades"),
            ("Launcher", ""),
            ("game", ""),
        ] {
            assert_eq!(from_file(file), want, "{file}");
        }
    }

    #[test]
    fn reads_the_product_name_of_a_real_exe() {
        let windows = PathBuf::from(std::env::var_os("SystemRoot").unwrap());
        let name = product_name(&windows.join("explorer.exe")).unwrap();
        assert!(name.contains("Windows"), "{name}");
        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(product_name(&exe(tmp.path(), "a.exe")), None);
    }

    #[test]
    fn similarity_respects_numbers_and_subtitles() {
        assert_eq!(similarity("Dark Souls III", "Dark Souls 3"), 1.0);
        assert_eq!(similarity("FarCry4", "Far Cry® 4"), 1.0);
        for (a, b) in [
            ("Resident Evil 9", "Resident Evil 2"),
            ("Resident Evil 9", "Resident Evil Village Gold"),
            ("Far Cry 4", "Far Cry 3"),
            ("F1 23", "F1 24"),
        ] {
            assert_eq!(similarity(a, b), 0.0, "{a} x {b}");
        }
        let sub = similarity("The Witcher 3", "The Witcher 3: Wild Hunt");
        assert!((CUT..1.0).contains(&sub), "{sub}");
        assert!(similarity("Resident Evil Requiem", "Resident Evil Village") < CUT);
        assert!(similarity("Far Cry New Dawn", "Far Cry Primal") < CUT);
        assert!(similarity("Hades Deluxe Edition", "Hades") >= CUT);
    }
}
