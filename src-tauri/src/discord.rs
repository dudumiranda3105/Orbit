use crate::{
    commands,
    db::{games, Db},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::sync::Notify;

const DETECTABLE_URL: &str = "https://discord.com/api/v10/applications/detectable";
const CACHE_FILE: &str = "discord_detectable.json";
const CACHE_TTL_SECS: i64 = 7 * 24 * 60 * 60;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ActivePresence {
    pub game_id: i64,
    pub source_id: i64,
    pub started_at: i64,
}

pub struct DiscordRpc {
    active: Mutex<Option<ActivePresence>>,
    screen: Mutex<String>,
    launcher_started_at: i64,
    notify: Notify,
}

impl DiscordRpc {
    pub fn new() -> Self {
        Self {
            active: Mutex::new(None),
            screen: Mutex::new("/".into()),
            launcher_started_at: now_secs(),
            notify: Notify::new(),
        }
    }

    pub fn set_active(&self, next: Option<ActivePresence>) {
        let mut guard = self.active.lock().unwrap_or_else(|e| e.into_inner());
        if *guard != next {
            *guard = next;
            drop(guard);
            self.notify.notify_one();
        }
    }

    pub fn set_screen(&self, path: &str) {
        let normalized = path.trim();
        let next = if normalized.is_empty() {
            "/"
        } else {
            normalized
        };
        let mut guard = self.screen.lock().unwrap_or_else(|e| e.into_inner());
        if *guard != next {
            *guard = next.to_string();
            drop(guard);
            self.notify.notify_one();
        }
    }

    pub fn notify(&self) {
        self.notify.notify_one();
    }

    fn current(&self) -> Option<ActivePresence> {
        self.active
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    fn current_screen(&self) -> String {
        self.screen
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }
}

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CachedDetectable {
    updated_at: i64,
    steam_ids: HashSet<String>,
    exe_names: HashSet<String>,
}

#[derive(Deserialize)]
struct RawDetectableApp {
    #[serde(default)]
    executables: Vec<RawExecutable>,
    #[serde(default)]
    third_party_skus: Vec<RawSku>,
}

#[derive(Deserialize)]
struct RawExecutable {
    #[serde(default)]
    name: String,
    #[serde(default)]
    os: String,
}

#[derive(Deserialize)]
struct RawSku {
    #[serde(default)]
    distributor: String,
    #[serde(default)]
    id: Option<String>,
}

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn normalize_exe_name(raw: &str) -> Option<String> {
    let normalized = raw.replace('\\', "/");
    let base = normalized.rsplit('/').next()?.trim().to_ascii_lowercase();
    if base.is_empty() {
        None
    } else {
        Some(base)
    }
}

fn load_cache(path: &Path) -> Option<CachedDetectable> {
    let bytes = std::fs::read(path).ok()?;
    serde_json::from_slice(&bytes).ok()
}

fn save_cache(path: &Path, cache: &CachedDetectable) {
    if let Ok(bytes) = serde_json::to_vec(cache) {
        let _ = std::fs::write(path, bytes);
    }
}

async fn ensure_detectable_cache(cache_path: &Path) -> CachedDetectable {
    let existing = load_cache(cache_path);
    if let Some(ref c) = existing {
        if now_secs() - c.updated_at < CACHE_TTL_SECS && !c.exe_names.is_empty() {
            return CachedDetectable {
                updated_at: c.updated_at,
                steam_ids: c.steam_ids.clone(),
                exe_names: c.exe_names.clone(),
            };
        }
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build();
    let Ok(client) = client else {
        return existing.unwrap_or_default();
    };
    let Ok(resp) = client.get(DETECTABLE_URL).send().await else {
        return existing.unwrap_or_default();
    };
    if !resp.status().is_success() {
        return existing.unwrap_or_default();
    }
    let Ok(bytes) = resp.bytes().await else {
        return existing.unwrap_or_default();
    };
    let Ok(apps) = serde_json::from_slice::<Vec<RawDetectableApp>>(&bytes) else {
        return existing.unwrap_or_default();
    };

    let mut steam_ids = HashSet::new();
    let mut exe_names = HashSet::new();
    for app in apps {
        for sku in app.third_party_skus {
            if sku.distributor.eq_ignore_ascii_case("steam") {
                if let Some(id) = sku.id {
                    let trimmed = id.trim();
                    if !trimmed.is_empty() {
                        steam_ids.insert(trimmed.to_string());
                    }
                }
            }
        }
        for exe in app.executables {
            if exe.os.is_empty() || exe.os.eq_ignore_ascii_case("win32") {
                if let Some(name) = normalize_exe_name(&exe.name) {
                    exe_names.insert(name);
                }
            }
        }
    }

    let cache = CachedDetectable {
        updated_at: now_secs(),
        steam_ids,
        exe_names,
    };
    save_cache(cache_path, &cache);
    cache
}

const NON_GAME_STEAM_IDS: &[&str] = &[
    "228980",  // Steamworks Common Redistributables
    "431960",  // Wallpaper Engine
    "1905180", // OBS Studio
];

const NON_GAME_EXES: &[&str] = &[
    "wallpaper32.exe",
    "wallpaper64.exe",
    "webwallpaper32.exe",
    "obs64.exe",
    "obs32.exe",
];

fn is_non_game_app(game_name: &str, steam_appid: Option<&str>, exe_path: Option<&str>) -> bool {
    if steam_appid.is_some_and(|id| NON_GAME_STEAM_IDS.contains(&id.trim())) {
        return true;
    }
    let lower = game_name.trim().to_ascii_lowercase();
    if matches!(
        lower.as_str(),
        "wallpaper engine" | "obs studio" | "steamworks common redistributables"
    ) {
        return true;
    }
    if exe_path
        .and_then(normalize_exe_name)
        .is_some_and(|exe| NON_GAME_EXES.contains(&exe.as_str()))
    {
        return true;
    }
    false
}

fn is_detected(cache: &CachedDetectable, steam_appid: Option<&str>, exe_path: Option<&str>) -> bool {
    if let Some(appid) = steam_appid {
        if cache.steam_ids.contains(appid.trim()) {
            return true;
        }
    }
    if let Some(exe) = exe_path.and_then(normalize_exe_name) {
        if cache.exe_names.contains(&exe) {
            return true;
        }
    }
    false
}

fn should_show_presence(
    mode: &str,
    has_steam_source: bool,
    detected_by_discord: bool,
) -> bool {
    match mode {
        "all" => true,
        "non_steam" => !has_steam_source,
        _ => !detected_by_discord, // "auto"
    }
}

fn clamp_text(text: &str, max_chars: usize) -> String {
    let trimmed = text.trim();
    if trimmed.chars().count() <= max_chars {
        return trimmed.to_string();
    }
    let mut out: String = trimmed.chars().take(max_chars.saturating_sub(1)).collect();
    out.push('…');
    out
}

fn source_label(kind: &str) -> &'static str {
    match kind {
        "steam" | "steam_family" => "Steam",
        "epic" => "Epic Games",
        "gog" => "GOG",
        "emu" => "Sem loja",
        "retro" => "RetroAchievements",
        _ => "No Orbit",
    }
}

fn screen_details(db: &Db, path: &str, profile_name: Option<&str>) -> String {
    if path == "/" {
        "Explorando a Home".to_string()
    } else if path.starts_with("/biblioteca") {
        "Navegando na biblioteca".to_string()
    } else if path.starts_with("/conquistas") {
        "Conferindo conquistas".to_string()
    } else if path.starts_with("/perfil") {
        if let Some(name) = profile_name.filter(|s| !s.is_empty()) {
            format!("No perfil de {name}")
        } else {
            "No perfil".to_string()
        }
    } else if let Some(rest) = path.strip_prefix("/jogo/") {
        if let Ok(game_id) = rest.split('/').next().unwrap_or("").parse::<i64>() {
            if let Ok(g) = games::get(db, game_id) {
                return clamp_text(&format!("Vendo {}", g.name), 128);
            }
        }
        "Vendo um jogo".to_string()
    } else if path.starts_with("/configuracoes") {
        "Ajustando o Orbit".to_string()
    } else {
        "Navegando no Orbit".to_string()
    }
}

struct ProfileMeta {
    name: Option<String>,
    avatar_url: Option<String>,
}

fn is_public_url(s: &str) -> bool {
    let trimmed = s.trim();
    trimmed.starts_with("https://") || trimmed.starts_with("http://")
}

fn load_profile_meta(db: &Db) -> ProfileMeta {
    let p = crate::db::profile::get(db).ok();
    let name = p
        .as_ref()
        .map(|p| p.name.trim().to_string())
        .filter(|s| !s.is_empty());

    // Usa apenas a foto do perfil do Orbit: URL pública direta ou URL sincronizada
    // no Supabase Storage (discordAvatarUrl). Nunca faz fallback para a Steam.
    let avatar_url = p
        .and_then(|p| p.avatar)
        .filter(|u| is_public_url(u))
        .map(|u| u.trim().to_string())
        .or_else(|| {
            crate::db::settings::get::<String>(db, "discordAvatarUrl")
                .ok()
                .flatten()
                .filter(|u| is_public_url(u))
                .map(|u| u.trim().to_string())
        });

    ProfileMeta { name, avatar_url }
}

fn format_pt_int(n: i64) -> String {
    let s = n.abs().to_string();
    let mut out = String::with_capacity(s.len() + s.len() / 3);
    for (i, ch) in s.chars().rev().enumerate() {
        if i > 0 && i % 3 == 0 {
            out.push('.');
        }
        out.push(ch);
    }
    let formatted: String = out.chars().rev().collect();
    if n < 0 {
        format!("-{formatted}")
    } else {
        formatted
    }
}

fn load_idle_counts(db: &Db) -> (i64, i64) {
    let conn = db.conn();
    let game_count: i64 = conn
        .query_row(
            "SELECT count(*) FROM games \
             WHERE hidden = 0 \
               AND COALESCE(steam_appid, 0) NOT IN (228980, 431960, 1905180) \
               AND norm_name NOT IN ('wallpaper engine', 'obs studio', 'steamworks common redistributables')",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let unlock_count: i64 = conn
        .query_row("SELECT count(*) FROM unlocks", [], |r| r.get(0))
        .unwrap_or(0);
    (game_count, unlock_count)
}

fn build_idle_activity(
    details: &str,
    games_count: i64,
    unlocks_count: i64,
    started_at: i64,
    profile_name: Option<&str>,
    avatar_url: Option<&str>,
) -> Value {
    let state = if games_count > 0 || unlocks_count > 0 {
        format!(
            "{} jogos • {} conquistas",
            format_pt_int(games_count),
            format_pt_int(unlocks_count)
        )
    } else {
        "Sua biblioteca, suas conquistas".to_string()
    };
    let mut activity = json!({
        "type": 0,
        "status_display_type": 0,
        "details": clamp_text(details, 128),
        "state": clamp_text(&state, 128),
        "timestamps": {
            "start": started_at
        }
    });
    if let Some(url) = avatar_url {
        let small_text = profile_name
            .filter(|s| !s.is_empty())
            .map(|n| format!("{n} • No Orbit"))
            .unwrap_or_else(|| "Orbit".to_string());
        activity["assets"] = json!({
            "small_image": url,
            "small_text": clamp_text(&small_text, 128)
        });
    }
    activity
}

fn build_activity(
    game_name: &str,
    source_kind: &str,
    steam_appid: Option<&str>,
    unlocked: i64,
    total: i64,
    started_at: i64,
    profile_name: Option<&str>,
    avatar_url: Option<&str>,
) -> Value {
    let source = source_label(source_kind);
    let state = if total > 0 {
        let pct = ((unlocked.clamp(0, total) as f64 / total as f64) * 100.0).round() as i64;
        if unlocked >= total {
            "Órbita fechada • 100%".to_string()
        } else {
            format!("{unlocked}/{total} conquistas • {pct}%")
        }
    } else if source == "No Orbit" {
        "via Orbit".to_string()
    } else {
        format!("{source} • via Orbit")
    };

    let mut activity = json!({
        "type": 0,
        "status_display_type": 2,
        "details": clamp_text(game_name, 128),
        "state": clamp_text(&state, 128),
        "timestamps": {
            "start": started_at
        }
    });

    let mut assets = serde_json::Map::new();
    if let Some(appid) = steam_appid {
        let appid = appid.trim();
        if appid.bytes().all(|b| b.is_ascii_digit()) && !appid.is_empty() {
            let url = format!(
                "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/{appid}/library_600x900.jpg"
            );
            assets.insert("large_image".into(), Value::String(url));
            assets.insert(
                "large_text".into(),
                Value::String(clamp_text(&format!("{source} • via Orbit"), 128)),
            );
            activity["buttons"] = json!([
                {
                    "label": "Ver na Steam",
                    "url": format!("https://store.steampowered.com/app/{appid}")
                }
            ]);
        }
    }
    if let Some(url) = avatar_url {
        let small_text = profile_name
            .filter(|s| !s.is_empty())
            .map(|n| format!("{n} • via Orbit"))
            .unwrap_or_else(|| "Orbit".to_string());
        assets.insert("small_image".into(), Value::String(url.to_string()));
        assets.insert("small_text".into(), Value::String(clamp_text(&small_text, 128)));
    }
    if !assets.is_empty() {
        activity["assets"] = Value::Object(assets);
    }

    activity
}

struct IpcConn {
    app_id: String,
    stream: IpcStream,
}

#[cfg(target_os = "windows")]
type IpcStream = std::fs::File;

#[cfg(not(target_os = "windows"))]
type IpcStream = std::os::unix::net::UnixStream;

fn open_ipc_stream() -> Option<IpcStream> {
    for i in 0..10 {
        #[cfg(target_os = "windows")]
        {
            let path = format!(r"\\.\pipe\discord-ipc-{i}");
            if let Ok(file) = std::fs::OpenOptions::new()
                .read(true)
                .write(true)
                .open(path)
            {
                return Some(file);
            }
        }
        #[cfg(not(target_os = "windows"))]
        {
            let bases = [
                std::env::var("XDG_RUNTIME_DIR").ok(),
                std::env::var("TMPDIR").ok(),
                std::env::var("TMP").ok(),
                std::env::var("TEMP").ok(),
                Some("/tmp".to_string()),
            ];
            for base in bases.into_iter().flatten() {
                let path = PathBuf::from(base).join(format!("discord-ipc-{i}"));
                if let Ok(stream) = std::os::unix::net::UnixStream::connect(path) {
                    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                    let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
                    return Some(stream);
                }
            }
        }
    }
    None
}

fn write_frame(stream: &mut IpcStream, opcode: u32, payload: &Value) -> std::io::Result<()> {
    let body = serde_json::to_vec(payload)?;
    let len = body.len() as u32;
    stream.write_all(&opcode.to_le_bytes())?;
    stream.write_all(&len.to_le_bytes())?;
    stream.write_all(&body)?;
    stream.flush()
}

fn read_frame(stream: &mut IpcStream) -> std::io::Result<(u32, Value)> {
    let mut header = [0u8; 8];
    stream.read_exact(&mut header)?;
    let opcode = u32::from_le_bytes([header[0], header[1], header[2], header[3]]);
    let len = u32::from_le_bytes([header[4], header[5], header[6], header[7]]) as usize;
    if len > 2 * 1024 * 1024 {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "Frame Discord IPC muito grande",
        ));
    }
    let mut buf = vec![0u8; len];
    stream.read_exact(&mut buf)?;
    let val = serde_json::from_slice(&buf).unwrap_or(Value::Null);
    Ok((opcode, val))
}

impl IpcConn {
    fn connect(app_id: &str) -> Option<Self> {
        let mut stream = open_ipc_stream()?;
        let handshake = json!({
            "v": 1,
            "client_id": app_id
        });
        write_frame(&mut stream, 0, &handshake).ok()?;
        let _ = read_frame(&mut stream).ok()?;
        Some(Self {
            app_id: app_id.to_string(),
            stream,
        })
    }

    fn set_activity(&mut self, activity: Option<Value>) -> std::io::Result<()> {
        let nonce = format!("orbit-{}", now_secs());
        let payload = json!({
            "cmd": "SET_ACTIVITY",
            "args": {
                "pid": std::process::id(),
                "activity": activity
            },
            "nonce": nonce
        });
        write_frame(&mut self.stream, 1, &payload)?;
        let _ = read_frame(&mut self.stream)?;
        Ok(())
    }
}

struct PresenceLookup {
    game_name: String,
    source_kind: String,
    has_steam: bool,
    steam_appid: Option<String>,
    exe_path: Option<String>,
    unlocked: i64,
    total: i64,
}

fn load_game_presence(db: &Db, game_id: i64, source_id: i64) -> Option<PresenceLookup> {
    let game = games::get(db, game_id).ok()?;
    let sources = games::sources_of(db, game_id).ok()?;
    let has_steam = sources
        .iter()
        .any(|s| s.kind == "steam" || s.kind == "steam_family");
    let current = sources
        .iter()
        .find(|s| s.id == source_id)
        .or_else(|| sources.first());
    let steam_appid = sources
        .iter()
        .find(|s| (s.kind == "steam" || s.kind == "steam_family") && !s.store_id.is_empty())
        .map(|s| s.store_id.clone());
    let (total, unlocked): (i64, i64) = db
        .conn()
        .query_row(
            "SELECT count(a.id), count(u.achievement_id) FROM achievements a LEFT JOIN unlocks u ON a.id=u.achievement_id WHERE a.game_id=?1",
            [game_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap_or((0, 0));

    Some(PresenceLookup {
        game_name: game.name,
        source_kind: current
            .map(|s| s.kind.clone())
            .unwrap_or_else(|| "manual".into()),
        has_steam,
        steam_appid,
        exe_path: current.and_then(|s| s.exe_path.clone()),
        unlocked,
        total,
    })
}

pub fn run_worker(db: Arc<Db>, rpc: Arc<DiscordRpc>, app_data_dir: PathBuf) {
    let cache_path = app_data_dir.join(CACHE_FILE);
    tauri::async_runtime::spawn(async move {
        let mut cache: Option<CachedDetectable> = None;
        let mut conn: Option<IpcConn> = None;
        let mut last_payload: Option<Value> = None;

        loop {
            let prefs = commands::prefs(&db).unwrap_or_default();
            let app_id = prefs
                .discord_app_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
                .map(ToOwned::to_owned);

            let desired: Option<(String, Option<Value>)> = match (prefs.discord_rpc, app_id) {
                (true, Some(id)) => {
                    let profile = load_profile_meta(&db);
                    let make_idle = || {
                        let (g_count, u_count) = load_idle_counts(&db);
                        let screen_path = rpc.current_screen();
                        let details =
                            screen_details(&db, &screen_path, profile.name.as_deref());
                        build_idle_activity(
                            &details,
                            g_count,
                            u_count,
                            rpc.launcher_started_at,
                            profile.name.as_deref(),
                            profile.avatar_url.as_deref(),
                        )
                    };
                    let activity = if let Some(active) = rpc.current() {
                        if let Some(info) = load_game_presence(&db, active.game_id, active.source_id)
                        {
                            if is_non_game_app(
                                &info.game_name,
                                info.steam_appid.as_deref(),
                                info.exe_path.as_deref(),
                            ) {
                                Some(make_idle())
                            } else {
                                let detected = if prefs.discord_rpc_mode == "auto" {
                                    if cache.is_none() {
                                        cache = Some(ensure_detectable_cache(&cache_path).await);
                                    }
                                    cache
                                        .as_ref()
                                        .is_some_and(|c| {
                                            is_detected(
                                                c,
                                                info.steam_appid.as_deref(),
                                                info.exe_path.as_deref(),
                                            )
                                        })
                                } else {
                                    false
                                };
                                if should_show_presence(
                                    &prefs.discord_rpc_mode,
                                    info.has_steam,
                                    detected,
                                ) {
                                    Some(build_activity(
                                        &info.game_name,
                                        &info.source_kind,
                                        info.steam_appid.as_deref(),
                                        info.unlocked,
                                        info.total,
                                        active.started_at,
                                        profile.name.as_deref(),
                                        profile.avatar_url.as_deref(),
                                    ))
                                } else {
                                    None
                                }
                            }
                        } else {
                            Some(make_idle())
                        }
                    } else {
                        Some(make_idle())
                    };
                    Some((id, activity))
                }
                _ => None,
            };

            match desired {
                Some((id, activity)) => {
                    if conn.as_ref().is_some_and(|c| c.app_id != id) {
                        if let Some(mut old) = conn.take() {
                            let _ = old.set_activity(None);
                        }
                        last_payload = None;
                    }

                    if activity.is_some() || last_payload.is_some() {
                        if activity != last_payload || conn.is_none() {
                            let act_clone = activity.clone();
                            let id_clone = id.clone();
                            let mut existing = conn.take();
                            let res = tokio::task::spawn_blocking(move || {
                                let mut c = existing.take().or_else(|| IpcConn::connect(&id_clone))?;
                                if c.set_activity(act_clone).is_ok() {
                                    Some(c)
                                } else {
                                    None
                                }
                            })
                            .await
                            .ok()
                            .flatten();
                            if res.is_some() {
                                conn = res;
                                last_payload = activity;
                            } else {
                                conn = None;
                                last_payload = None;
                            }
                        }
                    }
                }
                None => {
                    if let Some(mut old) = conn.take() {
                        let _ = tokio::task::spawn_blocking(move || {
                            let _ = old.set_activity(None);
                        })
                        .await;
                    }
                    last_payload = None;
                }
            }

            tokio::select! {
                _ = rpc.notify.notified() => {}
                _ = tokio::time::sleep(Duration::from_secs(15)) => {}
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn source_labels_tell_no_store_from_retro() {
        assert_eq!(source_label("emu"), "Sem loja");
        assert_eq!(source_label("retro"), "RetroAchievements");
    }

    #[test]
    fn detects_by_steam_appid_or_exe_name() {
        let mut cache = CachedDetectable::default();
        cache.steam_ids.insert("418370".into());
        cache.exe_names.insert("re7.exe".into());

        assert!(is_detected(&cache, Some("418370"), None));
        assert!(is_detected(&cache, None, Some(r"C:\Games\RE7\RE7.EXE")));
        assert!(!is_detected(&cache, Some("999999"), Some(r"C:\Emu\rpcs3.exe")));
    }

    #[test]
    fn respects_presence_modes() {
        assert!(!should_show_presence("auto", true, true));
        assert!(should_show_presence("auto", false, false));
        assert!(!should_show_presence("non_steam", true, false));
        assert!(should_show_presence("non_steam", false, true));
        assert!(should_show_presence("all", true, true));
    }

    #[test]
    fn builds_idle_activity_for_launcher_screens() {
        let idle = build_idle_activity(
            "Navegando na biblioteca",
            120,
            2218,
            500,
            Some("iSoft"),
            Some("https://avatars.steamstatic.com/abc.jpg"),
        );
        assert_eq!(idle["status_display_type"], 0);
        assert_eq!(idle["details"], "Navegando na biblioteca");
        assert_eq!(idle["state"], "120 jogos • 2.218 conquistas");
        assert_eq!(idle["timestamps"]["start"], 500);
        assert_eq!(
            idle["assets"]["small_image"],
            "https://avatars.steamstatic.com/abc.jpg"
        );
        assert_eq!(idle["assets"]["small_text"], "iSoft • No Orbit");

        let empty = build_idle_activity("No perfil de iSoft", 0, 0, 600, None, None);
        assert_eq!(empty["details"], "No perfil de iSoft");
        assert_eq!(empty["state"], "Sua biblioteca, suas conquistas");
        assert!(empty.get("assets").is_none());
    }

    #[test]
    fn filters_non_game_utilities() {
        assert!(is_non_game_app("Wallpaper Engine", Some("431960"), None));
        assert!(is_non_game_app("Qualquer", None, Some(r"C:\Apps\wallpaper64.exe")));
        assert!(is_non_game_app("OBS Studio", Some("1905180"), None));
        assert!(!is_non_game_app("Resident Evil 7", Some("418370"), Some(r"C:\Games\re7.exe")));
    }

    #[test]
    fn builds_activity_with_progress_and_closed_orbit() {
        let partial = build_activity(
            "Resident Evil 7",
            "steam",
            Some("418370"),
            26,
            58,
            1000,
            Some("iSoft"),
            Some("https://avatars.steamstatic.com/abc.jpg"),
        );
        assert_eq!(partial["status_display_type"], 2);
        assert_eq!(partial["details"], "Resident Evil 7");
        assert_eq!(partial["state"], "26/58 conquistas • 45%");
        assert_eq!(partial["timestamps"]["start"], 1000);
        assert!(partial["assets"]["large_image"]
            .as_str()
            .unwrap()
            .contains("418370"));
        assert_eq!(
            partial["assets"]["small_image"],
            "https://avatars.steamstatic.com/abc.jpg"
        );
        assert_eq!(partial["buttons"][0]["label"], "Ver na Steam");

        let complete = build_activity("PRAGMATA", "emu", None, 35, 35, 2000, None, None);
        assert_eq!(complete["state"], "Órbita fechada • 100%");
        assert!(complete.get("assets").is_none());

        let no_ach = build_activity("ZZZ", "manual", None, 0, 0, 3000, None, None);
        assert_eq!(no_ach["state"], "via Orbit");
    }
}
