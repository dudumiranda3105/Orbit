use crate::{
    db::{achievements as ach, folders, games::NewSource, Db},
    emu,
    merge::attach,
    sources::{
        epic, folders as scan, gog,
        steam_api::{is_fatal_sync_error, SteamApi, SteamPublic, RATE_LIMITED_MSG},
        steam_local,
    },
    AppError, AppResult,
};
use rusqlite::{params, OptionalExtension};
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::Arc,
};

#[derive(Default)]
pub struct StorePaths {
    pub steam_dir: Option<PathBuf>,
    pub epic_manifests: PathBuf,
    pub gog_db: PathBuf,
}
pub struct SyncDeps {
    pub db: Arc<Db>,
    pub steam: Option<SteamApi>,
    pub steam_id: Option<String>,
    pub paths: StorePaths,
}
#[derive(Clone, serde::Serialize)]
pub struct SyncProgress {
    pub phase: &'static str,
    pub done: u32,
    pub total: u32,
    pub error: Option<String>,
}
fn report(phase: &'static str, done: usize, total: usize) -> SyncProgress {
    SyncProgress {
        phase,
        done: done as _,
        total: total as _,
        error: None,
    }
}
fn finish(progress: impl Fn(SyncProgress), result: AppResult<()>) -> AppResult<()> {
    progress(SyncProgress {
        error: result.as_ref().err().map(ToString::to_string),
        ..report("idle", 0, 0)
    });
    result
}
fn path(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}
fn installed(d: &SyncDeps) -> AppResult<HashMap<u32, steam_local::InstalledSteamGame>> {
    let Some(root) = d.paths.steam_dir.as_ref().filter(|p| p.exists()) else {
        return Ok(HashMap::new());
    };
    Ok(steam_local::installed_games(root)?
        .into_iter()
        .map(|g| (g.appid, g))
        .collect())
}
fn steam_source(db: &Db, id: u32, name: &str, dir: Option<&Path>) -> AppResult<i64> {
    let mut s = NewSource::new("steam", &id.to_string(), name);
    s.launch_uri = Some(format!("steam://rungameid/{id}"));
    s.installed = dir.is_some();
    s.install_dir = dir.map(path);
    s.exe_path = dir.and_then(scan::pick_main_exe).as_deref().map(path);
    Ok(attach(db, s, name, Some(id))?.0)
}
/// Marca como não instaladas as origens `kind` que o scan não viu (jogo apagado do disco).
/// `in_scope` limita às origens de lojas/pastas que foram lidas com sucesso.
fn mark_missing(
    db: &Db,
    kind: &str,
    seen: &HashSet<String>,
    in_scope: impl Fn(&str) -> bool,
) -> AppResult<()> {
    let conn = db.conn();
    let mut st = conn.prepare("SELECT id, store_id FROM sources WHERE kind=?1 AND installed=1")?;
    let gone: Vec<i64> = st
        .query_map([kind], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?
        .collect::<Result<Vec<_>, _>>()?
        .into_iter()
        .filter(|(_, store)| in_scope(store) && !seen.contains(store))
        .map(|(id, _)| id)
        .collect();
    for id in gone {
        conn.execute("UPDATE sources SET installed=0 WHERE id=?1", [id])?;
    }
    Ok(())
}
pub fn stores(d: &SyncDeps, progress: impl Fn(SyncProgress)) -> AppResult<()> {
    // Uma loja com erro não impede as outras; o primeiro erro é devolvido no fim.
    let mut first_error: Option<AppError> = None;
    let mut note = |r: AppResult<()>| {
        if let Err(e) = r {
            eprintln!("sincronização local: {e}");
            first_error.get_or_insert(e);
        }
    };
    progress(report("stores", 0, 3));
    note((|| {
        for g in installed(d)?.into_values() {
            steam_source(&d.db, g.appid, &g.name, Some(&g.install_dir))?;
        }
        Ok(())
    })());
    progress(report("stores", 1, 3));
    note((|| {
        if d.paths.epic_manifests.is_dir() {
            let mut seen = HashSet::new();
            for g in epic::installed_games(&d.paths.epic_manifests)? {
                seen.insert(g.app_name.clone());
                let mut s = NewSource::new("epic", &g.app_name, &g.name);
                s.install_dir = Some(path(&g.install_dir));
                s.launch_uri = Some(g.launch_uri);
                s.exe_path = Some(path(&g.exe));
                attach(&d.db, s, &g.name, None)?;
            }
            mark_missing(&d.db, "epic", &seen, |_| true)?;
        }
        Ok(())
    })());
    progress(report("stores", 2, 3));
    note((|| {
        if d.paths.gog_db.is_file() {
            let mut seen = HashSet::new();
            for g in gog::installed_games(&d.paths.gog_db)? {
                seen.insert(g.product_id.to_string());
                let mut s = NewSource::new("gog", &g.product_id.to_string(), &g.name);
                s.install_dir = Some(path(&g.install_dir));
                s.exe_path = g.exe.as_deref().map(path);
                attach(&d.db, s, &g.name, None)?;
            }
            mark_missing(&d.db, "gog", &seen, |_| true)?;
        }
        Ok(())
    })());
    progress(report("stores", 3, 3));
    let roots: Vec<_> = match folders::list(&d.db, "games") {
        Ok(list) => list.into_iter().filter(|f| f.enabled).collect(),
        Err(e) => {
            note(Err(e));
            Vec::new()
        }
    };
    for (i, f) in roots.iter().enumerate() {
        progress(report("folders", i, roots.len()));
        note(sync_games_folder(d, Path::new(&f.path)));
        progress(report("folders", i + 1, roots.len()));
    }
    let result = first_error.map_or(Ok(()), Err);
    finish(progress, result)
}
fn sync_games_folder(d: &SyncDeps, root: &Path) -> AppResult<()> {
    let found = scan::scan_games_folder(root)?;
    let mut seen = HashSet::new();
    for g in found {
        seen.insert(path(&g.dir));
        let saves = emu::find_near_game(&g.dir);
        let (app, schema) = emu::local_schema(&g.dir).unwrap_or_default();
        let app = app.or_else(|| saves.first().map(|s| s.appid));
        let mut s = NewSource::new("folder", &path(&g.dir), &g.suggested_name);
        s.install_dir = Some(path(&g.dir));
        s.exe_path = g.exe.as_deref().map(path);
        let (game, _) = attach(&d.db, s, &g.suggested_name, app)?;
        emu::store_schema(&d.db, game, app, &schema)?;
        for save in saves {
            let key = format!("{}:{}", save.emulator.label(), save.appid);
            let src = NewSource::new("emu", &key, &g.suggested_name);
            let (target, _) = attach(&d.db, src, &g.suggested_name, Some(save.appid))?;
            if let Ok(unlocks) = emu::read_unlocks(&save) {
                for u in unlocks {
                    if u.unlocked_at > 0 {
                        import_unlock(&d.db, target, &u.api_name, u.unlocked_at, "emu")?;
                    }
                }
            }
        }
    }
    let prefix = path(root);
    // Só as subpastas diretas desta raiz: jogos de uma raiz aninhada pertencem a ela.
    let root = Path::new(&prefix);
    mark_missing(&d.db, "folder", &seen, |store| Path::new(store).parent() == Some(root))
}

fn import_unlock(db: &Db, game: i64, key: &str, at: i64, origin: &str) -> AppResult<()> {
    db.conn().execute(
        "INSERT INTO achievements(game_id,api_name,name) VALUES(?1,?2,?2) ON CONFLICT DO NOTHING",
        params![game, key],
    )?;
    if matches!(
        ach::record_unlock(db, game, key, at, origin)?,
        ach::UnlockOutcome::New
    ) {
        db.conn().execute("UPDATE unlocks SET notified=1 WHERE achievement_id=(SELECT id FROM achievements WHERE game_id=? AND api_name=?)",params![game,key])?;
    }
    Ok(())
}

fn playtime(db: &Db, game: i64, minutes: u32) -> AppResult<()> {
    let mut conn = db.conn();
    let tx = conn.transaction()?;
    tx.execute("INSERT INTO steam_deltas(game_id,day,minutes)
SELECT game_id,date('now','localtime'),?2-minutes FROM steam_playtime WHERE game_id=?1 AND minutes<?2",params![game,minutes])?;
    tx.execute(
        "INSERT INTO steam_playtime(game_id,minutes,observed_at) VALUES(?,?,unixepoch())
ON CONFLICT(game_id) DO UPDATE SET minutes=excluded.minutes,observed_at=excluded.observed_at",
        params![game, minutes],
    )?;
    tx.commit()?;
    Ok(())
}

/// Grava o tempo local só quando ele supera o que já está guardado (nunca baixa o valor).
fn keep_playtime(db: &Db, game: i64, local: u32) -> AppResult<()> {
    let stored: Option<i64> = db
        .conn()
        .query_row("SELECT minutes FROM steam_playtime WHERE game_id=?", [game], |r| r.get(0))
        .optional()?;
    if local > 0 && stored.is_none_or(|m| i64::from(local) > m) {
        playtime(db, game, local)?;
    }
    Ok(())
}

pub async fn steam_library(d: &SyncDeps, progress: impl Fn(SyncProgress)) -> AppResult<()> {
    progress(report("steam", 0, 0));
    let result = sync_owned(d, None, &progress).await;
    finish(progress, result)
}
pub async fn steam_public_sync(
    d: &SyncDeps,
    public: &SteamPublic,
    progress: impl Fn(SyncProgress),
) -> AppResult<()> {
    progress(report("steam", 0, 0));
    let result = sync_public(d, public, &progress).await;
    finish(progress, result)
}
pub async fn steam_game(d: &SyncDeps, appid: u32) -> AppResult<()> {
    sync_owned(d, Some(appid), &|_| {}).await
}
async fn sync_public(
    d: &SyncDeps,
    public: &SteamPublic,
    progress: &impl Fn(SyncProgress),
) -> AppResult<()> {
    let Some(user) = d.steam_id.as_deref() else {
        return Err(AppError::Api("Conta Steam não selecionada".into()));
    };
    let local_pt = d
        .paths
        .steam_dir
        .as_deref()
        .map(|dir| steam_local::account_playtime(dir, user))
        .unwrap_or_default();

    // Só jogos que têm origem Steam: appids vindos de emulador não são da conta e não vão para a Steam.
    let queue: Vec<(i64, u32)> = {
        let conn = d.db.conn();
        let mut st = conn.prepare(
            "SELECT DISTINCT game_id, store_id FROM sources WHERE kind='steam' ORDER BY game_id",
        )?;
        let rows = st
            .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?
            .collect::<Result<Vec<_>, _>>()?;
        rows.into_iter()
            .filter_map(|(game, store)| Some((game, store.parse::<u32>().ok()?)))
            .filter(|&(_, appid)| appid != 228980)
            .collect()
    };
    let local_of = |appid: u32| {
        local_pt
            .get(&appid)
            .map(|p| p.playtime_minutes)
            .unwrap_or(0)
    };
    for &(_, appid) in &queue {
        if let Some(last) = local_pt.get(&appid).and_then(|pt| pt.last_played) {
            crate::db::settings::set(&d.db, &format!("steamLastPlayed:{appid}"), &last)?;
        }
    }

    progress(report("steam", 0, queue.len()));
    for (i, &(game, appid)) in queue.iter().enumerate() {
        let local_mins = local_of(appid);
        let stats = match public.game_stats(user, appid).await {
            Ok(stats) => stats,
            Err(AppError::Api(msg)) if msg == RATE_LIMITED_MSG => {
                // Grava o que se sabe localmente dos jogos restantes antes de parar.
                for &(g, a) in &queue[i..] {
                    keep_playtime(&d.db, g, local_of(a))?;
                }
                return Err(AppError::Api(msg));
            }
            Err(e) => {
                // Um jogo com problema não derruba os outros.
                eprintln!("sincronização pública: jogo {appid} ignorado: {e}");
                keep_playtime(&d.db, game, local_mins)?;
                progress(report("steam", i + 1, queue.len()));
                continue;
            }
        };
        // O XML público tem só 1 casa decimal de hora: vale o maior dos dois, gravado uma vez.
        let best = local_mins.max(stats.playtime_minutes.unwrap_or(0));
        if best > 0 {
            playtime(&d.db, game, best)?;
        }
        if !stats.schema.is_empty() {
            ach::upsert_schema(&d.db, game, &stats.schema)?;
            let percentages = public.global_percentages(appid).await.unwrap_or_default();
            if !percentages.is_empty() {
                let mut conn = d.db.conn();
                let tx = conn.transaction()?;
                for (key, pct) in percentages {
                    tx.execute(
                        "UPDATE achievements SET global_pct=? WHERE game_id=? AND api_name=?",
                        params![pct, game, key],
                    )?;
                }
                tx.commit()?;
            }
            for a in stats.unlocks {
                if let Some(at) = a.unlocked_at {
                    let at = if at > 0 {
                        at
                    } else {
                        d.db.conn()
                            .query_row("SELECT unixepoch()", [], |row| row.get(0))?
                    };
                    import_unlock(&d.db, game, &a.api_name, at, "steam")?;
                }
            }
        }
        progress(report("steam", i + 1, queue.len()));
    }
    Ok(())
}
async fn sync_owned(
    d: &SyncDeps,
    only: Option<u32>,
    progress: &impl Fn(SyncProgress),
) -> AppResult<()> {
    let (Some(api), Some(user)) = (&d.steam, &d.steam_id) else {
        return Err(AppError::Api("Steam não configurada".into()));
    };
    let games = api.owned_games(user).await?;
    let local = installed(d)?;
    let mut queue = Vec::new();
    for g in games
        .into_iter()
        .filter(|g| only.is_none_or(|id| id == g.appid))
    {
        let game = steam_source(
            &d.db,
            g.appid,
            &g.name,
            local.get(&g.appid).map(|x| x.install_dir.as_path()),
        )?;
        playtime(&d.db, game, g.playtime_minutes)?;
        if let Some(last) = g.last_played.filter(|t| *t > 0) {
            crate::db::settings::set(&d.db, &format!("steamLastPlayed:{}", g.appid), &last)?;
        }
        if only.is_some()
            || g.playtime_minutes > 0
            || !d.db.conn().query_row(
                "SELECT EXISTS(SELECT 1 FROM achievements WHERE game_id=?)",
                [game],
                |r| r.get::<_, bool>(0),
            )?
        {
            queue.push((game, g.appid));
        }
    }
    progress(report("steam", 0, queue.len()));
    for (i, &(game, appid)) in queue.iter().enumerate() {
        let one = async {
            let schema = api.schema(appid).await?;
            if !schema.is_empty() {
                ach::upsert_schema(&d.db, game, &schema)?;
                let percentages = api.global_percentages(appid).await?;
                {
                    let mut conn = d.db.conn();
                    let tx = conn.transaction()?;
                    for (key, pct) in percentages {
                        tx.execute(
                            "UPDATE achievements SET global_pct=? WHERE game_id=? AND api_name=?",
                            params![pct, game, key],
                        )?;
                    }
                    tx.commit()?;
                }
                for a in api.player_achievements(user, appid).await? {
                    if let Some(at) = a.unlocked_at {
                        let at = if at > 0 {
                            at
                        } else {
                            d.db.conn()
                                .query_row("SELECT unixepoch()", [], |row| row.get(0))?
                        };
                        import_unlock(&d.db, game, &a.api_name, at, "steam")?;
                    }
                }
            }
            AppResult::Ok(())
        };
        match one.await {
            Ok(()) => {}
            Err(e) if is_fatal_sync_error(&e) => return Err(e),
            // Um jogo com problema não derruba a biblioteca inteira.
            Err(e) => eprintln!("sincronização Steam: jogo {appid} ignorado: {e}"),
        }
        progress(report("steam", i + 1, queue.len()));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::games;
    fn setup() -> (Db, i64) {
        let db = Db::open_in_memory().unwrap();
        let (id, _) = attach(&db, NewSource::new("steam", "1", "A"), "A", Some(1)).unwrap();
        playtime(&db, id, 60).unwrap();
        (db, id)
    }
    #[test]
    fn first_playtime_reading_has_no_delta() {
        let (db, _) = setup();
        assert_eq!(
            db.conn()
                .query_row("SELECT count(*) FROM steam_deltas", [], |r| r
                    .get::<_, i64>(0))
                .unwrap(),
            0
        );
    }
    #[test]
    fn second_reading_records_delta_today() {
        let (db, id) = setup();
        playtime(&db, id, 95).unwrap();
        playtime(&db, id, 95).unwrap();
        assert_eq!(
            db.conn()
                .query_row(
                    "SELECT sum(minutes) FROM steam_deltas WHERE day=date('now','localtime')",
                    [],
                    |r| r.get::<_, i64>(0)
                )
                .unwrap(),
            35
        );
    }
    #[tokio::test]
    async fn steam_import_is_silent_and_does_not_double_count_sessions() {
        let server = httpmock::MockServer::start_async().await;
        for (endpoint, body) in [
            (
                "/IPlayerService/GetOwnedGames/v1",
                r#"{"response":{"games":[{"appid":1,"name":"A","playtime_forever":90}]}}"#,
            ),
            (
                "/ISteamUserStats/GetSchemaForGame/v2",
                r#"{"game":{"availableGameStats":{"achievements":[{"name":"X","displayName":"Teste"}]}}}"#,
            ),
            (
                "/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2",
                r#"{"achievementpercentages":{"achievements":[{"name":"X","percent":12.5}]}}"#,
            ),
            (
                "/ISteamUserStats/GetPlayerAchievements/v1",
                r#"{"playerstats":{"success":true,"achievements":[{"apiname":"X","achieved":1,"unlocktime":0}]}}"#,
            ),
        ] {
            server
                .mock_async(|when, then| {
                    when.path(endpoint);
                    then.status(200).body(body);
                })
                .await;
        }
        let d = SyncDeps {
            db: Arc::new(Db::open_in_memory().unwrap()),
            steam: Some(SteamApi::new(&server.base_url(), "key".into())),
            steam_id: Some("1".into()),
            paths: StorePaths::default(),
        };
        steam_library(&d, |_| {}).await.unwrap();
        steam_game(&d, 1).await.unwrap();
        let (game, src) = attach(&d.db, NewSource::new("folder", "path", "A"), "A", None).unwrap();
        let rows = ach::for_game(&d.db, game).unwrap();
        assert_eq!(rows.len(), 1);
        assert!(rows[0].notified);
        assert_eq!(rows[0].global_pct, Some(12.5));
        assert!(rows[0].unlocked_at.unwrap() > 1_700_000_000);
        for source in crate::db::games::sources_of(&d.db, game).unwrap() {
            if source.id != src {
                assert!(!source.installed);
            }
            crate::db::sessions::insert(&d.db, game, Some(source.id), 0, 600).unwrap();
        }
        assert_eq!(crate::db::games::minutes(&d.db, game).unwrap(), 100);
    }
    #[tokio::test]
    async fn steam_failure_keeps_local_games() {
        let server = httpmock::MockServer::start_async().await;
        server
            .mock_async(|_, then| {
                then.status(403);
            })
            .await;
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("Local")).unwrap();
        let d = SyncDeps {
            db: Arc::new(Db::open_in_memory().unwrap()),
            steam: Some(SteamApi::new(&server.base_url(), "key".into())),
            steam_id: Some("1".into()),
            paths: StorePaths::default(),
        };
        crate::db::folders::add(&d.db, "games", dir.path().to_str().unwrap()).unwrap();
        stores(&d, |_| {}).unwrap();
        assert!(steam_library(&d, |_| {})
            .await
            .unwrap_err()
            .to_string()
            .contains("chave da Steam recusada"));
        assert_eq!(
            crate::db::games::list(&d.db, &Default::default())
                .unwrap()
                .len(),
            1
        );
    }
    #[tokio::test]
    async fn steam_public_sync_imports_playtime_and_achievements_without_api_key() {
        let server = httpmock::MockServer::start_async().await;
        server
            .mock_async(|when, then| {
                when.path("/profiles/76561199078333878/stats/526870/");
                then.status(200).body(
                    r#"<?xml version="1.0" encoding="UTF-8"?>
<playerstats>
    <privacyState>public</privacyState>
    <stats><hoursPlayed>10.5</hoursPlayed></stats>
    <achievements>
        <achievement closed="1">
            <iconClosed><![CDATA[https://cdn/c.jpg]]></iconClosed>
            <iconOpen><![CDATA[https://cdn/o.jpg]]></iconOpen>
            <name><![CDATA[Fundação]]></name>
            <apiname><![CDATA[build_foundations]]></apiname>
            <description><![CDATA[Construa fundações]]></description>
            <unlockTimestamp>1795119624</unlockTimestamp>
        </achievement>
    </achievements>
</playerstats>"#,
                );
            })
            .await;
        server
            .mock_async(|when, then| {
                when.path("/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2/");
                then.status(200).body(
                    r#"{"achievementpercentages":{"achievements":[{"name":"build_foundations","percent":21.5}]}}"#,
                );
            })
            .await;

        let db = Arc::new(Db::open_in_memory().unwrap());
        let (game, _) = attach(
            &db,
            NewSource::new("steam", "526870", "Satisfactory"),
            "Satisfactory",
            Some(526870),
        )
        .unwrap();
        let d = SyncDeps {
            db: db.clone(),
            steam: None,
            steam_id: Some("76561199078333878".into()),
            paths: StorePaths::default(),
        };
        let public = SteamPublic::new(&server.base_url(), &server.base_url());
        steam_public_sync(&d, &public, |_| {}).await.unwrap();

        assert_eq!(crate::db::games::minutes(&db, game).unwrap(), 630);
        let rows = ach::for_game(&db, game).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].unlocked_at, Some(1795119624));
        assert_eq!(rows[0].global_pct, Some(21.5));
        assert!(rows[0].notified);
    }

    const ROOT_ID: &str = "76561199078333878";
    fn stats_xml(hours: &str) -> String {
        format!(
            "<playerstats><privacyState>public</privacyState><stats><hoursPlayed>{hours}</hoursPlayed></stats><achievements></achievements></playerstats>"
        )
    }
    fn public_deps(server: &httpmock::MockServer, steam_dir: Option<PathBuf>) -> (SyncDeps, SteamPublic) {
        let d = SyncDeps {
            db: Arc::new(Db::open_in_memory().unwrap()),
            steam: None,
            steam_id: Some(ROOT_ID.into()),
            paths: StorePaths { steam_dir, ..Default::default() },
        };
        (d, SteamPublic::new(&server.base_url(), &server.base_url()))
    }
    fn deltas(db: &Db) -> i64 {
        db.conn()
            .query_row("SELECT COALESCE(sum(minutes),0) FROM steam_deltas", [], |r| r.get(0))
            .unwrap()
    }
    fn local_playtime_dir(minutes: u32) -> tempfile::TempDir {
        let tmp = tempfile::tempdir().unwrap();
        let cfg = tmp.path().join("userdata").join("1118068150").join("config");
        std::fs::create_dir_all(&cfg).unwrap();
        std::fs::write(
            cfg.join("localconfig.vdf"),
            format!(
                "\"UserLocalConfigStore\"\n{{\n\"Software\"\n{{\n\"Valve\"\n{{\n\"Steam\"\n{{\n\"apps\"\n{{\n\"526870\"\n{{\n\"Playtime\" \"{minutes}\"\n}}\n}}\n}}\n}}\n}}\n}}\n"
            ),
        )
        .unwrap();
        tmp
    }
    #[tokio::test]
    async fn repeated_public_syncs_do_not_invent_playtime() {
        let server = httpmock::MockServer::start_async().await;
        server
            .mock_async(|when, then| {
                when.path(format!("/profiles/{ROOT_ID}/stats/526870/"));
                then.status(200).body(stats_xml("10.5"));
            })
            .await;
        let local = local_playtime_dir(627);
        let (d, public) = public_deps(&server, Some(local.path().to_path_buf()));
        attach(&d.db, NewSource::new("steam", "526870", "S"), "S", Some(526870)).unwrap();
        steam_public_sync(&d, &public, |_| {}).await.unwrap();
        steam_public_sync(&d, &public, |_| {}).await.unwrap();
        assert!(deltas(&d.db) <= 3, "deltas = {}", deltas(&d.db));
        let after_two = deltas(&d.db);
        steam_public_sync(&d, &public, |_| {}).await.unwrap();
        assert_eq!(deltas(&d.db), after_two);
        assert!(after_two <= 3);
        // a segunda leitura não pode gerar o vai-e-volta 630 -> 627 -> 630
        assert_eq!(
            d.db.conn()
                .query_row("SELECT minutes FROM steam_playtime", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            630
        );
    }
    #[tokio::test]
    async fn public_sync_continues_after_a_game_error_and_skips_emulator_only_games() {
        let server = httpmock::MockServer::start_async().await;
        let bad = server
            .mock_async(|when, then| {
                when.path(format!("/profiles/{ROOT_ID}/stats/1/"));
                then.status(500);
            })
            .await;
        let good = server
            .mock_async(|when, then| {
                when.path(format!("/profiles/{ROOT_ID}/stats/2/"));
                then.status(200).body(stats_xml("1.0"));
            })
            .await;
        let emu = server
            .mock_async(|when, then| {
                when.path(format!("/profiles/{ROOT_ID}/stats/777/"));
                then.status(200).body(stats_xml("1.0"));
            })
            .await;
        let (d, public) = public_deps(&server, None);
        attach(&d.db, NewSource::new("steam", "1", "A"), "A", Some(1)).unwrap();
        let (b, _) = attach(&d.db, NewSource::new("steam", "2", "B"), "B", Some(2)).unwrap();
        attach(&d.db, NewSource::new("emu", "CODEX:777", "E"), "E", Some(777)).unwrap();
        steam_public_sync(&d, &public, |_| {}).await.unwrap();
        bad.assert_async().await;
        good.assert_async().await;
        assert_eq!(emu.calls_async().await, 0);
        assert_eq!(games::minutes(&d.db, b).unwrap(), 60);
    }
    #[tokio::test]
    async fn public_sync_stops_on_rate_limit_with_clear_message() {
        let server = httpmock::MockServer::start_async().await;
        server
            .mock_async(|when, then| {
                when.path(format!("/profiles/{ROOT_ID}/stats/1/"));
                then.status(429);
            })
            .await;
        let next = server
            .mock_async(|when, then| {
                when.path(format!("/profiles/{ROOT_ID}/stats/2/"));
                then.status(200).body(stats_xml("1.0"));
            })
            .await;
        let (d, public) = public_deps(&server, None);
        attach(&d.db, NewSource::new("steam", "1", "A"), "A", Some(1)).unwrap();
        attach(&d.db, NewSource::new("steam", "2", "B"), "B", Some(2)).unwrap();
        let err = steam_public_sync(&d, &public, |_| {}).await.unwrap_err();
        assert_eq!(err.to_string(), RATE_LIMITED_MSG);
        assert_eq!(next.calls_async().await, 0);
    }
    #[test]
    fn missing_libraryfolders_does_not_stop_other_stores() {
        let tmp = tempfile::tempdir().unwrap();
        let steam = tmp.path().join("Steam");
        std::fs::create_dir_all(steam.join("steamapps")).unwrap();
        let games_dir = tmp.path().join("Jogos");
        std::fs::create_dir_all(games_dir.join("Alfa")).unwrap();
        let d = SyncDeps {
            db: Arc::new(Db::open_in_memory().unwrap()),
            steam: None,
            steam_id: None,
            paths: StorePaths { steam_dir: Some(steam), ..Default::default() },
        };
        crate::db::folders::add(&d.db, "games", games_dir.to_str().unwrap()).unwrap();
        stores(&d, |_| {}).unwrap();
        assert_eq!(games::list(&d.db, &Default::default()).unwrap().len(), 1);
    }
    #[test]
    fn folder_games_that_vanish_become_not_installed() {
        let tmp = tempfile::tempdir().unwrap();
        let games_dir = tmp.path().join("Jogos");
        std::fs::create_dir_all(games_dir.join("Alfa")).unwrap();
        std::fs::create_dir_all(games_dir.join("Beta")).unwrap();
        let d = SyncDeps {
            db: Arc::new(Db::open_in_memory().unwrap()),
            steam: None,
            steam_id: None,
            paths: StorePaths::default(),
        };
        crate::db::folders::add(&d.db, "games", games_dir.to_str().unwrap()).unwrap();
        stores(&d, |_| {}).unwrap();
        std::fs::remove_dir_all(games_dir.join("Beta")).unwrap();
        stores(&d, |_| {}).unwrap();
        let all = games::list(&d.db, &Default::default()).unwrap();
        let state = |name: &str| {
            let g = all.iter().find(|g| g.name == name).unwrap();
            games::sources_of(&d.db, g.id).unwrap()[0].installed
        };
        assert!(state("Alfa"));
        assert!(!state("Beta"));
    }

    fn installed_of(db: &Db, kind: &str, store: &str) -> bool {
        db.conn()
            .query_row("SELECT installed FROM sources WHERE kind=?1 AND store_id=?2", [kind, store], |r| r.get(0))
            .unwrap()
    }
    fn stored_playtime(db: &Db, game: i64) -> i64 {
        db.conn()
            .query_row("SELECT minutes FROM steam_playtime WHERE game_id=?", [game], |r| r.get(0))
            .unwrap()
    }
    #[tokio::test]
    async fn owned_sync_skips_a_failing_game_and_continues() {
        let server = httpmock::MockServer::start_async().await;
        server
            .mock_async(|when, then| {
                when.path("/IPlayerService/GetOwnedGames/v1");
                then.status(200).body(r#"{"response":{"games":[{"appid":1,"name":"A","playtime_forever":90},{"appid":2,"name":"B","playtime_forever":90}]}}"#);
            })
            .await;
        server
            .mock_async(|when, then| {
                when.path("/ISteamUserStats/GetSchemaForGame/v2").query_param("appid", "1");
                then.status(500);
            })
            .await;
        for (endpoint, body) in [
            ("/ISteamUserStats/GetSchemaForGame/v2", r#"{"game":{"availableGameStats":{"achievements":[{"name":"X","displayName":"Teste"}]}}}"#),
            ("/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2", r#"{"achievementpercentages":{"achievements":[{"name":"X","percent":1.5}]}}"#),
            ("/ISteamUserStats/GetPlayerAchievements/v1", r#"{"playerstats":{"success":true,"achievements":[{"apiname":"X","achieved":1,"unlocktime":5}]}}"#),
        ] {
            server
                .mock_async(|when, then| {
                    when.path(endpoint);
                    then.status(200).body(body);
                })
                .await;
        }
        let d = SyncDeps {
            db: Arc::new(Db::open_in_memory().unwrap()),
            steam: Some(SteamApi::new(&server.base_url(), "key".into())),
            steam_id: Some("1".into()),
            paths: StorePaths::default(),
        };
        steam_library(&d, |_| {}).await.unwrap();
        let b = games::list(&d.db, &Default::default()).unwrap().into_iter().find(|g| g.name == "B").unwrap();
        assert_eq!(ach::for_game(&d.db, b.id).unwrap().len(), 1);
    }
    #[tokio::test]
    async fn public_error_does_not_lower_stored_playtime() {
        let server = httpmock::MockServer::start_async().await;
        server
            .mock_async(|when, then| {
                when.path(format!("/profiles/{ROOT_ID}/stats/526870/"));
                then.status(500);
            })
            .await;
        let local = local_playtime_dir(627);
        let (d, public) = public_deps(&server, Some(local.path().to_path_buf()));
        let (g, _) = attach(&d.db, NewSource::new("steam", "526870", "S"), "S", Some(526870)).unwrap();
        playtime(&d.db, g, 630).unwrap();
        steam_public_sync(&d, &public, |_| {}).await.unwrap();
        assert_eq!(stored_playtime(&d.db, g), 630);
        assert_eq!(deltas(&d.db), 0);
    }
    #[tokio::test]
    async fn rate_limit_keeps_local_playtime_of_remaining_games_without_lowering() {
        let server = httpmock::MockServer::start_async().await;
        server
            .mock_async(|when, then| {
                when.path(format!("/profiles/{ROOT_ID}/stats/1/"));
                then.status(429);
            })
            .await;
        let local = local_playtime_dir(627);
        let (d, public) = public_deps(&server, Some(local.path().to_path_buf()));
        attach(&d.db, NewSource::new("steam", "1", "A"), "A", Some(1)).unwrap();
        let (b, _) = attach(&d.db, NewSource::new("steam", "526870", "B"), "B", Some(526870)).unwrap();
        steam_public_sync(&d, &public, |_| {}).await.unwrap_err();
        assert_eq!(stored_playtime(&d.db, b), 627);
        playtime(&d.db, b, 630).unwrap();
        steam_public_sync(&d, &public, |_| {}).await.unwrap_err();
        assert_eq!(stored_playtime(&d.db, b), 630);
    }
    #[test]
    fn outer_root_does_not_flip_games_of_inner_root() {
        let tmp = tempfile::tempdir().unwrap();
        let outer = tmp.path().join("Jogos");
        let inner = outer.join("Extra");
        std::fs::create_dir_all(inner.join("Zeta")).unwrap();
        let d = SyncDeps {
            db: Arc::new(Db::open_in_memory().unwrap()),
            steam: None,
            steam_id: None,
            paths: StorePaths::default(),
        };
        crate::db::folders::add(&d.db, "games", inner.to_str().unwrap()).unwrap();
        crate::db::folders::add(&d.db, "games", outer.to_str().unwrap()).unwrap();
        stores(&d, |_| {}).unwrap();
        stores(&d, |_| {}).unwrap();
        assert!(installed_of(&d.db, "folder", &path(&inner.join("Zeta"))));
    }
    #[test]
    fn epic_and_gog_games_that_vanish_become_not_installed() {
        let tmp = tempfile::tempdir().unwrap();
        let epic_dir = tmp.path().join("epic");
        std::fs::create_dir_all(&epic_dir).unwrap();
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/epic");
        std::fs::copy(fixture.join("FakeHades.item"), epic_dir.join("FakeHades.item")).unwrap();
        // entrada que é pasta com extensão .item: não pode derrubar o scan
        std::fs::create_dir(epic_dir.join("pasta.item")).unwrap();
        let gog_db = tmp.path().join("galaxy-2.0.db");
        let conn = rusqlite::Connection::open(&gog_db).unwrap();
        conn.execute_batch(
            r#"CREATE TABLE InstalledBaseProducts (productId INTEGER PRIMARY KEY, installationPath TEXT);
             CREATE TABLE LimitedDetails (productId INTEGER PRIMARY KEY, title TEXT);
             CREATE TABLE PlayTasks (id INTEGER PRIMARY KEY, productId INTEGER, isPrimary INTEGER);
             CREATE TABLE PlayTaskLaunchParameters (playTaskId INTEGER, executablePath TEXT);
             CREATE TABLE GameTimes (productId INTEGER PRIMARY KEY, minutesInGame INTEGER);
             INSERT INTO InstalledBaseProducts VALUES (1002, 'E:\GOG\Fake Game');
             INSERT INTO LimitedDetails VALUES (1002, 'Fake Game');"#,
        )
        .unwrap();
        let d = SyncDeps {
            db: Arc::new(Db::open_in_memory().unwrap()),
            steam: None,
            steam_id: None,
            paths: StorePaths { steam_dir: None, epic_manifests: epic_dir.clone(), gog_db: gog_db.clone() },
        };
        stores(&d, |_| {}).unwrap();
        assert!(installed_of(&d.db, "epic", "fake-app-hades-01"));
        assert!(installed_of(&d.db, "gog", "1002"));
        std::fs::remove_file(epic_dir.join("FakeHades.item")).unwrap();
        conn.execute("DELETE FROM InstalledBaseProducts", []).unwrap();
        stores(&d, |_| {}).unwrap();
        assert!(!installed_of(&d.db, "epic", "fake-app-hades-01"));
        assert!(!installed_of(&d.db, "gog", "1002"));
    }
    #[test]
    fn regression_playtime_read_errors_are_not_absence() {
        let db=Db::open_in_memory().unwrap();
        db.conn().execute("DROP TABLE steam_playtime",[]).unwrap();
        assert!(keep_playtime(&db,1,0).is_err());
    }
    #[tokio::test]
    async fn regression_owned_stops_on_account_errors() {
        for (status,body,message) in [
            (429,"","limitou"),
            (403,"Forbidden","chave da Steam recusada"),
            (403,r#"{"playerstats":{"error":"Profile is not public"}}"#,"privados")
        ] {
            let server=httpmock::MockServer::start_async().await;
            server.mock_async(|w,t|{w.path("/IPlayerService/GetOwnedGames/v1");
                t.status(200).body(r#"{"response":{"games":[{"appid":1,"name":"A","playtime_forever":10},{"appid":2,"name":"B","playtime_forever":20}]}}"#);
            }).await;
            server.mock_async(|w,t|{w.path("/ISteamUserStats/GetSchemaForGame/v2").query_param("appid","1");t.status(status).body(body);}).await;
            let later=server.mock_async(|w,t|{w.query_param("appid","2");t.status(200).body("{}");}).await;
            let d=SyncDeps{db:Arc::new(Db::open_in_memory().unwrap()),steam:Some(SteamApi::new(&server.base_url(),"test".into())),steam_id:Some("1".into()),paths:StorePaths::default()};
            let error=steam_library(&d,|_|{}).await.unwrap_err();
            assert!(error.to_string().contains(message),"{error}");
            later.assert_calls_async(0).await;
        }
    }
}
