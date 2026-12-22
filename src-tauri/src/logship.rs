//! Envia os erros novos do `orbit.log` para um canal do Discord, por webhook, só
//! quando a pessoa conecta um. Lê do arquivo (já sem chaves nem nome de usuário),
//! então uma falha que fecha o app ou acontece sem internet vai na próxima vez.
//! Nada aqui chama `log_error!`: uma falha de envio viraria outro envio.
use crate::{
    db::Db,
    error::{AppError, AppResult},
    logfile::{self, FILE, OLD_FILE},
    secrets::{self, SecretKey},
};
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    path::Path,
    sync::{Arc, Mutex},
    time::Duration,
};

const CURSOR: &str = "discord.cursor";
const EVERY: Duration = Duration::from_secs(30);
/// O Discord aceita 4096 caracteres na descrição; sobra espaço para a moldura.
const MAX_TEXT: usize = 3800;
const MAX_POSTS: usize = 3;
const REJECTED: &str =
    "O Discord recusou esse webhook. Confira se ele ainda existe e se é de um canal de texto.";
const ACCENT: u32 = 0x7b5cd6;
const CRASH: u32 = 0xe5484d;

static PROBLEM: Mutex<Option<&'static str>> = Mutex::new(None);

#[derive(Debug, PartialEq)]
pub enum Outcome {
    Idle,
    Sent,
    /// Segundos pedidos pelo Discord (0 = tentar na próxima volta).
    Retry(u64),
    Rejected,
}

#[derive(Serialize)]
pub struct Status {
    connected: bool,
    error: Option<&'static str>,
}

/// Confere que o endereço é mesmo um webhook do Discord e devolve a forma padrão.
/// O endereço funciona como senha: nunca entra em mensagem de erro.
pub fn parse_webhook(url: &str) -> AppResult<String> {
    let parse = || {
        let rest = url.trim().strip_prefix("https://")?;
        let (host, path) = rest.split_once('/')?;
        if !matches!(host, "discord.com" | "discordapp.com" | "ptb.discord.com" | "canary.discord.com") {
            return None;
        }
        let mut parts = path.split(['?', '#']).next()?.trim_end_matches('/').split('/');
        if parts.next()? != "api" {
            return None;
        }
        let mut part = parts.next()?;
        if part.strip_prefix('v').is_some_and(|v| v.bytes().all(|b| b.is_ascii_digit())) {
            part = parts.next()?;
        }
        let (id, token) = (parts.next()?, parts.next()?);
        let valid = part == "webhooks"
            && parts.next().is_none()
            && id.len() >= 15
            && id.bytes().all(|b| b.is_ascii_digit())
            && token.len() >= 20
            && token.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
        valid.then(|| format!("https://discord.com/api/webhooks/{id}/{token}"))
    };
    parse().ok_or_else(|| {
        AppError::Api("Esse endereço não é de um webhook do Discord. Copie de novo em Integrações.".into())
    })
}

fn save_cursor(dir: &Path, at: u64) {
    let _ = std::fs::write(dir.join(CURSOR), at.to_string());
}

/// Marca tudo que já está no arquivo como visto: só erros novos são enviados.
pub fn skip_to_end(dir: &Path) {
    save_cursor(dir, std::fs::metadata(dir.join(FILE)).map_or(0, |m| m.len()));
}

/// Linhas completas ainda não enviadas, cada uma com a posição onde termina.
fn pending(dir: &Path) -> Vec<(String, u64)> {
    let mut start = std::fs::read_to_string(dir.join(CURSOR))
        .ok()
        .and_then(|s| s.trim().parse::<u64>().ok())
        .unwrap_or(0);
    let mut out = vec![];
    let mut read = |file: &str, start: u64| {
        let bytes = std::fs::read(dir.join(file)).unwrap_or_default();
        let mut end = start;
        for line in bytes.get(start as usize..).unwrap_or_default().split_inclusive(|b| *b == b'\n') {
            end += line.len() as u64;
            if line.ends_with(b"\n") {
                out.push((String::from_utf8_lossy(line).trim().to_string(), end));
            }
        }
    };
    let size = std::fs::metadata(dir.join(FILE)).map_or(0, |m| m.len());
    if size < start {
        // O arquivo encheu e virou o antigo: termina aquele antes de começar o novo.
        read(OLD_FILE, start);
        start = 0;
    }
    read(FILE, start);
    out
}

fn is_startup(line: &str) -> bool {
    line.get(20..).is_some_and(|m| m.starts_with("Orbit ") && m.ends_with(" iniciado"))
}

fn payload(title: &str, text: &str, color: u32, who: &str) -> Value {
    json!({
        "embeds": [{
            "title": title,
            "description": text,
            "color": color,
            "footer": { "text": format!("{who}, Orbit {}", env!("CARGO_PKG_VERSION")) },
        }],
        "allowed_mentions": { "parse": [] },
    })
}

async fn post(url: &str, body: &Value) -> Outcome {
    let Ok(client) = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .build()
    else {
        return Outcome::Retry(0);
    };
    let sent = client
        .post(url)
        .header("Content-Type", "application/json")
        .body(body.to_string())
        .send()
        .await;
    let Ok(res) = sent else { return Outcome::Retry(0) };
    match res.status().as_u16() {
        200..=299 => Outcome::Sent,
        429 => {
            let text = res.text().await.unwrap_or_default();
            let wait = serde_json::from_str::<Value>(&text)
                .ok()
                .and_then(|v| v["retry_after"].as_f64())
                .unwrap_or(5.0);
            Outcome::Retry(wait.clamp(1.0, 3600.0).ceil() as u64)
        }
        400..=499 => Outcome::Rejected,
        _ => Outcome::Retry(0),
    }
}

pub async fn ship(dir: &Path, url: &str, who: &str) -> Outcome {
    let lines = pending(dir);
    let Some(&(_, end)) = lines.last() else { return Outcome::Idle };
    // Junta do mais novo para o mais antigo: numa enxurrada, os recentes importam mais.
    let mut posts: Vec<(String, u64)> = vec![];
    let mut dropped = 0;
    let errors: Vec<_> = lines.iter().filter(|(l, _)| !l.is_empty() && !is_startup(l)).collect();
    for (i, (line, at)) in errors.iter().rev().enumerate() {
        let line = line.replace("```", "'''");
        let fits = posts
            .last()
            .is_some_and(|(text, _)| text.chars().count() + line.chars().count() < MAX_TEXT);
        if !fits && posts.len() == MAX_POSTS {
            dropped = errors.len() - i;
            break;
        }
        match posts.last_mut().filter(|_| fits) {
            Some((text, _)) => *text = format!("{line}\n{text}"),
            None => posts.push((line, *at)),
        }
    }
    if posts.is_empty() {
        save_cursor(dir, end);
        return Outcome::Idle;
    }
    if dropped > 0 {
        let first = format!("Mais {dropped} erros anteriores ficaram só no arquivo do PC.");
        match post(url, &payload("Muitos erros de uma vez", &first, ACCENT, who)).await {
            Outcome::Sent => {}
            other => return other,
        }
    }
    while let Some((text, at)) = posts.pop() {
        let crash = text.contains("Orbit fechou por uma falha");
        let (title, color) =
            if crash { ("O Orbit fechou por uma falha", CRASH) } else { ("Erro no Orbit", ACCENT) };
        match post(url, &payload(title, &format!("```\n{text}\n```"), color, who)).await {
            Outcome::Sent => save_cursor(dir, at),
            other => return other,
        }
    }
    save_cursor(dir, end);
    Outcome::Sent
}

fn who(db: &Db) -> String {
    let name = crate::db::profile::get(db).map(|p| p.name.trim().to_string()).unwrap_or_default();
    if name.is_empty() { "Perfil sem nome".into() } else { name.chars().take(80).collect() }
}

fn set_problem(problem: Option<&'static str>) {
    *PROBLEM.lock().unwrap_or_else(|e| e.into_inner()) = problem;
}

/// Vazio desconecta. Antes de guardar, manda uma mensagem de teste para o canal.
pub async fn connect(db: &Db, url: &str) -> AppResult<()> {
    if url.trim().is_empty() {
        set_problem(None);
        return secrets::delete(SecretKey::LogWebhook);
    }
    let url = parse_webhook(url)?;
    let hello = payload("Canal conectado", "Os erros novos do Orbit vão aparecer aqui.", ACCENT, &who(db));
    match post(&url, &hello).await {
        Outcome::Sent => {}
        Outcome::Rejected => return Err(AppError::Api(REJECTED.into())),
        _ => return Err(AppError::Api("Não consegui falar com o Discord. Tente de novo daqui a pouco.".into())),
    }
    if let Some(dir) = logfile::dir() {
        std::fs::create_dir_all(&dir)?;
        skip_to_end(&dir);
    }
    secrets::set(SecretKey::LogWebhook, &url)?;
    set_problem(None);
    Ok(())
}

pub fn status() -> AppResult<Status> {
    Ok(Status {
        connected: secrets::get(SecretKey::LogWebhook)?.is_some(),
        error: *PROBLEM.lock().unwrap_or_else(|e| e.into_inner()),
    })
}

pub fn run_worker(db: Arc<Db>) {
    let Some(dir) = logfile::dir() else { return };
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(EVERY).await;
            if PROBLEM.lock().unwrap_or_else(|e| e.into_inner()).is_some() || pending(&dir).is_empty() {
                continue;
            }
            let Ok(Some(url)) = secrets::get(SecretKey::LogWebhook) else { continue };
            match ship(&dir, &url, &who(&db)).await {
                Outcome::Rejected => set_problem(Some(REJECTED)),
                Outcome::Retry(wait) => tokio::time::sleep(Duration::from_secs(wait)).await,
                Outcome::Idle | Outcome::Sent => {}
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::logfile::{FILE, OLD_FILE};
    use httpmock::prelude::*;
    use std::io::Write;

    fn append(dir: &Path, text: &str) {
        let mut f = std::fs::OpenOptions::new().create(true).append(true).open(dir.join(FILE)).unwrap();
        f.write_all(text.as_bytes()).unwrap();
    }
    const ONE: &str = "2026-12-22 10:00:00 Steam: falhou\n";
    const TWO: &str = "2026-12-22 10:01:00 Epic: falhou\n";

    #[test]
    fn only_real_discord_webhooks_are_accepted() {
        let token = "a".repeat(68);
        let clean = format!("https://discord.com/api/webhooks/123456789012345678/{token}");
        for ok in [
            clean.clone(),
            format!("  {clean}?wait=true "),
            clean.replace("discord.com", "ptb.discord.com"),
            clean.replace("discord.com/api", "discordapp.com/api/v10"),
        ] {
            assert_eq!(parse_webhook(&ok).unwrap(), clean);
        }
        for bad in [
            "".to_string(),
            "https://discord.com/channels/1/2".into(),
            clean.replace("https", "http"),
            clean.replace("discord.com", "discord.com.golpe.net"),
            clean.replace("discord.com", "golpe.net/discord.com"),
            format!("{clean}/../../x"),
        ] {
            let e = parse_webhook(&bad).unwrap_err().to_string();
            assert!(!e.contains(&token), "{e}");
        }
    }

    #[tokio::test]
    async fn sends_only_new_errors_once() {
        let tmp = tempfile::tempdir().unwrap();
        let server = MockServer::start();
        append(tmp.path(), "2026-12-20 09:00:00 erro antigo\n");
        skip_to_end(tmp.path());
        append(tmp.path(), "2026-12-22 10:00:00 Orbit 0.1.0 iniciado\n");
        append(tmp.path(), ONE);
        let hook = server.mock(|when, then| {
            when.method(POST).path("/hook").is_true(|r| {
                let b = r.body_string();
                b.contains("Steam: falhou") && b.contains("iSoft") && !b.contains("antigo")
                    && !b.contains("iniciado") && b.contains(r#""parse":[]"#)
            });
            then.status(204);
        });
        assert_eq!(ship(tmp.path(), &server.url("/hook"), "iSoft").await, Outcome::Sent);
        assert_eq!(ship(tmp.path(), &server.url("/hook"), "iSoft").await, Outcome::Idle);
        hook.assert_calls(1);
    }

    #[tokio::test]
    async fn keeps_errors_for_later_when_discord_fails() {
        let tmp = tempfile::tempdir().unwrap();
        let server = MockServer::start();
        append(tmp.path(), ONE);
        for (path, status, expected) in [
            ("/calma", 429, Outcome::Retry(3)),
            ("/caiu", 500, Outcome::Retry(0)),
            ("/apagado", 404, Outcome::Rejected),
        ] {
            server.mock(|when, then| {
                when.path(path);
                then.status(status).body(r#"{"retry_after": 2.2}"#);
            });
            assert_eq!(ship(tmp.path(), &server.url(path), "x").await, expected);
        }
        assert_eq!(ship(tmp.path(), "http://127.0.0.1:9/x", "x").await, Outcome::Retry(0));
        let ok = server.mock(|when, then| {
            when.path("/ok").body_includes("Steam: falhou");
            then.status(204);
        });
        assert_eq!(ship(tmp.path(), &server.url("/ok"), "x").await, Outcome::Sent);
        ok.assert_calls(1);
    }

    #[tokio::test]
    async fn half_written_line_waits_and_rotation_loses_nothing() {
        let tmp = tempfile::tempdir().unwrap();
        let server = MockServer::start();
        append(tmp.path(), "2026-12-22 10:00:00 pela met");
        assert_eq!(ship(tmp.path(), &server.url("/ok"), "x").await, Outcome::Idle);
        append(tmp.path(), "ade\n");
        let first = server.mock(|when, then| {
            when.path("/ok").body_includes("pela metade");
            then.status(204);
        });
        assert_eq!(ship(tmp.path(), &server.url("/ok"), "x").await, Outcome::Sent);
        first.assert_calls(1);

        // Na prática o arquivo só vira o antigo com 1 MB, já quase todo enviado.
        append(tmp.path(), &"2026-12-22 10:00:30 Orbit 0.1.0 iniciado\n".repeat(50));
        assert_eq!(ship(tmp.path(), &server.url("/ok"), "x").await, Outcome::Idle);
        append(tmp.path(), ONE);
        std::fs::rename(tmp.path().join(FILE), tmp.path().join(OLD_FILE)).unwrap();
        append(tmp.path(), TWO);
        let both = server.mock(|when, then| {
            when.path("/dois").body_includes("Steam: falhou").body_includes("Epic: falhou");
            then.status(204);
        });
        assert_eq!(ship(tmp.path(), &server.url("/dois"), "x").await, Outcome::Sent);
        both.assert_calls(1);
        assert_eq!(ship(tmp.path(), &server.url("/dois"), "x").await, Outcome::Idle);
    }

    #[tokio::test]
    async fn flood_is_cut_and_fits_discord_limits() {
        let tmp = tempfile::tempdir().unwrap();
        let server = MockServer::start();
        for i in 0..400 {
            append(tmp.path(), &format!("2026-12-22 10:00:00 erro {i} ``` {}\n", "ç".repeat(150)));
        }
        let hook = server.mock(|when, then| {
            when.path("/ok").is_true(|r| {
                let v: serde_json::Value = serde_json::from_str(&r.body_string()).unwrap();
                let d = v["embeds"][0]["description"].as_str().unwrap();
                d.chars().count() <= 4096 && d.matches("```").count() == 2
            });
            then.status(204);
        });
        let notice = server.mock(|when, then| {
            when.path("/ok").body_includes("anteriores ficaram só no arquivo");
            then.status(204);
        });
        let never = server.mock(|when, then| {
            when.path("/nunca");
            then.status(204);
        });
        assert_eq!(ship(tmp.path(), &server.url("/ok"), "x").await, Outcome::Sent);
        hook.assert_calls(MAX_POSTS);
        notice.assert_calls(1);
        assert_eq!(ship(tmp.path(), &server.url("/nunca"), "x").await, Outcome::Idle);
        never.assert_calls(0);
    }
}
