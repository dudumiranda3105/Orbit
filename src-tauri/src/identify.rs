//! Descobrir qual jogo da Steam é um jogo sem loja. Nada aqui muda a Biblioteca, fora
//! `dismiss` e `ensure_cover`.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use rusqlite::params;
use serde::Serialize;

use crate::db::{folders, games, settings, Db};
use crate::sources::folders as scan;
use crate::sources::names::{self, CUT};
use crate::sources::steam_api::{SteamPublic, StoreItem, StoreMatch};
use crate::tracker::normalized;
use crate::{emu, AppError, AppResult};

/// Máximo de resultados devolvidos.
const MAX_MATCHES: usize = 6;

#[derive(Debug, Serialize)]
pub struct Match {
    pub appid: u32,
    pub name: String,
    /// Capa em pé; quando o jogo não tem, a imagem deitada da loja.
    pub cover: String,
    pub wide: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Identified {
    /// "certain", "suggestion", "none" ou "offline".
    pub status: &'static str,
    pub matches: Vec<Match>,
    pub names: Vec<String>,
}

fn answer(matches: Vec<Match>, failed: bool, names: Vec<String>) -> Identified {
    let status = match (matches.is_empty(), failed) {
        (false, _) => "suggestion",
        (true, true) => "offline",
        (true, false) => "none",
    };
    Identified { status, matches, names }
}

pub async fn identify(
    db: &Db,
    public: &SteamPublic,
    exe_path: Option<&str>,
    game_id: Option<i64>,
    query: Option<&str>,
) -> AppResult<Identified> {
    if let Some(query) = query.map(str::trim).filter(|q| !q.is_empty()) {
        return Ok(by_query(public, query).await);
    }
    let (names, local) = local_clues(db, exe_path, game_id)?;
    let Some((appid, declared)) = local else {
        return Ok(by_names(public, names).await);
    };
    let status = if declared { "certain" } else { "suggestion" };
    let found = match public.store_items(&[appid]).await {
        Ok(list) => match list.into_iter().find(|i| i.appid == appid && is_game(i)) {
            Some(item) => matched(item, None),
            // Demonstração, DLC ou número que a loja não conhece: vale procurar pelo nome.
            None => return Ok(by_names(public, names).await),
        },
        // O número veio do próprio jogo: vale mesmo sem a loja responder.
        Err(_) => {
            let name = names.first().cloned().unwrap_or_else(|| format!("Jogo {appid}"));
            plain(appid, name, None)
        }
    };
    Ok(Identified { status, matches: vec![found], names })
}

/// Os nomes prováveis e, se houver, o número da Steam achado no jogo e se ele é declarado.
fn local_clues(db: &Db, exe_path: Option<&str>, game_id: Option<i64>) -> AppResult<(Vec<String>, Option<(u32, bool)>)> {
    let stops: Vec<PathBuf> =
        folders::list(db, "games")?.into_iter().map(|f| f.path.into()).collect();
    let mut exe = exe_path.map(PathBuf::from);
    let mut dir = None;
    let mut known = None;
    if let Some(id) = game_id {
        let game = games::get(db, id)?;
        // O nome atual pode ter sido escrito pela pessoa; o provisório não ajuda.
        known = Some(game.name).filter(|n| !n.starts_with("Jogo "));
        let sources = games::sources_of(db, id)?;
        let local = sources.iter().filter(|s| s.kind != "emu");
        if exe.is_none() {
            exe = local.clone().find_map(|s| s.exe_path.as_ref()).map(PathBuf::from);
        }
        dir = local.clone().find_map(|s| s.install_dir.as_ref()).map(PathBuf::from);
    } else if exe.is_none() {
        return Err(AppError::Parse("Escolha um jogo ou digite um nome.".into()));
    }
    let dir = exe.as_deref().and_then(Path::parent).map(Path::to_path_buf).or(dir);
    let mut found = known.into_iter().collect::<Vec<_>>();
    let Some(dir) = dir else {
        return Ok((found, None));
    };
    found.extend(names::names_for(&dir, exe.as_deref(), &stops));
    Ok((names::unique(found), local_appid(&dir, &stops)))
}

/// Número declarado perto do `.exe` (`true`) ou, sem ele, o que só a varredura da pasta achou.
fn local_appid(dir: &Path, stops: &[PathBuf]) -> Option<(u32, bool)> {
    let declared = names::climb(dir, stops, 3).iter().find_map(|d| {
        let mut ids = scan::appids_in(d);
        let first = ids.next()?;
        ids.all(|id| id == first).then_some(first)
    });
    if let Some(appid) = declared {
        return Some((appid, true));
    }
    let folder = names::game_folder(dir, stops)?;
    // Uma pasta de jogos dentro desta é de outros jogos.
    let inner = stops.iter().map(|s| normalized(s)).find(|s| s.starts_with(normalized(&folder)));
    scan::find_appid_except(&folder, inner.as_deref()).or_else(|| {
        let mut ids = emu::find_near_game(&folder)
            .into_iter()
            .filter(|s| inner.as_ref().is_none_or(|i| !normalized(&s.file).starts_with(i)))
            .map(|s| s.appid)
            .filter(|id| !matches!(id, 0 | 480));
        let first = ids.next()?;
        ids.all(|id| id == first).then_some(first)
    })
    .map(|appid| (appid, false))
}

/// DLC, demonstração e afins, pelo nome: usado quando a loja não diz o tipo.
fn is_extra(name: &str) -> bool {
    let name = format!(" {} ", names::words(name).join(" "));
    ["dlc", "demo", "soundtrack", "trilha", "season pass", "pack", "beta", "dedicated server"]
        .iter()
        .any(|word| name.contains(&format!(" {word} ")))
}

/// Resultado com as imagens da loja: nos jogos novos a capa em pé não está no endereço fixo.
fn matched(item: StoreItem, tiny: Option<String>) -> Match {
    let wide = item.header.or(tiny);
    let cover = item.cover.or_else(|| wide.clone()).unwrap_or_default();
    Match { appid: item.appid, name: item.name, cover, wide }
}

/// Sem resposta da consulta em lote: só o que a busca trouxe.
fn plain(appid: u32, name: String, tiny: Option<String>) -> Match {
    let cover = tiny.clone().unwrap_or_default();
    Match { appid, name, cover, wide: tiny }
}

fn is_game(item: &StoreItem) -> bool {
    item.success && item.kind == 0
}

/// Os jogos entre os resultados da busca, na mesma ordem, com uma consulta só.
async fn games_among(public: &SteamPublic, found: Vec<StoreMatch>) -> Vec<Match> {
    if found.is_empty() {
        return vec![];
    }
    let ids: Vec<u32> = found.iter().map(|m| m.appid).collect();
    let mut matches: Vec<Match> = match public.store_items(&ids).await {
        Ok(items) => found
            .into_iter()
            .filter_map(|m| {
                let item = items.iter().find(|i| i.appid == m.appid && is_game(i))?;
                Some(matched(item.clone(), m.image))
            })
            .collect(),
        Err(_) => found
            .into_iter()
            .filter(|m| !is_extra(&m.name))
            .map(|m| plain(m.appid, m.name, m.image))
            .collect(),
    };
    matches.truncate(MAX_MATCHES);
    matches
}

/// Sugestão pelo nome: só passa o que é parecido o bastante e tem o mesmo número.
async fn by_names(public: &SteamPublic, names: Vec<String>) -> Identified {
    // O primeiro nome com número manda: "Jogo 9" não pode virar "Jogo" por causa do nome do arquivo.
    let required = names.iter().map(|n| names::numbers(n)).find(|n| !n.is_empty());
    let mut found: Vec<(f32, StoreMatch)> = vec![];
    let mut failed = false;
    for name in &names {
        // Recusa ou falta de rede: insistir só piora.
        let Ok(list) = public.search_games(name).await else {
            failed = true;
            break;
        };
        for item in list {
            if required.as_ref().is_some_and(|n| names::numbers(&item.name) != *n) {
                continue;
            }
            let score = names::similarity(name, &item.name);
            if score < CUT {
                continue;
            }
            match found.iter_mut().find(|(_, m)| m.appid == item.appid) {
                Some(old) => old.0 = old.0.max(score),
                None => found.push((score, item)),
            }
        }
        if found.iter().any(|(score, _)| *score >= 1.0) {
            break;
        }
    }
    found.sort_by(|a, b| b.0.total_cmp(&a.0));
    let matches = games_among(public, found.into_iter().map(|(_, m)| m).collect()).await;
    answer(matches, failed, names)
}

/// Número ou link da loja.
fn typed_appid(query: &str) -> Option<u32> {
    let linked = ["store.steampowered.com/app/", "steamcommunity.com/app/"]
        .iter()
        .find_map(|site| query.split_once(site))
        .map(|(_, rest)| rest.split(|c: char| !c.is_ascii_digit()).next().unwrap_or(""));
    let digits = linked.unwrap_or(query);
    digits.chars().all(|c| c.is_ascii_digit()).then(|| digits.parse().ok()).flatten()
}

/// O que a pessoa escreveu: sem corte nem regra do número, porque é ela quem escolhe.
async fn by_query(public: &SteamPublic, query: &str) -> Identified {
    let names = vec![query.to_string()];
    if let Some(appid) = typed_appid(query) {
        return match public.store_items(&[appid]).await {
            Ok(items) => {
                let item = items.into_iter().find(|i| i.appid == appid && is_game(i));
                answer(item.map(|i| matched(i, None)).into_iter().collect(), false, names)
            }
            Err(_) => answer(vec![], true, names),
        };
    }
    let Ok(mut list) = public.search_games(query).await else {
        return answer(vec![], true, names);
    };
    // Estável: em empate vale a ordem da loja.
    list.sort_by_cached_key(|m| std::cmp::Reverse((names::closeness(query, &m.name) * 1000.0) as u32));
    answer(games_among(public, list).await, false, names)
}

fn dismissed_key(game: i64) -> String {
    format!("identifyDismissed:{game}")
}

/// Capa que o Orbit escolheu sozinho: pode ser trocada se o número do jogo mudar.
pub fn auto_cover_key(game: i64) -> String {
    format!("autoCover:{game}")
}

/// Jogos sem número da Steam, só com origens de fora das lojas e sem recusa guardada.
pub fn needing(db: &Db, only: Option<i64>) -> AppResult<HashSet<i64>> {
    let conn = db.conn();
    let mut st = conn.prepare(
        "SELECT g.id FROM games g WHERE (?1 IS NULL OR g.id=?1) AND g.steam_appid IS NULL
           AND EXISTS (SELECT 1 FROM sources WHERE game_id=g.id)
           AND NOT EXISTS (SELECT 1 FROM sources WHERE game_id=g.id AND kind NOT IN ('manual','folder','emu'))
           AND NOT EXISTS (SELECT 1 FROM settings WHERE key='identifyDismissed:'||g.id)",
    )?;
    let ids = st.query_map(params![only], |r| r.get(0))?.collect::<Result<_, _>>()?;
    Ok(ids)
}

pub fn dismiss(db: &Db, game: i64) -> AppResult<()> {
    games::get(db, game)?;
    settings::set(db, &dismissed_key(game), &true)
}

/// Sem capa, grava a capa em pé da loja (ou a imagem deitada, quando o jogo não tem).
pub async fn ensure_cover(db: &Db, public: &SteamPublic, id: i64) -> AppResult<()> {
    let game = games::get(db, id)?;
    let Some(appid) = game.steam_appid.and_then(|a| u32::try_from(a).ok()) else {
        return Ok(());
    };
    if game.cover.is_some() {
        return Ok(());
    }
    let item = public.store_items(&[appid]).await?.into_iter().find(|i| i.appid == appid && i.success);
    let Some(url) = item.and_then(|i| i.cover.or(i.header)) else {
        return Ok(());
    };
    save_cover(db, id, appid, &url)?;
    Ok(())
}

/// Grava a capa que o Orbit achou, se ninguém escolheu uma enquanto a loja respondia.
pub(crate) fn save_cover(db: &Db, id: i64, appid: u32, url: &str) -> AppResult<bool> {
    let saved = db.conn().execute(
        "UPDATE games SET cover=?1 WHERE id=?2 AND cover IS NULL AND steam_appid=?3",
        params![url, id, appid],
    )?;
    if saved > 0 {
        settings::set(db, &auto_cover_key(id), &url)?;
    }
    Ok(saved > 0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::games::{upsert_source, NewSource};
    use httpmock::MockServer;
    use serde_json::{json, Value};
    use std::path::PathBuf;

    fn public(server: &MockServer) -> SteamPublic {
        SteamPublic::new(&server.base_url(), &server.base_url()).with_store(&server.base_url())
    }

    async fn search(server: &MockServer, items: &[(u32, &str)]) {
        let items: Vec<_> = items
            .iter()
            .map(|(id, name)| json!({"type":"app","id":id,"name":name,"tiny_image":format!("https://t/{id}.jpg")}))
            .collect();
        server
            .mock_async(|when, then| {
                when.path("/api/storesearch/").query_param("l", "brazilian").query_param("cc", "BR");
                then.status(200).body(json!({"total":items.len(),"items":items}).to_string());
            })
            .await;
    }

    /// Um item do `GetItems` no formato real; com `vertical`, traz a capa em pé com código.
    fn item(id: u32, name: &str, kind: u32, vertical: bool) -> Value {
        let mut assets = json!({
            "asset_url_format": format!("steam/apps/{id}/${{FILENAME}}?t=7"),
            "header": "header.jpg",
        });
        if vertical {
            assets["library_capsule"] = json!("c0de/library_capsule.jpg");
        }
        json!({"appid":id,"success":1,"visible":true,"type":kind,"name":name,"assets":assets})
    }

    fn asset(id: u32, file: &str) -> String {
        format!("https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/{id}/{file}?t=7")
    }

    /// A consulta em lote; o Orbit escolhe na resposta pelo número.
    async fn catalog<'a>(server: &'a MockServer, items: Vec<Value>) -> httpmock::Mock<'a> {
        server
            .mock_async(|when, then| {
                when.path("/IStoreBrowseService/GetItems/v1/").query_param_exists("input_json");
                then.status(200).body(json!({"response":{"store_items":items}}).to_string());
            })
            .await
    }

    fn exe(root: &Path, rel: &str) -> String {
        let path = root.join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, "x").unwrap();
        path.display().to_string()
    }

    fn write(root: &Path, rel: &str, text: &str) -> PathBuf {
        let path = root.join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, text).unwrap();
        path
    }

    async fn by_exe(db: &Db, server: &MockServer, exe: &str) -> Identified {
        identify(db, &public(server), Some(exe), None, None).await.unwrap()
    }

    async fn typed(server: &MockServer, query: &str) -> Identified {
        let db = Db::open_in_memory().unwrap();
        identify(&db, &public(server), None, None, Some(query)).await.unwrap()
    }

    fn ids(found: &Identified) -> Vec<u32> {
        found.matches.iter().map(|m| m.appid).collect()
    }

    #[tokio::test]
    async fn far_cry_4_in_bin_is_suggested() {
        let server = MockServer::start_async().await;
        search(&server, &[(220240, "Far Cry® 3"), (298110, "Far Cry® 4"), (5, "Far Cry 4 Season Pass")]).await;
        let batch = catalog(&server, vec![
            item(298110, "Far Cry® 4", 0, true),
            item(5, "Far Cry 4 Season Pass", 4, false),
        ])
        .await;
        let tmp = tempfile::tempdir().unwrap();
        let db = Db::open_in_memory().unwrap();

        let found = by_exe(&db, &server, &exe(tmp.path(), "Far Cry 4/bin/FarCry4.exe")).await;

        assert_eq!((found.status, ids(&found)), ("suggestion", vec![298110]));
        assert_eq!(found.names, ["Far Cry 4"]);
        let m = &found.matches[0];
        assert_eq!(m.cover, asset(298110, "c0de/library_capsule.jpg"));
        assert_eq!(m.wide, Some(asset(298110, "header.jpg")));
        batch.assert_calls_async(1).await;
    }

    #[tokio::test]
    async fn resident_evil_requiem_without_a_vertical_cover_uses_the_wide_one() {
        let server = MockServer::start_async().await;
        search(&server, &[(3764200, "Resident Evil Requiem"), (1196590, "Resident Evil Village")]).await;
        catalog(&server, vec![item(3764200, "Resident Evil Requiem", 0, false)]).await;
        let tmp = tempfile::tempdir().unwrap();
        let db = Db::open_in_memory().unwrap();

        let found = by_exe(&db, &server, &exe(tmp.path(), "Resident Evil Requiem/re9.exe")).await;

        assert_eq!(ids(&found), [3764200]);
        assert_eq!(found.matches[0].cover, asset(3764200, "header.jpg"));
    }

    #[tokio::test]
    async fn resident_evil_9_suggests_nothing() {
        let server = MockServer::start_async().await;
        search(&server, &[(883710, "Resident Evil 2"), (1196590, "Resident Evil Village"), (7, "Resident Evil")]).await;
        let tmp = tempfile::tempdir().unwrap();
        let db = Db::open_in_memory().unwrap();

        let found = by_exe(&db, &server, &exe(tmp.path(), "Resident Evil 9/ResidentEvil.exe")).await;

        assert_eq!((found.status, ids(&found)), ("none", vec![]));
    }

    #[tokio::test]
    async fn dlc_demo_and_soundtrack_are_dropped_with_and_without_the_check() {
        let server = MockServer::start_async().await;
        let list = [(1, "Hades"), (2, "Hades Demo"), (3, "Hades Soundtrack"), (4, "Hades - Trilha"), (5, "Hades DLC")];
        search(&server, &list).await;
        let tmp = tempfile::tempdir().unwrap();
        let db = Db::open_in_memory().unwrap();
        let game = exe(tmp.path(), "Hades/Hades.exe");
        // Sem conferência (a loja falhou), vale o nome e a imagem da busca.
        let found = by_exe(&db, &server, &game).await;
        assert_eq!(ids(&found), [1]);
        assert_eq!((found.matches[0].cover.as_str(), found.matches[0].wide.as_deref()), ("https://t/1.jpg", Some("https://t/1.jpg")));

        // Com ela, o tipo e o sucesso decidem, mesmo com nome de jogo.
        let mut hidden = item(6, "Hades", 0, true);
        hidden["success"] = json!(15);
        search(&server, &list).await;
        catalog(&server, [(1, 0), (2, 1), (3, 11), (4, 11), (5, 4)]
            .map(|(id, kind)| item(id, "Hades", kind, true))
            .into_iter()
            .chain([hidden])
            .collect())
        .await;
        assert_eq!(ids(&by_exe(&db, &server, &game).await), [1]);
    }

    #[tokio::test]
    async fn link_number_and_typed_text() {
        let server = MockServer::start_async().await;
        let list: Vec<(u32, &str)> = vec![
            (30, "Far Cry Primal"), (31, "Far Cry 3"), (32, "Far Cry"), (33, "Far Cry 4"),
            (34, "Far Cry 5"), (35, "Far Cry 6"), (36, "Far Cry 2"), (37, "Far Cry New Dawn"),
        ];
        let mut items: Vec<Value> = list.iter().map(|(id, name)| item(*id, name, 0, true)).collect();
        items.push(item(620, "Portal 2", 0, true));
        items.push(item(9, "Portal 2 Soundtrack", 11, false));
        items.push(item(38, "Far Cry 4 Season Pass", 4, false));
        catalog(&server, items).await;
        for query in [
            "620",
            " https://store.steampowered.com/app/620/Portal_2/ ",
            "steamcommunity.com/app/620",
        ] {
            let found = typed(&server, query).await;
            assert_eq!((found.status, ids(&found)), ("suggestion", vec![620]), "{query}");
            assert_eq!(found.matches[0].name, "Portal 2");
        }
        assert_eq!(typed(&server, "9").await.status, "none");
        assert_eq!(typed(&server, "12345").await.status, "none");

        // Texto: sem corte nem regra do número, do mais parecido para o menos, até 6.
        let mut results = list.clone();
        results.push((38, "Far Cry 4 Season Pass"));
        search(&server, &results).await;
        let found = typed(&server, "far cry").await;
        assert_eq!(found.status, "suggestion");
        // O próprio nome, depois quem só tem algo a mais; em empate, a ordem da loja.
        assert_eq!(ids(&found), [32, 30, 31, 33, 34, 35]);
        // As DLCs caem pelo tipo.
        assert_eq!(ids(&typed(&server, "Far Cry 4").await)[0], 33);
        assert!(!ids(&typed(&server, "Far Cry 4").await).contains(&38));
    }

    #[tokio::test]
    async fn typing_the_full_name_brings_only_the_game_when_the_rest_is_dlc() {
        let server = MockServer::start_async().await;
        search(&server, &[(298110, "Far Cry 4"), (38, "Far Cry 4 Season Pass"), (39, "Far Cry 4 Hurk DLC")]).await;
        catalog(&server, vec![
            item(298110, "Far Cry 4", 0, true),
            item(38, "Far Cry 4 Season Pass", 4, false),
            item(39, "Far Cry 4 Hurk DLC", 4, false),
        ])
        .await;
        assert_eq!(ids(&typed(&server, "Far Cry 4").await), [298110]);
    }

    #[tokio::test]
    async fn without_internet_the_answer_is_offline() {
        let public = SteamPublic::new("http://127.0.0.1:1", "http://127.0.0.1:1").with_store("http://127.0.0.1:1");
        let db = Db::open_in_memory().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let game = exe(tmp.path(), "Hades/Hades.exe");
        for (path, query) in [(Some(game.as_str()), None), (None, Some("hades")), (None, Some("620"))] {
            let found = identify(&db, &public, path, None, query).await.unwrap();
            assert_eq!((found.status, ids(&found)), ("offline", vec![]));
        }
        // O número da pasta continua certo sem internet.
        write(tmp.path(), "Hades/steam_appid.txt", "1145360");
        let found = identify(&db, &public, Some(&game), None, None).await.unwrap();
        assert_eq!((found.status, ids(&found)), ("certain", vec![1145360]));
        assert_eq!(found.matches[0].name, "Hades");
        // Sem como conferir, nenhum endereço de capa é inventado.
        assert_eq!(found.matches[0].cover, "");
    }

    #[tokio::test]
    async fn the_number_in_a_folder_above_the_exe_is_certain() {
        let server = MockServer::start_async().await;
        catalog(&server, vec![item(620, "Portal 2", 0, true)]).await;
        let tmp = tempfile::tempdir().unwrap();
        let db = Db::open_in_memory().unwrap();
        let game = exe(tmp.path(), "P2/bin/x64/portal2.exe");
        write(tmp.path(), "P2/steam_appid.txt", "620");
        let found = by_exe(&db, &server, &game).await;
        assert_eq!((found.status, ids(&found)), ("certain", vec![620]));
        assert_eq!(found.matches[0].name, "Portal 2");
    }

    #[tokio::test]
    async fn a_general_folder_does_not_give_a_number() {
        let server = MockServer::start_async().await;
        search(&server, &[]).await;
        let tmp = tempfile::tempdir().unwrap();
        let db = Db::open_in_memory().unwrap();
        let game = exe(tmp.path(), "Downloads/jogo.exe");
        write(tmp.path(), "Downloads/outro/steam_appid.txt", "620");
        write(tmp.path(), "Downloads/steam_appid.txt", "621");
        assert_eq!(by_exe(&db, &server, &game).await.status, "none");
        // Nem uma pasta de jogos cadastrada.
        let game = exe(tmp.path(), "Meus/jogo.exe");
        write(tmp.path(), "Meus/outro/steam_appid.txt", "620");
        folders::add(&db, "games", tmp.path().join("Meus").to_str().unwrap()).unwrap();
        assert_eq!(by_exe(&db, &server, &game).await.status, "none");
    }

    #[tokio::test]
    async fn a_number_only_found_deeper_is_asked() {
        let server = MockServer::start_async().await;
        search(&server, &[]).await;
        catalog(&server, vec![item(620, "Outro", 0, true)]).await;
        let db = Db::open_in_memory().unwrap();
        for (file, body) in [("steam_appid.txt", "620"), ("saves/620/achievements.json", "{}")] {
            let tmp = tempfile::tempdir().unwrap();
            let game = exe(tmp.path(), "Meus Jogos/jogo.exe");
            exe(tmp.path(), "Meus Jogos/Outro/outro.exe");
            write(tmp.path(), &format!("Meus Jogos/Outro/{file}"), body);
            let found = by_exe(&db, &server, &game).await;
            assert_eq!((found.status, ids(&found)), ("suggestion", vec![620]), "{file}");
        }
        // Na própria pasta do exe, segue certo.
        let tmp = tempfile::tempdir().unwrap();
        let game = exe(tmp.path(), "Meu/jogo.exe");
        write(tmp.path(), "Meu/steam_settings/steam_appid.txt", "620");
        assert_eq!(by_exe(&db, &server, &game).await.status, "certain");
    }

    #[tokio::test]
    async fn a_declared_number_that_is_not_a_game_is_not_certain() {
        let server = MockServer::start_async().await;
        search(&server, &[(1, "Hades")]).await;
        catalog(&server, vec![item(1, "Hades", 0, true), item(2, "Hades Demo", 1, true)]).await;
        let db = Db::open_in_memory().unwrap();
        for declared in ["2", "999"] {
            let tmp = tempfile::tempdir().unwrap();
            let game = exe(tmp.path(), "Hades/Hades.exe");
            write(tmp.path(), "Hades/steam_appid.txt", declared);
            let found = by_exe(&db, &server, &game).await;
            assert_eq!((found.status, ids(&found)), ("suggestion", vec![1]), "{declared}");
        }
    }

    #[tokio::test]
    async fn the_first_refusal_of_the_store_stops_the_requests() {
        let server = MockServer::start_async().await;
        let limited = server
            .mock_async(|when, then| {
                when.path("/api/storesearch/");
                then.status(429);
            })
            .await;
        let batch = catalog(&server, vec![]).await;
        let db = Db::open_in_memory().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let found = by_exe(&db, &server, &exe(tmp.path(), "Um Jogo/outro.exe")).await;
        assert_eq!((found.status, found.names.len()), ("offline", 2));
        limited.assert_calls_async(1).await;
        batch.assert_calls_async(0).await;
    }

    #[tokio::test]
    async fn one_save_found_by_the_scan_is_asked_and_two_give_nothing() {
        let server = MockServer::start_async().await;
        search(&server, &[]).await;
        let tmp = tempfile::tempdir().unwrap();
        let db = Db::open_in_memory().unwrap();
        let game = exe(tmp.path(), "Jogo X/x.exe");
        write(tmp.path(), "Jogo X/saves/620/achievements.json", "{}");
        let found = by_exe(&db, &server, &game).await;
        assert_eq!((found.status, ids(&found)), ("suggestion", vec![620]));
        write(tmp.path(), "Jogo X/saves/621/achievements.json", "{}");
        assert_eq!(by_exe(&db, &server, &game).await.status, "none");
    }

    #[tokio::test]
    async fn a_game_of_the_library_is_found_by_its_id_without_writing() {
        let server = MockServer::start_async().await;
        search(&server, &[(1145360, "Hades")]).await;
        catalog(&server, vec![item(1145360, "Hades", 0, true)]).await;
        let db = Db::open_in_memory().unwrap();
        upsert_source(&db, &NewSource::new("manual", "a", "Hades")).unwrap();
        let changes = || -> i64 { db.conn().query_row("SELECT total_changes()", [], |r| r.get(0)).unwrap() };
        let before = changes();
        let found = identify(&db, &public(&server), None, Some(1), None).await.unwrap();
        assert_eq!(ids(&found), [1145360]);
        assert_eq!(changes(), before);
        assert!(identify(&db, &public(&server), None, Some(99), None).await.is_err());
    }

    #[test]
    fn needs_identify_for_each_kind_of_source() {
        let db = Db::open_in_memory().unwrap();
        for (i, kind) in ["steam", "epic", "gog", "manual", "folder", "emu"].iter().enumerate() {
            upsert_source(&db, &NewSource::new(kind, &i.to_string(), kind)).unwrap();
        }
        let mut needs: Vec<i64> = needing(&db, None).unwrap().into_iter().collect();
        needs.sort();
        assert_eq!(needs, [4, 5, 6]);
        // Uma origem de loja junto basta para não perguntar; o número também.
        let mut extra = NewSource::new("gog", "g2", "x");
        extra.game_id = Some(4);
        upsert_source(&db, &extra).unwrap();
        db.conn().execute("UPDATE games SET steam_appid=1 WHERE id=5", []).unwrap();
        dismiss(&db, 6).unwrap();
        assert!(needing(&db, None).unwrap().is_empty());
        assert!(needing(&db, Some(4)).unwrap().is_empty());
        assert!(dismiss(&db, 99).is_err());
    }

    #[tokio::test]
    async fn stores_the_real_cover_of_a_confirmed_number() {
        let server = MockServer::start_async().await;
        catalog(&server, vec![item(1, "A", 0, true), item(2, "B", 0, false)]).await;
        let db = Db::open_in_memory().unwrap();
        for (i, appid) in [1, 2, 3].iter().enumerate() {
            let mut s = NewSource::new("manual", &i.to_string(), "x");
            s.steam_appid = Some(*appid);
            upsert_source(&db, &s).unwrap();
        }
        for id in 1..=3 {
            ensure_cover(&db, &public(&server), id).await.unwrap();
        }
        let cover = |id| games::get(&db, id).unwrap().cover;
        assert_eq!(cover(1), Some(asset(1, "c0de/library_capsule.jpg")));
        assert_eq!(cover(2), Some(asset(2, "header.jpg")));
        assert_eq!(cover(3), None);
        assert_eq!(settings::get::<String>(&db, &auto_cover_key(1)).unwrap(), cover(1));
    }
}
