//! Web API do RetroAchievements. A chave vai na URL: nenhum erro daqui pode carregar o endereço.

use std::sync::Arc;
use std::time::Duration;

use serde_json::Value;
use tokio::sync::Mutex;
use tokio::time::{sleep, Instant};

use crate::error::{AppError, AppResult};

const BASE: &str = "https://retroachievements.org/API";
pub const MEDIA: &str = "https://media.retroachievements.org";
pub const WRONG_ACCOUNT: &str = "Usuário ou chave não conferem";
pub const OFFLINE: &str = "Sem conexão com o RetroAchievements";
pub const RATE_LIMITED: &str = "O RetroAchievements pediu uma pausa. Tente de novo mais tarde.";
/// Um pedido que estourou o tempo: erro de um jogo, não da rodada.
pub const TIMED_OUT: &str = "O RetroAchievements demorou para responder";
/// Os endereços da imagem "sem arte" e do ícone padrão de lá.
const PLACEHOLDERS: [&str; 2] = ["/Images/000001.png", "/Images/000002.png"];
const BAD_ANSWER: &str = "O RetroAchievements respondeu algo que o Orbit não entendeu";
const TIMEOUT: Duration = Duration::from_secs(20);
const MIN_GAP: Duration = Duration::from_secs(1);
const PAGE: usize = 500;

/// Erros que valem para todos os jogos: a rodada para.
pub fn is_fatal(e: &AppError) -> bool {
    matches!(e, AppError::Api(m) if m == WRONG_ACCOUNT || m == OFFLINE || m == RATE_LIMITED)
}

#[derive(Debug, Clone, PartialEq)]
pub struct Profile {
    pub name: String,
    pub ulid: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Progress {
    pub game_id: u64,
    pub title: String,
    pub console: String,
    pub icon: Option<String>,
    pub max: u64,
    pub awarded: u64,
    /// Texto como veio: serve para saber se mudou.
    pub last_awarded: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Achievement {
    pub id: String,
    pub title: String,
    pub description: String,
    pub badge: Option<String>,
    pub num_awarded: Option<u64>,
    /// Segundos desde 1970; `None` é não ganha, 0 é data ilegível.
    pub earned: Option<i64>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Game {
    pub title: String,
    pub console: String,
    pub icon: Option<String>,
    pub box_art: Option<String>,
    pub players: Option<u64>,
    pub achievements: Vec<Achievement>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Recent {
    pub game_id: u64,
    pub achievement: Achievement,
}

/// Ritmo dos pedidos: o cliente é recriado a cada rodada e a pausa vale para todos.
#[derive(Default)]
struct Pace {
    last: Option<Instant>,
    resume_at: Option<Instant>,
}

pub struct RetroApi {
    client: reqwest::Client,
    base: String,
    key: String,
    gap: Duration,
    pace: Arc<Mutex<Pace>>,
}

impl RetroApi {
    pub fn new(key: String) -> Self {
        static PACE: std::sync::LazyLock<Arc<Mutex<Pace>>> = std::sync::LazyLock::new(Default::default);
        Self::build(BASE, key, MIN_GAP, PACE.clone())
    }

    #[cfg(test)]
    pub(crate) fn for_test(base: &str, key: &str) -> Self {
        Self::build(base, key.into(), Duration::ZERO, Default::default())
    }

    #[cfg(test)]
    pub(crate) fn with_timeout(mut self, timeout: Duration) -> Self {
        self.client = client(timeout);
        self
    }

    fn build(base: &str, key: String, gap: Duration, pace: Arc<Mutex<Pace>>) -> Self {
        let client = client(TIMEOUT);
        Self { client, base: base.trim_end_matches('/').into(), key, gap, pace }
    }

    /// A resposta e a hora do servidor (cabeçalho `Date`).
    async fn get(&self, endpoint: &str, params: &[(&str, &str)]) -> AppResult<(Value, Option<i64>)> {
        {
            let mut pace = self.pace.lock().await;
            if pace.resume_at.is_some_and(|at| Instant::now() < at) {
                return Err(api_error(RATE_LIMITED));
            }
            if let Some(last) = pace.last {
                sleep(self.gap.saturating_sub(last.elapsed())).await;
            }
            pace.last = Some(Instant::now());
        }
        let mut url = reqwest::Url::parse(&format!("{}/{endpoint}", self.base))
            .map_err(|_| api_error("Endereço do RetroAchievements inválido"))?;
        url.query_pairs_mut().append_pair("y", &self.key).extend_pairs(params);
        let response = self.client.get(url).send().await.map_err(transport)?;
        let status = response.status();
        match status.as_u16() {
            401 => return Err(api_error(WRONG_ACCOUNT)),
            404 => return Err(AppError::NotFound("no RetroAchievements".into())),
            429 => {
                let seconds = response
                    .headers()
                    .get(reqwest::header::RETRY_AFTER)
                    .and_then(|v| v.to_str().ok())
                    .and_then(|v| v.parse::<u64>().ok())
                    .unwrap_or(60)
                    .clamp(1, 3600);
                self.pace.lock().await.resume_at = Some(Instant::now() + Duration::from_secs(seconds));
                return Err(api_error(RATE_LIMITED));
            }
            _ => {}
        }
        if !status.is_success() {
            return Err(AppError::Api(format!(
                "O RetroAchievements respondeu com erro HTTP {}",
                status.as_u16()
            )));
        }
        let date = response
            .headers()
            .get(reqwest::header::DATE)
            .and_then(|v| chrono::DateTime::parse_from_rfc2822(v.to_str().ok()?).ok())
            .map(|d| d.timestamp());
        let body = response.text().await.map_err(transport)?;
        if body.trim().is_empty() {
            return Ok((Value::Null, date));
        }
        let json = serde_json::from_str(&body).map_err(|_| api_error(BAD_ANSWER))?;
        Ok((json, date))
    }

    /// `user` é o nome ou o ULID.
    pub async fn profile(&self, user: &str) -> AppResult<Profile> {
        let json = match self.get("API_GetUserProfile.php", &[("u", user)]).await {
            Err(AppError::NotFound(_)) => return Err(api_error(WRONG_ACCOUNT)),
            other => other.map_err(no_answer)?.0,
        };
        match (text(&json, "User"), text(&json, "ULID")) {
            (Some(name), Some(ulid)) => Ok(Profile { name, ulid }),
            _ => Err(api_error(WRONG_ACCOUNT)),
        }
    }

    pub async fn progress(&self, user: &str) -> AppResult<Vec<Progress>> {
        let mut out = vec![];
        let mut offset = 0;
        loop {
            let (count, from) = (PAGE.to_string(), offset.to_string());
            let (json, _) = self
                .get("API_GetUserCompletionProgress.php", &[("u", user), ("c", &count), ("o", &from)])
                .await
                .map_err(no_answer)?;
            let Some(results) = json["Results"].as_array() else {
                return Err(api_error(BAD_ANSWER));
            };
            out.extend(results.iter().filter_map(|g| {
                Some(Progress {
                    game_id: number(g, "GameID")?,
                    title: text(g, "Title").unwrap_or_default(),
                    console: text(g, "ConsoleName").unwrap_or_default(),
                    icon: image(g, "ImageIcon"),
                    max: number(g, "MaxPossible").unwrap_or(0),
                    awarded: number(g, "NumAwarded").unwrap_or(0),
                    last_awarded: text(g, "MostRecentAwardedDate").unwrap_or_default(),
                })
            }));
            offset += results.len();
            if results.is_empty() || offset as u64 >= number(&json, "Total").unwrap_or(0) {
                return Ok(out);
            }
        }
    }

    pub async fn game(&self, user: &str, game: u64) -> AppResult<Game> {
        let id = game.to_string();
        let (json, _) = self
            .get("API_GetGameInfoAndUserProgress.php", &[("u", user), ("g", &id)])
            .await?;
        if number(&json, "ID").is_none() {
            return Err(api_error(BAD_ANSWER));
        }
        // Sem conquistas, a API manda `[]` no lugar do objeto. Qualquer outra coisa é resposta ruim.
        let achievements = match &json["Achievements"] {
            Value::Object(list) => list.values().filter_map(|a| achievement(a, "ID")).collect(),
            Value::Array(list) if list.is_empty() => vec![],
            _ => return Err(api_error(BAD_ANSWER)),
        };
        Ok(Game {
            title: text(&json, "Title").unwrap_or_default(),
            console: text(&json, "ConsoleName").unwrap_or_default(),
            icon: image(&json, "ImageIcon"),
            box_art: image(&json, "ImageBoxArt"),
            players: number(&json, "NumDistinctPlayers")
                .or_else(|| number(&json, "NumDistinctPlayersCasual")),
            achievements,
        })
    }

    /// Os recentes e a hora do servidor, para não depender do relógio do PC.
    pub async fn recent(&self, user: &str, minutes: u32) -> AppResult<(Vec<Recent>, Option<i64>)> {
        let minutes = minutes.to_string();
        let (json, date) = self
            .get("API_GetUserRecentAchievements.php", &[("u", user), ("m", &minutes)])
            .await
            .map_err(no_answer)?;
        let Some(list) = json.as_array() else {
            return Err(api_error(BAD_ANSWER));
        };
        let list = list
            .iter()
            .filter_map(|a| {
                let mut achievement = achievement(a, "AchievementID")?;
                achievement.earned = Some(text(a, "Date").map_or(0, |d| timestamp(&d)));
                Some(Recent { game_id: number(a, "GameID")?, achievement })
            })
            .collect();
        Ok((list, date))
    }
}

fn client(timeout: Duration) -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(timeout)
        // Um redirecionamento levaria o endereço, com a chave, no cabeçalho `Referer`.
        .referer(false)
        .build()
        .expect("cliente HTTP do RetroAchievements")
}

fn api_error(message: &str) -> AppError {
    AppError::Api(message.into())
}

fn transport(e: reqwest::Error) -> AppError {
    // O erro do `reqwest` é descartado: ele pode trazer o endereço.
    api_error(if e.is_timeout() { TIMED_OUT } else { OFFLINE })
}

pub fn is_timeout(e: &AppError) -> bool {
    matches!(e, AppError::Api(m) if m == TIMED_OUT)
}

/// Fora do detalhe de um jogo, demorar demais é o mesmo que estar sem conexão.
fn no_answer(e: AppError) -> AppError {
    if is_timeout(&e) {
        api_error(OFFLINE)
    } else {
        e
    }
}

fn text(v: &Value, key: &str) -> Option<String> {
    v[key].as_str().map(str::trim).filter(|s| !s.is_empty()).map(str::to_string)
}

/// Os números podem vir como texto.
fn number(v: &Value, key: &str) -> Option<u64> {
    v[key].as_u64().or_else(|| v[key].as_str()?.trim().parse().ok())
}

fn image(v: &Value, key: &str) -> Option<String> {
    text(v, key)
        .filter(|p| p.starts_with('/') && !PLACEHOLDERS.contains(&p.as_str()))
        .map(|p| format!("{MEDIA}{p}"))
}

fn achievement(a: &Value, id_key: &str) -> Option<Achievement> {
    let id = number(a, id_key)?.to_string();
    Some(Achievement {
        title: text(a, "Title").unwrap_or_else(|| id.clone()),
        description: text(a, "Description").unwrap_or_default(),
        badge: text(a, "BadgeName"),
        num_awarded: number(a, "NumAwarded"),
        earned: text(a, "DateEarned")
            .or_else(|| text(a, "DateEarnedHardcore"))
            .map(|d| timestamp(&d)),
        id,
    })
}

/// "AAAA-MM-DD HH:MM:SS" em UTC ou ISO com fuso; 0 quando ilegível.
pub fn timestamp(date: &str) -> i64 {
    chrono::DateTime::parse_from_rfc3339(date)
        .map(|d| d.timestamp())
        .or_else(|_| {
            chrono::NaiveDateTime::parse_from_str(date, "%Y-%m-%d %H:%M:%S")
                .map(|d| d.and_utc().timestamp())
        })
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use httpmock::MockServer;

    const KEY: &str = "chave-secreta";

    fn api(server: &MockServer) -> RetroApi {
        RetroApi::for_test(&server.base_url(), KEY)
    }

    async fn answering(status: u16, body: &str) -> (MockServer, AppResult<Profile>) {
        let s = MockServer::start_async().await;
        s.mock_async(|w, t| {
            w.path("/API_GetUserProfile.php").query_param("y", KEY).query_param("u", "Ana");
            t.status(status).body(body);
        })
        .await;
        let result = api(&s).profile("Ana").await;
        (s, result)
    }

    #[tokio::test]
    async fn profile_reads_name_and_ulid() {
        let (_s, profile) = answering(200, r#"{"User":"Ana","ULID":"01ABC","UserPic":"/UserPic/Ana.png"}"#).await;
        assert_eq!(profile.unwrap(), Profile { name: "Ana".into(), ulid: "01ABC".into() });
    }

    #[tokio::test]
    async fn wrong_key_or_unknown_user_say_the_same_thing() {
        for (status, body) in [
            (401, r#"{"message":"Unauthenticated."}"#),
            (404, "{}"),
            (200, "[]"),
            (200, ""),
        ] {
            let (_s, result) = answering(status, body).await;
            assert_eq!(result.unwrap_err().to_string(), WRONG_ACCOUNT, "{status} {body}");
        }
    }

    #[tokio::test]
    async fn no_connection_never_shows_the_key() {
        let error = RetroApi::for_test("http://127.0.0.1:1", KEY).profile("Ana").await.unwrap_err();
        assert_eq!(error.to_string(), OFFLINE);
        assert!(!format!("{error:?}").contains(KEY));
    }

    #[tokio::test]
    async fn no_error_repeats_the_key_even_when_the_server_does() {
        for status in [200, 401, 404, 429, 500] {
            let (_s, result) = answering(status, &format!("erro com a chave {KEY}")).await;
            let error = result.unwrap_err();
            assert!(!format!("{error} {error:?}").contains(KEY), "{status}");
        }
    }

    #[tokio::test]
    async fn a_429_stops_the_next_requests() {
        let s = MockServer::start_async().await;
        let mock = s
            .mock_async(|w, t| {
                w.path("/API_GetUserProfile.php");
                t.status(429).header("Retry-After", "120");
            })
            .await;
        let api = api(&s);
        for _ in 0..3 {
            assert_eq!(api.profile("Ana").await.unwrap_err().to_string(), RATE_LIMITED);
        }
        assert_eq!(mock.calls_async().await, 1);
    }

    #[tokio::test]
    async fn default_images_never_become_art() {
        let s = MockServer::start_async().await;
        s.mock_async(|w, t| {
            w.path("/API_GetGameInfoAndUserProgress.php");
            t.status(200).body(r#"{"ID":1,"ImageIcon":"/Images/000001.png","ImageBoxArt":"/Images/000002.png","Achievements":[]}"#);
        })
        .await;
        let game = api(&s).game("u", 1).await.unwrap();
        assert_eq!((game.icon, game.box_art), (None, None));
    }

    #[tokio::test]
    async fn only_an_object_or_an_empty_array_is_a_list() {
        for body in [r#"{"ID":1}"#, r#"{"ID":1,"Achievements":null}"#, r#"{"ID":1,"Achievements":"x"}"#, r#"{"ID":1,"Achievements":[1]}"#] {
            let s = MockServer::start_async().await;
            s.mock_async(|w, t| {
                w.path("/API_GetGameInfoAndUserProgress.php");
                t.status(200).body(body);
            })
            .await;
            assert!(api(&s).game("u", 1).await.is_err(), "{body}");
        }
    }

    #[tokio::test]
    async fn a_hardcore_only_date_counts() {
        let s = MockServer::start_async().await;
        s.mock_async(|w, t| {
            w.path("/API_GetGameInfoAndUserProgress.php");
            t.status(200).body(r#"{"ID":1,"Achievements":{"7":{"ID":7,"DateEarnedHardcore":"2026-01-02 03:04:05"}}}"#);
        })
        .await;
        assert_eq!(api(&s).game("u", 1).await.unwrap().achievements[0].earned, Some(1_767_323_045));
    }

    #[tokio::test]
    async fn the_server_time_comes_from_the_date_header() {
        let s = MockServer::start_async().await;
        s.mock_async(|w, t| {
            w.path("/API_GetUserRecentAchievements.php");
            t.status(200).header("Date", "Fri, 25 Dec 2026 18:00:00 GMT").body("[]");
        })
        .await;
        assert_eq!(api(&s).recent("u", 30).await.unwrap().1, Some(1_798_221_600));
    }

    #[tokio::test]
    async fn requests_are_spaced() {
        let s = MockServer::start_async().await;
        s.mock_async(|w, t| {
            w.path("/API_GetUserRecentAchievements.php");
            t.status(200).body("[]");
        })
        .await;
        let api = RetroApi::build(&s.base_url(), KEY.into(), Duration::from_millis(200), Default::default());
        let started = std::time::Instant::now();
        for _ in 0..3 {
            api.recent("Ana", 30).await.unwrap();
        }
        assert!(started.elapsed() >= Duration::from_millis(390));
    }

    #[tokio::test]
    async fn progress_reads_every_page() {
        let s = MockServer::start_async().await;
        for (offset, id) in [("0", 1), ("1", 2)] {
            s.mock_async(|w, t| {
                w.path("/API_GetUserCompletionProgress.php").query_param("o", offset);
                t.status(200).body(format!(
                    r#"{{"Count":1,"Total":"2","Results":[{{"GameID":{id},"Title":"J{id}","ConsoleName":"SNES",
                    "ImageIcon":"/Images/1.png","MaxPossible":"10","NumAwarded":3,
                    "MostRecentAwardedDate":"2026-01-02T03:04:05+00:00"}}]}}"#
                ));
            })
            .await;
        }
        let list = api(&s).progress("01ABC").await.unwrap();
        assert_eq!(list.iter().map(|g| g.game_id).collect::<Vec<_>>(), [1, 2]);
        assert_eq!((list[0].max, list[0].awarded), (10, 3));
        assert_eq!(list[0].icon.as_deref(), Some("https://media.retroachievements.org/Images/1.png"));
    }

    #[tokio::test]
    async fn game_tolerates_text_numbers_missing_fields_and_empty_list() {
        let s = MockServer::start_async().await;
        s.mock_async(|w, t| {
            w.path("/API_GetGameInfoAndUserProgress.php").query_param("g", "1");
            t.status(200).body(r#"{"ID":"1","Title":"Sonic","NumDistinctPlayers":"200","Achievements":{
                "7":{"ID":"7","Title":"Anel","NumAwarded":"50","BadgeName":"123","DateEarned":"2026-01-02 03:04:05"},
                "8":{"ID":8}}}"#);
        })
        .await;
        s.mock_async(|w, t| {
            w.path("/API_GetGameInfoAndUserProgress.php").query_param("g", "2");
            t.status(200).body(r#"{"ID":2,"Achievements":[]}"#);
        })
        .await;
        let api = api(&s);
        let game = api.game("u", 1).await.unwrap();
        assert_eq!(game.players, Some(200));
        let ring = game.achievements.iter().find(|a| a.id == "7").unwrap();
        assert_eq!((ring.num_awarded, ring.earned), (Some(50), Some(1_767_323_045)));
        let bare = game.achievements.iter().find(|a| a.id == "8").unwrap();
        assert_eq!((bare.title.as_str(), bare.earned), ("8", None));
        assert!(api.game("u", 2).await.unwrap().achievements.is_empty());
    }
}
