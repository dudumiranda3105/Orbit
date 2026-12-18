use crate::{
    db::{achievements as ach, folders, games, games::NewSource, Db},
    emu,
    merge::attach,
    sources::{
        epic, folders as scan, gog,
        steam_api::{SteamApi, SteamPublic},
        steam_local,
    },
    AppError, AppResult,
};
use rusqlite::params;
use std::{
    collections::HashMap,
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
pub fn stores(d: &SyncDeps, progress: impl Fn(SyncProgress)) -> AppResult<()> {
    let result = (|| {
        progress(report("stores", 0, 3));
        for g in installed(d)?.into_values() {
            steam_source(&d.db, g.appid, &g.name, Some(&g.install_dir))?;
        }
        progress(report("stores", 1, 3));
        if d.paths.epic_manifests.is_dir() {
            for g in epic::installed_games(&d.paths.epic_manifests)? {
                let mut s = NewSource::new("epic", &g.app_name, &g.name);
                s.install_dir = Some(path(&g.install_dir));
                s.launch_uri = Some(g.launch_uri);
                s.exe_path = Some(path(&g.exe));
                attach(&d.db, s, &g.name, None)?;
            }
        }
        progress(report("stores", 2, 3));
        if d.paths.gog_db.is_file() {
            for g in gog::installed_games(&d.paths.gog_db)? {
                let mut s = NewSource::new("gog", &g.product_id.to_string(), &g.name);
                s.install_dir = Some(path(&g.install_dir));
                s.exe_path = g.exe.as_deref().map(path);
                attach(&d.db, s, &g.name, None)?;
            }
        }
        progress(report("stores", 3, 3));
        let roots: Vec<_> = folders::list(&d.db, "games")?
            .into_iter()
            .filter(|f| f.enabled)
            .collect();
        for (i, f) in roots.iter().enumerate() {
            progress(report("folders", i, roots.len()));
            for g in scan::scan_games_folder(Path::new(&f.path))? {
                let saves = emu::find_near_game(&g.dir);
                let (app, schema) = emu::local_schema(&g.dir).unwrap_or_default();
                let app = app.or_else(|| saves.first().map(|s| s.appid));
                let mut s = NewSource::new("folder", &path(&g.dir), &g.suggested_name);
                s.install_dir = Some(path(&g.dir));
                s.exe_path = g.exe.as_deref().map(path);
                let (game, _) = attach(&d.db, s, &g.suggested_name, app)?;
                ach::upsert_schema(&d.db, game, &schema)?;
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
            progress(report("folders", i + 1, roots.len()));
        }
        Ok(())
    })();
    finish(progress, result)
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

    let all_games = games::list(
        &d.db,
        &games::GameFilter {
            include_hidden: true,
            ..Default::default()
        },
    )?;
    let queue: Vec<(i64, u32)> = all_games
        .into_iter()
        .filter_map(|g| {
            let appid = g.steam_appid.and_then(|id| u32::try_from(id).ok())?;
            if appid == 228980 {
                return None;
            }
            Some((g.id, appid))
        })
        .collect();

    for &(game, appid) in &queue {
        if let Some(pt) = local_pt.get(&appid) {
            if pt.playtime_minutes > 0 {
                playtime(&d.db, game, pt.playtime_minutes)?;
            }
            if let Some(last) = pt.last_played {
                crate::db::settings::set(&d.db, &format!("steamLastPlayed:{appid}"), &last)?;
            }
        }
    }

    progress(report("steam", 0, queue.len()));
    for (i, &(game, appid)) in queue.iter().enumerate() {
        let stats = public.game_stats(user, appid).await?;
        let local_mins = local_pt
            .get(&appid)
            .map(|p| p.playtime_minutes)
            .unwrap_or(0);
        if let Some(remote_mins) = stats.playtime_minutes {
            if remote_mins > local_mins {
                playtime(&d.db, game, remote_mins)?;
            }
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
        progress(report("steam", i + 1, queue.len()));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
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
}
