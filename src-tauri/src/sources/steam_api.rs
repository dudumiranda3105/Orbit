use std::collections::HashMap;
use std::time::Duration;

use serde_json::Value;
use tokio::sync::Mutex;
use tokio::time::{sleep, Instant};

use crate::db::achievements::SchemaAch;
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, PartialEq)]
pub struct OwnedGame {
    pub appid: u32,
    pub name: String,
    pub playtime_minutes: u32,
    pub last_played: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlayerAch {
    pub api_name: String,
    pub unlocked_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlayerSummary {
    pub name: String,
    pub avatar_url: String,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct PublicGameStats {
    pub game_name: Option<String>,
    pub playtime_minutes: Option<u32>,
    pub schema: Vec<SchemaAch>,
    pub unlocks: Vec<PlayerAch>,
}

const MIN_GAP: Duration = Duration::from_millis(250);
const TIMEOUT: Duration = Duration::from_secs(20);
const KEY_MSG: &str = "chave da Steam recusada";
const PRIVATE_MSG: &str = "perfil ou detalhes de jogos privados na Steam";
/// Mensagem do erro HTTP 429; o sync usa esta constante para saber que deve parar o loop.
pub const RATE_LIMITED_MSG: &str =
    "a Steam limitou as requisições; a sincronização parou e continua na próxima vez";
/// Erros que valem para a conta inteira (limite, chave recusada, perfil privado): o sync para.
/// Qualquer outro erro é de um jogo só e o sync segue para o próximo.
pub fn is_fatal_sync_error(e: &AppError) -> bool {
    matches!(e, AppError::Api(m) if m == RATE_LIMITED_MSG || m == KEY_MSG || m == PRIVATE_MSG)
}
const NOT_FOUND_MSG: &str = "perfil Steam não encontrado";

pub struct SteamApi {
    client: reqwest::Client,
    base_url: String,
    key: String,
    last_request: Mutex<Option<Instant>>,
}

impl SteamApi {
    pub fn new(base_url: &str, key: String) -> Self {
        let client = reqwest::Client::builder()
            .timeout(TIMEOUT)
            .build()
            .expect("cliente HTTP da Steam");
        Self {
            client,
            base_url: base_url.trim_end_matches('/').to_string(),
            key,
            last_request: Mutex::new(None),
        }
    }

    pub async fn resolve_steam_id(&self, input: &str) -> AppResult<String> {
        let text = input.trim().trim_end_matches('/');
        let not_found = || AppError::NotFound(NOT_FOUND_MSG.into());

        let vanity = match text.split('/').filter(|s| !s.is_empty()).collect::<Vec<_>>() {
            segments if segments.len() > 1 => {
                let i = segments
                    .iter()
                    .position(|s| *s == "profiles" || *s == "id")
                    .ok_or_else(not_found)?;
                let value = segments.get(i + 1).copied().unwrap_or("");
                let value = value.split(['?', '#']).next().unwrap_or("");
                if segments[i] == "profiles" {
                    return if is_steam_id(value) {
                        Ok(value.to_string())
                    } else {
                        Err(not_found())
                    };
                }
                value.to_string()
            }
            _ => text.to_string(),
        };

        if is_steam_id(&vanity) {
            return Ok(vanity);
        }
        if vanity.is_empty() || vanity.contains('/') {
            return Err(not_found());
        }

        let (status, body) = self
            .get("/ISteamUser/ResolveVanityURL/v1", &[("vanityurl", vanity.as_str())])
            .await?;
        ensure_ok(status, &body)?;
        let json = parse(&body)?;
        let resp = &json["response"];
        if resp.get("success").and_then(Value::as_u64) == Some(1) {
            if let Some(id) = resp.get("steamid").and_then(Value::as_str) {
                return Ok(id.to_string());
            }
        }
        Err(not_found())
    }

    pub async fn owned_games(&self, steam_id: &str) -> AppResult<Vec<OwnedGame>> {
        let (status, body) = self
            .get(
                "/IPlayerService/GetOwnedGames/v1",
                &[
                    ("steamid", steam_id),
                    ("include_appinfo", "1"),
                    ("include_played_free_games", "1"),
                ],
            )
            .await?;
        ensure_ok(status, &body)?;
        let json = parse(&body)?;
        let response = &json["response"];
        let Some(games) = response.get("games").and_then(Value::as_array) else {
            // Perfil privado: a Steam devolve `{}` sem a lista de jogos.
            if response.get("game_count").is_some() {
                return Ok(vec![]);
            }
            return Err(AppError::Api(PRIVATE_MSG.into()));
        };
        Ok(games
            .iter()
            .filter_map(|g| {
                Some(OwnedGame {
                    appid: get_u32(g, "appid")?,
                    name: get_str(g, "name"),
                    playtime_minutes: get_u32(g, "playtime_forever").unwrap_or(0),
                    last_played: g
                        .get("rtime_last_played")
                        .and_then(Value::as_i64)
                        .filter(|&t| t > 0),
                })
            })
            .collect())
    }

    pub async fn schema(&self, appid: u32) -> AppResult<Vec<SchemaAch>> {
        Ok(self.game_schema(appid).await?.1)
    }

    pub async fn game_schema(&self, appid: u32) -> AppResult<(Option<String>, Vec<SchemaAch>)> {
        let appid = appid.to_string();
        let (status, body) = self
            .get(
                "/ISteamUserStats/GetSchemaForGame/v2",
                &[("appid", appid.as_str()), ("l", "brazilian")],
            )
            .await?;
        // Jogo sem conquistas: a Steam responde 400 ou volta sem a lista.
        if status.as_u16() == 400 {
            return Ok((None, vec![]));
        }
        ensure_ok(status, &body)?;
        let json = parse(&body)?;
        let title = opt_str(&json["game"], "gameName");
        let Some(items) = json["game"]["availableGameStats"]["achievements"].as_array() else {
            return Ok((title, vec![]));
        };
        Ok((title, items
            .iter()
            .map(|a| {
                let api_name = get_str(a, "name");
                let name = opt_str(a, "displayName").unwrap_or_else(|| api_name.clone());
                SchemaAch {
                    api_name,
                    name,
                    description: get_str(a, "description"),
                    icon: opt_str(a, "icon"),
                    icon_gray: opt_str(a, "icon_gray"),
                }
            })
            .collect()))
    }

    pub async fn player_achievements(&self, steam_id: &str, appid: u32) -> AppResult<Vec<PlayerAch>> {
        let appid = appid.to_string();
        let (status, body) = self
            .get(
                "/ISteamUserStats/GetPlayerAchievements/v1",
                &[("steamid", steam_id), ("appid", appid.as_str())],
            )
            .await?;
        // Jogo sem estatísticas: a Steam responde 400 ou `success: false`.
        if status.as_u16() == 400 {
            return Ok(vec![]);
        }
        ensure_ok(status, &body)?;
        let json = parse(&body)?;
        let stats = &json["playerstats"];
        if stats.get("success").and_then(Value::as_bool) == Some(false) {
            return Ok(vec![]);
        }
        let Some(items) = stats["achievements"].as_array() else {
            return Ok(vec![]);
        };
        Ok(items
            .iter()
            .map(|a| {
                let unlocked = a.get("achieved").and_then(Value::as_u64) == Some(1);
                PlayerAch {
                    api_name: get_str(a, "apiname"),
                    unlocked_at: unlocked
                        .then(|| a.get("unlocktime").and_then(Value::as_i64).unwrap_or(0)),
                }
            })
            .collect())
    }

    pub async fn global_percentages(&self, appid: u32) -> AppResult<HashMap<String, f64>> {
        let appid = appid.to_string();
        let (status, body) = self
            .get(
                "/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2",
                &[("gameid", appid.as_str())],
            )
            .await?;
        // App sem estatísticas: a Steam responde 400 ou 403. Chave recusada aparece nos outros endpoints.
        if matches!(status.as_u16(), 400 | 403) {
            return Ok(HashMap::new());
        }
        ensure_ok(status, &body)?;
        let json = parse(&body)?;
        let mut map = HashMap::new();
        if let Some(items) = json["achievementpercentages"]["achievements"].as_array() {
            for a in items {
                let name = get_str(a, "name");
                let percent = a.get("percent").and_then(percent_value);
                if let (false, Some(p)) = (name.is_empty(), percent) {
                    map.insert(name, p);
                }
            }
        }
        Ok(map)
    }

    pub async fn player_summary(&self, steam_id: &str) -> AppResult<PlayerSummary> {
        let (status, body) = self
            .get("/ISteamUser/GetPlayerSummaries/v2", &[("steamids", steam_id)])
            .await?;
        ensure_ok(status, &body)?;
        let json = parse(&body)?;
        let player = json["response"]["players"]
            .as_array()
            .and_then(|p| p.first())
            .ok_or_else(|| AppError::NotFound(NOT_FOUND_MSG.into()))?;
        Ok(PlayerSummary {
            name: get_str(player, "personaname"),
            avatar_url: get_str(player, "avatarfull"),
        })
    }

    /// Espera o intervalo mínimo desde o início da requisição anterior (4 por segundo).
    async fn throttle(&self) {
        let mut last = self.last_request.lock().await;
        if let Some(prev) = *last {
            let elapsed = prev.elapsed();
            if elapsed < MIN_GAP {
                sleep(MIN_GAP - elapsed).await;
            }
        }
        *last = Some(Instant::now());
    }

    /// GET com a chave acrescentada à query. Erros de rede não levam a URL (ela tem a chave).
    async fn get(&self, path: &str, params: &[(&str, &str)]) -> AppResult<(reqwest::StatusCode, String)> {
        self.throttle().await;
        let mut url = reqwest::Url::parse(&format!("{}{}", self.base_url, path))
            .map_err(|_| AppError::Api("endereço da Steam inválido".into()))?;
        {
            let mut query = url.query_pairs_mut();
            query.append_pair("key", &self.key);
            for (name, value) in params {
                query.append_pair(name, value);
            }
        }
        let response = self
            .client
            .get(url)
            .send()
            .await
            .map_err(|e| AppError::Http(e.without_url()))?;
        let status = response.status();
        let body = response
            .text()
            .await
            .map_err(|e| AppError::Http(e.without_url()))?;
        Ok((status, body))
    }
}

/// Perfil privado: a Steam responde 403 com `playerstats.error` falando em "not public".
fn is_private_profile_body(body: &str) -> bool {
    serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| v["playerstats"]["error"].as_str().map(str::to_lowercase))
        .is_some_and(|e| e.contains("not public") || e.contains("private"))
}

fn ensure_ok(status: reqwest::StatusCode, body: &str) -> AppResult<()> {
    if status.is_success() {
        Ok(())
    } else if status.as_u16() == 401 {
        Err(AppError::Api(KEY_MSG.into()))
    } else if status.as_u16() == 403 {
        if is_private_profile_body(body) {
            Err(AppError::Api(PRIVATE_MSG.into()))
        } else {
            Err(AppError::Api(KEY_MSG.into()))
        }
    } else if status.as_u16() == 429 {
        Err(AppError::Api(RATE_LIMITED_MSG.into()))
    } else {
        Err(AppError::Api(format!("a Steam respondeu com erro HTTP {}", status.as_u16())))
    }
}

fn parse(body: &str) -> AppResult<Value> {
    serde_json::from_str(body)
        .map_err(|e| AppError::Parse(format!("resposta da Steam inválida: {e}")))
}

fn is_steam_id(s: &str) -> bool {
    s.len() == 17 && s.chars().all(|c| c.is_ascii_digit())
}

fn get_str(v: &Value, key: &str) -> String {
    v.get(key).and_then(Value::as_str).unwrap_or("").to_string()
}

fn opt_str(v: &Value, key: &str) -> Option<String> {
    v.get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn get_u32(v: &Value, key: &str) -> Option<u32> {
    v.get(key)?.as_u64().and_then(|n| u32::try_from(n).ok())
}

/// `percent` vem como número ou como texto ("45.2").
fn percent_value(v: &Value) -> Option<f64> {
    v.as_f64()
        .or_else(|| v.as_str()?.trim().parse::<f64>().ok())
}

/// Cliente público da Steam Community (sem chave da Web API) para sincronização automática
/// de perfil, horas jogadas, conquistas e raridade global.
pub struct SteamPublic {
    client: reqwest::Client,
    community_base: String,
    api_base: String,
    last_request: Mutex<Option<Instant>>,
}

impl Default for SteamPublic {
    fn default() -> Self {
        Self::new("https://steamcommunity.com", "https://api.steampowered.com")
    }
}

impl SteamPublic {
    pub fn new(community_base: &str, api_base: &str) -> Self {
        let client = reqwest::Client::builder()
            .timeout(TIMEOUT)
            .build()
            .expect("cliente HTTP público da Steam");
        Self {
            client,
            community_base: community_base.trim_end_matches('/').to_string(),
            api_base: api_base.trim_end_matches('/').to_string(),
            last_request: Mutex::new(None),
        }
    }

    async fn throttle(&self) {
        let mut last = self.last_request.lock().await;
        if let Some(prev) = *last {
            let elapsed = prev.elapsed();
            if elapsed < MIN_GAP {
                sleep(MIN_GAP - elapsed).await;
            }
        }
        *last = Some(Instant::now());
    }

    async fn get_raw(&self, url: &str) -> AppResult<(reqwest::StatusCode, String)> {
        self.throttle().await;
        let response = self
            .client
            .get(url)
            .send()
            .await
            .map_err(|e| AppError::Http(e.without_url()))?;
        let status = response.status();
        let body = response
            .text()
            .await
            .map_err(|e| AppError::Http(e.without_url()))?;
        Ok((status, body))
    }

    /// Resolve vanity URL ou URL de perfil via XML público da Steam Community (sem chave).
    pub async fn resolve_steam_id(&self, input: &str) -> AppResult<String> {
        let text = input.trim().trim_end_matches('/');
        let not_found = || AppError::NotFound(NOT_FOUND_MSG.into());
        let vanity = match text.split('/').filter(|s| !s.is_empty()).collect::<Vec<_>>() {
            segments if segments.len() > 1 => {
                let i = segments
                    .iter()
                    .position(|s| *s == "profiles" || *s == "id")
                    .ok_or_else(not_found)?;
                let value = segments.get(i + 1).copied().unwrap_or("");
                let value = value.split(['?', '#']).next().unwrap_or("");
                if segments[i] == "profiles" {
                    return if is_steam_id(value) {
                        Ok(value.to_string())
                    } else {
                        Err(not_found())
                    };
                }
                value.to_string()
            }
            _ => text.to_string(),
        };
        if is_steam_id(&vanity) {
            return Ok(vanity);
        }
        if vanity.is_empty() || !vanity.chars().all(|c| c.is_alphanumeric() || matches!(c, '_' | '-' | '.')) {
            return Err(not_found());
        }
        let url = format!("{}/id/{vanity}/?xml=1", self.community_base);
        let (status, body) = self.get_raw(&url).await?;
        if !status.is_success() {
            return Err(not_found());
        }
        xml_tag(&body, "steamID64")
            .filter(|id| is_steam_id(id))
            .ok_or_else(not_found)
    }

    pub async fn profile_summary(&self, steam_id: &str) -> AppResult<PlayerSummary> {
        let url = format!("{}/profiles/{steam_id}/?xml=1", self.community_base);
        let (status, body) = self.get_raw(&url).await?;
        if !status.is_success() {
            return Err(AppError::Api(format!(
                "a Steam respondeu com erro HTTP {}",
                status.as_u16()
            )));
        }
        let name = xml_tag(&body, "steamID").unwrap_or_default();
        let avatar_url = xml_tag(&body, "avatarFull").unwrap_or_default();
        if name.is_empty() && avatar_url.is_empty() {
            return Err(AppError::NotFound(NOT_FOUND_MSG.into()));
        }
        Ok(PlayerSummary { name, avatar_url })
    }

    pub async fn game_stats(&self, steam_id: &str, appid: u32) -> AppResult<PublicGameStats> {
        let url = if steam_id.is_empty() {
            format!("{}/stats/{appid}/achievements/?xml=1&l=brazilian", self.community_base)
        } else {
            format!("{}/profiles/{steam_id}/stats/{appid}/?tab=achievements&xml=1&l=brazilian", self.community_base)
        };
        let (status, body) = self.get_raw(&url).await?;
        if status.as_u16() == 400 || status.as_u16() == 404 {
            return Ok(PublicGameStats::default());
        }
        if status.as_u16() == 429 {
            return Err(AppError::Api(RATE_LIMITED_MSG.into()));
        }
        if !status.is_success() {
            return Err(AppError::Api(format!(
                "a Steam respondeu com erro HTTP {}",
                status.as_u16()
            )));
        }
        if !body.contains("<playerstats") {
            return Ok(PublicGameStats::default());
        }
        if let Some(err) = xml_tag(&body, "error") {
            let low = err.to_lowercase();
            if low.contains("private") || low.contains("not public") {
                return Err(AppError::Api(PRIVATE_MSG.into()));
            }
            return Ok(PublicGameStats::default());
        }
        if let Some(privacy) = xml_tag(&body, "privacyState") {
            if !privacy.eq_ignore_ascii_case("public") {
                return Err(AppError::Api(PRIVATE_MSG.into()));
            }
        }
        let playtime_minutes = xml_tag(&body, "hoursPlayed")
            .and_then(|s| s.replace(',', "").trim().parse::<f64>().ok())
            .filter(|h| *h > 0.0)
            .map(|h| (h * 60.0).round() as u32);

        let mut schema = Vec::new();
        let mut unlocks = Vec::new();
        let mut cursor = body.as_str();
        while let Some(start) = cursor.find("<achievement") {
            let rest = &cursor[start..];
            let next_byte = rest.as_bytes().get("<achievement".len()).copied();
            if !matches!(next_byte, Some(b' ' | b'>' | b'\t' | b'\r' | b'\n')) {
                cursor = &rest["<achievement".len()..];
                continue;
            }
            let Some(open_end) = rest.find('>') else {
                break;
            };
            let open_tag = &rest[..open_end];
            let closed = open_tag.contains("closed=\"1\"") || open_tag.contains("closed='1'");
            let after_open = &rest[open_end + 1..];
            let Some(end) = after_open.find("</achievement>") else {
                break;
            };
            let block = &after_open[..end];
            cursor = &after_open[end + "</achievement>".len()..];

            let api_name = xml_tag(block, "apiname").unwrap_or_default();
            if api_name.is_empty() {
                continue;
            }
            let name = xml_tag(block, "name")
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| api_name.clone());
            let description = xml_tag(block, "description").unwrap_or_default();
            let icon = xml_tag(block, "iconClosed").filter(|s| !s.is_empty());
            let icon_gray = xml_tag(block, "iconOpen").filter(|s| !s.is_empty());
            let unlock_ts = xml_tag(block, "unlockTimestamp")
                .and_then(|t| t.trim().parse::<i64>().ok())
                .unwrap_or(0);

            schema.push(SchemaAch {
                api_name: api_name.clone(),
                name,
                description,
                icon,
                icon_gray,
            });
            unlocks.push(PlayerAch {
                api_name,
                unlocked_at: closed.then_some(unlock_ts),
            });
        }

        Ok(PublicGameStats {
            game_name: xml_tag(&body, "gameName").or_else(|| xml_tag(&body, "gameFriendlyName")),
            playtime_minutes,
            schema,
            unlocks,
        })
    }

    pub async fn global_percentages(&self, appid: u32) -> AppResult<HashMap<String, f64>> {
        let url = format!(
            "{}/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2/?gameid={appid}",
            self.api_base
        );
        let (status, body) = self.get_raw(&url).await?;
        if matches!(status.as_u16(), 400 | 403 | 404) {
            return Ok(HashMap::new());
        }
        ensure_ok(status, &body)?;
        let json = parse(&body)?;
        let mut map = HashMap::new();
        if let Some(items) = json["achievementpercentages"]["achievements"].as_array() {
            for a in items {
                let name = get_str(a, "name");
                let percent = a.get("percent").and_then(percent_value);
                if let (false, Some(p)) = (name.is_empty(), percent) {
                    map.insert(name, p);
                }
            }
        }
        Ok(map)
    }
}

fn xml_tag(xml: &str, tag: &str) -> Option<String> {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let start = xml.find(&open)? + open.len();
    let end = xml[start..].find(&close)?;
    let raw = xml[start..start + end].trim();
    let stripped = raw
        .strip_prefix("<![CDATA[")
        .and_then(|s| s.strip_suffix("]]>"))
        .unwrap_or(raw);
    Some(unescape_xml(stripped))
}

fn unescape_xml(s: &str) -> String {
    s.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&#39;", "'")
}

#[cfg(test)]
mod tests {
    use super::*;
    use httpmock::prelude::*;
    use std::time::{Duration, Instant};

    const KEY: &str = "CHAVE-SECRETA-123";

    fn api(server: &MockServer) -> SteamApi {
        SteamApi::new(&server.base_url(), KEY.to_string())
    }

    #[tokio::test]
    async fn owned_games_parses_playtime_and_last_played() {
        let server = MockServer::start_async().await;
        let mock = server
            .mock_async(|when, then| {
                when.method(GET)
                    .path("/IPlayerService/GetOwnedGames/v1")
                    .query_param("key", KEY)
                    .query_param("steamid", "76561198000000000")
                    .query_param("include_appinfo", "1")
                    .query_param("include_played_free_games", "1");
                then.status(200)
                    .header("content-type", "application/json")
                    .body(r#"{"response":{"game_count":2,"games":[
                        {"appid":570,"name":"Dota 2","playtime_forever":120,"rtime_last_played":1700000000},
                        {"appid":730,"name":"Counter-Strike 2","playtime_forever":0,"rtime_last_played":0}
                    ]}}"#);
            })
            .await;

        let games = api(&server).owned_games("76561198000000000").await.unwrap();

        mock.assert_async().await;
        assert_eq!(games.len(), 2);
        assert_eq!(games[0].appid, 570);
        assert_eq!(games[0].name, "Dota 2");
        assert_eq!(games[0].playtime_minutes, 120);
        assert_eq!(games[0].last_played, Some(1700000000));
        assert_eq!(games[1].last_played, None);
    }

    #[tokio::test]
    async fn global_percentages_accepts_string_and_number() {
        let server = MockServer::start_async().await;
        server
            .mock_async(|when, then| {
                when.method(GET)
                    .path("/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2")
                    .query_param("gameid", "570");
                then.status(200)
                    .header("content-type", "application/json")
                    .body(r#"{"achievementpercentages":{"achievements":[
                        {"name":"ACH_A","percent":"45.2"},
                        {"name":"ACH_B","percent":3.1}
                    ]}}"#);
            })
            .await;

        let map = api(&server).global_percentages(570).await.unwrap();

        assert_eq!(map.len(), 2);
        assert!((map["ACH_A"] - 45.2).abs() < 1e-9);
        assert!((map["ACH_B"] - 3.1).abs() < 1e-9);
    }

    #[tokio::test]
    async fn forbidden_key_gives_clear_error() {
        let server = MockServer::start_async().await;
        server
            .mock_async(|when, then| {
                when.method(GET).path("/IPlayerService/GetOwnedGames/v1");
                then.status(403).body("Forbidden");
            })
            .await;

        let err = api(&server).owned_games("76561198000000000").await.unwrap_err();

        let msg = err.to_string();
        assert!(msg.contains("chave da Steam recusada"), "mensagem: {msg}");
        assert!(!msg.contains(KEY), "a chave vazou na mensagem: {msg}");
    }

    #[tokio::test]
    async fn private_profile_gives_clear_error() {
        let server = MockServer::start_async().await;
        server
            .mock_async(|when, then| {
                when.method(GET).path("/IPlayerService/GetOwnedGames/v1");
                then.status(200)
                    .header("content-type", "application/json")
                    .body(r#"{"response":{}}"#);
            })
            .await;

        let err = api(&server).owned_games("76561198000000000").await.unwrap_err();

        assert!(
            err.to_string().contains("perfil ou detalhes de jogos privados na Steam"),
            "mensagem: {err}"
        );
    }

    #[tokio::test]
    async fn resolve_accepts_three_formats() {
        let server = MockServer::start_async().await;
        server
            .mock_async(|when, then| {
                when.method(GET)
                    .path("/ISteamUser/ResolveVanityURL/v1")
                    .query_param("vanityurl", "meunome");
                then.status(200)
                    .header("content-type", "application/json")
                    .body(r#"{"response":{"steamid":"76561198000000001","success":1}}"#);
            })
            .await;
        server
            .mock_async(|when, then| {
                when.method(GET)
                    .path("/ISteamUser/ResolveVanityURL/v1")
                    .query_param("vanityurl", "naoexiste");
                then.status(200)
                    .header("content-type", "application/json")
                    .body(r#"{"response":{"message":"No match","success":42}}"#);
            })
            .await;
        let api = api(&server);

        // SteamID64 direto
        assert_eq!(
            api.resolve_steam_id("76561198000000002").await.unwrap(),
            "76561198000000002"
        );
        // URL de perfil
        assert_eq!(
            api.resolve_steam_id("https://steamcommunity.com/profiles/76561198000000003/")
                .await
                .unwrap(),
            "76561198000000003"
        );
        // URL personalizada e nome puro: passam pelo ResolveVanityURL
        assert_eq!(
            api.resolve_steam_id("https://steamcommunity.com/id/meunome/")
                .await
                .unwrap(),
            "76561198000000001"
        );
        assert_eq!(api.resolve_steam_id("meunome").await.unwrap(), "76561198000000001");
        // Nome inexistente
        let err = api.resolve_steam_id("naoexiste").await.unwrap_err();
        assert!(err.to_string().contains("perfil Steam não encontrado"));
    }

    #[tokio::test]
    async fn public_vanity_with_query_characters_is_rejected_without_a_request() {
        let server = MockServer::start_async().await;
        let hit = server
            .mock_async(|when, then| {
                when.path("/id/a");
                then.status(200).body("<profile><steamID64>76561198000000009</steamID64></profile>");
            })
            .await;
        let public = SteamPublic::new(&server.base_url(), &server.base_url());
        let err = public.resolve_steam_id("a?x=1").await.unwrap_err();
        assert!(err.to_string().contains("perfil Steam não encontrado"));
        assert_eq!(hit.calls_async().await, 0);
    }

    #[tokio::test]
    async fn schema_without_stats_is_empty() {
        let server = MockServer::start_async().await;
        server
            .mock_async(|when, then| {
                when.method(GET)
                    .path("/ISteamUserStats/GetSchemaForGame/v2")
                    .query_param("appid", "999")
                    .query_param("l", "brazilian");
                then.status(200)
                    .header("content-type", "application/json")
                    .body(r#"{"game":{"gameName":"Sem conquistas"}}"#);
            })
            .await;

        let list = api(&server).schema(999).await.unwrap();

        assert!(list.is_empty());
    }

    #[tokio::test]
    async fn player_achievements_400_is_empty() {
        let server = MockServer::start_async().await;
        server
            .mock_async(|when, then| {
                when.method(GET)
                    .path("/ISteamUserStats/GetPlayerAchievements/v1");
                then.status(400).body("Bad Request");
            })
            .await;

        let list = api(&server).player_achievements("76561198000000000", 999).await.unwrap();

        assert!(list.is_empty());
    }

    #[tokio::test]
    async fn private_profile_403_gives_private_message_not_key_error() {
        let server = MockServer::start_async().await;
        server
            .mock_async(|when, then| {
                when.method(GET).path("/ISteamUserStats/GetPlayerAchievements/v1");
                then.status(403)
                    .header("content-type", "application/json")
                    .body(r#"{"playerstats":{"error":"Profile is not public","success":false}}"#);
            })
            .await;

        let err = api(&server).player_achievements("76561198000000000", 570).await.unwrap_err();

        let msg = err.to_string();
        assert!(msg.contains("perfil ou detalhes de jogos privados na Steam"), "mensagem: {msg}");
        assert!(!msg.contains("chave da Steam recusada"), "mensagem: {msg}");
    }

    #[tokio::test]
    async fn global_percentages_403_gives_empty_map() {
        let server = MockServer::start_async().await;
        server
            .mock_async(|when, then| {
                when.method(GET)
                    .path("/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2");
                then.status(403)
                    .header("content-type", "application/json")
                    .body(r#"{"playerstats":{"error":"no stats","success":false}}"#);
            })
            .await;

        let map = api(&server).global_percentages(999).await.unwrap();

        assert!(map.is_empty());
    }

    #[tokio::test]
    async fn rate_limit_spaces_three_calls_by_at_least_500_ms() {
        let server = MockServer::start_async().await;
        server
            .mock_async(|when, then| {
                when.method(GET).path("/ISteamUser/GetPlayerSummaries/v2");
                then.status(200)
                    .header("content-type", "application/json")
                    .body(r#"{"response":{"players":[{"personaname":"Dudu","avatarfull":"https://x/a.jpg"}]}}"#);
            })
            .await;
        let api = api(&server);

        let start = Instant::now();
        for _ in 0..3 {
            api.player_summary("76561198000000000").await.unwrap();
        }
        let elapsed = start.elapsed();

        assert!(elapsed >= Duration::from_millis(500), "decorrido: {elapsed:?}");
    }

    #[tokio::test]
    async fn public_client_parses_profile_stats_and_global_percentages_without_key() {
        let server = MockServer::start_async().await;
        server
            .mock_async(|when, then| {
                when.method(GET).path("/profiles/76561199078333878/");
                then.status(200).body(
                    r#"<?xml version="1.0" encoding="UTF-8"?>
<profile>
    <steamID64>76561199078333878</steamID64>
    <steamID><![CDATA[iSoft]]></steamID>
    <avatarFull><![CDATA[https://avatars.steamstatic.com/abc.jpg]]></avatarFull>
</profile>"#,
                );
            })
            .await;
        server
            .mock_async(|when, then| {
                when.method(GET)
                    .path("/profiles/76561199078333878/stats/526870/");
                then.status(200).body(
                    r#"<?xml version="1.0" encoding="UTF-8"?>
<playerstats>
    <privacyState>public</privacyState>
    <stats><hoursPlayed>15.7</hoursPlayed></stats>
    <achievements>
        <achievement closed="1">
            <iconClosed><![CDATA[https://cdn/c1.jpg]]></iconClosed>
            <iconOpen><![CDATA[https://cdn/o1.jpg]]></iconOpen>
            <name><![CDATA[A Concrete Example]]></name>
            <apiname><![CDATA[build_foundations]]></apiname>
            <description><![CDATA[Build 5000 Foundations &amp; more.]]></description>
            <unlockTimestamp>1795119624</unlockTimestamp>
        </achievement>
        <achievement closed="0">
            <iconClosed><![CDATA[https://cdn/c2.jpg]]></iconClosed>
            <iconOpen><![CDATA[https://cdn/o2.jpg]]></iconOpen>
            <name><![CDATA[Locked Ach]]></name>
            <apiname><![CDATA[locked_one]]></apiname>
            <description><![CDATA[Still locked]]></description>
        </achievement>
    </achievements>
</playerstats>"#,
                );
            })
            .await;
        server
            .mock_async(|when, then| {
                when.method(GET)
                    .path("/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2/");
                then.status(200).body(
                    r#"{"achievementpercentages":{"achievements":[{"name":"build_foundations","percent":18.4}]}}"#,
                );
            })
            .await;

        let pub_api = SteamPublic::new(&server.base_url(), &server.base_url());
        let summary = pub_api.profile_summary("76561199078333878").await.unwrap();
        assert_eq!(summary.name, "iSoft");
        assert_eq!(summary.avatar_url, "https://avatars.steamstatic.com/abc.jpg");

        let stats = pub_api
            .game_stats("76561199078333878", 526870)
            .await
            .unwrap();
        assert_eq!(stats.playtime_minutes, Some(942));
        assert_eq!(stats.schema.len(), 2);
        assert_eq!(stats.schema[0].api_name, "build_foundations");
        assert_eq!(stats.schema[0].description, "Build 5000 Foundations & more.");
        assert_eq!(stats.unlocks[0].unlocked_at, Some(1795119624));
        assert_eq!(stats.unlocks[1].unlocked_at, None);

        let pct = pub_api.global_percentages(526870).await.unwrap();
        assert_eq!(pct.get("build_foundations"), Some(&18.4));
    }
}
