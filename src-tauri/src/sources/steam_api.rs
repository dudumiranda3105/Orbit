use std::collections::{HashMap, HashSet};
use std::time::Duration;

use serde_json::Value;
use tokio::sync::Mutex;
use tokio::time::{sleep, Instant};

use crate::db::achievements::{SchemaAch, STEAM_ICON_BASE};
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, PartialEq)]
pub struct OwnedGame {
    pub appid: u32,
    pub name: String,
    pub playtime_minutes: u32,
    pub last_played: Option<i64>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct FamilyApp {
    pub game: OwnedGame,
    pub owner_steamids: Vec<String>,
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

/// Conquista da lista pública (sem chave) de um jogo.
#[derive(Debug, Clone, PartialEq)]
pub struct PublicAch {
    pub schema: SchemaAch,
    pub hidden: bool,
    pub global_pct: Option<f64>,
}

const MIN_GAP: Duration = Duration::from_millis(250);
const TIMEOUT: Duration = Duration::from_secs(20);
const KEY_MSG: &str = "chave da Steam recusada";
const PRIVATE_MSG: &str = "perfil ou detalhes de jogos privados na Steam";
/// Mensagem do erro HTTP 429; o sync usa esta constante para saber que deve parar o loop.
pub const RATE_LIMITED_MSG: &str =
    "a Steam limitou as requisições; a sincronização parou e continua na próxima vez";
/// Erros que valem para a conta inteira (limite, chave recusada): o sync para.
/// Qualquer outro erro é de um jogo só e o sync segue para o próximo.
pub fn is_fatal_sync_error(e: &AppError) -> bool {
    matches!(e, AppError::Api(m) if m == RATE_LIMITED_MSG || m == KEY_MSG)
}
/// Mesmo com o perfil público, a Steam responde "not public" para alguns jogos.
/// Sozinho, este erro não prova que a conta é privada.
pub fn is_private_error(e: &AppError) -> bool {
    matches!(e, AppError::Api(m) if m == PRIVATE_MSG)
}
const NOT_FOUND_MSG: &str = "perfil Steam não encontrado";

#[derive(Default)]
struct StoreState {
    titles: HashMap<u32, String>,
    resume_at: Option<Instant>,
    kinds: HashMap<u32, String>,
}

pub struct SteamApi {
    store: std::sync::Arc<Mutex<StoreState>>,
    client: reqwest::Client,
    base_url: String,
    store_base_url: String,
    key: String,
    family_token: Option<String>,
    last_request: Mutex<Option<Instant>>,
}

impl SteamApi {
    pub fn new(base_url: &str, key: String) -> Self {
        // O Orbit recria o cliente entre sincronizações. A pausa vale para toda a sessão.
        #[cfg(not(test))]
        static STORE: std::sync::LazyLock<std::sync::Arc<Mutex<StoreState>>> =
            std::sync::LazyLock::new(Default::default);
        let client = reqwest::Client::builder()
            .timeout(TIMEOUT)
            .build()
            .expect("cliente HTTP da Steam");
        Self {
            #[cfg(not(test))]
            store: STORE.clone(),
            #[cfg(test)]
            store: Default::default(),
            client,
            base_url: base_url.trim_end_matches('/').to_string(),
            #[cfg(not(test))]
            store_base_url: "https://store.steampowered.com".into(),
            #[cfg(test)]
            store_base_url: base_url.trim_end_matches('/').to_string(),
            key,
            family_token: None,
            last_request: Mutex::new(None),
        }
    }

    pub fn with_family_token(mut self, token: Option<String>) -> Self {
        self.family_token = token.map(|t| t.trim().to_string()).filter(|t| !t.is_empty());
        self
    }

    pub fn has_family_token(&self) -> bool {
        self.family_token.is_some()
    }

    #[cfg(test)]
    pub(crate) fn new_with_store(
        base_url: &str,
        store_base_url: &str,
        key: String,
    ) -> Self {
        let mut api = Self::new(base_url, key);
        api.store_base_url = store_base_url.trim_end_matches('/').to_string();
        api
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

    pub(crate) async fn filter_games(
        &self,
        games: &mut Vec<OwnedGame>,
    ) -> HashSet<u32> {
        let mut removed = HashSet::new();
        for game in games.iter_mut() {
            let mut store = self.store.lock().await;
            if !store.kinds.contains_key(&game.appid)
                && store.resume_at.is_none_or(|at| Instant::now() >= at)
            {
                match self.app_types(game, &mut store).await {
                    Ok(types) => store.kinds.extend(types),
                    Err(e) => log_error!("Steam: não foi possível identificar apps: {e}"),
                }
            }
            if game.name == format!("Steam App {}", game.appid) || game.name.trim().is_empty() {
                if let Some(title) = store.titles.get(&game.appid) {
                    game.name.clone_from(title);
                }
            }
            if store.kinds.get(&game.appid).is_some_and(|kind| kind != "game") {
                removed.insert(game.appid);
            }
        }
        games.retain(|game| !removed.contains(&game.appid));
        removed
    }

    async fn app_types(&self, game: &OwnedGame, store: &mut StoreState) -> AppResult<HashMap<u32, String>> {
        self.throttle().await;
        let ids = game.appid.to_string();
        let mut url = reqwest::Url::parse(&format!(
            "{}/api/appdetails",
            self.store_base_url
        ))
        .map_err(|_| AppError::Api("endereço da loja Steam inválido".into()))?;
        url.query_pairs_mut()
            .append_pair("appids", &ids);
        let response = self
            .client
            .get(url)
            .send()
            .await
            .map_err(|e| AppError::Http(e.without_url()))?;
        let status = response.status();
        if status == reqwest::StatusCode::TOO_MANY_REQUESTS {
            let seconds = response.headers().get(reqwest::header::RETRY_AFTER)
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.parse::<u64>().ok())
                .filter(|&s| s > 0)
                .unwrap_or(300);
            let now = Instant::now();
            store.resume_at = Some(now.checked_add(Duration::from_secs(seconds))
                .unwrap_or(now + Duration::from_secs(300)));
            log_error!("Steam: limite da loja atingido (HTTP 429). Identificação de apps pausada.");
            return Ok(HashMap::new());
        }
        let body = response
            .text()
            .await
            .map_err(|e| AppError::Http(e.without_url()))?;
        if !status.is_success() {
            return Err(AppError::Api(format!(
                "a loja Steam respondeu com erro HTTP {}",
                status.as_u16()
            )));
        }
        let json = parse(&body)?;
        let mut types = HashMap::new();
        {
            let item = &json[game.appid.to_string()];
            if item.get("success").and_then(Value::as_bool) == Some(true) {
                if let Some(title) = opt_str(&item["data"], "name") {
                    store.titles.insert(game.appid, title);
                }
                if let Some(kind) = item["data"].get("type").and_then(Value::as_str) {
                    types.insert(game.appid, kind.to_string());
                }
            }
        }
        Ok(types)
    }

    /// Jogos disponíveis pela Steam Families. A família é opcional: contas sem
    /// grupo retornam uma lista vazia sem transformar a sincronização em erro.
    #[cfg(test)]
    pub async fn family_games(
        &self,
        steam_id: &str,
        group_id: &str,
    ) -> AppResult<Vec<OwnedGame>> {
        Ok(self
            .family_library(steam_id, group_id, false)
            .await?
            .into_iter()
            .map(|entry| entry.game)
            .collect())
    }

    pub async fn family_group_for_user(&self, steam_id: &str) -> AppResult<Option<String>> {
        let Some(token) = self.family_token.as_deref() else {
            return Ok(None);
        };
        let (status, body) = self
            .get_with_auth(
                "/IFamilyGroupsService/GetFamilyGroupForUser/v1",
                &[("steamid", steam_id)],
                ("access_token", token),
            )
            .await?;
        ensure_ok(status, &body)?;
        let json = parse(&body)?;
        let id = get_str(&json["response"], "family_groupid");
        Ok((!id.is_empty() && id != "0").then_some(id))
    }

    pub async fn family_library(
        &self,
        steam_id: &str,
        group_id: &str,
        include_own: bool,
    ) -> AppResult<Vec<FamilyApp>> {
        let include = if include_own { "1" } else { "0" };
        let params = [
            ("family_groupid", group_id),
            ("include_own", include),
            ("include_excluded", "0"),
            ("include_free", "0"),
            ("include_non_games", "0"),
            ("steamid", steam_id),
        ];
        let (status, body) = if let Some(token) = self.family_token.as_deref() {
            self.get_with_auth(
                "/IFamilyGroupsService/GetSharedLibraryApps/v1",
                &params,
                ("access_token", token),
            )
            .await?
        } else {
            self.get("/IFamilyGroupsService/GetSharedLibraryApps/v1", &params)
                .await?
        };
        ensure_ok(status, &body)?;
        let json = parse(&body)?;
        let Some(games) = json["response"].get("apps").and_then(Value::as_array) else {
            return Ok(vec![]);
        };
        Ok(games
            .iter()
            .filter_map(|g| {
                let owner_steamids = g
                    .get("owner_steamids")
                    .and_then(Value::as_array)
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|v| {
                                v.as_str()
                                    .map(str::to_string)
                                    .or_else(|| v.as_u64().map(|n| n.to_string()))
                            })
                            .filter(|s| !s.is_empty())
                            .collect()
                    })
                    .unwrap_or_default();
                Some(FamilyApp {
                    game: OwnedGame {
                        appid: get_u32(g, "appid")?,
                        name: get_str(g, "name"),
                        playtime_minutes: get_u32(g, "playtime_forever").unwrap_or(0),
                        last_played: get_i64(g, "rtime_last_played").filter(|t| *t > 0),
                    },
                    owner_steamids,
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

    pub async fn player_summaries(
        &self,
        steam_ids: &[String],
    ) -> AppResult<HashMap<String, PlayerSummary>> {
        let mut out = HashMap::new();
        for chunk in steam_ids.chunks(100) {
            if chunk.is_empty() {
                continue;
            }
            let joined = chunk.join(",");
            let (status, body) = self
                .get("/ISteamUser/GetPlayerSummaries/v2", &[("steamids", &joined)])
                .await?;
            ensure_ok(status, &body)?;
            let json = parse(&body)?;
            if let Some(players) = json["response"]["players"].as_array() {
                for player in players {
                    let id = get_str(player, "steamid");
                    if !id.is_empty() {
                        out.insert(
                            id,
                            PlayerSummary {
                                name: get_str(player, "personaname"),
                                avatar_url: get_str(player, "avatarfull"),
                            },
                        );
                    }
                }
            }
        }
        Ok(out)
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
        self.get_with_auth(path, params, ("key", &self.key)).await
    }

    async fn get_with_auth(
        &self,
        path: &str,
        params: &[(&str, &str)],
        auth: (&str, &str),
    ) -> AppResult<(reqwest::StatusCode, String)> {
        self.throttle().await;
        let mut url = reqwest::Url::parse(&format!("{}{}", self.base_url, path))
            .map_err(|_| AppError::Api("endereço da Steam inválido".into()))?;
        {
            let mut query = url.query_pairs_mut();
            query.append_pair(auth.0, auth.1);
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
    v.get(key)
        .and_then(|v| v.as_u64().or_else(|| v.as_str()?.parse().ok()))
        .and_then(|n| u32::try_from(n).ok())
}

fn get_i64(v: &Value, key: &str) -> Option<i64> {
    v.get(key)
        .and_then(|v| v.as_i64().or_else(|| v.as_str()?.parse().ok()))
}


/// `percent` vem como número ou como texto ("45.2").
fn percent_value(v: &Value) -> Option<f64> {
    v.as_f64()
        .or_else(|| v.as_str()?.trim().parse::<f64>().ok())
}

/// Um resultado da busca da loja.
#[derive(Debug, Clone, PartialEq)]
pub struct StoreMatch {
    pub appid: u32,
    pub name: String,
    pub image: Option<String>,
}

/// Um jogo na consulta em lote da loja.
#[derive(Debug, Clone, PartialEq)]
pub struct StoreItem {
    pub appid: u32,
    /// Falso para número que não existe ou está escondido.
    pub success: bool,
    /// 0 jogo, 1 demonstração, 4 DLC, 11 trilha.
    pub kind: u32,
    pub name: String,
    /// Capa em pé, já no caminho com código.
    pub cover: Option<String>,
    /// Imagem deitada.
    pub header: Option<String>,
}

const ASSETS_BASE: &str = "https://shared.akamai.steamstatic.com/store_item_assets/";
/// Máximo de números por consulta em lote.
const ITEMS_PER_REQUEST: usize = 50;

const STORE_BASE: &str = "https://store.steampowered.com";

/// Cliente público da Steam Community (sem chave da Web API) para sincronização automática
/// de perfil, horas jogadas, conquistas e raridade global.
pub struct SteamPublic {
    client: reqwest::Client,
    community_base: String,
    api_base: String,
    store_base: String,
    last_request: Mutex<Option<Instant>>,
}

impl Default for SteamPublic {
    fn default() -> Self {
        Self::new("https://steamcommunity.com", "https://api.steampowered.com")
    }
}

impl SteamPublic {
    /// Troca a loja por um servidor de teste.
    #[cfg(test)]
    pub fn with_store(mut self, base: &str) -> Self {
        self.store_base = base.trim_end_matches('/').to_string();
        self
    }

    fn store_url(&self, path: &str, params: &[(&str, &str)]) -> AppResult<reqwest::Url> {
        reqwest::Url::parse_with_params(&format!("{}{path}", self.store_base), params)
            .map_err(|_| AppError::Api("endereço da loja Steam inválido".into()))
    }

    async fn store_json(&self, url: reqwest::Url) -> AppResult<Value> {
        let (status, body) = self.get_raw(url.as_str()).await?;
        if status.as_u16() == 429 {
            return Err(AppError::Api(RATE_LIMITED_MSG.into()));
        }
        if !status.is_success() {
            return Err(AppError::Api(format!(
                "a loja Steam respondeu com erro HTTP {}",
                status.as_u16()
            )));
        }
        parse(&body)
    }

    /// Busca da loja pelo nome. Traz também DLC e afins: confira com `store_items`.
    pub async fn search_games(&self, term: &str) -> AppResult<Vec<StoreMatch>> {
        let url = self.store_url("/api/storesearch/", &[("term", term), ("l", "brazilian"), ("cc", "BR")])?;
        let json = self.store_json(url).await?;
        Ok(json["items"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|i| i["type"].as_str().is_none_or(|t| t == "app"))
            .filter_map(|i| {
                Some(StoreMatch {
                    appid: get_u32(i, "id")?,
                    name: opt_str(i, "name")?,
                    image: opt_str(i, "tiny_image").filter(|u| !u.is_empty()),
                })
            })
            .collect())
    }

    /// Tipo, nome e imagens de vários apps numa consulta só, sem chave.
    pub async fn store_items(&self, appids: &[u32]) -> AppResult<Vec<StoreItem>> {
        let mut found = vec![];
        for chunk in appids.chunks(ITEMS_PER_REQUEST) {
            let input = serde_json::json!({
                "ids": chunk.iter().map(|id| serde_json::json!({ "appid": id })).collect::<Vec<_>>(),
                "context": { "language": "brazilian", "country_code": "BR" },
                "data_request": { "include_assets": true },
            });
            let url = reqwest::Url::parse_with_params(
                &format!("{}/IStoreBrowseService/GetItems/v1/", self.api_base),
                &[("input_json", input.to_string())],
            )
            .map_err(|_| AppError::Api("endereço da loja Steam inválido".into()))?;
            let json = self.store_json(url).await?;
            found.extend(
                json["response"]["store_items"].as_array().into_iter().flatten().filter_map(store_item),
            );
        }
        Ok(found)
    }

    pub fn new(community_base: &str, api_base: &str) -> Self {
        let client = reqwest::Client::builder()
            .timeout(TIMEOUT)
            .build()
            .expect("cliente HTTP público da Steam");
        Self {
            client,
            community_base: community_base.trim_end_matches('/').to_string(),
            api_base: api_base.trim_end_matches('/').to_string(),
            store_base: STORE_BASE.into(),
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

    /// Lista completa de conquistas, com secretas e raridade. Não precisa de chave.
    pub async fn game_achievements(&self, appid: u32) -> AppResult<Vec<PublicAch>> {
        let url = format!(
            "{}/IPlayerService/GetGameAchievements/v1/?appid={appid}&language=brazilian",
            self.api_base
        );
        let (status, body) = self.get_raw(&url).await?;
        if status.as_u16() == 429 {
            return Err(AppError::Api(RATE_LIMITED_MSG.into()));
        }
        if matches!(status.as_u16(), 400 | 403 | 404) {
            return Ok(vec![]);
        }
        ensure_ok(status, &body)?;
        let json = parse(&body)?;
        // App inexistente ou sem conquistas: `{"response":{}}`.
        let Some(items) = json["response"]["achievements"].as_array() else {
            return Ok(vec![]);
        };
        let icon = |a: &Value, key: &str| {
            opt_str(a, key)
                .filter(|file| !file.is_empty())
                .map(|file| format!("{STEAM_ICON_BASE}{appid}/{file}"))
        };
        Ok(items
            .iter()
            .filter(|a| a.get("archived").and_then(Value::as_bool) != Some(true))
            .filter_map(|a| {
                let api_name = get_str(a, "internal_name");
                if api_name.is_empty() {
                    return None;
                }
                let name = opt_str(a, "localized_name")
                    .filter(|n| !n.is_empty())
                    .unwrap_or_else(|| api_name.clone());
                Some(PublicAch {
                    schema: SchemaAch {
                        api_name,
                        name,
                        description: get_str(a, "localized_desc"),
                        icon: icon(a, "icon"),
                        icon_gray: icon(a, "icon_gray"),
                    },
                    hidden: a.get("hidden").and_then(Value::as_bool) == Some(true),
                    global_pct: a.get("player_percent_unlocked").and_then(percent_value),
                })
            })
            .collect())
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

fn store_item(item: &Value) -> Option<StoreItem> {
    let assets = &item["assets"];
    let image = |key: &str| {
        let format = assets["asset_url_format"].as_str()?;
        let file = assets[key].as_str().filter(|f| !f.is_empty())?;
        Some(format!("{ASSETS_BASE}{}", format.replace("${FILENAME}", file)))
    };
    Some(StoreItem {
        appid: get_u32(item, "appid").filter(|&id| id != 0)?,
        success: item["success"].as_u64() == Some(1),
        kind: get_u32(item, "type").unwrap_or(0),
        name: get_str(item, "name"),
        cover: image("library_capsule"),
        header: image("header"),
    })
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
    #[tokio::test]
    async fn store_items_reads_the_real_format_fifty_at_a_time() {
        let server = httpmock::MockServer::start_async().await;
        let first = server.mock_async(|when, then| {
            when.path("/IStoreBrowseService/GetItems/v1/")
                .query_param_includes("input_json", r#""context":{"country_code":"BR","language":"brazilian"},"data_request":{"include_assets":true},"ids":[{"appid":1},"#);
            then.status(200).body(r#"{"response":{"store_items":[
                {"item_type":0,"id":298110,"success":1,"visible":true,"name":"Far Cry 4","type":0,"appid":298110,
                 "assets":{"asset_url_format":"steam/apps/298110/${FILENAME}?t=5","library_capsule":"ab/library_capsule.jpg","header":"header.jpg"}},
                {"success":15,"visible":false},
                {"appid":7,"success":1,"type":4,"name":"DLC","assets":{"asset_url_format":"steam/apps/7/${FILENAME}","header":"header.jpg"}}
            ]}}"#);
        }).await;
        let second = server.mock_async(|when, then| {
            when.path("/IStoreBrowseService/GetItems/v1/")
                .query_param_includes("input_json", r#""ids":[{"appid":51}]"#);
            then.status(200).body(r#"{"response":{}}"#);
        }).await;
        let public = SteamPublic::new(&server.base_url(), &server.base_url());
        let found = public.store_items(&(1..=51).collect::<Vec<_>>()).await.unwrap();
        first.assert_calls_async(1).await;
        second.assert_calls_async(1).await;
        let base = "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps";
        assert_eq!(found.len(), 2);
        assert_eq!((found[0].appid, found[0].success, found[0].kind, found[0].name.as_str()), (298110, true, 0, "Far Cry 4"));
        assert_eq!(found[0].cover, Some(format!("{base}/298110/ab/library_capsule.jpg?t=5")));
        assert_eq!(found[0].header, Some(format!("{base}/298110/header.jpg?t=5")));
        assert_eq!((found[1].kind, found[1].cover.clone()), (4, None));
    }

    #[tokio::test]
    async fn store_429_pauses_owned_and_family_without_removing_unknown_games() {
        let server = httpmock::MockServer::start_async().await;
        let limited = server.mock_async(|when, then| {
            when.path("/api/appdetails");
            then.status(429).header("Retry-After", "120");
        }).await;
        let api = SteamApi::new_with_store(&server.base_url(), &server.base_url(), "test".into());
        let mut games: Vec<_> = (1..=3).map(|appid| OwnedGame {
            appid, name: appid.to_string(), playtime_minutes: 0, last_played: None,
        }).collect();
        let mut family = games.split_off(2);
        assert!(api.filter_games(&mut games).await.is_empty());
        assert!(api.filter_games(&mut family).await.is_empty());
        assert_eq!((games.len(), family.len()), (2, 1));
        limited.assert_calls_async(1).await;
        let mut state = api.store.lock().await;
        let remaining = state.resume_at.unwrap().saturating_duration_since(tokio::time::Instant::now());
        assert!(remaining > Duration::from_secs(110) && remaining <= Duration::from_secs(120));
        state.resume_at = Some(tokio::time::Instant::now());
        drop(state);
        api.filter_games(&mut family).await;
        limited.assert_calls_async(2).await;
    }

    use super::*;
    use httpmock::prelude::*;
    use std::time::{Duration, Instant};

    const KEY: &str = "CHAVE-SECRETA-123";

    fn api(server: &MockServer) -> SteamApi {
        SteamApi::new(&server.base_url(), KEY.to_string())
    }

    async fn answer(status: u16, body: &str) -> AppResult<Vec<PublicAch>> {
        let server = MockServer::start_async().await;
        server
            .mock_async(|when, then| {
                when.method(GET)
                    .path("/IPlayerService/GetGameAchievements/v1/")
                    .query_param("appid", "298110")
                    .query_param("language", "brazilian");
                then.status(status).body(body);
            })
            .await;
        SteamPublic::new(&server.base_url(), &server.base_url())
            .game_achievements(298110)
            .await
    }

    #[tokio::test]
    async fn game_achievements_reads_list_icons_and_rarity_without_key() {
        let list = answer(200, r#"{"response":{"achievements":[
            {"internal_name":"A","localized_name":"Bem-vindo","localized_desc":"Chegue","icon":"a.jpg","icon_gray":"b.jpg","hidden":false,"player_percent_unlocked":"25.6","archived":false},
            {"internal_name":"B","localized_name":"","localized_desc":"","icon":"","icon_gray":"","hidden":true,"player_percent_unlocked":3.5},
            {"internal_name":"C","localized_name":"Velha","archived":true}
        ]}}"#).await.unwrap();
        assert_eq!(list.len(), 2);
        let base = format!("{}298110/", crate::db::achievements::STEAM_ICON_BASE);
        assert_eq!(list[0].schema.name, "Bem-vindo");
        assert_eq!(list[0].schema.description, "Chegue");
        assert_eq!(list[0].schema.icon, Some(format!("{base}a.jpg")));
        assert_eq!(list[0].schema.icon_gray, Some(format!("{base}b.jpg")));
        assert_eq!((list[0].hidden, list[0].global_pct), (false, Some(25.6)));
        assert_eq!(list[1].schema.name, "B");
        assert_eq!((list[1].schema.icon.clone(), list[1].schema.icon_gray.clone()), (None, None));
        assert_eq!((list[1].hidden, list[1].global_pct), (true, Some(3.5)));
    }

    #[tokio::test]
    async fn game_achievements_empty_and_errors() {
        assert!(answer(200, r#"{"response":{}}"#).await.unwrap().is_empty());
        for status in [400, 403, 404] {
            assert!(answer(status, "").await.unwrap().is_empty());
        }
        assert!(matches!(answer(429, "").await, Err(AppError::Api(m)) if m == RATE_LIMITED_MSG));
        assert!(answer(500, "").await.is_err());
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
    async fn family_games_reads_shared_library_apps() {
        let server = MockServer::start_async().await;
        server
            .mock_async(|when, then| {
                when.method(GET)
                    .path("/IFamilyGroupsService/GetSharedLibraryApps/v1")
                    .query_param("key", KEY)
                    .query_param("family_groupid", "12345")
                    .query_param("include_own", "0")
                    .query_param("steamid", "76561198000000000");
                then.status(200)
                    .header("content-type", "application/json")
                    .body(r#"{"response":{"apps":[
                        {"appid":570,"name":"Dota 2","playtime_forever":120,"rtime_last_played":1700000000}
                    ]}}"#);
            })
            .await;

        let games = api(&server)
            .family_games("76561198000000000", "12345")
            .await
            .unwrap();

        assert_eq!(games.len(), 1);
        assert_eq!(games[0].appid, 570);
        assert_eq!(games[0].name, "Dota 2");
        assert_eq!(games[0].playtime_minutes, 120);
        assert_eq!(games[0].last_played, Some(1700000000));
    }

    #[tokio::test]
    async fn filter_games_removes_software_and_keeps_games() {
        let server = MockServer::start_async().await;
        for (appid, kind) in [(1, "game"), (2, "software")] {
            server
                .mock_async(|when, then| {
                    when.method(GET)
                        .path("/api/appdetails")
                        .query_param("appids", appid.to_string());
                    then.status(200)
                        .header("content-type", "application/json")
                        .body(format!(
                            r#"{{"{appid}":{{"success":true,"data":{{"type":"{kind}"}}}}}}"#
                        ));
                })
                .await;
        }
        let api = SteamApi::new_with_store(
            &server.base_url(),
            &server.base_url(),
            KEY.to_string(),
        );
        let mut games = vec![
            OwnedGame {
                appid: 1,
                name: "Jogo".into(),
                playtime_minutes: 0,
                last_played: None,
            },
            OwnedGame {
                appid: 2,
                name: "Ferramenta".into(),
                playtime_minutes: 0,
                last_played: None,
            },
        ];

        let removed = api.filter_games(&mut games).await;

        assert_eq!(removed, HashSet::from([2]));
        assert_eq!(games.len(), 1);
        assert_eq!(games[0].appid, 1);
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
