use crate::{
    artwork,
    db::{
        achievements::{self, AchRow},
        folders, games, profile, sessions, settings, Db,
    },
    emu, merge,
    secrets::{self, SecretKey},
    sources::{
        epic, folders as scan, gog,
        steam_api::{SteamApi, SteamPublic},
        steam_local,
    },
    stats,
    sync::{self, SteamSyncScope, StorePaths, SyncDeps},
    toast, tracker,
    watcher::AchievementWatcher,
    AppError, AppResult,
};
use chrono::{Datelike, Duration, Local, NaiveDate};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    path::Path,
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
pub struct Runtime {
    pub db: Arc<Db>,
    pub watcher: Mutex<Option<AchievementWatcher>>,
    /// Pares (jogo, origem) para distinguir instalações diferentes do mesmo jogo.
    pub playing: Mutex<Vec<(i64, i64)>>,
    pub discord: Arc<crate::discord::DiscordRpc>,
    pub syncing: tokio::sync::Mutex<()>,
}
type App<'a> = State<'a, Runtime>;
fn err(e: impl std::fmt::Display) -> AppError {
    AppError::Parse(e.to_string())
}
fn default_discord_rpc_mode() -> String {
    "auto".into()
}
pub(crate) const DEFAULT_DISCORD_APP_ID: &str = "1584014895001632900";
fn default_discord_app_id() -> Option<String> {
    Some(DEFAULT_DISCORD_APP_ID.into())
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Settings {
    pub theme: String,
    pub accent: String,
    pub start_screen: String,
    pub notify_card: bool,
    pub notify_windows: bool,
    pub notify_sound: bool,
    pub notify_position: String,
    pub autostart: bool,
    pub steam_id: Option<String>,
    #[serde(default)]
    pub steam_locked: bool,
    /// Desligado até a pessoa escolher: mostra a outros o que ela joga.
    #[serde(default)]
    pub discord_rpc: bool,
    #[serde(default = "default_discord_rpc_mode")]
    pub discord_rpc_mode: String,
    #[serde(default = "default_discord_app_id")]
    pub discord_app_id: Option<String>,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            theme: "dark".into(),
            accent: "#7b5cd6".into(),
            start_screen: "home".into(),
            notify_card: true,
            notify_windows: true,
            notify_sound: true,
            notify_position: "bottom-right".into(),
            autostart: true,
            steam_id: None,
            steam_locked: false,
            discord_rpc: false,
            discord_rpc_mode: "auto".into(),
            discord_app_id: default_discord_app_id(),
        }
    }
}
pub fn prefs(db: &Db) -> AppResult<Settings> {
    Ok(settings::get(db, "settings")?.unwrap_or_default())
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AchievementView {
    #[serde(skip)]
    pub count: usize,
    pub id: i64,
    pub game_id: i64,
    pub game_name: String,
    pub api_name: String,
    pub name: String,
    pub description: String,
    pub icon: Option<String>,
    pub icon_gray: Option<String>,
    pub global_pct: Option<f64>,
    pub unlocked_at: Option<i64>,
    pub origin: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub game_unlocked: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub game_total: Option<i64>,
}
pub fn view(db: &Db, a: AchRow) -> AppResult<AchievementView> {
    let (total, unlocked): (i64, i64) = db.conn().query_row(
        "SELECT count(a.id), count(u.achievement_id) FROM achievements a LEFT JOIN unlocks u ON a.id=u.achievement_id WHERE a.game_id=?1",
        [a.game_id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    Ok(AchievementView {
        count: 1,
        id: a.id,
        game_id: a.game_id,
        game_name: games::get(db, a.game_id)?.name,
        api_name: a.api_name,
        name: a.name,
        description: a.description,
        icon: a.icon,
        icon_gray: a.icon_gray,
        global_pct: if a.origin.as_deref() == Some("emu") {
            None
        } else {
            a.global_pct
        },
        unlocked_at: a.unlocked_at,
        origin: a.origin,
        game_unlocked: (total > 0).then_some(unlocked),
        game_total: (total > 0).then_some(total),
    })
}
fn views(db: &Db, items: Vec<AchRow>) -> AppResult<Vec<AchievementView>> {
    items.into_iter().map(|a| view(db, a)).collect()
}
#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Filter {
    source: Option<String>,
    steam_origin: Option<String>,
    installed_only: bool,
    include_hidden: bool,
    sort: String,
}
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GameCard {
    #[serde(skip)]
    steam_history: bool,
    id: i64,
    name: String,
    steam_appid: Option<i64>,
    cover: Option<String>,
    sources: Vec<String>,
    installed: bool,
    hidden: bool,
    minutes: i64,
    unlocked: i64,
    total: i64,
    complete: bool,
    finished: bool,
    folder: Option<String>,
    last_played: Option<i64>,
    shared_by: Vec<crate::db::family::FamilyOwner>,
}
fn card(db: &Db, g: &games::GameRow) -> AppResult<GameCard> {
    let shared_by = crate::db::family::for_game(db, g.id)?;
    card_with_owners(db, g, shared_by)
}
fn card_with_owners(
    db: &Db,
    g: &games::GameRow,
    shared_by: Vec<crate::db::family::FamilyOwner>,
) -> AppResult<GameCard> {
    let sources = games::sources_of(db, g.id)?;
    let installed = sources.iter().any(|s| s.installed && s.kind != "emu");
    let mut source_kinds = sources
        .iter()
        .flat_map(games::source_kinds)
        .collect::<Vec<_>>();
    source_kinds.sort();
    source_kinds.dedup();
    let (total, unlocked, mut last_played): (i64, i64, Option<i64>) = db.conn().query_row(
        "SELECT count(a.id), count(u.achievement_id),
          (SELECT max(ended_at) FROM sessions WHERE game_id=?1)
         FROM achievements a LEFT JOIN unlocks u ON a.id=u.achievement_id WHERE a.game_id=?1",
        [g.id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    if let Some(steam) = sources.iter().find(|s| s.kind == "steam") {
        let key = format!("steamLastPlayed:{}", steam.store_id);
        last_played = last_played.max(settings::get(db, &key)?);
    }
    Ok(GameCard {
        steam_history: sources.iter().any(|s| s.kind == "steam" && s.steam_origin == "history"),
        id: g.id,
        name: g.name.clone(),
        steam_appid: g.steam_appid,
        cover: g
            .cover
            .clone()
            .or_else(|| g.steam_appid.map(|id| artwork::steam_art(id as u32).cover)),
        sources: source_kinds,
        installed,
        hidden: g.hidden,
        minutes: games::minutes(db, g.id)?,
        total,
        unlocked,
        complete: total > 0 && unlocked == total,
        finished: g.finished,
        folder: sources.iter().find_map(|s| s.install_dir.clone()),
        last_played,
        shared_by,
    })
}
const NON_GAME_STEAM_APPIDS: &[i64] = &[
    431960,  // Wallpaper Engine
    1905180, // OBS Studio
];

fn is_non_game(g: &games::GameRow) -> bool {
    g.steam_appid
        .is_some_and(|id| NON_GAME_STEAM_APPIDS.contains(&id))
        || matches!(
            g.norm_name.as_str(),
            "wallpaper engine" | "obs studio"
        )
}

fn cards(db: &Db, f: Filter) -> AppResult<Vec<GameCard>> {
    let mut list = vec![];
    let mut owners_by_game = crate::db::family::all_by_game(db)?;
    for g in games::list(
        db,
        &games::GameFilter {
            include_hidden: f.include_hidden,
            ..Default::default()
        },
    )? {
        if is_non_game(&g) {
            continue;
        }
        let shared_by = owners_by_game.remove(&g.id).unwrap_or_default();
        let c = card_with_owners(db, &g, shared_by)?;
        if (!f.installed_only || c.installed)
            && f.source.as_ref().is_none_or(|s| {
                (s == "steam"
                    && c.sources.iter().any(|kind| {
                        kind == "steam" || kind == "steam_family"
                    }))
                    || c.sources.contains(s)
                    || (s == "folder" && c.sources.iter().any(|kind| kind == "manual"))
            })
            && f.steam_origin.as_ref().is_none_or(|origin| {
                c.sources.iter().any(|kind| {
                    (origin == "own" && kind == "steam" && !c.steam_history)
                        || (origin == "history" && c.steam_history)
                        || (origin == "family" && kind == "steam_family")
                })
            })
        {
            list.push(c);
        }
    }
    use std::cmp::Reverse;
    match f.sort.as_str() {
        "name" => list.sort_by_cached_key(|g| g.name.to_lowercase()),
        "hours" => list.sort_by_key(|g| Reverse(g.minutes)),
        "completion" => list.sort_by_key(|g| Reverse(g.unlocked * 10000 / g.total.max(1))),
        _ => list.sort_by_key(|g| Reverse((g.last_played, g.minutes))),
    }
    Ok(list)
}
fn detail(db: &Db, id: i64) -> AppResult<Value> {
    let g = games::get(db, id)?;
    let c = card(db, &g)?;
    let list = games::sources_of(db, id)?;
    let art = g.steam_appid.map(|id| artwork::steam_art(id as u32));
    let first: Option<i64> = db.conn().query_row(
        "SELECT min(started_at) FROM sessions WHERE game_id=?",
        [id],
        |r| r.get(0),
    )?;
    let last_session: Option<(i64, i64)> = db
        .conn()
        .query_row(
            "SELECT started_at, ended_at FROM sessions WHERE game_id=? ORDER BY ended_at DESC LIMIT 1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .ok();
    let last_session_json = if let Some((started_at, ended_at)) = last_session {
        let minutes = ((ended_at - started_at).max(0) + 59) / 60;
        let unlocks: i64 = db.conn().query_row(
            "SELECT count(*) FROM unlocks u
             JOIN achievements a ON a.id = u.achievement_id
             WHERE a.game_id = ?1 AND u.unlocked_at BETWEEN ?2 AND ?3",
            rusqlite::params![id, started_at, ended_at],
            |r| r.get(0),
        )?;
        json!({
            "startedAt": started_at,
            "endedAt": ended_at,
            "minutes": minutes,
            "unlocks": unlocks,
        })
    } else {
        Value::Null
    };
    let achievements = views(db, achievements::for_game(db, id)?)?;
    let rarest = achievements
        .iter()
        .filter(|a| a.unlocked_at.is_some() && a.global_pct.is_some())
        .min_by(|a, b| {
            a.global_pct
                .partial_cmp(&b.global_pct)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
    let mut v = json!(c);
    let fields = json!({
        "hero": g.hero.or_else(|| art.as_ref().map(|a| a.hero.clone())),
        "logo": g.logo.or_else(|| art.map(|a| a.logo)),
        "finished": g.finished, "rating": g.rating, "favoriteRank": g.favorite_rank,
        "hidden": g.hidden, "firstPlayed": first, "lastSession": last_session_json,
        "folder": list.iter().find_map(|s| s.install_dir.as_ref()),
        "rarest": rarest, "achievements": achievements,
        "sourceList": list.iter().flat_map(|s| {
            games::source_kinds(s).into_iter().map(|kind| json!({
                "id": s.id, "kind": kind, "storeId": s.store_id,
                "installDir": s.install_dir, "exePath": s.exe_path
            }))
        }).collect::<Vec<_>>(),
        "epicNotice": c.sources.iter().any(|s| s == "epic") && achievements.is_empty()
    });
    v.as_object_mut()
        .unwrap()
        .extend(fields.as_object().unwrap().clone());
    Ok(v)
}
fn home_data(db: &Db) -> AppResult<Value> {
    let today = Local::now().date_naive();
    let mut list = cards(db, Filter::default())?;
    let hero = list.first().map(|g| detail(db, g.id)).transpose()?;
    let completed: Vec<GameCard> = list.iter().filter(|g| g.complete).cloned().collect();
    list.retain(|g| g.minutes > 0 || g.last_played.is_some());
    list.truncate(12);
    let p = profile::get(db)?;
    let t = stats::totals(db)?;
    Ok(json!({
        "hero": hero, "continueList": list, "completed": completed,
        "card": {
            "name": p.name, "avatar": p.avatar,
            "yearMinutes": stats::year_minutes(db, today.year())?,
            "achievements": t.achievements, "complete": t.complete,
            "activity": stats::activity(db, today - Duration::days(139), today)?
        },
        "recent": views(db, achievements::recent(db, 10, None)?)?
    }))
}
#[tauri::command(async)]
pub fn home(state: App) -> AppResult<Value> {
    home_data(&state.db)
}
#[tauri::command(async)]
pub fn list_games(state: App, filter: Filter) -> AppResult<Vec<GameCard>> {
    cards(&state.db, filter)
}
#[tauri::command(async)]
pub fn get_game(state: App, id: i64) -> AppResult<Value> {
    detail(&state.db, id)
}
fn field<T: serde::de::DeserializeOwned>(patch: &Value, key: &str) -> AppResult<Option<T>> {
    patch
        .get(key)
        .map(|v| serde_json::from_value(v.clone()).map_err(err))
        .transpose()
}
#[tauri::command(async)]
pub fn update_game(state: App, id: i64, patch: Value) -> AppResult<()> {
    update_game_inner(&state.db, id, patch)
}
fn update_game_inner(db: &Db, id: i64, patch: Value) -> AppResult<()> {
    let fav: Option<Option<i64>> = field(&patch, "favoriteRank")?;
    let exe: Option<String> = field(&patch, "exePath")?;
    if let Some(exe_path) = &exe {
        let p = Path::new(exe_path);
        if !p.is_absolute()
            || !p
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
        {
            return Err(err("Selecione um executável válido"));
        }
    }
    let source_id: Option<i64> = field(&patch, "sourceId")?;
    let gp = games::GamePatch {
        name: field(&patch, "name")?,
        steam_appid: field(&patch, "steamAppid")?,
        cover: field(&patch, "cover")?,
        hero: field(&patch, "hero")?,
        logo: field(&patch, "logo")?,
        hidden: field(&patch, "hidden")?,
        finished: field(&patch, "finished")?,
        rating: field(&patch, "rating")?,
        favorite_rank: fav,
    };
    // Quem tinha a posição só a perde se a atualização der certo.
    let mut displaced = None;
    if let Some(Some(rank)) = fav {
        displaced = db
            .conn()
            .query_row(
                "SELECT id FROM games WHERE favorite_rank = ?1 AND id != ?2",
                rusqlite::params![rank, id],
                |r| r.get::<_, i64>(0),
            )
            .ok()
            .map(|other| (other, rank));
        if let Some((other, _)) = displaced {
            db.conn().execute(
                "UPDATE games SET favorite_rank = NULL WHERE id = ?1",
                rusqlite::params![other],
            )?;
        }
    }
    let updated = games::update(db, id, &gp);
    if let Err(e) = updated {
        if let Some((other, rank)) = displaced {
            let _ = db.conn().execute(
                "UPDATE games SET favorite_rank = ?2 WHERE id = ?1",
                rusqlite::params![other, rank],
            );
        }
        return Err(e);
    }
    if let Some(exe_path) = exe {
        let p = Path::new(&exe_path);
        let dir = p
            .parent()
            .map(|d| d.display().to_string())
            .filter(|d| !d.is_empty());
        let sources = games::sources_of(db, id)?;
        let target = source_id
            .and_then(|sid| sources.iter().find(|s| s.id == sid))
            .or_else(|| {
                sources
                    .iter()
                    .find(|s| matches!(s.kind.as_str(), "manual" | "folder" | "gog"))
            })
            .or_else(|| sources.iter().find(|s| s.kind != "emu"));
        if let Some(src) = target {
            db.conn().execute(
                "UPDATE sources SET exe_path = ?1, install_dir = COALESCE(?2, install_dir), installed = 1, exe_user = 1 WHERE id = ?3",
                rusqlite::params![exe_path, dir, src.id],
            )?;
        } else {
            let g = games::get(db, id)?;
            let mut src = games::NewSource::new("manual", &exe_path.to_lowercase(), &g.name);
            src.game_id = Some(id);
            src.exe_path = Some(exe_path);
            src.install_dir = dir;
            let sid = games::upsert_source(db, &src)?;
            db.conn()
                .execute("UPDATE sources SET exe_user = 1 WHERE id = ?1", [sid])?;
        }
    }
    Ok(())
}
#[tauri::command(async)]
pub fn split_source(state: App, source_id: i64) -> AppResult<i64> {
    merge::split(&state.db, source_id)
}
#[tauri::command(async)]
pub fn launch_game(state: App, id: i64) -> AppResult<()> {
    tracker::launch(&state.db, id)
}
#[tauri::command(async)]
pub fn detect_pc_specs() -> AppResult<Vec<Value>> {
    use sysinfo::{Disks, System};
    let mut items: Vec<Value> = Vec::new();

    let mut sys = System::new_all().map_err(err)?;
    sys.refresh_cpu_all();
    sys.refresh_memory();

    if let Some(cpu) = sys.cpus().first() {
        let brand = cpu.brand().trim();
        if !brand.is_empty() {
            items.push(json!({
                "icon": "cpu",
                "name": brand,
                "kind": "Processador",
            }));
        }
    }

    #[cfg(target_os = "windows")]
    {
        if let Ok(out) = std::process::Command::new("powershell")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty Name",
            ])
            .output()
        {
            if out.status.success() {
                let text = String::from_utf8_lossy(&out.stdout);
                let gpus: Vec<&str> = text
                    .lines()
                    .map(str::trim)
                    .filter(|l| !l.is_empty())
                    .collect();
                let picked = gpus
                    .iter()
                    .copied()
                    .find(|n| !n.to_lowercase().contains("basic") && !n.to_lowercase().contains("parsec"))
                    .or_else(|| gpus.first().copied());
                if let Some(gpu) = picked {
                    items.push(json!({
                        "icon": "graphics-card",
                        "name": gpu,
                        "kind": "Placa de vídeo",
                    }));
                }
            }
        }
    }

    let total_gb = (sys.total_memory() as f64 / (1024.0 * 1024.0 * 1024.0)).round() as u64;
    if total_gb > 0 {
        items.push(json!({
            "icon": "memory",
            "name": format!("{total_gb} GB RAM"),
            "kind": "Memória",
        }));
    }

    let disks = Disks::new_with_refreshed_list().map_err(err)?;
    let total_disk_bytes: u64 = disks.iter().map(|d| d.total_space()).sum();
    if total_disk_bytes > 0 {
        let gb = total_disk_bytes as f64 / (1024.0 * 1024.0 * 1024.0);
        let label = if gb >= 1000.0 {
            format!("{:.1} TB", gb / 1024.0)
        } else {
            format!("{:.0} GB", gb)
        };
        items.push(json!({
            "icon": "hard-drives",
            "name": format!("{label} total"),
            "kind": "Armazenamento",
        }));
    }

    Ok(items)
}

#[tauri::command(async)]
pub fn open_game_folder(state: App, id: i64) -> AppResult<()> {
    let sources = games::sources_of(&state.db, id)?;
    let Some(folder) = sources.into_iter().find_map(|s| s.install_dir) else {
        return Err(err("Pasta do jogo não definida"));
    };
    let path = Path::new(&folder);
    if !path.exists() {
        return Err(err("Pasta do jogo não encontrada no disco"));
    }
    #[cfg(target_os = "windows")]
    std::process::Command::new("explorer")
        .arg(path)
        .spawn()
        .map_err(err)?;
    #[cfg(not(target_os = "windows"))]
    let _ = path;
    Ok(())
}
#[tauri::command(async)]
pub fn open_log_folder() -> AppResult<()> {
    let dir = crate::logfile::dir().ok_or_else(|| err("Pasta de registros não encontrada"))?;
    std::fs::create_dir_all(&dir)?;
    #[cfg(target_os = "windows")]
    std::process::Command::new("explorer")
        .arg(&dir)
        .spawn()
        .map_err(err)?;
    Ok(())
}
#[tauri::command]
pub async fn set_log_webhook(state: App<'_>, url: String) -> AppResult<()> {
    crate::logship::connect(&state.db, &url).await
}
#[tauri::command(async)]
pub fn log_webhook_status() -> AppResult<crate::logship::Status> {
    crate::logship::status()
}
#[tauri::command(async)]
pub fn log_frontend_error(message: String) {
    log_error!("Interface: {message}");
}
#[tauri::command(async)]
pub fn install_game(state: App, id: i64) -> AppResult<()> {
    tracker::install(&state.db, id)
}
#[tauri::command(async)]
pub fn recent_unlocks(
    state: App,
    limit: i64,
    origin: Option<String>,
) -> AppResult<Vec<AchievementView>> {
    views(
        &state.db,
        achievements::recent(&state.db, limit, origin.as_deref())?,
    )
}
#[tauri::command(async)]
pub fn unlock_timeline(state: App, origin: Option<String>) -> AppResult<Vec<AchievementView>> {
    recent_unlocks(state, -1, origin)
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionView {
    pub id: i64,
    pub game_id: i64,
    pub game_name: String,
    pub started_at: i64,
    pub ended_at: i64,
    pub minutes: i64,
}
fn recent_sessions_inner(db: &Db, limit: usize) -> AppResult<Vec<SessionView>> {
    sessions::recent(db, limit)?
        .into_iter()
        .map(|s| {
            Ok(SessionView {
                id: s.id,
                game_id: s.game_id,
                game_name: games::get(db, s.game_id)?.name,
                started_at: s.started_at,
                ended_at: s.ended_at,
                minutes: ((s.ended_at - s.started_at) / 60).max(1),
            })
        })
        .collect()
}
#[tauri::command(async)]
pub fn recent_sessions(state: App, limit: Option<usize>) -> AppResult<Vec<SessionView>> {
    recent_sessions_inner(&state.db, limit.unwrap_or(100))
}
async fn seed_profile_from_summary(
    db: &Db,
    summary: crate::sources::steam_api::PlayerSummary,
) -> AppResult<()> {
    let p = profile::get(db)?;
    if (p.name.trim().is_empty() || p.name == "Jogador")
        && !settings::get::<bool>(db, "profileEdited")?.unwrap_or(false)
    {
        profile::update(
            db,
            &profile::ProfilePatch {
                name: Some(summary.name),
                avatar: p
                    .avatar
                    .is_none()
                    .then_some((!summary.avatar_url.is_empty()).then_some(summary.avatar_url))
                    .flatten()
                    .map(Some),
                ..Default::default()
            },
        )?;
    }
    Ok(())
}
async fn seed_profile(db: &Db, api: &SteamApi, id: &str) -> AppResult<()> {
    let p = profile::get(db)?;
    if (p.name.trim().is_empty() || p.name == "Jogador")
        && !settings::get::<bool>(db, "profileEdited")?.unwrap_or(false)
    {
        let summary = api.player_summary(id).await?;
        seed_profile_from_summary(db, summary).await?;
    }
    Ok(())
}
async fn seed_profile_public(db: &Db, public: &SteamPublic, id: &str) -> AppResult<()> {
    let p = profile::get(db)?;
    if (p.name.trim().is_empty() || p.name == "Jogador")
        && !settings::get::<bool>(db, "profileEdited")?.unwrap_or(false)
    {
        let summary = public.profile_summary(id).await?;
        seed_profile_from_summary(db, summary).await?;
    }
    Ok(())
}
#[tauri::command(async)]
pub fn get_profile(state: App) -> AppResult<Value> {
    let db = &state.db;
    let today = Local::now().date_naive();
    let p = profile::get(db)?;
    let list = cards(db, Filter::default())?;
    let mut fav = vec![];
    let mut recent = vec![];
    let steam_id = prefs(db)?.steam_id.filter(|id| !id.trim().is_empty());
    let accounts = if steam_id.is_some() { vec!["steam"] } else { vec![] };
    let steam_name = steam_id.as_deref().and_then(local_steam_name);
    for c in &list {
        let g = games::get(db, c.id)?;
        if let Some(rank) = g.favorite_rank {
            fav.push((rank, c));
        }
        if recent.len() < 6 && (c.minutes > 0 || c.last_played.is_some()) {
            let mut item = json!(c);
            item["rating"] = json!(g.rating);
            recent.push(item);
        }
    }
    fav.sort_by_key(|f| f.0);
    let active = state.playing.lock().unwrap().clone();
    let h = stats::highlights(db)?;
    let (played,finished):(i64,i64)=db.conn().query_row("SELECT count(*),coalesce(sum(finished),0) FROM games WHERE hidden=0 AND id IN (SELECT game_id FROM sessions WHERE strftime('%Y',ended_at,'unixepoch','localtime')=?1 UNION SELECT game_id FROM steam_deltas WHERE substr(day,1,4)=?1)",[today.year().to_string()],|r|Ok((r.get(0)?,r.get(1)?)))?;
    Ok(json!({
        "name": p.name, "avatar": p.avatar, "banner": p.banner, "bio": p.bio,
        "accounts": accounts, "accountNames": {"steam": steam_name}, "counts": stats::totals(db)?,
        "favorites": fav.into_iter().map(|f| f.1).collect::<Vec<_>>(),
        "recent": recent, "trophies": views(db, stats::rarest_unlocked(db, 6)?)?,
        "playingNow": list.iter().find(|g| active.iter().any(|(id, _)| *id == g.id)),
        "year": {
            "games": played, "finished": finished,
            "minutes": stats::year_minutes(db, today.year())?
        },
        "highlights": {
            "topSource": h.top_source, "avgMinutesPerGame": h.avg_minutes_per_game,
            "completePct": h.complete_pct, "completeCount": h.complete_count,
            "rarest": h.rarest.map(|a| view(db, a)).transpose()?
        },
        "setup": p.setup, "activity90": stats::activity(db, today - Duration::days(89), today)?
    }))
}
#[tauri::command(async)]
pub fn update_profile(state: App, patch: Value) -> AppResult<()> {
    let db = &state.db;
    profile::update(
        db,
        &profile::ProfilePatch {
            name: field(&patch, "name")?,
            avatar: field(&patch, "avatar")?,
            banner: field(&patch, "banner")?,
            bio: field(&patch, "bio")?,
        },
    )?;
    if patch.get("name").is_some() {
        settings::set(db, "profileEdited", &true)?;
    }
    Ok(())
}
#[tauri::command(async)]
pub fn set_setup(state: App, items: Vec<profile::SetupItem>) -> AppResult<()> {
    profile::set_setup(&state.db, &items)
}
#[tauri::command(async)]
pub fn get_stats(state: App) -> AppResult<Value> {
    let db = &state.db;
    let year = Local::now().year();
    let mut v = json!(stats::totals(db)?);
    v["avgCompletion"] = json!(stats::avg_completion(db)?);
    v["activityYear"] = json!(stats::activity(
        db,
        NaiveDate::from_ymd_opt(year, 1, 1).unwrap(),
        NaiveDate::from_ymd_opt(year, 12, 31).unwrap()
    )?);
    let mut played = vec![];
    for (id, minutes) in stats::most_played(db, 10)? {
        played.push(json!({"game":card(db,&games::get(db,id)?)?,"minutes":minutes}));
    }
    v["mostPlayed"] = json!(played);
    v["rarest"] = json!(views(db, stats::rarest_unlocked(db, 10)?)?);
    v["bySource"] = json!(stats::unlocks_by_origin(db)?
        .into_iter()
        .map(|(origin, count)| json!({"origin":origin,"count":count}))
        .collect::<Vec<_>>());
    Ok(v)
}
#[tauri::command(async)]
pub fn get_settings(state: App) -> AppResult<Settings> {
    prefs(&state.db)
}
#[tauri::command(async)]
pub fn set_discord_screen(state: App, path: String) -> AppResult<()> {
    state.discord.set_screen(&path);
    Ok(())
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AvatarFile {
    pub bytes: Vec<u8>,
    pub content_type: String,
    pub ext: String,
    pub source: String,
}
#[tauri::command(async)]
pub fn read_avatar_file(app: AppHandle, state: App) -> AppResult<Option<AvatarFile>> {
    let Some(raw) = profile::get(&state.db)?.avatar else {
        return Ok(None);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.starts_with("https://")
        || trimmed.starts_with("http://")
    {
        return Ok(None);
    }
    let allowed_dir = app
        .path()
        .app_data_dir()
        .map_err(err)?
        .join("images")
        .canonicalize()
        .map_err(err)?;
    let path = std::path::PathBuf::from(trimmed)
        .canonicalize()
        .map_err(err)?;
    if !path.starts_with(&allowed_dir) {
        return Err(err("Caminho de avatar inválido"));
    }
    let ext = path
        .extension()
        .and_then(|v| v.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let content_type = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        _ => return Err(err("Formato de avatar não suportado")),
    };
    let meta = std::fs::metadata(&path)?;
    if meta.len() > 2 * 1024 * 1024 {
        return Err(err("A foto de perfil passa de 2 MB para enviar ao Discord"));
    }
    let bytes = std::fs::read(&path)?;
    Ok(Some(AvatarFile {
        bytes,
        content_type: content_type.into(),
        ext: if ext == "jpeg" { "jpg".into() } else { ext },
        source: trimmed.to_string(),
    }))
}
#[tauri::command(async)]
pub fn set_discord_avatar_url(state: App, url: Option<String>) -> AppResult<()> {
    match url.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(u) if u.starts_with("https://") || u.starts_with("http://") => {
            settings::set(&state.db, "discordAvatarUrl", &u.to_string())?;
        }
        Some(_) => return Err(err("URL do avatar inválida")),
        None => {
            state
                .db
                .conn()
                .execute("DELETE FROM settings WHERE key = 'discordAvatarUrl'", [])?;
        }
    }
    state.discord.notify();
    Ok(())
}
pub fn autostart(app: &AppHandle, enabled: bool) -> AppResult<()> {
    use tauri_plugin_autostart::ManagerExt;
    let manager = app.autolaunch();
    if enabled != manager.is_enabled().map_err(err)? {
        if enabled {
            manager.enable()
        } else {
            manager.disable()
        }
        .map_err(err)?;
    }
    Ok(())
}
fn merge_settings_patch(old: &Settings, patch: &Value) -> AppResult<Settings> {
    let mut v = json!(old);
    v.as_object_mut().unwrap().extend(
        patch
            .as_object()
            .ok_or_else(|| err("Configuração inválida"))?
            .clone(),
    );
    let mut s: Settings = serde_json::from_value(v).map_err(err)?;
    if !matches!(s.theme.as_str(), "dark" | "light" | "system")
        || !matches!(
            s.notify_position.as_str(),
            "top-right" | "bottom-left" | "bottom-right"
        )
        || !matches!(s.start_screen.as_str(), "home" | "library")
        || !matches!(s.discord_rpc_mode.as_str(), "auto" | "non_steam" | "all")
        || s.accent.len() != 7
        || !s.accent.starts_with('#')
        || !s.accent[1..].bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Err(err("Configuração inválida"));
    }
    if let Some(id) = s.discord_app_id.as_deref() {
        let trimmed = id.trim();
        if trimmed.is_empty() {
            s.discord_app_id = None;
        } else if !trimmed.bytes().all(|b| b.is_ascii_digit()) {
            return Err(err("Application ID do Discord deve conter apenas números"));
        } else {
            s.discord_app_id = Some(trimmed.to_string());
        }
    }
    if let Some(id) = s.steam_id.as_deref() {
        let trimmed = id.trim();
        s.steam_id = if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        };
    }
    if old.steam_locked {
        if !s.steam_locked || s.steam_id != old.steam_id {
            return Err(err(
                "A conta principal da Steam já foi vinculada e não pode ser alterada",
            ));
        }
    } else if s.steam_locked && s.steam_id.is_none() {
        return Err(err(
            "Selecione uma conta principal da Steam antes de vincular",
        ));
    }
    Ok(s)
}
#[tauri::command]
pub async fn set_settings(app: AppHandle, state: App<'_>, patch: Value) -> AppResult<()> {
    let old = prefs(&state.db)?;
    let mut s = merge_settings_patch(&old, &patch)?;
    if s.steam_id != old.steam_id {
        if let Some(id) = s.steam_id.as_deref() {
            if !id.bytes().all(|b| b.is_ascii_digit()) {
                let resolved = if let Some(api) = steam()? {
                    api.resolve_steam_id(id).await?
                } else {
                    SteamPublic::default().resolve_steam_id(id).await?
                };
                s.steam_id = Some(resolved);
            }
        }
    }
    if old.autostart != s.autostart {
        autostart(&app, s.autostart)?;
    }
    settings::set(&state.db, "settings", &s)?;
    state.discord.notify();
    Ok(())
}
fn unlink_steam_inner(db: &Db) -> AppResult<()> {
    let mut s = prefs(db)?;
    s.steam_locked = false;
    s.steam_id = None;
    let mut conn = db.conn();
    let tx = conn.transaction()?;
    tx.execute("INSERT OR REPLACE INTO settings(key,value) VALUES('settings',?1),('steamAutoPickDisabled','true')",
        [serde_json::to_string(&s).map_err(err)?])?;
    tx.execute("DELETE FROM settings WHERE key IN ('steamSyncError', 'steamQueuedFullSync')", [])?;
    tx.commit()?;
    Ok(())
}

#[tauri::command]
pub async fn unlink_steam_account(state: App<'_>) -> AppResult<()> {
    let _guard = state.syncing.lock().await;
    unlink_steam_inner(&state.db)
}

fn steam() -> AppResult<Option<SteamApi>> {
    let family_token = secrets::get(SecretKey::SteamFamilyToken)?;
    Ok(secrets::get(SecretKey::SteamApiKey)?
        .map(|key| SteamApi::new("https://api.steampowered.com", key).with_family_token(family_token)))
}
#[tauri::command(async)]
pub async fn steam_family_qr_begin() -> AppResult<crate::sources::steam_auth::QrSession> {
    crate::sources::steam_auth::SteamAuthClient::default()
        .begin_qr()
        .await
}
#[tauri::command(async)]
pub async fn steam_family_qr_poll(client_id: String, request_id: String) -> AppResult<Value> {
    match crate::sources::steam_auth::SteamAuthClient::default()
        .poll_qr(&client_id, &request_id)
        .await?
    {
        crate::sources::steam_auth::QrPollResult::Pending {
            new_client_id,
            new_challenge_url,
            had_remote_interaction,
        } => Ok(json!({
            "status": "pending",
            "newClientId": new_client_id,
            "newChallengeUrl": new_challenge_url,
            "hadRemoteInteraction": had_remote_interaction,
        })),
        crate::sources::steam_auth::QrPollResult::Approved {
            account_name,
            refresh_token,
            access_token,
        } => {
            secrets::set(SecretKey::SteamFamilyRefreshToken, refresh_token.trim())?;
            secrets::set(SecretKey::SteamFamilyToken, access_token.trim())?;
            Ok(json!({
                "status": "approved",
                "accountName": account_name,
            }))
        }
    }
}
#[tauri::command(async)]
pub fn steam_family_disconnect() -> AppResult<()> {
    let _ = secrets::delete(SecretKey::SteamFamilyToken);
    let _ = secrets::delete(SecretKey::SteamFamilyRefreshToken);
    Ok(())
}
#[tauri::command(async)]
pub fn set_secret(key: String, value: String) -> AppResult<()> {
    let key = match key.as_str() {
        "steamApiKey" => SecretKey::SteamApiKey,
        "steamFamilyToken" => SecretKey::SteamFamilyToken,
        "steamGridDbKey" => SecretKey::SteamGridDbKey,
        _ => return Err(err("Credencial inválida")),
    };
    if value.trim().is_empty() {
        secrets::delete(key)
    } else {
        secrets::set(key, value.trim())
    }
}
#[cfg(test)]
fn steam_status(key: bool, user: Option<&str>, count: i64) -> Value {
    steam_status_detail(key, user, count, None, None)
}
fn local_steam_name(id: &str) -> Option<String> {
    let dir = steam_local::find_steam_dir()?;
    steam_local::list_users(&dir).into_iter()
        .find(|user| user.steam_id == id)
        .map(|user| user.persona_name)
        .filter(|name| !name.trim().is_empty())
}
fn steam_status_detail(
    key: bool,
    user: Option<&str>,
    count: i64,
    profile_name: Option<&str>,
    sync_error: Option<&str>,
) -> Value {
    let (state, detail) = if user.is_none() {
        if !key {
            (
                "missing_key",
                "Selecione sua conta principal da Steam".to_string(),
            )
        } else {
            ("not_found", "Informe o perfil da Steam".to_string())
        }
    } else if !key {
        (
            "missing_key",
            "Chave da Steam Web API necessária para jogos não instalados".to_string(),
        )
    } else if let Some(err) = sync_error.filter(|s| !s.trim().is_empty()) {
        ("error", err.to_string())
    } else {
        let label = match profile_name.map(str::trim).filter(|s| !s.is_empty()) {
            Some(name) => format!("Conectado como {name}, {count} jogos"),
            None => format!("Steam conectada, {count} jogos"),
        };
        ("connected", label)
    };
    json!({"kind":"steam","state":state,"detail":detail,"count":count,"hasKey":key})
}
#[tauri::command(async)]
pub fn account_status(state: App) -> AppResult<Vec<Value>> {
    let db = &state.db;
    let count =
        db.conn()
            .query_row("SELECT count(*) FROM sources WHERE kind='steam'", [], |r| {
                r.get(0)
            })?;
    let s = prefs(db)?;
    let local_name = s.steam_id.as_deref().and_then(local_steam_name);
    let p = profile::get(db).ok();
    let display_name = local_name
        .as_deref()
        .or_else(|| p.as_ref().map(|v| v.name.as_str()));
    let sync_error = settings::get::<Option<String>>(db, "steamSyncError")?.flatten();
    let mut steam_entry = steam_status_detail(
        steam()?.is_some(),
        s.steam_id.as_deref(),
        count,
        display_name,
        sync_error.as_deref(),
    );
    let has_family_token = secrets::get(SecretKey::SteamFamilyToken)?.is_some()
        || secrets::get(SecretKey::SteamFamilyRefreshToken)?.is_some();
    if let Some(obj) = steam_entry.as_object_mut() {
        obj.insert("hasFamilyToken".into(), json!(has_family_token));
    }
    let mut list = vec![steam_entry];
    for (kind, path) in [
        ("epic", epic::DEFAULT_MANIFESTS_DIR),
        ("gog", gog::DEFAULT_DB_PATH),
    ] {
        let path = Path::new(path);
        let status = if path.exists() {
            let result = if kind == "epic" {
                epic::installed_games(path).map(|g| g.len())
            } else {
                gog::installed_games(path).map(|g| g.len())
            };
            match result {
                Ok(n) => {
                    json!({"kind":kind,"state":"found","detail":format!("{n} jogos"),"count":n})
                }
                Err(e) => json!({"kind":kind,"state":"error","detail":e.to_string(),"count":null}),
            }
        } else {
            json!({"kind":kind,"state":"not_found","detail":"Não encontrado neste PC","count":null})
        };
        list.push(status);
    }
    let grid = secrets::get(SecretKey::SteamGridDbKey)?.is_some();
    list.push(json!({"kind":"steamgriddb","state":if grid{"connected"}else{"missing_key"},"detail":if grid{"Chave configurada"}else{"Informe a chave do SteamGridDB"},"count":null}));
    Ok(list)
}
pub fn watch_paths(db: &Db) -> AppResult<Vec<std::path::PathBuf>> {
    Ok(folders::list(db, "achievements")?
        .into_iter()
        .filter(|f| f.enabled && Path::new(&f.path).is_dir())
        .map(|f| f.path.into())
        .collect())
}
/// Erro de uma pasta fica no observador (aparece em `list_folders`) e não faz a ação, já salva, falhar.
fn reload(state: &Runtime) -> AppResult<()> {
    if let Some(w) = state
        .watcher
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_mut()
    {
        w.set_folders(watch_paths(&state.db)?);
    }
    Ok(())
}
fn watch_summary(count: usize, error: Option<&str>) -> String {
    error.map_or_else(|| format!("{count} arquivos"), String::from)
}
/// Uma pasta com erro de leitura mostra o aviso na própria linha, sem esconder as outras.
fn folder_summary(count: AppResult<usize>, noun: &str) -> String {
    match count {
        Ok(n) => format!("{n} {noun}"),
        Err(e) => {
            log_error!("Orbit: {e}");
            "Não foi possível ler a pasta".into()
        }
    }
}
#[tauri::command(async)]
pub fn list_folders(state: App) -> AppResult<Vec<Value>> {
    let mut list = vec![];
    for kind in ["games", "achievements"] {
        for f in folders::list(&state.db, kind)? {
            let path = Path::new(&f.path);
            let summary = if !f.enabled {
                "Desativada".into()
            } else if !path.is_dir() {
                "Pasta indisponível".into()
            } else if kind == "games" {
                folder_summary(scan::scan_games_folder(path).map(|g| g.len()), "jogos")
            } else {
                let watcher = state.watcher.lock().unwrap_or_else(|e| e.into_inner());
                let error = watcher.as_ref().and_then(|w| w.error_for(path));
                watch_summary(emu::discover(path).len(), error)
            };
            list.push(
                json!({"id":f.id,"kind":kind,"path":f.path,"enabled":f.enabled,"summary":summary}),
            );
        }
    }
    Ok(list)
}
#[tauri::command(async)]
pub fn add_folder(state: App, kind: String, path: String) -> AppResult<i64> {
    if !Path::new(&path).is_dir() {
        return Err(err("Pasta indisponível"));
    }
    let id = folders::add(&state.db, &kind, &path)?;
    reload(&state)?;
    Ok(id)
}
#[tauri::command(async)]
pub fn set_folder_enabled(state: App, id: i64, enabled: bool) -> AppResult<()> {
    folders::set_enabled(&state.db, id, enabled)?;
    reload(&state)
}
#[tauri::command(async)]
pub fn remove_folder(state: App, id: i64) -> AppResult<()> {
    folders::remove(&state.db, id)?;
    settings::set(&state.db, &format!("baseline:{id}"), &false)?;
    reload(&state)
}
#[tauri::command]
pub async fn search_covers(name: String) -> AppResult<Vec<String>> {
    let Some(key) = secrets::get(SecretKey::SteamGridDbKey)? else {
        return Ok(vec![]);
    };
    artwork::SteamGridDb::new(artwork::STEAMGRIDDB_BASE_URL, key)
        .search_covers(&name)
        .await
}
fn parent(path: &str) -> AppResult<&Path> {
    let p = Path::new(path);
    if !p.is_absolute()
        || !p.is_file()
        || !p
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
    {
        return Err(err("Selecione um executável válido"));
    }
    p.parent().ok_or_else(|| err("Pasta inválida"))
}
#[tauri::command]
pub async fn inspect_exe(path: String) -> AppResult<Value> {
    let dir = parent(&path)?;
    let name = scan::suggest_name(dir);
    let (appid, schema) = emu::local_schema(dir).unwrap_or_default();
    let save = emu::find_near_game(dir)
        .into_iter()
        .find(|s| appid.is_none_or(|id| id == s.appid));
    let found = save.as_ref().map(|s| {
        json!({
            "emulator":s.emulator.label(),
            "count":schema.len().max(emu::read_unlocks(s).unwrap_or_default().len()),
            "appid":s.appid
        })
    });
    let mut covers = search_covers(name.clone()).await.unwrap_or_default();
    if let Some(id) = appid.or_else(|| save.map(|s| s.appid)) {
        covers.insert(0, artwork::steam_art(id).cover);
    }
    Ok(json!({"suggestedName":name,"covers":covers,"emu":found}))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManualGame {
    exe_path: String,
    name: String,
    cover: Option<String>,
    appid: Option<u32>,
    achievements_dir: Option<String>,
}
#[tauri::command(async)]
pub fn add_manual_game(state: App, game: ManualGame) -> AppResult<i64> {
    let dir = parent(&game.exe_path)?;
    if game.name.trim().is_empty() {
        return Err(err("Informe o nome do jogo"));
    }
    if game
        .achievements_dir
        .as_ref()
        .is_some_and(|p| !Path::new(p).is_dir())
    {
        return Err(err("Pasta de conquistas inválida"));
    }
    let (id, schema) = emu::local_schema(dir).unwrap_or_default();
    let mut src = games::NewSource::new("manual", &game.exe_path.to_lowercase(), &game.name);
    src.install_dir = Some(dir.display().to_string());
    src.exe_path = Some(game.exe_path.clone());
    let mut appid = game.appid.or(id);
    let mut watch = game.achievements_dir;
    if let Some(path) = &watch {
        let saves = emu::discover(Path::new(path));
        if let [save] = saves.as_slice() {
            appid = appid.or(Some(save.appid));
        }
    } else if let Some(save) = emu::find_near_game(dir)
        .into_iter()
        .find(|s| appid.is_none_or(|id| id == s.appid))
    {
        appid = Some(save.appid);
        watch = save.file.parent().map(|p| p.display().to_string());
    }
    let (game_id, _) = merge::attach(&state.db, src, &game.name, appid)?;
    emu::store_schema(&state.db, game_id, appid, &schema)?;
    if game.cover.is_some() {
        games::update(
            &state.db,
            game_id,
            &games::GamePatch {
                cover: Some(game.cover),
                ..Default::default()
            },
        )?;
    }
    if let Some(path) = watch {
        add_folder(state, "achievements".into(), path)?;
    }
    Ok(game_id)
}
#[tauri::command]
pub async fn pick_image(
    app: AppHandle,
    target: String,
    game_id: Option<i64>,
) -> AppResult<Option<String>> {
    if !matches!(target.as_str(), "cover" | "avatar" | "banner") {
        return Err(err("Destino inválido"));
    }
    let Some(file) = app
        .dialog()
        .file()
        .add_filter("Imagens", &["jpg", "jpeg", "webp", "png"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let src = file.into_path().map_err(err)?;
    let ext = src
        .extension()
        .and_then(|v| v.to_str())
        .unwrap_or("")
        .to_lowercase();
    if !matches!(ext.as_str(), "jpg" | "jpeg" | "webp" | "png") {
        return Err(err("Imagem inválida"));
    }
    let dir = app.path().app_data_dir().map_err(err)?.join("images");
    std::fs::create_dir_all(&dir)?;
    let dest = dir.join(format!(
        "{}-{}-{}.{}",
        target,
        game_id.unwrap_or_default(),
        Local::now().timestamp_millis(),
        ext
    ));
    std::fs::copy(src, &dest)?;
    Ok(Some(dest.display().to_string()))
}
#[tauri::command(async)]
pub fn test_toast(app: AppHandle, state: App) -> AppResult<()> {
    let a = stats::rarest_unlocked(&state.db, 1)?
        .pop()
        .map(|a| view(&state.db, a))
        .transpose()?
        .unwrap_or_else(toast::example);
    toast::show(&app, &a, &prefs(&state.db)?)
}
#[tauri::command(async)]
pub fn detect_steam(app: AppHandle) -> Value {
    let steam_dir = steam_local::find_steam_dir();
    let images_dir = app.path().app_data_dir().ok().map(|d| d.join("images"));
    let users = steam_dir
        .as_deref()
        .map(steam_local::list_users)
        .unwrap_or_default();
    let first = users.first().cloned();
    let user_values: Vec<Value> = users
        .into_iter()
        .map(|u| {
            let avatar = u.avatar_path.as_deref().and_then(|src| {
                let dir = images_dir.as_deref()?;
                std::fs::create_dir_all(dir).ok()?;
                let dest = dir.join(format!("steam-avatar-{}.png", u.steam_id));
                std::fs::copy(src, &dest).ok()?;
                Some(dest.display().to_string())
            });
            json!({
                "steamId": u.steam_id,
                "personaName": u.persona_name,
                "accountName": u.account_name,
                "mostRecent": u.most_recent,
                "avatar": avatar,
            })
        })
        .collect();
    let installed_count = steam_dir
        .as_deref()
        .and_then(|d| steam_local::installed_games(d).ok())
        .map_or(0, |g| g.len());
    json!({
        "found": steam_dir.is_some(),
        "steamDir": steam_dir.map(|d| d.display().to_string()),
        "steamId": first.as_ref().map(|u| u.steam_id.clone()),
        "personaName": first.map(|u| u.persona_name),
        "installedCount": installed_count,
        "users": user_values,
    })
}
fn ensure_local_steam_id(db: &Db, steam_dir: Option<&Path>) -> AppResult<Option<String>> {
    let mut s = prefs(db)?;
    if s.steam_id.is_none() && !settings::get::<bool>(db, "steamAutoPickDisabled")?.unwrap_or(false)
    {
        if let Some(dir) = steam_dir {
            let users = steam_local::list_users(dir);
            if users.len() == 1 {
                s.steam_id = Some(users[0].steam_id.clone());
                settings::set(db, "settings", &s)?;
            }
        }
    }
    Ok(s.steam_id)
}
fn cache_local_steam_art(db: &Db, steam_dir: &Path, images_dir: &Path) -> AppResult<()> {
    let copy_slot =
        |appid: u32, slot: &str, default_ext: &str, src: Option<&Path>| -> Option<String> {
            let src = src?;
            std::fs::create_dir_all(images_dir).ok()?;
            let is_png = src
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or(default_ext)
                .eq_ignore_ascii_case("png");
            let ext = if is_png { "png" } else { "jpg" };
            let dest = images_dir.join(format!("steam-{appid}-{slot}.{ext}"));
            std::fs::copy(src, &dest).ok()?;
            Some(dest.display().to_string())
        };
    for g in games::list(
        db,
        &games::GameFilter {
            include_hidden: true,
            ..Default::default()
        },
    )? {
        let Some(appid) = g.steam_appid.and_then(|id| u32::try_from(id).ok()) else {
            continue;
        };
        let needs_cover = g.cover.as_deref().is_none_or(|p| {
            let path = Path::new(p);
            path.is_absolute() && !path.is_file()
        });
        if !needs_cover && g.hero.is_some() && g.logo.is_some() {
            continue;
        }
        let art = steam_local::cached_art(steam_dir, appid);
        let mut patch = games::GamePatch::default();
        if needs_cover {
            if let Some(path) = copy_slot(appid, "cover", "jpg", art.cover.as_deref()) {
                patch.cover = Some(Some(path));
            }
        }
        if g.hero.is_none() {
            if let Some(path) = copy_slot(appid, "hero", "jpg", art.hero.as_deref()) {
                patch.hero = Some(Some(path));
            }
        }
        if g.logo.is_none() {
            if let Some(path) = copy_slot(appid, "logo", "png", art.logo.as_deref()) {
                patch.logo = Some(Some(path));
            }
        }
        if patch.cover.is_some() || patch.hero.is_some() || patch.logo.is_some() {
            games::update(db, g.id, &patch)?;
        }
    }
    Ok(())
}
const STEAM_SYNC_GAP_SECONDS: i64 = 6 * 60 * 60;

fn steam_sync_retry_at(db: &Db, now: i64) -> AppResult<Option<i64>> {
    let last = match settings::get::<i64>(db, "steamLastSyncAttemptAt")? {
        Some(last) => Some(last),
        None => settings::get::<i64>(db, "steamLastSyncAt")?,
    };
    Ok(last
        .map(|last| last.saturating_add(STEAM_SYNC_GAP_SECONDS))
        .filter(|&retry_at| retry_at > now))
}

#[derive(serde::Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum SteamSyncResult {
    Updated,
    NoAccount,
    Queued { retry_at: i64 },
    CoolingDown { retry_at: i64 },
}

fn steam_sync_scope(
    db: &Db,
    user: &str,
    now: i64,
    full: bool,
) -> AppResult<SteamSyncScope> {
    if full {
        return Ok(SteamSyncScope::Full);
    }
    let last = match settings::get::<(String, i64)>(db, "steamSyncCheckpoint")? {
        Some((account, last)) if account == user => Some(last),
        Some(_) => None,
        None => settings::get::<i64>(db, "steamLastSyncAt")?,
    };
    // Sobrepõe as consultas recentes para cobrir atrasos na publicação da atividade.
    Ok(last.map_or(SteamSyncScope::Full, |at| {
        SteamSyncScope::RecentSince(at.min(now - 24 * 60 * 60))
    }))
}

pub async fn synchronize(app: AppHandle, local: bool, full: bool) -> AppResult<SteamSyncResult> {
    let state = app.state::<Runtime>();
    let _guard = state.syncing.lock().await;
    let db = state.db.clone();
    if !local {
        if let Some(retry_at) = steam_sync_retry_at(&db, chrono::Utc::now().timestamp())? {
            return Ok(SteamSyncResult::CoolingDown { retry_at });
        }
    }
    let progress = |p| {
        let _ = app.emit("sync-progress", p);
    };
    let result: AppResult<SteamSyncResult> = async {
        let steam_dir = steam_local::find_steam_dir();
        let steam_id = ensure_local_steam_id(&db, steam_dir.as_deref())?;
        if !local && steam_id.is_none() {
            return Ok(SteamSyncResult::NoAccount);
        }
        let images_dir = app.path().app_data_dir().ok().map(|d| d.join("images"));
        let mut deps = SyncDeps {
            db: db.clone(),
            steam: None,
            steam_id,
            paths: StorePaths {
                steam_dir,
                epic_manifests: epic::DEFAULT_MANIFESTS_DIR.into(),
                gog_db: gog::DEFAULT_DB_PATH.into(),
            },
        };
        if local {
            sync::stores(&deps, progress)?;
        }
        if let (Some(dir), Some(user)) = (deps.paths.steam_dir.as_deref(), deps.steam_id.as_deref()) {
            sync::import_family_collection(&deps, dir, user)?;
            sync::cached_achievements(&db, dir, user)?;
        }
        if local || deps.steam_id.is_some() {
            if let (Some(dir), Some(images)) = (deps.paths.steam_dir.as_deref(), images_dir.as_deref()) {
                cache_local_steam_art(&db, dir, images)?;
            }
            let _ = app.emit("library-changed", ());
        }
        let mut outcome = SteamSyncResult::NoAccount;
        if let Some(id) = &deps.steam_id {
            let now = chrono::Utc::now().timestamp();
            if let Some(retry_at) = steam_sync_retry_at(&db, now)? {
                outcome = if full {
                    settings::set(&db, "steamQueuedFullSync", id)?;
                    SteamSyncResult::Queued { retry_at }
                } else {
                    SteamSyncResult::CoolingDown { retry_at }
                };
            } else {
                let queued = settings::get::<Option<String>>(&db, "steamQueuedFullSync")?.flatten();
                let scope = steam_sync_scope(&db, id, now, full || queued.as_ref() == Some(id))?;
                settings::set(&db, "steamLastSyncAttemptAt", &now)?;
                if queued.is_some() {
                    settings::set::<Option<String>>(&db, "steamQueuedFullSync", &None)?;
                }
                if let Ok(Some(refresh)) = secrets::get(SecretKey::SteamFamilyRefreshToken) {
                    let needs_refresh = secrets::get(SecretKey::SteamFamilyToken)
                        .ok()
                        .flatten()
                        .is_none_or(|tok| tok.trim().is_empty());
                    if needs_refresh {
                        if let Ok((new_access, new_refresh)) =
                            crate::sources::steam_auth::SteamAuthClient::default()
                                .refresh_access_token(&refresh, id)
                                .await
                        {
                            let _ = secrets::set(SecretKey::SteamFamilyToken, new_access.trim());
                            if let Some(r) = new_refresh {
                                let _ = secrets::set(SecretKey::SteamFamilyRefreshToken, r.trim());
                            }
                        }
                    }
                }
                deps.steam = steam()?;
                if let Some(api) = &deps.steam {
                    if let Err(e) = seed_profile(&db, api, id).await {
                        log_error!("Orbit: {e}");
                    }
                    if let Err(e) = sync::steam_library(&deps, scope, progress).await {
                        let _ = settings::set(&db, "steamSyncError", &Some(e.to_string()));
                        return Err(e);
                    }
                } else {
                    let public = SteamPublic::default();
                    if let Err(e) = seed_profile_public(&db, &public, id).await {
                        log_error!("Orbit: {e}");
                    }
                    if let Err(e) = sync::steam_public_sync(&deps, &public, scope, progress).await {
                        let _ = settings::set(&db, "steamSyncError", &Some(e.to_string()));
                        return Err(e);
                    }
                }
                settings::set(&db, "steamSyncCheckpoint", &(id, now))?;
                if let (Some(sdir), Some(idir)) =
                    (deps.paths.steam_dir.as_deref(), images_dir.as_deref())
                {
                    let _ = cache_local_steam_art(&db, sdir, idir);
                }
                let _ = settings::set::<Option<String>>(&db, "steamSyncError", &None);
                let _ = app.emit("library-changed", ());
                outcome = SteamSyncResult::Updated;
            }
        }
        if local
            && emu::metadata::enrich(
                &db,
                steam()?.as_ref(),
                deps.steam_id.as_deref(),
                &SteamPublic::default(),
            )
            .await?
        {
            let _ = app.emit("library-changed", ());
        }
        Ok(outcome)
    }
    .await;
    progress(sync::SyncProgress {
        phase: "idle",
        done: 0,
        total: 0,
        error: result.as_ref().err().map(ToString::to_string),
    });
    result
}
#[tauri::command]
pub async fn sync_now(app: AppHandle) -> AppResult<SteamSyncResult> {
    synchronize(app, true, true).await
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn home_on_empty_db_has_no_hero() {
        let db = Db::open_in_memory().unwrap();
        assert!(home_data(&db).unwrap()["hero"].is_null());
    }
    #[test]
    fn list_games_installed_only_filters() {
        let db = Db::open_in_memory().unwrap();
        let mut s = games::NewSource::new("steam", "1", "A");
        s.installed = false;
        games::upsert_source(&db, &s).unwrap();
        games::upsert_source(&db, &games::NewSource::new("gog", "2", "B")).unwrap();
        let list = cards(
            &db,
            Filter {
                installed_only: true,
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].name, "B");
    }
    #[test]
    fn steam_sync_is_allowed_once_every_six_hours() {
        let db = Db::open_in_memory().unwrap();
        settings::set(&db, "steamLastSyncAt", &10_000_i64).unwrap();
        assert_eq!(steam_sync_retry_at(&db, 10_000 + 21_599).unwrap(), Some(31_600));
        assert_eq!(steam_sync_retry_at(&db, 10_000 + 21_600).unwrap(), None);
        // Uma tentativa agora impede outra mesmo sem gravar um sucesso.
        settings::set(&db, "steamLastSyncAttemptAt", &31_600_i64).unwrap();
        assert_eq!(steam_sync_retry_at(&db, 10_000 + 21_601).unwrap(), Some(53_200));
        assert_eq!(steam_sync_retry_at(&db, 10_000 + 2 * 21_600).unwrap(), None);
    }

    #[test]
    fn automatic_steam_sync_uses_recent_activity_after_import() {
        let db = Db::open_in_memory().unwrap();
        let now = 200_000;
        assert!(matches!(
            steam_sync_scope(&db, "123", now, false).unwrap(),
            SteamSyncScope::Full
        ));
        settings::set(&db, "steamLastSyncAt", &(now - 21_600)).unwrap();
        assert!(matches!(
            steam_sync_scope(&db, "123", now, false).unwrap(),
            SteamSyncScope::RecentSince(113_600)
        ));
        settings::set(&db, "steamSyncCheckpoint", &("123", now - 100_000)).unwrap();
        assert!(matches!(
            steam_sync_scope(&db, "123", now, false).unwrap(),
            SteamSyncScope::RecentSince(100_000)
        ));
        assert!(matches!(
            steam_sync_scope(&db, "123", now, true).unwrap(),
            SteamSyncScope::Full
        ));
        assert!(matches!(
            steam_sync_scope(&db, "456", now, false).unwrap(),
            SteamSyncScope::Full
        ));
    }
    #[test]
    fn steam_filter_combines_own_and_family_and_separates_origins() {
        let db = Db::open_in_memory().unwrap();
        games::upsert_source(&db, &games::NewSource::new("steam", "1", "Conta")).unwrap();
        let mut family = games::NewSource::new("steam", "2", "Família");
        family.steam_origin = "family".into();
        games::upsert_source(&db, &family).unwrap();

        let all = cards(
            &db,
            Filter {
                source: Some("steam".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(all.len(), 2);

        let family = cards(
            &db,
            Filter {
                source: Some("steam".into()),
                steam_origin: Some("family".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(family.len(), 1);
        assert_eq!(family[0].name, "Família");
    }
    #[tokio::test]
    async fn profile_defaults_to_steam_name_when_empty() {
        let db = Db::open_in_memory().unwrap();
        let server = httpmock::MockServer::start_async().await;
        server.mock_async(|_,then|{then.status(200).body(r#"{"response":{"players":[{"personaname":"Teste","avatarfull":"https://example.invalid/a"}]}}"#);}).await;
        seed_profile(&db, &SteamApi::new(&server.base_url(), "test".into()), "1")
            .await
            .unwrap();
        assert_eq!(profile::get(&db).unwrap().name, "Teste");
    }
    #[test]
    fn account_status_reports_missing_steam_key() {
        assert_eq!(steam_status(false, None, 0)["state"], "missing_key");
        let ok = steam_status_detail(true, Some("1"), 31, Some("iSoft"), None);
        assert_eq!(ok["state"], "connected");
        assert_eq!(ok["detail"], "Conectado como iSoft, 31 jogos");
        let missing = steam_status_detail(
            false,
            Some("1"),
            31,
            Some("iSoft"),
            None,
        );
        assert_eq!(missing["state"], "missing_key");
        assert_eq!(
            missing["detail"],
            "Chave da Steam Web API necessária para jogos não instalados"
        );
        let err = steam_status_detail(
            true,
            Some("1"),
            31,
            Some("iSoft"),
            Some("chave da Steam recusada"),
        );
        assert_eq!(err["state"], "error");
        assert_eq!(err["detail"], "chave da Steam recusada");
    }
    #[test]
    fn storeless_filter_includes_manual_games_and_reports_hidden_state() {
        let db = Db::open_in_memory().unwrap();
        for kind in ["manual", "folder", "steam"] {
            games::upsert_source(&db, &games::NewSource::new(kind, kind, kind)).unwrap();
        }
        db.conn()
            .execute("UPDATE games SET hidden=1 WHERE name='manual'", [])
            .unwrap();
        let mut filter = Filter {
            source: Some("folder".into()),
            ..Default::default()
        };
        filter.include_hidden = true;
        let list = cards(&db, filter).unwrap();
        assert_eq!(list.len(), 2);
        assert!(list.iter().any(|g| g.hidden && g.name == "manual"));
        assert!(!cards(&db, Filter::default())
            .unwrap()
            .iter()
            .any(|g| g.hidden));
    }
    #[test]
    fn home_uses_steam_activity_without_inventing_local_sessions() {
        let db = Db::open_in_memory().unwrap();
        for (id, name, time) in [("1", "A", 100), ("2", "B", 200)] {
            games::upsert_source(&db, &games::NewSource::new("steam", id, name)).unwrap();
            settings::set(&db, &format!("steamLastPlayed:{id}"), &time).unwrap();
        }
        let home = home_data(&db).unwrap();
        assert_eq!(home["hero"]["name"], "B");
        assert_eq!(home["hero"]["lastPlayed"], 200);
        assert_eq!(home["hero"]["sourceList"][0]["storeId"], "2");
        assert_eq!(home["card"]["yearMinutes"], 0);
    }
    #[test]
    fn settings_and_nullable_patches_follow_the_web_contract() {
        let db = Db::open_in_memory().unwrap();
        let defaults = json!(prefs(&db).unwrap());
        assert_eq!(defaults["notifyPosition"], "bottom-right");
        assert_eq!(defaults["autostart"], true);
        let patch = json!({"rating":null});
        assert_eq!(field::<Option<i64>>(&patch, "rating").unwrap(), Some(None));
        assert_eq!(field::<Option<i64>>(&patch, "favoriteRank").unwrap(), None);
    }
    #[test]
    fn update_game_reassigns_favorite_rank_and_updates_exe() {
        let db = Db::open_in_memory().unwrap();
        games::upsert_source(&db, &games::NewSource::new("manual", "a", "Jogo A")).unwrap();
        games::upsert_source(&db, &games::NewSource::new("manual", "b", "Jogo B")).unwrap();
        let all = games::list(&db, &games::GameFilter::default()).unwrap();
        let (a, b) = (all[0].id, all[1].id);
        update_game_inner(&db, a, json!({"favoriteRank": 1})).unwrap();
        update_game_inner(&db, b, json!({"favoriteRank": 1})).unwrap();
        assert_eq!(games::get(&db, a).unwrap().favorite_rank, None);
        assert_eq!(games::get(&db, b).unwrap().favorite_rank, Some(1));
        update_game_inner(&db, a, json!({"exePath": "D:\\Jogos\\A\\game.exe"})).unwrap();
        let src = &games::sources_of(&db, a).unwrap()[0];
        assert_eq!(src.exe_path.as_deref(), Some("D:\\Jogos\\A\\game.exe"));
        assert_eq!(src.install_dir.as_deref(), Some("D:\\Jogos\\A"));
    }
    #[test]
    fn exe_chosen_by_user_survives_next_scan() {
        let db = Db::open_in_memory().unwrap();
        let mut scan = games::NewSource::new("folder", "d:\\jogos\\a", "Jogo A");
        scan.exe_path = Some("D:\\Jogos\\A\\auto.exe".into());
        scan.install_dir = Some("D:\\Jogos\\A".into());
        games::upsert_source(&db, &scan).unwrap();
        let a = games::list(&db, &games::GameFilter::default()).unwrap()[0].id;
        update_game_inner(&db, a, json!({"exePath": "D:\\Jogos\\A\\bin\\real.exe"})).unwrap();
        games::upsert_source(&db, &scan).unwrap();
        let src = &games::sources_of(&db, a).unwrap()[0];
        assert_eq!(src.exe_path.as_deref(), Some("D:\\Jogos\\A\\bin\\real.exe"));
    }
    #[test]
    fn failed_update_keeps_the_previous_favorite() {
        let db = Db::open_in_memory().unwrap();
        games::upsert_source(&db, &games::NewSource::new("manual", "a", "Jogo A")).unwrap();
        let a = games::list(&db, &games::GameFilter::default()).unwrap()[0].id;
        update_game_inner(&db, a, json!({"favoriteRank": 1})).unwrap();
        assert!(update_game_inner(&db, 9999, json!({"favoriteRank": 1})).is_err());
        assert_eq!(games::get(&db, a).unwrap().favorite_rank, Some(1));
    }
    #[test]
    fn achievements_folder_shows_the_watcher_error() {
        assert_eq!(watch_summary(4, None), "4 arquivos");
        assert_eq!(
            watch_summary(4, Some("Erro ao observar pasta")),
            "Erro ao observar pasta"
        );
    }
    #[test]
    fn folder_summary_survives_a_scan_error() {
        assert_eq!(folder_summary(Ok(3), "jogos"), "3 jogos");
        assert_eq!(
            folder_summary(Err(err("x")), "jogos"),
            "Não foi possível ler a pasta"
        );
    }
    #[test]
    fn recent_sessions_returns_newest_first_with_game_name() {
        let db = Db::open_in_memory().unwrap();
        games::upsert_source(&db, &games::NewSource::new("steam", "1", "Satisfactory")).unwrap();
        let g = games::list(&db, &games::GameFilter::default()).unwrap()[0].id;
        sessions::insert(&db, g, None, 1000, 4600).unwrap();
        sessions::insert(&db, g, None, 5000, 6800).unwrap();
        let list = recent_sessions_inner(&db, 10).unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].started_at, 5000);
        assert_eq!(list[0].minutes, 30);
        assert_eq!(list[0].game_name, "Satisfactory");
        assert_eq!(list[1].minutes, 60);
    }
    #[test]
    fn auto_detects_local_steam_id_and_caches_local_steam_art() {
        let db = Db::open_in_memory().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let steam_dir = tmp.path().join("Steam");
        let images_dir = tmp.path().join("images");
        std::fs::create_dir_all(steam_dir.join("config")).unwrap();
        std::fs::write(
            steam_dir.join("config").join("loginusers.vdf"),
            r#""users" { "76561198123456789" { "PersonaName" "OrbitUser" "MostRecent" "1" } }"#,
        )
        .unwrap();

        let detected = ensure_local_steam_id(&db, Some(&steam_dir)).unwrap();
        assert_eq!(detected.as_deref(), Some("76561198123456789"));
        assert_eq!(
            prefs(&db).unwrap().steam_id.as_deref(),
            Some("76561198123456789")
        );

        let hash_dir = steam_dir
            .join("appcache")
            .join("librarycache")
            .join("5228920")
            .join("abcdef123456");
        std::fs::create_dir_all(&hash_dir).unwrap();
        std::fs::write(hash_dir.join("library_capsule.jpg"), b"cover").unwrap();
        std::fs::write(hash_dir.join("library_hero.jpg"), b"hero").unwrap();
        std::fs::write(hash_dir.join("logo.png"), b"logo").unwrap();

        let mut src = games::NewSource::new("steam", "5228920", "Novo Jogo");
        src.steam_appid = Some(5228920);
        games::upsert_source(&db, &src).unwrap();

        cache_local_steam_art(&db, &steam_dir, &images_dir).unwrap();

        let row = &games::list(&db, &games::GameFilter::default()).unwrap()[0];
        assert_eq!(
            row.cover.as_deref(),
            Some(
                images_dir
                    .join("steam-5228920-cover.jpg")
                    .display()
                    .to_string()
                    .as_str()
            )
        );
        assert_eq!(
            row.hero.as_deref(),
            Some(
                images_dir
                    .join("steam-5228920-hero.jpg")
                    .display()
                    .to_string()
                    .as_str()
            )
        );
        assert_eq!(
            row.logo.as_deref(),
            Some(
                images_dir
                    .join("steam-5228920-logo.png")
                    .display()
                    .to_string()
                    .as_str()
            )
        );

        let serialized = json!(card(&db, row).unwrap());
        assert_eq!(serialized["steamAppid"], 5228920);
    }

    #[test]
    fn unlink_keeps_library_and_does_not_relink_on_sync() {
        let db = Db::open_in_memory().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        std::fs::create_dir(tmp.path().join("config")).unwrap();
        std::fs::write(
            tmp.path().join("config/loginusers.vdf"),
            r#""users" { "76561198123456789" { "PersonaName" "OrbitUser" "MostRecent" "1" } }"#,
        )
        .unwrap();
        let linked = Settings {
            steam_id: Some("76561198123456789".into()),
            steam_locked: true,
            ..Default::default()
        };
        settings::set(&db, "settings", &linked).unwrap();
        games::upsert_source(&db, &games::NewSource::new("steam", "42", "Exemplo")).unwrap();
        db.conn().execute_batch("INSERT INTO achievements(game_id,api_name,name) VALUES(1,'A','A');INSERT INTO unlocks VALUES(1,123,'steam',1);").unwrap();
        unlink_steam_inner(&db).unwrap();
        assert!(!prefs(&db).unwrap().steam_locked);
        assert_eq!(ensure_local_steam_id(&db, Some(tmp.path())).unwrap(), None);
        assert_eq!(games::get(&db, 1).unwrap().name, "Exemplo");
        assert_eq!(
            achievements::for_game(&db, 1).unwrap()[0].unlocked_at,
            Some(123)
        );
    }
    #[test]
    fn discord_is_off_until_the_user_turns_it_on() {
        assert!(!Settings::default().discord_rpc);

        // Configuração salva antes de a opção existir: ninguém escolheu ligar.
        let mut saved = serde_json::to_value(Settings::default()).unwrap();
        saved.as_object_mut().unwrap().remove("discordRpc");
        assert!(!serde_json::from_value::<Settings>(saved.clone()).unwrap().discord_rpc);

        // Quem já escolheu continua com a própria escolha.
        saved["discordRpc"] = json!(true);
        assert!(serde_json::from_value::<Settings>(saved).unwrap().discord_rpc);
    }
    #[test]
    fn steam_locked_prevents_changing_or_unlocking_primary_account() {
        let initial = Settings::default();
        let locked = merge_settings_patch(
            &initial,
            &json!({"steamId": "76561199078333878", "steamLocked": true}),
        )
        .unwrap();
        assert_eq!(locked.steam_id.as_deref(), Some("76561199078333878"));
        assert!(locked.steam_locked);

        // Alterar tema continua permitido com a conta travada
        let theme_only = merge_settings_patch(&locked, &json!({"theme": "light"})).unwrap();
        assert_eq!(theme_only.theme, "light");
        assert!(theme_only.steam_locked);

        // Trocar steamId falha
        let err = merge_settings_patch(&locked, &json!({"steamId": "76561198246739894"}))
            .err()
            .unwrap();
        assert!(err.to_string().contains("não pode ser alterada"));

        // Destravar falha
        let err = merge_settings_patch(&locked, &json!({"steamLocked": false}))
            .err()
            .unwrap();
        assert!(err.to_string().contains("não pode ser alterada"));

        // Travar sem escolher conta falha
        let err = merge_settings_patch(&initial, &json!({"steamLocked": true}))
            .err()
            .unwrap();
        assert!(err.to_string().contains("Selecione uma conta principal"));
    }

    #[test]
    fn ensure_local_steam_id_does_not_auto_pick_when_multiple_accounts_exist() {
        let db = Db::open_in_memory().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let steam_dir = tmp.path().join("Steam");
        std::fs::create_dir_all(steam_dir.join("config")).unwrap();
        std::fs::write(
            steam_dir.join("config").join("loginusers.vdf"),
            r#"
"users"
{
    "76561199078333878" { "PersonaName" "iSoft" "AutoLogin" "1" }
    "76561198246739894" { "PersonaName" "Akenaton71" "AutoLogin" "0" }
}
"#,
        )
        .unwrap();

        let id = ensure_local_steam_id(&db, Some(&steam_dir)).unwrap();
        assert_eq!(id, None);
    }
    #[test]
    fn regression_bad_exe_does_not_rename_game() {
        let db = Db::open_in_memory().unwrap();
        games::upsert_source(&db, &games::NewSource::new("manual", "x", "Original")).unwrap();
        assert!(
            update_game_inner(&db, 1, json!({"name":"Novo","exePath":"C:/Games/file.txt"}))
                .is_err()
        );
        assert_eq!(games::get(&db, 1).unwrap().name, "Original");
    }

    #[test]
    fn home_data_includes_completed_games_and_empty_when_none() {
        let db = Db::open_in_memory().unwrap();
        games::upsert_source(&db, &games::NewSource::new("steam", "10", "Incompleto")).unwrap();
        games::upsert_source(&db, &games::NewSource::new("steam", "20", "Completo A")).unwrap();
        games::upsert_source(&db, &games::NewSource::new("steam", "30", "Completo B")).unwrap();
        db.conn()
            .execute_batch(
                "INSERT INTO achievements(id, game_id, api_name, name) VALUES
                    (1, 1, 'a1', 'A1'),
                    (2, 1, 'a2', 'A2'),
                    (3, 2, 'b1', 'B1'),
                    (4, 3, 'c1', 'C1');
                 INSERT INTO unlocks(achievement_id, unlocked_at, origin, notified) VALUES
                    (1, 100, 'steam', 1);",
            )
            .unwrap();

        // Nenhum jogo 100% ainda
        let initial = home_data(&db).unwrap();
        assert_eq!(initial["completed"], json!([]));

        // Completa jogos 2 e 3, com lastPlayed maior no 3 para verificar a ordem
        settings::set(&db, "steamLastPlayed:20", &100_i64).unwrap();
        settings::set(&db, "steamLastPlayed:30", &500_i64).unwrap();
        db.conn()
            .execute_batch(
                "INSERT INTO unlocks(achievement_id, unlocked_at, origin, notified) VALUES
                    (3, 200, 'steam', 1),
                    (4, 300, 'steam', 1);",
            )
            .unwrap();

        let after = home_data(&db).unwrap();
        let completed = after["completed"].as_array().unwrap();
        assert_eq!(completed.len(), 2);
        assert_eq!(completed[0]["name"], "Completo B");
        assert_eq!(completed[0]["complete"], true);
        assert_eq!(completed[1]["name"], "Completo A");
        assert_eq!(completed[1]["complete"], true);
    }

    #[test]
    fn view_populates_game_unlocked_and_total() {
        let db = Db::open_in_memory().unwrap();
        games::upsert_source(&db, &games::NewSource::new("steam", "526870", "Satisfactory"))
            .unwrap();
        db.conn()
            .execute_batch(
                "INSERT INTO achievements(id, game_id, api_name, name) VALUES
                    (1, 1, 'A1', 'Primeira'),
                    (2, 1, 'A2', 'Segunda'),
                    (3, 1, 'A3', 'Terceira');
                 INSERT INTO unlocks(achievement_id, unlocked_at, origin, notified) VALUES
                    (1, 100, 'steam', 1),
                    (2, 200, 'steam', 1);",
            )
            .unwrap();

        let rows = achievements::for_game(&db, 1).unwrap();
        let v = view(&db, rows.into_iter().next().unwrap()).unwrap();
        assert_eq!(v.game_unlocked, Some(2));
        assert_eq!(v.game_total, Some(3));

        let serialized = json!(v);
        assert_eq!(serialized["gameUnlocked"], 2);
        assert_eq!(serialized["gameTotal"], 3);
    }
}
