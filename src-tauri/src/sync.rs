use crate::{
    db::{achievements as ach, folders, games::NewSource, settings, Db},
    emu,
    merge::attach,
    sources::{
        epic, folders as scan, gog,
        steam_api::{is_fatal_sync_error, is_private_error, SteamApi, SteamPublic, RATE_LIMITED_MSG},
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
fn steam_source(
    db: &Db,
    id: u32,
    name: &str,
    dir: Option<&Path>,
    origin: &str,
) -> AppResult<i64> {
    let mut s = NewSource::new("steam", &id.to_string(), name);
    s.steam_origin = origin.into();
    s.launch_uri = Some(format!("steam://rungameid/{id}"));
    s.installed = dir.is_some();
    s.install_dir = dir.map(path);
    s.exe_path = dir.and_then(scan::pick_main_exe).as_deref().map(path);
    Ok(attach(db, s, name, Some(id))?.0)
}

fn remove_steam_appids(db: &Db, appids: &HashSet<u32>) -> AppResult<()> {
    if appids.is_empty() {
        return Ok(());
    }
    let mut conn = db.conn();
    let tx = conn.transaction()?;
    let placeholders = vec!["?"; appids.len()].join(",");
    tx.execute(
        &format!(
            "DELETE FROM sources WHERE kind='steam' AND store_id IN ({placeholders})"
        ),
        rusqlite::params_from_iter(appids.iter().map(u32::to_string)),
    )?;
    tx.execute(
        "DELETE FROM games WHERE NOT EXISTS(
           SELECT 1 FROM sources WHERE sources.game_id=games.id
         )",
        [],
    )?;
    tx.commit()?;
    Ok(())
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
            log_error!("sincronização local: {e}");
            first_error.get_or_insert(e);
        }
    };
    progress(report("stores", 0, 3));
    note((|| {
        for g in installed(d)?.into_values() {
            steam_source(&d.db, g.appid, &g.name, Some(&g.install_dir), "own")?;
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

pub(crate) fn import_family_collection(d: &SyncDeps, dir: &Path, user: &str) -> AppResult<()> {
    use crate::sources::steam_cache;
    let family: HashSet<_> = steam_local::family_apps(dir, user).into_iter().collect();
    let local_owners = steam_local::family_app_owners(dir, user);
    let catalog = steam_cache::catalog(dir);
    let local = installed(d).unwrap_or_default();
    let times = steam_local::account_playtime(dir, user);
    let existing = {
        let conn = d.db.conn();
        let mut stmt = conn.prepare("SELECT s.store_id,g.id,g.name FROM sources s JOIN games g ON g.id=s.game_id WHERE s.kind='steam'")?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_,String>(0)?,(r.get::<_,i64>(1)?,r.get::<_,String>(2)?))))?;
        rows.collect::<Result<HashMap<_,_>,_>>()?
    };
    let mut ids = family.clone();
    ids.extend(times.keys().copied().filter(|id| catalog.contains_key(id)));
    for app in steam_cache::player_apps(dir,user) {
        if !ids.contains(&app) && catalog.contains_key(&app)
            && !existing.contains_key(&app.to_string())
            && steam_cache::load(dir,user,app).is_some_and(|rows| rows.iter().any(|(_, at)| at.is_some())) {
            ids.insert(app);
        }
    }
    for (key, (game, old)) in &existing {
        let Ok(app) = key.parse::<u32>() else { continue };
        if let Some(title) = catalog.get(&app) {
            if old != title && (old == &format!("Steam App {app}") || steam_cache::schema_alias(dir,app).as_ref() == Some(old)) {
                d.db.conn().execute("UPDATE games SET name=?,norm_name=? WHERE id=? AND name=?",
                    params![title,crate::db::games::norm_name(title),game,old])?;
            }
        }
    }
    for app in ids {
        let installed = local.get(&app);
        let title = catalog.get(&app).cloned().or_else(|| installed.map(|g| g.name.clone()))
            .unwrap_or_else(|| format!("Steam App {app}"));
        let game = match existing.get(&app.to_string()) {
            Some((id,_)) if !family.contains(&app) => *id,
            _ => steam_source(&d.db, app, &title, installed.map(|g| g.install_dir.as_path()),
                if family.contains(&app) { "family" } else { "history" })?,
        };
        update_placeholder(&d.db, game, app, &title)?;
        if let Some(owners) = local_owners.get(&app) {
            let list: Vec<String> = owners.iter().cloned().collect();
            crate::db::family::add_game_owners(&d.db, game, &list)?;
        }
        if let Some(time) = times.get(&app) {
            keep_playtime(&d.db, game, time.playtime_minutes)?;
            if let Some(last) = time.last_played {
                settings::set(&d.db, &format!("steamLastPlayed:{app}"), &last)?;
            }
        }
    }
    seed_local_family_owners(&d.db, dir, &local_owners)?;
    Ok(())
}

fn seed_local_family_owners(
    db: &Db,
    dir: &Path,
    owners: &std::collections::BTreeMap<u32, std::collections::BTreeSet<String>>,
) -> AppResult<()> {
    let needed: HashSet<&str> = owners
        .values()
        .flat_map(|s| s.iter().map(String::as_str))
        .collect();
    if needed.is_empty() {
        return Ok(());
    }
    for u in steam_local::list_users(dir) {
        if needed.contains(u.steam_id.as_str()) {
            let avatar = u.avatar_path.as_deref().map(|p| p.display().to_string());
            crate::db::family::upsert_owner(db, &u.steam_id, &u.persona_name, avatar.as_deref(), 0)?;
        }
    }
    Ok(())
}

fn update_placeholder(db: &Db, game: i64, app: u32, title: &str) -> AppResult<()> {
    if !title.trim().is_empty() {
        db.conn().execute("UPDATE games SET name=?, norm_name=? WHERE id=? AND name=?",
            params![title, crate::db::games::norm_name(title), game, format!("Steam App {app}")])?;
    }
    Ok(())
}

pub(crate) fn cached_achievements(db: &Db, dir: &Path, user: &str) -> AppResult<()> {
    let games = {
        let conn = db.conn();
        let mut st = conn.prepare("SELECT game_id, store_id FROM sources WHERE kind='steam'")?;
        let rows = st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?;
        rows.collect::<Result<Vec<_>, _>>()?
    };
    for (game, store) in games {
        let Ok(app) = store.parse() else { continue };
        let Some(rows) = crate::sources::steam_cache::load(dir, user, app) else { continue };
        if rows.is_empty() { continue; }
        let known = ach::for_game(db, game)?.into_iter()
            .map(|a| (a.api_name.to_ascii_lowercase(), a.unlocked_at))
            .collect::<HashMap<_, _>>();
        let missing = rows.iter().filter(|(a, _)| !known.contains_key(&a.api_name.to_ascii_lowercase()))
            .map(|(a, _)| a.clone()).collect::<Vec<_>>();
        if !missing.is_empty() { ach::upsert_schema(db, game, &missing)?; }
        for (a, time) in rows {
            if let Some(at) = time {
                if known.get(&a.api_name.to_ascii_lowercase()).copied().flatten().is_none_or(|old| at < old) {
                    import_unlock(db, game, &a.api_name, at, "steam")?;
                }
            }
        }
    }
    Ok(())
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
        db.conn().execute("UPDATE unlocks SET notified=1 WHERE achievement_id=(SELECT id FROM achievements WHERE game_id=? AND api_name COLLATE NOCASE=?)",params![game,key])?;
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

#[derive(Clone, Copy)]
pub enum SteamSyncScope {
    Full,
    RecentSince(i64),
    Game(u32),
}

impl SteamSyncScope {
    fn selected_apps(self, d: &SyncDeps, user: &str) -> AppResult<Option<HashSet<u32>>> {
        let since = match self {
            Self::Full => return Ok(None),
            Self::Game(appid) => return Ok(Some(HashSet::from([appid]))),
            Self::RecentSince(since) => since,
        };
        let mut apps = HashSet::new();
        if let Some(dir) = d.paths.steam_dir.as_deref() {
            apps.extend(steam_local::account_playtime(dir, user).into_iter().filter_map(
                |(appid, time)| time.last_played.filter(|&at| at >= since).map(|_| appid),
            ));
        }
        let conn = d.db.conn();
        let mut stmt = conn.prepare(
            "SELECT DISTINCT sources.store_id FROM sessions
             JOIN sources ON sources.id = sessions.source_id
             WHERE sources.kind = 'steam' AND sessions.ended_at >= ?1",
        )?;
        for id in stmt.query_map([since], |row| row.get::<_, String>(0))? {
            apps.extend(id?.parse::<u32>().ok());
        }
        Ok(Some(apps))
    }
}

pub async fn steam_library(
    d: &SyncDeps,
    scope: SteamSyncScope,
    progress: impl Fn(SyncProgress),
) -> AppResult<()> {
    progress(report("steam", 0, 0));
    let result = sync_owned(d, scope, &progress).await;
    finish(progress, result)
}
pub async fn steam_public_sync(
    d: &SyncDeps,
    public: &SteamPublic,
    scope: SteamSyncScope,
    progress: impl Fn(SyncProgress),
) -> AppResult<()> {
    progress(report("steam", 0, 0));
    let result = sync_public(d, public, scope, &progress).await;
    finish(progress, result)
}
pub async fn steam_game(d: &SyncDeps, appid: u32) -> AppResult<()> {
    sync_owned(d, SteamSyncScope::Game(appid), &|_| {}).await
}
async fn sync_public(
    d: &SyncDeps,
    public: &SteamPublic,
    scope: SteamSyncScope,
    progress: &impl Fn(SyncProgress),
) -> AppResult<()> {
    let Some(user) = d.steam_id.as_deref() else {
        return Err(AppError::Api("Conta Steam não selecionada".into()));
    };
    let selected = scope.selected_apps(d, user)?;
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
            .filter(|&(_, appid)| {
                appid != 228980 && selected.as_ref().is_none_or(|apps| apps.contains(&appid))
            })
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
                log_error!("sincronização pública: jogo {appid} ignorado: {e}");
                keep_playtime(&d.db, game, local_mins)?;
                progress(report("steam", i + 1, queue.len()));
                continue;
            }
        };
        // O XML público tem só 1 casa decimal de hora: vale o maior dos dois, gravado uma vez.
        if let Some(title) = stats.game_name.as_deref() {
            update_placeholder(&d.db, game, appid, title)?;
        }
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
                        "UPDATE achievements SET global_pct=? WHERE game_id=? AND api_name COLLATE NOCASE=?",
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
    scope: SteamSyncScope,
    progress: &impl Fn(SyncProgress),
) -> AppResult<()> {
    let (Some(api), Some(user)) = (&d.steam, &d.steam_id) else {
        return Err(AppError::Api("Steam não configurada".into()));
    };
    let mut owned = api.owned_games(user).await?;
    let mut owner_map: HashMap<u32, HashSet<String>> = HashMap::new();
    let mut family_group = d
        .paths
        .steam_dir
        .as_deref()
        .and_then(|dir| steam_local::family_group_id(dir, user));
    if family_group.is_none() && api.has_family_token() {
        if let Ok(group) = api.family_group_for_user(user).await {
            family_group = group;
        }
    }
    let mut family = match family_group.as_deref() {
        Some(group) => match api.family_library(user, group, true).await {
            Ok(entries) => {
                let mut games = Vec::new();
                for entry in entries {
                    if !entry.owner_steamids.is_empty() {
                        owner_map
                            .entry(entry.game.appid)
                            .or_default()
                            .extend(entry.owner_steamids);
                    }
                    games.push(entry.game);
                }
                games
            }
            Err(AppError::Api(msg)) if msg == RATE_LIMITED_MSG => return Err(AppError::Api(msg)),
            Err(_) => {
                log_error!("Steam Família indisponível. Mantendo os jogos locais e compartilhados já importados.");
                vec![]
            }
        },
        None => vec![],
    };
    let mut selected = scope.selected_apps(d, user)?;
    if let (SteamSyncScope::RecentSince(since), Some(apps)) = (scope, &mut selected) {
        apps.extend(owned.iter().chain(&family).filter_map(|game| {
            game.last_played.filter(|&at| at >= since).map(|_| game.appid)
        }));
    }
    let includes = |appid| selected.as_ref().is_none_or(|apps| apps.contains(&appid));

    // Os jogos da coleção já identificados no catálogo local não precisam
    // de uma consulta à loja por título (uma família pode ter centenas).
    let mut local_family = Vec::new();
    if let Some(dir) = d.paths.steam_dir.as_deref() {
        let local_owners = steam_local::family_app_owners(dir, user);
        for (app, owners) in &local_owners {
            owner_map
                .entry(*app)
                .or_default()
                .extend(owners.iter().cloned());
        }
        let _ = seed_local_family_owners(&d.db, dir, &local_owners);
        let collection = steam_local::family_collection(dir, user);
        if collection.dynamic {
            family.retain(|game| !collection.removed.contains(&game.appid));
        }
        let mut known: HashSet<_> = family.iter().map(|g| g.appid).collect();
        let catalog = crate::sources::steam_cache::catalog(dir);
        let times = steam_local::account_playtime(dir, user);
        for appid in steam_local::family_apps(dir, user) {
            if !includes(appid) || !known.insert(appid) { continue; }
            let time = times.get(&appid);
            let game = crate::sources::steam_api::OwnedGame {
                appid,
                name: catalog.get(&appid).cloned().unwrap_or_else(|| format!("Steam App {appid}")),
                playtime_minutes: time.map_or(0, |t| t.playtime_minutes),
                last_played: time.and_then(|t| t.last_played),
            };
            if catalog.contains_key(&appid) {
                local_family.push(game);
            } else {
                family.push(game);
            }
        }
    }
    owned.retain(|game| includes(game.appid));
    family.retain(|game| includes(game.appid));
    let mut removed = api.filter_games(&mut family).await;
    family.extend(local_family);
    removed.extend(api.filter_games(&mut owned).await);
    removed.extend([431960, 1905180]);
    remove_steam_appids(&d.db, &removed)?;
    let local = installed(d)?;
    let mut queue = Vec::new();
    let mut owned_ids = HashSet::new();
    for g in owned
        .into_iter()
        .filter(|g| !matches!(g.appid, 431960 | 1905180))
    {
        owned_ids.insert(g.appid);
        let game = steam_source(
            &d.db,
            g.appid,
            &g.name,
            local.get(&g.appid).map(|x| x.install_dir.as_path()),
            "own",
        )?;
        update_placeholder(&d.db, game, g.appid, &g.name)?;
        if let Some(owners) = owner_map.get(&g.appid) {
            let list: Vec<String> = owners.iter().cloned().collect();
            crate::db::family::add_game_owners(&d.db, game, &list)?;
        }
        playtime(&d.db, game, g.playtime_minutes)?;
        if let Some(last) = g.last_played.filter(|t| *t > 0) {
            crate::db::settings::set(&d.db, &format!("steamLastPlayed:{}", g.appid), &last)?;
        }
        if selected.is_some()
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
    for g in family
        .into_iter()
        .filter(|g| !matches!(g.appid, 431960 | 1905180))
    {
        let game = steam_source(
            &d.db,
            g.appid,
            &g.name,
            local.get(&g.appid).map(|x| x.install_dir.as_path()),
            "family",
        )?;
        update_placeholder(&d.db, game, g.appid, &g.name)?;
        if let Some(owners) = owner_map.get(&g.appid) {
            let list: Vec<String> = owners.iter().cloned().collect();
            crate::db::family::add_game_owners(&d.db, game, &list)?;
        }
        if !owned_ids.contains(&g.appid) {
            keep_playtime(&d.db, game, g.playtime_minutes)?;
            if let Some(last) = g.last_played.filter(|t| *t > 0) {
                crate::db::settings::set(
                    &d.db,
                    &format!("steamLastPlayed:{}", g.appid),
                    &last,
                )?;
            }
            if selected.is_some() || g.playtime_minutes > 0 || g.last_played.is_some() {
                queue.push((game, g.appid));
            }
        }
    }
    let owner_ids: Vec<String> = owner_map
        .iter()
        .filter(|(appid, _)| !matches!(scope, SteamSyncScope::Game(_)) || includes(**appid))
        .flat_map(|(_, owners)| owners.iter().cloned())
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    if !owner_ids.is_empty() {
        if let Ok(summaries) = api.player_summaries(&owner_ids).await {
            let now = chrono::Utc::now().timestamp();
            for (steam_id, summary) in summaries {
                let avatar = (!summary.avatar_url.is_empty()).then_some(summary.avatar_url.as_str());
                let _ = crate::db::family::upsert_owner(&d.db, &steam_id, &summary.name, avatar, now);
            }
        }
    }
    progress(report("steam", 0, queue.len()));
    // Só vale como conta privada se, na sincronização completa, nenhum jogo puder ser lido.
    let mut private_error = None;
    let mut any_read = false;
    for (i, &(game, appid)) in queue.iter().enumerate() {
        let one = async {
            let mut read = false;
            let schema = api.schema(appid).await?;
            if !schema.is_empty() {
                ach::upsert_schema(&d.db, game, &schema)?;
                let percentages = api.global_percentages(appid).await?;
                {
                    let mut conn = d.db.conn();
                    let tx = conn.transaction()?;
                    for (key, pct) in percentages {
                        tx.execute(
                            "UPDATE achievements SET global_pct=? WHERE game_id=? AND api_name COLLATE NOCASE=?",
                            params![pct, game, key],
                        )?;
                    }
                    tx.commit()?;
                }
                let unlocks = api.player_achievements(user, appid).await?;
                read = true;
                for a in unlocks {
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
            AppResult::Ok(read)
        };
        match one.await {
            Ok(read) => any_read |= read,
            Err(e) if is_fatal_sync_error(&e) => return Err(e),
            Err(e) if is_private_error(&e) => {
                log_error!("sincronização Steam: jogo {appid} ignorado: {e}");
                private_error = Some(e);
            }
            // Um jogo com problema não derruba a biblioteca inteira.
            Err(e) => log_error!("sincronização Steam: jogo {appid} ignorado: {e}"),
        }
        progress(report("steam", i + 1, queue.len()));
    }
    match private_error {
        Some(e) if !any_read && matches!(scope, SteamSyncScope::Full) => Err(e),
        _ => Ok(()),
    }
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
        steam_library(&d, SteamSyncScope::Full, |_| {}).await.unwrap();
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
        assert!(steam_library(&d, SteamSyncScope::Full, |_| {})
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
        steam_public_sync(&d, &public, SteamSyncScope::Full, |_| {}).await.unwrap();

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
    async fn recent_public_sync_only_requests_recent_steam_sessions() {
        let server = httpmock::MockServer::start_async().await;
        let (d, public) = public_deps(&server, None);
        for (appid, ended_at) in [(1, 100), (2, 200)] {
            attach(
                &d.db,
                NewSource::new("steam", &appid.to_string(), &format!("Game {appid}")),
                &format!("Game {appid}"),
                Some(appid),
            )
            .unwrap();
            d.db.conn()
                .execute(
                    "INSERT INTO sessions (game_id, source_id, started_at, ended_at)
                     SELECT game_id, id, ?2 - 1, ?2 FROM sources WHERE kind = 'steam' AND store_id = ?1",
                    params![appid.to_string(), ended_at],
                )
                .unwrap();
        }
        let old = server.mock_async(|when, then| {
            when.path(format!("/profiles/{ROOT_ID}/stats/1/"));
            then.status(404);
        }).await;
        let recent = server.mock_async(|when, then| {
            when.path(format!("/profiles/{ROOT_ID}/stats/2/"));
            then.status(404);
        }).await;

        steam_public_sync(&d, &public, SteamSyncScope::RecentSince(150), |_| {})
            .await
            .unwrap();
        old.assert_calls_async(0).await;
        recent.assert_async().await;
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
        steam_public_sync(&d, &public, SteamSyncScope::Full, |_| {}).await.unwrap();
        steam_public_sync(&d, &public, SteamSyncScope::Full, |_| {}).await.unwrap();
        assert!(deltas(&d.db) <= 3, "deltas = {}", deltas(&d.db));
        let after_two = deltas(&d.db);
        steam_public_sync(&d, &public, SteamSyncScope::Full, |_| {}).await.unwrap();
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
        steam_public_sync(&d, &public, SteamSyncScope::Full, |_| {}).await.unwrap();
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
        let err = steam_public_sync(&d, &public, SteamSyncScope::Full, |_| {}).await.unwrap_err();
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
        steam_library(&d, SteamSyncScope::Full, |_| {}).await.unwrap();
        let b = games::list(&d.db, &Default::default()).unwrap().into_iter().find(|g| g.name == "B").unwrap();
        assert_eq!(ach::for_game(&d.db, b.id).unwrap().len(), 1);
    }
    #[test]
    fn family_collection_is_account_scoped_and_preserves_playtime() {
        let dir = tempfile::tempdir().unwrap();
        let config = dir.path().join("userdata/1/config");
        std::fs::create_dir_all(config.join("cloudstorage")).unwrap();
        let value = serde_json::json!({"name":"Orbit Família","added":[12,12,13],"removed":[13]}).to_string();
        let entries = serde_json::json!([["user-collections.a", {"value":value}]]);
        std::fs::write(config.join("cloudstorage/cloud-storage-namespace-1.json"), entries.to_string()).unwrap();
        std::fs::write(config.join("localconfig.vdf"),
            r#""UserLocalConfigStore" { "Software" { "Valve" { "Steam" { "apps" { "12" { "Playtime" "81" } } } } } }"#).unwrap();
        let user = "76561197960265729";
        let d = SyncDeps { db: Arc::new(Db::open_in_memory().unwrap()), steam: None,
            steam_id: Some(user.into()), paths: StorePaths::default() };
        assert!(steam_local::family_apps(dir.path(), "76561197960265730").is_empty());
        for _ in 0..2 { import_family_collection(&d, dir.path(), user).unwrap(); }
        let list = games::list(&d.db, &Default::default()).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(games::minutes(&d.db, list[0].id).unwrap(), 81);
        assert_eq!(games::sources_of(&d.db, list[0].id).unwrap()[0].steam_origin, "family");
    }

    #[tokio::test]
    async fn owned_sync_imports_family_games_as_a_separate_origin() {
        let server = httpmock::MockServer::start_async().await;
        server
            .mock_async(|when, then| {
                when.path("/IPlayerService/GetOwnedGames/v1");
                then.status(200).body(
                    r#"{"response":{"games":[{"appid":1,"name":"Conta principal"}]}}"#,
                );
            })
            .await;
        server
            .mock_async(|when, then| {
                when.path("/IFamilyGroupsService/GetSharedLibraryApps/v1");
                then.status(200).body(
                    r#"{"response":{"apps":[{"appid":2,"name":"Família"}]}}"#,
                );
            })
            .await;
        server
            .mock_async(|when, then| {
                when.path("/ISteamUserStats/GetSchemaForGame/v2");
                then.status(200).body(r#"{"game":{"availableGameStats":{}}}"#);
            })
            .await;
        server
            .mock_async(|when, then| {
                when.path("/api/appdetails");
                then.status(200).body(
                    r#"{"1":{"success":true,"data":{"type":"game"}},"2":{"success":true,"data":{"type":"game"}}}"#,
                );
            })
            .await;
        let dir = tempfile::tempdir().unwrap();
        let account = "1";
        let config = dir
            .path()
            .join("userdata")
            .join(account)
            .join("config");
        std::fs::create_dir_all(&config).unwrap();
        std::fs::write(
            config.join("localconfig.vdf"),
            r#" "UserLocalConfigStore" { "FamilyGroup" { "groupid" "123" } } "#,
        )
        .unwrap();
        let d = SyncDeps {
            db: Arc::new(Db::open_in_memory().unwrap()),
            steam: Some(SteamApi::new_with_store(
                &server.base_url(),
                &server.base_url(),
                "key".into(),
            )),
            steam_id: Some("76561197960265729".into()),
            paths: StorePaths {
                steam_dir: Some(dir.path().to_path_buf()),
                ..Default::default()
            },
        };

        settings::set(&d.db, "steamFamilyUnavailable", &true).unwrap();
        steam_library(&d, SteamSyncScope::Full, |_| {}).await.unwrap();

        let list = games::list(&d.db, &Default::default()).unwrap();
        let own = list.iter().find(|g| g.name == "Conta principal").unwrap();
        let family = list.iter().find(|g| g.name == "Família").unwrap();
        let own_source = games::sources_of(&d.db, own.id).unwrap()[0].clone();
        let family_source = games::sources_of(&d.db, family.id).unwrap()[0].clone();
        assert_eq!(own_source.steam_origin, "own");
        assert_eq!(family_source.steam_origin, "family");
        assert_eq!(
            games::source_kinds(&family_source),
            vec!["steam_family".to_string()]
        );
    }
    #[test]
    fn removed_non_game_source_deletes_orphan_game() {
        let db = Db::open_in_memory().unwrap();
        let mut source = NewSource::new("steam", "1905180", "OBS Studio");
        source.steam_origin = "own".into();
        games::upsert_source(&db, &source).unwrap();

        remove_steam_appids(&db, &HashSet::from([1905180])).unwrap();

        assert_eq!(
            games::list(&db, &Default::default()).unwrap().len(),
            0
        );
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
        steam_public_sync(&d, &public, SteamSyncScope::Full, |_| {}).await.unwrap();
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
        steam_public_sync(&d, &public, SteamSyncScope::Full, |_| {}).await.unwrap_err();
        assert_eq!(stored_playtime(&d.db, b), 627);
        playtime(&d.db, b, 630).unwrap();
        steam_public_sync(&d, &public, SteamSyncScope::Full, |_| {}).await.unwrap_err();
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
            (403,"Forbidden","chave da Steam recusada")
        ] {
            let server=httpmock::MockServer::start_async().await;
            server.mock_async(|w,t|{w.path("/IPlayerService/GetOwnedGames/v1");
                t.status(200).body(r#"{"response":{"games":[{"appid":1,"name":"A","playtime_forever":10},{"appid":2,"name":"B","playtime_forever":20}]}}"#);
            }).await;
            server.mock_async(|w,t|{w.path("/ISteamUserStats/GetSchemaForGame/v2").query_param("appid","1");t.status(status).body(body);}).await;
            let later=server.mock_async(|w,t|{w.query_param("appid","2");t.status(200).body("{}");}).await;
            let d=SyncDeps{db:Arc::new(Db::open_in_memory().unwrap()),steam:Some(SteamApi::new(&server.base_url(),"test".into())),steam_id:Some("1".into()),paths:StorePaths::default()};
            let error=steam_library(&d, SteamSyncScope::Full, |_|{}).await.unwrap_err();
            assert!(error.to_string().contains(message),"{error}");
            later.assert_calls_async(0).await;
        }
    }
    /// Dois jogos com conquistas; `private` lista os appids que a Steam recusa.
    async fn owned_with_private(private: &[&str], scope: SteamSyncScope) -> (AppResult<()>, i64) {
        let server = httpmock::MockServer::start_async().await;
        server.mock_async(|w, t| {
            w.path("/IPlayerService/GetOwnedGames/v1");
            t.status(200).body(r#"{"response":{"games":[{"appid":1,"name":"A","playtime_forever":10,"rtime_last_played":500},{"appid":2,"name":"B","playtime_forever":20}]}}"#);
        }).await;
        server.mock_async(|w, t| {
            w.path("/ISteamUserStats/GetSchemaForGame/v2");
            t.status(200).body(r#"{"game":{"availableGameStats":{"achievements":[{"name":"ACH","displayName":"Conquista"}]}}}"#);
        }).await;
        server.mock_async(|w, t| {
            w.path("/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2");
            t.status(200).body("{}");
        }).await;
        for app in ["1", "2"] {
            let refused = private.contains(&app);
            server.mock_async(|w, t| {
                w.path("/ISteamUserStats/GetPlayerAchievements/v1").query_param("appid", app);
                if refused {
                    t.status(403).body(r#"{"playerstats":{"error":"Profile is not public","success":false}}"#);
                } else {
                    t.status(200).body(r#"{"playerstats":{"success":true,"achievements":[{"apiname":"ACH","achieved":1,"unlocktime":100}]}}"#);
                }
            }).await;
        }
        let d = SyncDeps {
            db: Arc::new(Db::open_in_memory().unwrap()),
            steam: Some(SteamApi::new(&server.base_url(), "test".into())),
            steam_id: Some("1".into()),
            paths: StorePaths::default(),
        };
        let result = steam_library(&d, scope, |_| {}).await;
        let unlocks = d.db.conn().query_row("SELECT count(*) FROM unlocks", [], |r| r.get(0)).unwrap();
        (result, unlocks)
    }
    #[tokio::test]
    async fn one_private_game_does_not_stop_the_library() {
        let (result, unlocks) = owned_with_private(&["1"], SteamSyncScope::Full).await;
        result.unwrap();
        assert_eq!(unlocks, 1);
    }
    #[tokio::test]
    async fn library_with_only_private_games_reports_private_profile() {
        let (result, unlocks) = owned_with_private(&["1", "2"], SteamSyncScope::Full).await;
        assert!(result.unwrap_err().to_string().contains("privados"));
        assert_eq!(unlocks, 0);
    }
    #[tokio::test]
    async fn recent_private_game_does_not_blame_the_account() {
        let (result, unlocks) = owned_with_private(&["1"], SteamSyncScope::RecentSince(400)).await;
        result.unwrap();
        assert_eq!(unlocks, 0);
    }
}
