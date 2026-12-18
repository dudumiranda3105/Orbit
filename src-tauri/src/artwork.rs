//! Capas, heróis e logos: URLs da CDN da Steam e da SteamGridDB.
#![allow(dead_code)]

use crate::error::{AppError, AppResult};
use reqwest::Url;

const STEAM_CDN: &str = "https://cdn.cloudflare.steamstatic.com/steam/apps";
pub const STEAMGRIDDB_BASE_URL: &str = "https://www.steamgriddb.com/api/v2";
const MAX_URLS: usize = 8;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Art {
    pub cover: String,
    pub hero: String,
    pub logo: String,
}

/// URLs da CDN da Steam para um appid. Não faz rede: a imagem só é baixada quando a tela pede.
pub fn steam_art(appid: u32) -> Art {
    let base = format!("{STEAM_CDN}/{appid}");
    Art {
        cover: format!("{base}/library_600x900.jpg"),
        hero: format!("{base}/library_hero.jpg"),
        logo: format!("{base}/logo.png"),
    }
}

pub struct SteamGridDb {
    base_url: String,
    key: String,
    client: reqwest::Client,
}

impl SteamGridDb {
    pub fn new(base_url: &str, key: String) -> Self {
        Self {
            base_url: base_url.trim_end_matches('/').to_string(),
            key,
            client: reqwest::Client::new(),
        }
    }

    /// Busca o primeiro jogo pelo nome e devolve até 8 capas 600x900.
    pub async fn search_covers(&self, name: &str) -> AppResult<Vec<String>> {
        let Some(game_id) = self.first_game_id(name).await? else {
            return Ok(Vec::new());
        };
        let mut url = self.endpoint(&["grids", "game", &game_id.to_string()])?;
        url.query_pairs_mut().append_pair("dimensions", "600x900");
        Ok(urls_of(&self.get(url).await?))
    }

    pub async fn hero(&self, game_id: u64) -> AppResult<Vec<String>> {
        let url = self.endpoint(&["heroes", "game", &game_id.to_string()])?;
        Ok(urls_of(&self.get(url).await?))
    }

    pub async fn logo(&self, game_id: u64) -> AppResult<Vec<String>> {
        let url = self.endpoint(&["logos", "game", &game_id.to_string()])?;
        Ok(urls_of(&self.get(url).await?))
    }

    async fn first_game_id(&self, name: &str) -> AppResult<Option<u64>> {
        // O nome vai como um único segmento de caminho: o Url faz a codificação (espaço, acento, barra).
        let url = self.endpoint(&["search", "autocomplete", name])?;
        let json = self.get(url).await?;
        Ok(json["data"].get(0).and_then(|game| game["id"].as_u64()))
    }

    /// Monta a URL a partir da base e dos segmentos, com cada segmento codificado.
    fn endpoint(&self, segments: &[&str]) -> AppResult<Url> {
        let mut url = Url::parse(&self.base_url)
            .map_err(|e| AppError::Parse(format!("URL da SteamGridDB inválida: {e}")))?;
        url.path_segments_mut()
            .map_err(|_| AppError::Parse("URL da SteamGridDB sem caminho".into()))?
            .extend(segments);
        Ok(url)
    }

    async fn get(&self, url: Url) -> AppResult<serde_json::Value> {
        let body = self
            .client
            .get(url)
            .header("Authorization", format!("Bearer {}", self.key))
            .send()
            .await?
            .error_for_status()?
            .text()
            .await?;
        serde_json::from_str(&body).map_err(|e| AppError::Parse(e.to_string()))
    }
}

/// Campo `url` de cada item de `data`, no máximo 8.
fn urls_of(json: &serde_json::Value) -> Vec<String> {
    json["data"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|item| item["url"].as_str())
        .take(MAX_URLS)
        .map(str::to_string)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use httpmock::prelude::*;

    const ACAO_ENCODED: &str = "/api/v2/search/autocomplete/A%C3%A7%C3%A3o%20Total%202";

    #[test]
    fn steam_art_urls() {
        let art = steam_art(570);
        assert_eq!(
            art.cover,
            "https://cdn.cloudflare.steamstatic.com/steam/apps/570/library_600x900.jpg"
        );
        assert_eq!(
            art.hero,
            "https://cdn.cloudflare.steamstatic.com/steam/apps/570/library_hero.jpg"
        );
        assert_eq!(
            art.logo,
            "https://cdn.cloudflare.steamstatic.com/steam/apps/570/logo.png"
        );
    }

    #[tokio::test]
    async fn search_covers_returns_600x900_urls() {
        let server = MockServer::start_async().await;
        let autocomplete = server
            .mock_async(|when, then| {
                when.method(GET)
                    .path(ACAO_ENCODED)
                    .header("Authorization", "Bearer chave-teste");
                then.status(200).header("content-type", "application/json").body(
                    r#"{"success":true,"data":[{"id":4242,"name":"Ação Total 2"},{"id":9,"name":"Outro"}]}"#,
                );
            })
            .await;
        let urls: Vec<String> = (1..=10)
            .map(|i| format!("https://cdn2.steamgriddb.com/grid/{i}.png"))
            .collect();
        let grids_body = format!(
            r#"{{"success":true,"data":[{}]}}"#,
            urls.iter()
                .map(|u| format!(r#"{{"url":"{u}"}}"#))
                .collect::<Vec<_>>()
                .join(",")
        );
        let grids = server
            .mock_async(|when, then| {
                when.method(GET)
                    .path("/api/v2/grids/game/4242")
                    .query_param("dimensions", "600x900")
                    .header("Authorization", "Bearer chave-teste");
                then.status(200)
                    .header("content-type", "application/json")
                    .body(grids_body);
            })
            .await;

        let db = SteamGridDb::new(&server.url("/api/v2"), "chave-teste".to_string());
        let found = db.search_covers("Ação Total 2").await.unwrap();

        assert_eq!(found, urls[..8].to_vec());
        autocomplete.assert_async().await;
        grids.assert_async().await;
    }

    #[tokio::test]
    async fn search_covers_is_empty_when_game_is_unknown() {
        let server = MockServer::start_async().await;
        server
            .mock_async(|when, then| {
                when.method(GET).path(ACAO_ENCODED);
                then.status(200)
                    .header("content-type", "application/json")
                    .body(r#"{"success":true,"data":[]}"#);
            })
            .await;

        let db = SteamGridDb::new(&server.url("/api/v2"), "chave-teste".to_string());
        assert!(db.search_covers("Ação Total 2").await.unwrap().is_empty());
    }
}
