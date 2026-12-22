//! Registro de erros em arquivo: o app instalado não tem terminal, então sem isto
//! um erro no PC de outra pessoa some. Fica em `%APPDATA%\com.isoft.orbit\logs`.
use std::{
    collections::HashMap,
    io::Write,
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock, TryLockError},
    time::{Duration, Instant},
};

pub(crate) const FILE: &str = "orbit.log";
pub(crate) const OLD_FILE: &str = "orbit.old.log";
const MAX_BYTES: u64 = 1024 * 1024;
const MAX_MESSAGE: usize = 2000;
/// O mesmo erro repetido (ex.: a cada 5 s no rastreador) entra só uma vez neste intervalo.
const REPEAT_GAP: Duration = Duration::from_secs(10 * 60);

static SINK: OnceLock<Mutex<Sink>> = OnceLock::new();

/// Escreve no terminal (em desenvolvimento) e no arquivo de registro.
macro_rules! log_error {
    ($($arg:tt)*) => {{
        let message = format!($($arg)*);
        eprintln!("{message}");
        $crate::logfile::record(&message);
    }};
}

/// Mesma pasta de dados do Tauri. Lida da variável de ambiente para o registro já
/// valer antes de o app abrir, quando uma falha ainda não teria onde aparecer.
pub fn dir() -> Option<PathBuf> {
    std::env::var_os("APPDATA").map(|p| Path::new(&p).join("com.isoft.orbit").join("logs"))
}

pub fn init() {
    let Some(dir) = dir() else { return };
    if SINK.set(Mutex::new(Sink::new(dir, std::env::var("USERPROFILE").ok()))).is_err() {
        return;
    }
    // O hook roda mesmo com `panic = "abort"`.
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        record(&format!("Orbit fechou por uma falha: {info}"));
        previous(info);
    }));
}

pub fn record(message: &str) {
    let Some(sink) = SINK.get() else { return };
    // Nunca espera: um pânico durante a escrita não pode travar o app.
    let mut sink = match sink.try_lock() {
        Ok(sink) => sink,
        Err(TryLockError::Poisoned(e)) => e.into_inner(),
        Err(TryLockError::WouldBlock) => return,
    };
    let _ = sink.write(message, Instant::now());
}

struct Sink {
    dir: PathBuf,
    home: Option<String>,
    max_bytes: u64,
    recent: HashMap<String, Instant>,
}

impl Sink {
    fn new(dir: PathBuf, home: Option<String>) -> Self {
        Self { dir, home, max_bytes: MAX_BYTES, recent: HashMap::new() }
    }
    fn write(&mut self, message: &str, now: Instant) -> std::io::Result<()> {
        let line = scrub(message, self.home.as_deref())
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .collect::<Vec<_>>()
            .join(" | ");
        let line: String = line.chars().take(MAX_MESSAGE).collect();
        self.recent.retain(|_, at| now.duration_since(*at) < REPEAT_GAP);
        if self.recent.contains_key(&line) {
            return Ok(());
        }
        std::fs::create_dir_all(&self.dir)?;
        let path = self.dir.join(FILE);
        if std::fs::metadata(&path).is_ok_and(|m| m.len() >= self.max_bytes) {
            std::fs::rename(&path, self.dir.join(OLD_FILE))?;
        }
        let mut file = std::fs::OpenOptions::new().create(true).append(true).open(&path)?;
        writeln!(file, "{} {line}", chrono::Local::now().format("%Y-%m-%d %H:%M:%S"))?;
        self.recent.insert(line, now);
        Ok(())
    }
}

/// Tira do texto o que a pessoa não deveria mandar junto: parâmetros de endereços
/// (onde vão as chaves), o SteamID e o nome de usuário do Windows.
fn scrub(message: &str, home: Option<&str>) -> String {
    let mut out = message.to_string();
    if let Some(home) = home.filter(|h| h.len() > 3) {
        for form in [home.replace('\\', "\\\\"), home.to_string(), home.replace('\\', "/")] {
            out = replace_ignoring_case(&out, &form, "%USERPROFILE%");
        }
    }
    hide_steam_ids(&drop_url_queries(&out))
}

fn replace_ignoring_case(text: &str, from: &str, to: &str) -> String {
    // Só muda a caixa de letras ASCII, então as posições valem nos dois textos.
    let (lower, from) = (text.to_ascii_lowercase(), from.to_ascii_lowercase());
    let (mut out, mut last) = (String::new(), 0);
    for (at, _) in lower.match_indices(&from) {
        out.push_str(&text[last..at]);
        out.push_str(to);
        last = at + from.len();
    }
    out + &text[last..]
}

fn drop_url_queries(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(at) = rest.find("://") {
        let (before, url) = rest.split_at(at + 3);
        out.push_str(before);
        let end = url
            .find(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | ')' | '>'))
            .unwrap_or(url.len());
        let path = url[..end].split(['?', '#']).next().unwrap_or("");
        // Num webhook, o segredo faz parte do caminho.
        out.push_str(path.split_inclusive("/webhooks/").next().unwrap_or(""));
        rest = &url[end..];
    }
    out + rest
}

fn hide_steam_ids(text: &str) -> String {
    let mut out = String::new();
    let mut digits = String::new();
    for c in text.chars().map(Some).chain([None]) {
        if let Some(d) = c.filter(char::is_ascii_digit) {
            digits.push(d);
            continue;
        }
        if digits.len() == 17 && digits.starts_with("7656119") {
            out.push_str("[SteamID]");
        } else {
            out.push_str(&digits);
        }
        digits.clear();
        out.extend(c);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(dir: &Path, file: &str) -> String {
        std::fs::read_to_string(dir.join(file)).unwrap_or_default()
    }

    #[test]
    fn scrub_removes_keys_steam_id_and_windows_user() {
        let home = Some(r"C:\Users\Fulano");
        let out = scrub(
            "falha em https://api.steampowered.com/X/v1/?key=SEGREDO&steamid=1 (tempo)",
            home,
        );
        assert!(!out.contains("SEGREDO"), "{out}");
        assert!(out.contains("https://api.steampowered.com/X/v1/"), "{out}");
        assert!(out.ends_with("(tempo)"), "{out}");
        let hook = scrub("falhou https://discord.com/api/webhooks/123/TOKENSECRETO agora", home);
        assert!(!hook.contains("TOKENSECRETO") && hook.ends_with(" agora"), "{hook}");
        assert_eq!(scrub("conta 76561198000000001 recusada", home), "conta [SteamID] recusada");
        assert_eq!(scrub("app 1408720 ignorado", home), "app 1408720 ignorado");
        assert_eq!(scrub(r"c:\users\fulano\Jogos\ação.exe", home), r"%USERPROFILE%\Jogos\ação.exe");
        // formato {:?} dobra as barras
        assert_eq!(scrub(r#""C:\\Users\\Fulano\\a""#, home), r#""%USERPROFILE%\\a""#);
    }

    #[test]
    fn each_error_is_one_dated_line_and_repeats_are_skipped() {
        let tmp = tempfile::tempdir().unwrap();
        let mut sink = Sink::new(tmp.path().join("logs"), None);
        let start = Instant::now();
        sink.write("erro um\nsegunda linha", start).unwrap();
        sink.write("erro dois", start).unwrap();
        sink.write("erro dois", start + Duration::from_secs(5)).unwrap();
        let log = read(&sink.dir, FILE);
        assert_eq!(log.lines().count(), 2, "{log}");
        assert!(log.lines().next().unwrap().ends_with("erro um | segunda linha"), "{log}");
        assert!(log.starts_with("20"), "{log}");
        sink.write("erro dois", start + REPEAT_GAP).unwrap();
        assert_eq!(read(&sink.dir, FILE).lines().count(), 3);
    }

    #[test]
    fn huge_messages_are_cut_without_breaking_accents() {
        let tmp = tempfile::tempdir().unwrap();
        let mut sink = Sink::new(tmp.path().into(), None);
        sink.write(&"ç".repeat(MAX_MESSAGE * 3), Instant::now()).unwrap();
        assert!(read(tmp.path(), FILE).chars().count() < MAX_MESSAGE + 40);
    }

    #[test]
    fn full_file_becomes_the_old_one() {
        let tmp = tempfile::tempdir().unwrap();
        let mut sink = Sink::new(tmp.path().into(), None);
        sink.max_bytes = 60;
        let now = Instant::now();
        for i in 0..5 {
            sink.write(&format!("erro número {i} com algum texto"), now).unwrap();
        }
        assert!(read(tmp.path(), OLD_FILE).contains("erro número 3"));
        assert!(read(tmp.path(), FILE).contains("erro número 4"));
        assert!(std::fs::metadata(tmp.path().join(FILE)).unwrap().len() < 200);
    }
}
