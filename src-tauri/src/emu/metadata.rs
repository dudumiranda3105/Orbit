use super::{local_schema, store_schema, EmuSave};
use crate::{
    db::{
        achievements::{icon_url, SchemaAch},
        games::{self, norm_name},
        settings, Db,
    },
    identify,
    sources::steam_api::{is_fatal_sync_error, SteamApi, SteamPublic, StoreItem},
    AppResult,
};
use rusqlite::{params, OptionalExtension};
use std::path::Path;

pub fn near_save(db: &Db, game: i64, save: &EmuSave, root: &Path) -> AppResult<()> {
    for dir in save
        .file
        .ancestors()
        .skip(1)
        .take_while(|d| d.starts_with(root))
    {
        if let Some((id, rows)) = local_schema(dir) {
            if id.is_none_or(|v| v == save.appid) {
                store_schema(db, game, Some(save.appid), &rows)?;
                break;
            }
        }
    }
    Ok(())
}

/// Depois de uma resposta boa, a lista só é pedida de novo passado este prazo.
const REFRESH: i64 = 30 * 86400;
/// Prazo menor enquanto faltar o nome do jogo ou de alguma conquista.
const RETRY: i64 = 86400;
/// Jogo de fora das lojas: tem alguma origem local e nenhuma Steam, Epic ou GOG.
const OUTSIDE_STORES: &str = "g.steam_appid IS NOT NULL
    AND EXISTS (SELECT 1 FROM sources WHERE game_id=g.id AND kind IN ('emu','manual','folder'))
    AND NOT EXISTS (SELECT 1 FROM sources WHERE game_id=g.id AND kind IN ('steam','epic','gog'))";

/// Uma consulta por vez entre a sincronização e o segundo plano, solta entre um jogo e outro.
static GATE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// `enrich_game` na sua vez. Quem espera encontra o prazo já gravado e não consulta de novo.
pub async fn enrich_one(
    db: &Db,
    api: Option<&SteamApi>,
    user: Option<&str>,
    public: &SteamPublic,
    game: i64,
) -> AppResult<bool> {
    let _turn = GATE.lock().await;
    enrich_game(db, api, user, public, game).await
}

/// Executado na sincronização, sem bloquear a leitura de saves nem importar
/// horas e desbloqueios do perfil consultado.
pub async fn enrich(
    db: &Db,
    api: Option<&SteamApi>,
    user: Option<&str>,
    public: &SteamPublic,
) -> AppResult<bool> {
    let games = {
        let conn = db.conn();
        let mut stmt = conn.prepare(&format!("SELECT g.id FROM games g WHERE {OUTSIDE_STORES}"))?;
        let rows = stmt.query_map([], |r| r.get::<_, i64>(0))?;
        rows.collect::<Result<Vec<_>, _>>()?
    };
    let mut changed = false;
    for game in games {
        changed |= enrich_one(db, api, user, public, game).await?;
    }
    Ok(changed)
}

/// Só os jogos que uma leitura acabou de criar, ainda como `Jogo N`.
pub async fn enrich_untitled(
    db: &Db,
    api: Option<&SteamApi>,
    user: Option<&str>,
    public: &SteamPublic,
) -> AppResult<bool> {
    let games = {
        let conn = db.conn();
        let mut stmt = conn.prepare(&format!(
            "SELECT g.id FROM games g WHERE g.name='Jogo '||g.steam_appid AND {OUTSIDE_STORES}"
        ))?;
        let rows = stmt.query_map([], |r| r.get::<_, i64>(0))?;
        rows.collect::<Result<Vec<_>, _>>()?
    };
    let mut changed = false;
    for game in games {
        changed |= enrich_one(db, api, user, public, game).await?;
    }
    Ok(changed)
}

/// Conquista, se é secreta e a porcentagem global (as duas só vêm na lista pública).
type Row = (SchemaAch, Option<bool>, Option<f64>);

fn store_rows(db: &Db, game: i64, appid: u32, rows: Vec<Row>) -> AppResult<bool> {
    let mut changed = false;
    let mut conn = db.conn();
    let tx = conn.transaction()?;
    // O número pode ter sido trocado, ou o jogo juntado a outro, enquanto a loja respondia.
    let current: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM games WHERE id=?1 AND steam_appid=?2)",
        params![game, appid],
        |r| r.get(0),
    )?;
    if !current {
        return Ok(false);
    }
    // Depois de uma troca de número, o texto da lista nova vale mais que o que sobrou da antiga.
    let replaced = !crate::merge::replaced_appids(&tx, game)?.is_empty();
    for (a, hidden, pct) in rows {
        if a.api_name.is_empty() {
            continue;
        }
        tx.execute("INSERT INTO achievements(game_id,api_name,name,description,icon,icon_gray,hidden,global_pct)
            VALUES(?1,?2,?3,?4,?5,?6,coalesce(?7,0),?8) ON CONFLICT(game_id,api_name COLLATE NOCASE) DO UPDATE SET
            name=CASE WHEN achievements.name=achievements.api_name OR (?9 AND excluded.name<>excluded.api_name)
                THEN excluded.name ELSE achievements.name END,
            description=CASE WHEN ?9 THEN coalesce(nullif(excluded.description,''),achievements.description)
                ELSE coalesce(nullif(achievements.description,''),excluded.description) END,
            icon=CASE WHEN ?9 THEN coalesce(excluded.icon,achievements.icon)
                ELSE coalesce(achievements.icon,excluded.icon) END,
            icon_gray=CASE WHEN ?9 THEN coalesce(excluded.icon_gray,achievements.icon_gray)
                ELSE coalesce(achievements.icon_gray,excluded.icon_gray) END,
            hidden=coalesce(?7,achievements.hidden),
            global_pct=coalesce(excluded.global_pct,achievements.global_pct)",
            params![game,a.api_name,a.name,a.description,
                a.icon.as_deref().map(icon_url),a.icon_gray.as_deref().map(icon_url),hidden,pct,replaced])?;
        changed = true;
    }
    tx.commit()?;
    Ok(changed)
}

/// O jogo na loja: erro é a loja sem responder; `None`, um número que ela não conhece.
async fn store_item(public: &SteamPublic, appid: u32) -> AppResult<Option<StoreItem>> {
    let items = public.store_items(&[appid]).await?;
    Ok(items.into_iter().find(|i| i.appid == appid && i.success && !i.name.trim().is_empty()))
}

/// Marca de que o nome do jogo não precisa mais ser conferido; outro valor é a última tentativa.
const NAME_CHECKED: i64 = i64::MAX;

fn name_key(game: i64) -> String {
    format!("storeName:{game}")
}

/// Só com o nome e o número que foram consultados: a pessoa pode ter mudado um deles na espera.
fn rename(db: &Db, game: i64, appid: u32, from: &str, to: &str) -> AppResult<bool> {
    Ok(db.conn().execute(
        "UPDATE games SET name=?,norm_name=? WHERE id=? AND name=? AND steam_appid=?",
        params![to, norm_name(to), game, from, appid],
    )? > 0)
}

/// Capa da loja para quem está sem nenhuma.
fn store_cover(db: &Db, game: i64, appid: u32, item: &StoreItem) -> AppResult<bool> {
    match item.cover.as_ref().or(item.header.as_ref()) {
        Some(url) => identify::save_cover(db, game, appid, url),
        None => Ok(false),
    }
}

/// O `gameName` da lista é muitas vezes um nome interno ("Artemis"). Uma vez por jogo de
/// emulador que ficou com ele, troca pelo nome da loja; nome que a pessoa escreveu fica.
/// Nenhuma falha daqui sobe: fica anotada a tentativa e o resto segue.
async fn repair_name(
    db: &Db,
    api: Option<&SteamApi>,
    user: Option<&str>,
    public: &SteamPublic,
    game: i64,
    appid: u32,
) -> AppResult<bool> {
    let key = name_key(game);
    let now = chrono::Utc::now().timestamp();
    if settings::get::<i64>(db, &key)?.is_some_and(|at| at == NAME_CHECKED || now - at < RETRY) {
        return Ok(false);
    }
    let name: Option<String> = db
        .conn()
        .query_row(
            "SELECT name FROM games WHERE id=?1 AND name<>'Jogo '||steam_appid
             AND EXISTS(SELECT 1 FROM sources WHERE game_id=?1 AND kind='emu')",
            [game],
            |r| r.get(0),
        )
        .optional()?;
    let Some(name) = name else {
        return Ok(false);
    };
    let mut changed = false;
    let checked: AppResult<bool> = async {
        let Some(item) = store_item(public, appid).await? else {
            return Ok(true);
        };
        changed |= store_cover(db, game, appid, &item)?;
        if item.name == name {
            return Ok(true);
        }
        // Sem título na resposta, nada foi conferido.
        let Some(title) = title_and_schema(api, user, public, appid).await?.0 else {
            return Ok(false);
        };
        if title == name {
            changed |= rename(db, game, appid, &name, &item.name)?;
        }
        Ok(true)
    }
    .await;
    let done = checked.unwrap_or_else(|e| {
        log_error!("Orbit: nome do jogo {game}: {e}");
        false
    });
    settings::set(db, &key, &if done { NAME_CHECKED } else { now })?;
    Ok(changed)
}

/// Título e lista pela chave ou, sem ela, pelo perfil público.
async fn title_and_schema(
    api: Option<&SteamApi>,
    user: Option<&str>,
    public: &SteamPublic,
    appid: u32,
) -> AppResult<(Option<String>, Vec<SchemaAch>)> {
    match api {
        Some(api) => api.game_schema(appid).await,
        None => public
            .game_stats(user.unwrap_or_default(), appid)
            .await
            .map(|s| (s.game_name, s.schema)),
    }
}

/// `complete_list` e, com a lista e o prazo já gravados, o conserto do nome interno.
pub async fn enrich_game(
    db: &Db,
    api: Option<&SteamApi>,
    user: Option<&str>,
    public: &SteamPublic,
    game: i64,
) -> AppResult<bool> {
    let changed = complete_list(db, api, user, public, game).await?;
    let appid: Option<u32> = db
        .conn()
        .query_row(
            &format!("SELECT g.steam_appid FROM games g WHERE g.id=?1 AND {OUTSIDE_STORES}"),
            [game],
            |r| r.get(0),
        )
        .optional()?;
    let repaired = match appid {
        Some(appid) => repair_name(db, api, user, public, game, appid).await?,
        None => false,
    };
    Ok(changed || repaired)
}

/// Completa a lista de conquistas e o título de um jogo. Devolve se gravou algo.
/// Só erros que valem para todos os jogos (e os do banco) sobem.
pub async fn complete_list(
    db: &Db,
    api: Option<&SteamApi>,
    user: Option<&str>,
    public: &SteamPublic,
    game: i64,
) -> AppResult<bool> {
    let found: Option<(u32, bool, bool)> = db
        .conn()
        .query_row(
            &format!(
                "SELECT g.steam_appid, g.name='Jogo '||g.steam_appid,
                   EXISTS (SELECT 1 FROM achievements WHERE game_id=g.id AND name=api_name)
                 FROM games g WHERE g.id=?1 AND {OUTSIDE_STORES}"
            ),
            [game],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let Some((id, untitled, unnamed)) = found else {
        return Ok(false);
    };
    // Por jogo, não só por appid: separar origens cria outro jogo com o mesmo appid.
    let key = format!("steamAchievements:{game}:{id}");
    let now = chrono::Utc::now().timestamp();
    let due = settings::get::<i64>(db, &key)?.is_none_or(|at| {
        now - at >= REFRESH || ((untitled || unnamed) && now - at >= RETRY)
    });
    if !due {
        return Ok(false);
    }

    let (rows, answered) = match public.game_achievements(id).await {
        Ok(list) => (
            list.into_iter()
                .map(|a| (a.schema, Some(a.hidden), a.global_pct))
                .collect::<Vec<_>>(),
            true,
        ),
        Err(e) if is_fatal_sync_error(&e) => return Err(e),
        Err(_) => (vec![], false),
    };
    // A lista é gravada já: se o título demorar e quem chamou desistir, ela não se perde.
    let empty = rows.is_empty();
    let mut changed = store_rows(db, game, id, rows)?;

    // O título e a capa vêm da loja; o `gameName` da lista só vale se ela não conhecer o número.
    let mut fatal = None;
    let mut unknown = false;
    let placeholder = format!("Jogo {id}");
    let bare = games::get(db, game).is_ok_and(|g| g.cover.is_none());
    if untitled || bare {
        match store_item(public, id).await {
            Ok(Some(item)) => {
                if untitled && rename(db, game, id, &placeholder, &item.name)? {
                    settings::set(db, &name_key(game), &NAME_CHECKED)?;
                    changed = true;
                }
                changed |= store_cover(db, game, id, &item)?;
            }
            Ok(None) => unknown = true,
            Err(e) if is_fatal_sync_error(&e) => fatal = Some(e),
            Err(_) => {}
        }
    }

    // Reserva quando a lista pública falha ou vem vazia.
    if fatal.is_none() && (empty || untitled && unknown) {
        match title_and_schema(api, user, public, id).await {
            Ok((title, schema)) => {
                if let Some(name) = title.filter(|n| unknown && !n.trim().is_empty())
                    && rename(db, game, id, &placeholder, &name)?
                {
                    settings::set(db, &name_key(game), &NAME_CHECKED)?;
                    changed = true;
                }
                if empty {
                    let rows = schema.into_iter().map(|a| (a, None, None)).collect();
                    changed |= store_rows(db, game, id, rows)?;
                }
            }
            Err(e) if is_fatal_sync_error(&e) => fatal = Some(e),
            Err(_) => {}
        }
    }

    if let Some(e) = fatal {
        // Lista respondida e reserva recusada: espera um dia, para o sync não parar sempre neste jogo.
        if answered {
            // Sem título ou nomes o prazo já é de um dia; completo, é preciso recuar a data.
            let at = if untitled || unnamed { now } else { now - REFRESH + RETRY };
            settings::set(db, &key, &at)?;
        }
        return Err(e);
    }
    if answered {
        settings::set(db, &key, &now)?;
    }
    Ok(changed)
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        db::{achievements, games, settings},
        watcher::scan_achievement_folder,
    };
    use std::fs;
    async fn store_answer(s: &httpmock::MockServer, items: &str) {
        let body = format!(r#"{{"response":{{"store_items":[{items}]}}}}"#);
        s.mock_async(move |w, t| {
            w.path("/IStoreBrowseService/GetItems/v1/");
            t.status(200).body(body);
        })
        .await;
    }
    async fn unknown_in_store(s: &httpmock::MockServer) {
        store_answer(s, r#"{"success":15}"#).await;
    }
    const LEGO: &str = r#"{"appid":42,"success":1,"type":0,"name":"LEGO® 2K Drive","assets":{"asset_url_format":"steam/apps/42/${FILENAME}","library_capsule":"ab/c.jpg"}}"#;
    async fn schema_server(store: Option<&str>) -> httpmock::MockServer {
        let s = httpmock::MockServer::start_async().await;
        s.mock_async(|w, t| {
            w.path("/ISteamUserStats/GetSchemaForGame/v2");
            t.status(200).body(r#"{"game":{"gameName":"Artemis","availableGameStats":{"achievements":[{"name":"WIN","displayName":"Ganhou"}]}}}"#);
        })
        .await;
        if let Some(items) = store {
            store_answer(&s, items).await;
        }
        s
    }
    async fn run_keyed(db: &Db, s: &httpmock::MockServer) {
        let api = SteamApi::new(&s.base_url(), "k".into());
        let public = SteamPublic::new(&s.base_url(), &s.base_url());
        enrich(db, Some(&api), None, &public).await.unwrap();
    }

    #[tokio::test]
    async fn the_title_and_cover_come_from_the_store() {
        let (db, id) = game(&["emu"], "Jogo 42");
        let s = schema_server(Some(LEGO)).await;
        run_keyed(&db, &s).await;
        let row = games::get(&db, id).unwrap();
        assert_eq!(row.name, "LEGO® 2K Drive");
        assert!(row.cover.as_deref().is_some_and(|c| c.ends_with("/42/ab/c.jpg")));
        assert_eq!(settings::get::<String>(&db, &crate::identify::auto_cover_key(id)).unwrap(), row.cover);
    }

    #[tokio::test]
    async fn without_the_store_the_game_waits_untitled() {
        let (db, id) = game(&["emu"], "Jogo 42");
        let s = schema_server(None).await;
        run_keyed(&db, &s).await;
        assert_eq!(games::get(&db, id).unwrap().name, "Jogo 42");
    }

    #[tokio::test]
    async fn an_internal_name_is_fixed_once_and_a_chosen_one_is_kept() {
        for (name, expected) in [("Artemis", "LEGO® 2K Drive"), ("Meu nome", "Meu nome")] {
            let (db, id) = game(&["emu"], name);
            // A lista já foi buscada há pouco: o conserto não espera o prazo dela.
            settings::set(&db, &format!("steamAchievements:{id}:42"), &chrono::Utc::now().timestamp()).unwrap();
            let s = httpmock::MockServer::start_async().await;
            let store = s.mock_async(|w, t| {
                w.path("/IStoreBrowseService/GetItems/v1/");
                t.status(200).body(format!(r#"{{"response":{{"store_items":[{LEGO}]}}}}"#));
            }).await;
            let schema = s.mock_async(|w, t| {
                w.path("/ISteamUserStats/GetSchemaForGame/v2");
                t.status(200).body(r#"{"game":{"gameName":"Artemis"}}"#);
            }).await;
            run_keyed(&db, &s).await;
            run_keyed(&db, &s).await;
            let row = games::get(&db, id).unwrap();
            assert_eq!(row.name, expected);
            assert!(row.cover.is_some());
            store.assert_calls_async(1).await;
            schema.assert_calls_async(1).await;
            crate::merge::forget_game(&db.conn(), id).unwrap();
            assert_eq!(settings::get::<i64>(&db, &format!("storeName:{id}")).unwrap(), None);
        }
    }

    #[tokio::test]
    async fn a_refused_key_in_the_name_repair_stops_nothing() {
        let (db, id) = game(&["emu"], "Artemis");
        db.conn()
            .execute_batch(
                "INSERT INTO games(id,name,norm_name,steam_appid) VALUES(900,'Meu nome','meu nome',43);
                 INSERT INTO sources(game_id,kind,store_id) VALUES(900,'emu','43');",
            )
            .unwrap();
        let s = httpmock::MockServer::start_async().await;
        list_mock(&s, 200, LIST).await;
        store_answer(&s, r#"{"appid":42,"success":1,"name":"LEGO"},{"appid":43,"success":1,"name":"Outro"}"#).await;
        s.mock_async(|w, t| {
            w.path("/ISteamUserStats/GetSchemaForGame/v2");
            t.status(403);
        })
        .await;
        let api = SteamApi::new(&s.base_url(), "k".into());
        let public = SteamPublic::new(&s.base_url(), &s.base_url());
        assert!(enrich(&db, Some(&api), None, &public).await.unwrap());
        for game in [id, 900] {
            assert_eq!(achievements::for_game(&db, game).unwrap().len(), 2, "{game}");
            let tried = settings::get::<i64>(&db, &format!("storeName:{game}")).unwrap().unwrap();
            assert!(tried < i64::MAX);
        }
        enrich(&db, Some(&api), None, &public).await.unwrap();
        assert_eq!(games::get(&db, id).unwrap().name, "Artemis");
    }

    #[tokio::test]
    async fn a_list_without_a_title_checks_nothing() {
        let (db, id) = game(&["emu"], "Artemis");
        let s = httpmock::MockServer::start_async().await;
        list_mock(&s, 200, LIST).await;
        store_answer(&s, LEGO).await;
        s.mock_async(|w, t| {
            w.path("/ISteamUserStats/GetSchemaForGame/v2");
            t.status(200).body(r#"{"game":{}}"#);
        })
        .await;
        run_keyed(&db, &s).await;
        let tried = settings::get::<i64>(&db, &format!("storeName:{id}")).unwrap().unwrap();
        assert!(tried < i64::MAX);
    }

    #[test]
    fn the_name_of_an_old_number_is_not_written() {
        let (db, id) = game(&["emu"], "Jogo");
        db.conn().execute("UPDATE games SET steam_appid=43 WHERE id=?", [id]).unwrap();
        assert!(!rename(&db, id, 42, "Jogo", "Do antigo").unwrap());
        assert!(rename(&db, id, 43, "Jogo", "Do novo").unwrap());
    }

    #[test]
    fn the_new_list_replaces_the_text_of_the_old_number() {
        let (db, game) = game(&["manual"], "Jogo");
        db.conn()
            .execute_batch(&format!(
                "INSERT INTO achievements(game_id,api_name,name,description,icon,global_pct)
                   VALUES({game},'win','Antiga','Velha','a.jpg',50);"
            ))
            .unwrap();
        achievements::record_unlock(&db, game, "WIN", 100, "emu").unwrap();
        crate::merge::set_appid(&db, game, 43, None).unwrap();
        let ach = SchemaAch { api_name: "WIN".into(), name: "Nova".into(), description: "De B".into(), icon: Some("https://i/b.jpg".into()), icon_gray: None };
        assert!(store_rows(&db, game, 43, vec![(ach, None, Some(3.0))]).unwrap());
        let row = &achievements::for_game(&db, game).unwrap()[0];
        assert_eq!((row.name.as_str(), row.description.as_str(), row.global_pct), ("Nova", "De B", Some(3.0)));
        assert!(row.icon.as_deref().is_some_and(|i| i.ends_with("b.jpg")));
        assert!(row.unlocked_at.is_some());
    }

    #[test]
    fn a_late_list_of_the_old_number_is_not_written() {
        let (db, game) = game(&["manual"], "Jogo");
        let row = || vec![(SchemaAch { api_name: "X".into(), name: "X".into(), description: String::new(), icon: None, icon_gray: None }, None, None)];
        db.conn().execute("UPDATE games SET steam_appid=43 WHERE id=?", [game]).unwrap();
        assert!(!store_rows(&db, game, 42, row()).unwrap());
        assert!(!store_rows(&db, game + 99, 42, row()).unwrap());
        assert!(crate::db::achievements::for_game(&db, game).unwrap().is_empty());
        assert!(store_rows(&db, game, 43, row()).unwrap());
    }

    #[tokio::test]
    async fn enrich_one_waits_for_its_turn() {
        use std::time::Duration;
        let db = Db::open_in_memory().unwrap();
        let public = SteamPublic::new("http://127.0.0.1:1", "http://127.0.0.1:1");
        let held = GATE.lock().await;
        let waiting = enrich_one(&db, None, None, &public, 1);
        assert!(tokio::time::timeout(Duration::from_millis(50), waiting).await.is_err());
        drop(held);
        let free = enrich_one(&db, None, None, &public, 1);
        assert!(!tokio::time::timeout(Duration::from_secs(30), free).await.unwrap().unwrap());
    }
    fn fixture(local: bool) -> Db {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("42");
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("achievements.json"),
            r#"{"WIN":{"earned":true,"earned_time":42}}"#,
        )
        .unwrap();
        if local {
            let settings = tmp.path().join("steam_settings");
            fs::create_dir(&settings).unwrap();
            fs::write(
                settings.join("achievements.json"),
                r#"[{"name":"WIN","displayName":"Local","description":"Vitória"}]"#,
            )
            .unwrap();
        }
        let db = Db::open_in_memory().unwrap();
        scan_achievement_folder(&db, tmp.path(), true, crate::watcher::NOBODY_PLAYING).unwrap();
        db
    }
    #[test]
    fn local_metadata() {
        let db = fixture(true);
        let rows = achievements::for_game(&db, 1).unwrap();
        assert_eq!(rows[0].name, "Local");
        assert_eq!(rows[0].description, "Vitória");
    }
    const API: &str = r#"{"game":{"gameName":"Nome Steam","availableGameStats":{"achievements":[{"name":"WIN","displayName":"Ganhou","description":"Online"}]}}}"#;
    async fn server() -> httpmock::MockServer {
        let s = httpmock::MockServer::start_async().await;
        s.mock_async(|w, t| {
            w.path("/ISteamUserStats/GetSchemaForGame/v2");
            t.status(200).body(API);
        })
        .await;
        unknown_in_store(&s).await;
        s.mock_async(|w,t|{w.path("/profiles/123/stats/42/");t.status(200).body("<playerstats><game><gameName>Nome XML</gameName></game><achievements><achievement closed=\"0\"><apiname>WIN</apiname><name>Vitória XML</name><description>Descrição</description></achievement></achievements></playerstats>");}).await;
        s
    }
    #[tokio::test]
    async fn keyed_metadata() {
        let db = fixture(false);
        let s = server().await;
        enrich(
            &db,
            Some(&SteamApi::new(&s.base_url(), "test".into())),
            None,
            &SteamPublic::new(&s.base_url(), &s.base_url()),
        )
        .await
        .unwrap();
        assert_eq!(games::get(&db, 1).unwrap().name, "Nome Steam");
        assert_eq!(achievements::for_game(&db, 1).unwrap()[0].name, "Ganhou");
    }
    #[tokio::test]
    async fn xml_metadata() {
        let db = fixture(false);
        let s = server().await;
        enrich(
            &db,
            None,
            Some("123"),
            &SteamPublic::new(&s.base_url(), &s.base_url()),
        )
        .await
        .unwrap();
        assert_eq!(games::get(&db, 1).unwrap().name, "Nome XML");
        assert_eq!(
            achievements::for_game(&db, 1).unwrap()[0].name,
            "Vitória XML"
        );
    }
    #[tokio::test]
    async fn preserves_edits_and_local_labels() {
        let db = fixture(true);
        let s = server().await;
        games::update(
            &db,
            1,
            &games::GamePatch {
                name: Some("Meu jogo".into()),
                ..Default::default()
            },
        )
        .unwrap();
        db.conn()
            .execute(
                "INSERT INTO achievements(game_id,api_name,name) VALUES(1,'UNKNOWN','UNKNOWN')",
                [],
            )
            .unwrap();
        enrich(
            &db,
            Some(&SteamApi::new(&s.base_url(), "test".into())),
            None,
            &SteamPublic::new(&s.base_url(), &s.base_url()),
        )
        .await
        .unwrap();
        assert_eq!(games::get(&db, 1).unwrap().name, "Meu jogo");
        assert_eq!(achievements::for_game(&db, 1).unwrap()[0].name, "Local");
    }

    const LIST: &str = r#"{"response":{"achievements":[
        {"internal_name":"WIN","localized_name":"Vencer","localized_desc":"Da Steam","icon":"a.jpg","icon_gray":"b.jpg","hidden":true,"player_percent_unlocked":"12.5"},
        {"internal_name":"LOSE","localized_name":"Perder","localized_desc":"","hidden":false,"player_percent_unlocked":80}
    ]}}"#;
    async fn list_mock<'a>(
        s: &'a httpmock::MockServer,
        status: u16,
        body: &'static str,
    ) -> httpmock::Mock<'a> {
        s.mock_async(|w, t| {
            w.path("/IPlayerService/GetGameAchievements/v1/");
            t.status(status).body(body);
        })
        .await
    }
    fn game(kinds: &[&str], name: &str) -> (Db, i64) {
        let db = Db::open_in_memory().unwrap();
        let mut id = None;
        // `upsert_source` devolve a origem, não o jogo.
        for kind in kinds {
            let mut src = games::NewSource::new(kind, kind, name);
            src.steam_appid = Some(42);
            src.game_id = id;
            games::upsert_source(&db, &src).unwrap();
            id = Some(
                db.conn()
                    .query_row("SELECT id FROM games", [], |r| r.get(0))
                    .unwrap(),
            );
        }
        (db, id.unwrap())
    }
    async fn run(db: &Db, s: &httpmock::MockServer) -> bool {
        let public = SteamPublic::new(&s.base_url(), &s.base_url());
        enrich(db, None, None, &public).await.unwrap()
    }
    fn stamp(db: &Db) -> Option<i64> {
        settings::get(db, "steamAchievements:1:42").unwrap()
    }
    fn age(db: &Db, days: i64) {
        let at = chrono::Utc::now().timestamp() - days * 86400 - 60;
        settings::set(db, "steamAchievements:1:42", &at).unwrap();
    }

    #[tokio::test]
    async fn manual_and_folder_games_get_the_full_list_without_unlocks() {
        for kind in ["manual", "folder"] {
            let (db, id) = game(&[kind], "Jogo bom");
            let s = httpmock::MockServer::start_async().await;
            let _list = list_mock(&s, 200, LIST).await;
            assert!(run(&db, &s).await);
            let rows = achievements::for_game(&db, id).unwrap();
            assert_eq!(rows.len(), 2);
            assert!(rows.iter().all(|a| a.unlocked_at.is_none()));
            assert_eq!((rows[0].hidden, rows[0].global_pct), (true, Some(12.5)));
            assert_eq!(rows[1].global_pct, Some(80.0));
            assert_eq!(rows[0].icon, Some(format!("{}42/a.jpg", achievements::STEAM_ICON_BASE)));
            assert!(stamp(&db).is_some());
        }
    }

    #[tokio::test]
    async fn store_games_are_not_consulted() {
        for kind in ["steam", "epic", "gog"] {
            let (db, _) = game(&["manual", kind], "Jogo bom");
            let s = httpmock::MockServer::start_async().await;
            let mock = list_mock(&s, 200, LIST).await;
            assert!(!run(&db, &s).await);
            assert_eq!(mock.calls_async().await, 0);
        }
    }

    #[tokio::test]
    async fn keeps_edited_name_and_local_text_but_updates_secret_and_rarity() {
        let (db, id) = game(&["manual"], "Meu jogo");
        db.conn().execute("INSERT INTO achievements(game_id,api_name,name,description,icon,global_pct) VALUES(?1,'WIN','Meu nome','Meu texto','meu.png',1.0),(?1,'LOSE','LOSE','','',NULL)", [id]).unwrap();
        let s = httpmock::MockServer::start_async().await;
            let _list = list_mock(&s, 200, LIST).await;
        run(&db, &s).await;
        let rows = achievements::for_game(&db, id).unwrap();
        assert_eq!((rows[0].name.as_str(), rows[0].description.as_str()), ("Meu nome", "Meu texto"));
        assert_eq!(rows[0].icon.as_deref(), Some("meu.png"));
        assert_eq!((rows[0].hidden, rows[0].global_pct), (true, Some(12.5)));
        assert_eq!(rows[1].name, "Perder");
        assert_eq!(games::get(&db, id).unwrap().name, "Meu jogo");
    }

    #[tokio::test]
    async fn empty_answer_is_remembered_and_not_asked_again_before_thirty_days() {
        let (db, _) = game(&["manual"], "Jogo bom");
        let s = httpmock::MockServer::start_async().await;
            let mock = list_mock(&s, 200, r#"{"response":{}}"#).await;
        assert!(!run(&db, &s).await);
        assert!(stamp(&db).is_some());
        run(&db, &s).await;
        age(&db, 29);
        run(&db, &s).await;
        assert_eq!(mock.calls_async().await, 1);
        age(&db, 30);
        run(&db, &s).await;
        assert_eq!(mock.calls_async().await, 2);
    }

    #[tokio::test]
    async fn missing_names_are_asked_again_after_one_day() {
        let (db, id) = game(&["manual"], "Jogo bom");
        db.conn().execute("INSERT INTO achievements(game_id,api_name,name) VALUES(?1,'OUTRA','OUTRA')", [id]).unwrap();
        let s = httpmock::MockServer::start_async().await;
            let mock = list_mock(&s, 200, LIST).await;
        run(&db, &s).await;
        run(&db, &s).await;
        assert_eq!(mock.calls_async().await, 1);
        age(&db, 1);
        run(&db, &s).await;
        assert_eq!(mock.calls_async().await, 2);
    }

    #[tokio::test]
    async fn failure_uses_the_old_query_and_is_not_remembered() {
        let (db, id) = game(&["manual"], "Jogo 42");
        let s = httpmock::MockServer::start_async().await;
        unknown_in_store(&s).await;
            let _list = list_mock(&s, 500, "").await;
        s.mock_async(|w,t|{w.path("/stats/42/achievements/");t.status(200).body("<playerstats><game><gameName>Nome XML</gameName></game><achievements><achievement closed=\"0\"><apiname>WIN</apiname><name>Vitória XML</name><description>Descrição</description></achievement></achievements></playerstats>");}).await;
        assert!(run(&db, &s).await);
        assert_eq!(games::get(&db, id).unwrap().name, "Nome XML");
        assert_eq!(achievements::for_game(&db, id).unwrap()[0].name, "Vitória XML");
        assert_eq!(stamp(&db), None);
    }

    #[tokio::test]
    async fn placeholder_title_is_fetched_even_with_a_full_list() {
        let (db, id) = game(&["manual"], "Jogo 42");
        let s = httpmock::MockServer::start_async().await;
        unknown_in_store(&s).await;
            let _list = list_mock(&s, 200, LIST).await;
        s.mock_async(|w,t|{w.path("/stats/42/achievements/");t.status(200).body("<playerstats><game><gameName>Nome XML</gameName></game></playerstats>");}).await;
        run(&db, &s).await;
        assert_eq!(games::get(&db, id).unwrap().name, "Nome XML");
        assert_eq!(achievements::for_game(&db, id).unwrap().len(), 2);
    }

    #[tokio::test]
    async fn split_game_with_the_same_appid_gets_the_whole_list() {
        let (db, old) = game(&["manual", "emu"], "Jogo bom");
        let s = httpmock::MockServer::start_async().await;
        let mock = list_mock(&s, 200, LIST).await;
        run(&db, &s).await;
        achievements::record_unlock(&db, old, "WIN", 10, "emu").unwrap();
        let emu: i64 = db
            .conn()
            .query_row("SELECT id FROM sources WHERE kind='emu'", [], |r| r.get(0))
            .unwrap();
        let new = crate::merge::split(&db, emu).unwrap();
        assert_eq!(achievements::for_game(&db, new).unwrap().len(), 1);
        run(&db, &s).await;
        // O antigo e o novo pedem a lista de novo.
        assert_eq!(mock.calls_async().await, 3);
        let rows = achievements::for_game(&db, new).unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows.iter().filter(|a| a.unlocked_at.is_some()).count(), 1);
    }

    #[tokio::test]
    async fn empty_list_with_refused_key_waits_one_day() {
        let (db, _) = game(&["manual"], "Jogo bom");
        let s = httpmock::MockServer::start_async().await;
        let mock = list_mock(&s, 200, r#"{"response":{}}"#).await;
        s.mock_async(|w, t| {
            w.path("/ISteamUserStats/GetSchemaForGame/v2");
            t.status(403);
        })
        .await;
        let api = SteamApi::new(&s.base_url(), "test".into());
        let public = SteamPublic::new(&s.base_url(), &s.base_url());
        assert!(enrich(&db, Some(&api), None, &public).await.is_err());
        assert!(!enrich(&db, Some(&api), None, &public).await.unwrap());
        assert_eq!(mock.calls_async().await, 1);
        let at = stamp(&db).unwrap() - 86400 - 60;
        settings::set(&db, "steamAchievements:1:42", &at).unwrap();
        assert!(enrich(&db, Some(&api), None, &public).await.is_err());
        assert_eq!(mock.calls_async().await, 2);
    }

    #[tokio::test]
    async fn full_list_with_refused_title_waits_one_day() {
        let (db, id) = game(&["manual"], "Jogo 42");
        let s = httpmock::MockServer::start_async().await;
        unknown_in_store(&s).await;
        let mock = list_mock(&s, 200, LIST).await;
        s.mock_async(|w, t| {
            w.path("/ISteamUserStats/GetSchemaForGame/v2");
            t.status(403);
        })
        .await;
        let api = SteamApi::new(&s.base_url(), "test".into());
        let public = SteamPublic::new(&s.base_url(), &s.base_url());
        assert!(enrich(&db, Some(&api), None, &public).await.is_err());
        assert_eq!(achievements::for_game(&db, id).unwrap().len(), 2);
        enrich(&db, Some(&api), None, &public).await.unwrap();
        assert_eq!(mock.calls_async().await, 1);
        let at = stamp(&db).unwrap() - 86400 - 60;
        settings::set(&db, "steamAchievements:1:42", &at).unwrap();
        assert!(enrich(&db, Some(&api), None, &public).await.is_err());
        assert_eq!(mock.calls_async().await, 2);
    }

    #[tokio::test]
    async fn only_games_without_a_title_are_completed() {
        let (db, id) = game(&["emu"], "Jogo 42");
        db.conn()
            .execute_batch(
                "INSERT INTO games(id,name,norm_name,steam_appid) VALUES(900,'Outro','outro',43);
                 INSERT INTO sources(game_id,kind,store_id) VALUES(900,'emu','43');",
            )
            .unwrap();
        let s = httpmock::MockServer::start_async().await;
        unknown_in_store(&s).await;
        let list = list_mock(&s, 200, LIST).await;
        s.mock_async(|w,t|{w.path("/stats/42/achievements/");t.status(200).body("<playerstats><game><gameName>Nome XML</gameName></game></playerstats>");}).await;
        let public = SteamPublic::new(&s.base_url(), &s.base_url());
        assert!(enrich_untitled(&db, None, None, &public).await.unwrap());
        assert_eq!(games::get(&db, id).unwrap().name, "Nome XML");
        assert_eq!(list.calls_async().await, 1);
    }

    #[tokio::test]
    async fn rate_limit_stops_and_is_not_remembered() {
        let (db, _) = game(&["manual"], "Jogo bom");
        let s = httpmock::MockServer::start_async().await;
            let _list = list_mock(&s, 429, "").await;
        let public = SteamPublic::new(&s.base_url(), &s.base_url());
        assert!(enrich(&db, None, None, &public).await.is_err());
        assert_eq!(stamp(&db), None);
    }
}
