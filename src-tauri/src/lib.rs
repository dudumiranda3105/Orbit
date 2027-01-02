#[macro_use]
mod logfile;
mod artwork;
mod commands;
mod db;
mod discord;
mod emu;
mod logship;
mod error;
mod identify;
mod merge;
mod orbit_games;
mod retro;
mod secrets;
mod sources;
mod stats;
mod sync;
mod toast;
mod tracker;
mod updates;
mod watcher;
use commands::Runtime;
pub use error::{AppError, AppResult};
use sources::steam_api::{SteamApi, SteamPublic};
use std::{
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

#[tauri::command]
fn hide_to_tray(app: AppHandle) -> AppResult<()> {
    if let Some(w) = app.get_webview_window("main") {
        w.hide().map_err(|e| AppError::Api(e.to_string()))?;
    }
    Ok(())
}
#[cfg(target_os = "windows")]
fn style_main_window(app: &AppHandle) {
    use windows_sys::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_COLOR_NONE, DWMWA_USE_IMMERSIVE_DARK_MODE,
        DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND,
    };
    let Some(w) = app.get_webview_window("main") else {
        return;
    };
    let Ok(hwnd) = w.hwnd() else {
        return;
    };
    let hwnd = hwnd.0 as _;
    let corner: u32 = DWMWCP_DONOTROUND as u32;
    let dark: u32 = 1;
    let border: u32 = DWMWA_COLOR_NONE;
    unsafe {
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE as u32,
            (&corner as *const u32).cast(),
            std::mem::size_of::<u32>() as u32,
        );
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_USE_IMMERSIVE_DARK_MODE as u32,
            (&dark as *const u32).cast(),
            std::mem::size_of::<u32>() as u32,
        );
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_BORDER_COLOR as u32,
            (&border as *const u32).cast(),
            std::mem::size_of::<u32>() as u32,
        );
    }
}
#[cfg(not(target_os = "windows"))]
fn style_main_window(_app: &AppHandle) {}
fn reveal(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.emit("orbit-reveal", ());
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}
fn unlocked(app: &AppHandle, events: Vec<watcher::NewUnlock>) -> AppResult<()> {
    let state = app.state::<Runtime>();
    let res = dispatch(
        &state.db,
        events,
        |name, value| {
            if let Some(a) = value {
                let _ = app.emit(name, a);
            } else {
                let _ = app.emit(name, ());
            }
        },
        |a, s| toast::show(app, a, s),
    );
    state.discord.notify();
    res
}

/// Quanto o aviso espera pelo nome e ícone da Steam antes de sair como está.
const NAMES_LIMIT: Duration = Duration::from_secs(6);

/// Um save novo chega só com nomes técnicos: busca a lista dos jogos do lote que precisam.
async fn name_unlocks(
    db: &db::Db,
    events: &[watcher::NewUnlock],
    api: Option<&SteamApi>,
    user: Option<&str>,
    public: &SteamPublic,
    limit: Duration,
) {
    let mut games: Vec<i64> = vec![];
    for e in events {
        let unnamed = db.conn().query_row(
            "SELECT a.name=a.api_name OR g.name='Jogo '||coalesce(g.steam_appid,'')
             FROM achievements a JOIN games g ON g.id=a.game_id WHERE a.id=?1",
            [e.achievement_id],
            |r| r.get::<_, bool>(0),
        );
        if unnamed.unwrap_or(false) && !games.contains(&e.game_id) {
            games.push(e.game_id);
        }
    }
    let fetch = async {
        for game in games {
            if let Err(e) = emu::metadata::complete_list(db, api, user, public, game).await {
                log_error!("Orbit: conquistas do jogo {game}: {e}");
            }
        }
    };
    if tokio::time::timeout(limit, fetch).await.is_err() {
        log_error!("Orbit: a Steam demorou e o aviso saiu sem completar os nomes");
    }
}

/// Chamado pela thread do observador, às vezes com ele travado: só agenda o aviso.
fn announce(app: AppHandle, events: Vec<watcher::NewUnlock>) {
    tauri::async_runtime::spawn(async move {
        let db = app.state::<Runtime>().db.clone();
        let user = commands::prefs(&db).ok().and_then(|s| s.steam_id);
        let api = commands::steam().unwrap_or_else(|e| {
            log_error!("Orbit: {e}");
            None
        });
        let public = SteamPublic::default();
        name_unlocks(&db, &events, api.as_ref(), user.as_deref(), &public, NAMES_LIMIT).await;
        if let Err(e) = unlocked(&app, events) {
            log_error!("Orbit: {e}");
        }
    });
}

fn dispatch(
    db: &db::Db,
    events: Vec<watcher::NewUnlock>,
    mut emit: impl FnMut(&'static str, Option<&commands::AchievementView>),
    mut show: impl FnMut(&commands::AchievementView, &commands::Settings) -> AppResult<()>,
) -> AppResult<()> {
    let prefs = commands::prefs(db).unwrap_or_else(|e| {
        log_error!("Orbit: {e}");
        commands::Settings::default()
    });
    watcher::deliver(db, events, |notice| {
        let a = match notice {
            watcher::Notice::One(a) => a.clone(),
            watcher::Notice::Group { game_name, count } => toast::grouped(game_name, *count),
        };
        emit("unlock", Some(&a));
        emit("library-changed", None);
        show(&a, &prefs)
    })
}

fn refresh_folders(
    lock: &Mutex<Option<watcher::AchievementWatcher>>,
    paths: impl FnOnce() -> AppResult<Vec<std::path::PathBuf>>,
) -> AppResult<()> {
    let mut guard = lock.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(w) = guard.as_mut() {
        w.set_folders(paths()?);
    }
    Ok(())
}
fn background(handle: AppHandle) {
    let state = handle.state::<Runtime>();
    let db = state.db.clone();
    let rpc = state.discord.clone();
    if let Ok(dir) = handle.path().app_data_dir() {
        discord::run_worker(db.clone(), rpc, dir);
    }
    tracker::run_tracker(db.clone(), handle.clone());
    logship::run_worker(db.clone());
    orbit_games::run(handle.clone());
    tauri::async_runtime::spawn(async move {
        commands::look_for_emulator_folders(handle.clone()).await;
        if let Err(e) = refresh_folders(&handle.state::<Runtime>().watcher, || {
            commands::watch_paths(&db)
        }) {
            log_error!("Orbit: {e}");
        }
        if let Err(e) = commands::synchronize(handle.clone(), true, false).await {
            log_error!("Orbit: {e}");
        }
        tauri::async_runtime::spawn(retro::run(handle.clone()));
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(300)).await;
            if let Err(e) = commands::synchronize(handle.clone(), false, false).await {
                log_error!("Orbit: {e}");
            }
        }
    });
}
pub fn run() {
    logfile::init();
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| reveal(app)))
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .arg("--hidden")
                .build(),
        )
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            hide_to_tray,
            db::backup::export_database,
            db::backup::open_backup_folder,
            db::backup::restore_database,
            updates::check_update,
            updates::install_update,
            commands::home,
            commands::list_games,
            commands::get_game,
            commands::update_game,
            commands::split_source,
            commands::launch_game,
            commands::open_game_folder,
            commands::open_log_folder,
            commands::log_frontend_error,
            commands::set_log_webhook,
            commands::log_webhook_status,
            commands::detect_pc_specs,
            commands::install_game,
            commands::recent_unlocks,
            commands::unlock_timeline,
            commands::achievements_overview,
            commands::recent_sessions,
            commands::get_profile,
            commands::update_profile,
            commands::set_setup,
            commands::get_stats,
            commands::get_settings,
            commands::set_settings,
            commands::set_discord_screen,
            commands::read_avatar_file,
            commands::set_discord_avatar_url,
            commands::unlink_steam_account,
            commands::skip_local_steam,
            commands::set_secret,
            commands::steam_family_qr_begin,
            commands::steam_family_qr_poll,
            commands::steam_family_disconnect,
            commands::account_status,
            commands::list_folders,
            commands::orbit_games_suggestion,
            commands::create_orbit_games,
            commands::add_folder,
            commands::set_folder_enabled,
            commands::remove_folder,
            commands::inspect_exe,
            commands::identify_game,
            commands::set_game_appid,
            commands::dismiss_identify,
            commands::add_manual_game,
            commands::search_covers,
            commands::pick_image,
            commands::test_toast,
            commands::sync_now,
            commands::detect_steam,
            commands::retro_connect,
            commands::retro_disconnect,
            commands::retro_sync,
            commands::open_retro_page
        ])
        .setup(|app| {
            logfile::record(concat!("Orbit ", env!("CARGO_PKG_VERSION"), " iniciado"));
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let db = match db::backup::open(&dir) {
                Ok(db) => Arc::new(db),
                Err(e) => {
                    log_error!("Orbit: {e}");
                    let handle = app.handle().clone();
                    app.dialog()
                        .message(e.to_string())
                        .title("Orbit não conseguiu abrir os dados")
                        .kind(MessageDialogKind::Error)
                        .show(move |_| handle.exit(1));
                    return Ok(());
                }
            };
            let s = commands::prefs(&db)?;
            let autostart_chosen = commands::autostart_chosen(&db)?;
            let callback = app.handle().clone();
            // Criado vazio já aqui: pastas adicionadas antes do segundo plano começar não se perdem.
            let mut w = watcher::AchievementWatcher::new(db.clone(), move |events| {
                announce(callback.clone(), events)
            });
            let absent = emu::places::known_places()
                .into_iter()
                .filter(|p| !p.is_dir())
                .collect();
            w.opened(chrono::Utc::now().timestamp(), absent);
            app.manage(Runtime {
                db,
                playing_since: w.since(),
                watcher: Mutex::new(Some(w)),
                playing: Mutex::new(vec![]),
                discord: Arc::new(discord::DiscordRpc::new()),
                syncing: tokio::sync::Mutex::new(()),
                public: Default::default(),
            });
            let open = MenuItem::with_id(app, "open", "Abrir Orbit", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Sair", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &quit])?;
            TrayIconBuilder::new()
                .icon(app.default_window_icon().ok_or("Ícone ausente")?.clone())
                .tooltip("Orbit")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => reveal(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if matches!(
                        event,
                        TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        }
                    ) {
                        reveal(tray.app_handle())
                    }
                })
                .build(app)?;
            if autostart_chosen && let Err(e) = commands::autostart(app.handle(), s.autostart) {
                log_error!("Orbit: {e}");
            }
            style_main_window(app.handle());
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.center();
            }
            if !std::env::args().any(|a| a == "--hidden") {
                reveal(app.handle());
            }
            background(app.handle().clone());
            Ok(())
        })
        .on_window_event(|w, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                if w.label() == "main" {
                    let _ = w.emit("orbit-request-close", ());
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("Falha ao abrir o Orbit");
}

#[cfg(test)]
mod regression_tests {
    use super::*;
    #[test]
    fn regression_preferences_failure_still_dispatches_events() {
        let db = db::Db::open_in_memory().unwrap();
        db.conn()
            .execute_batch(
                "INSERT INTO settings VALUES('settings','bad json');
        INSERT INTO games(id,name,norm_name) VALUES(1,'A','a');
        INSERT INTO achievements(id,game_id,api_name,name) VALUES(1,1,'A','A');
        INSERT INTO unlocks VALUES(1,1,'emu',0);",
            )
            .unwrap();
        let mut signals = vec![];
        let mut sent = false;
        dispatch(
            &db,
            vec![watcher::NewUnlock {
                achievement_id: 1,
                game_id: 1,
            }],
            |name, _| signals.push(name),
            |_, s| {
                sent = s.notify_card;
                Ok(())
            },
        )
        .unwrap();
        assert!(sent);
        assert_eq!(signals, ["unlock", "library-changed"]);
    }

    fn unnamed_unlock() -> (db::Db, Vec<watcher::NewUnlock>) {
        let db = db::Db::open_in_memory().unwrap();
        db.conn()
            .execute_batch(
                "INSERT INTO games(id,name,norm_name,steam_appid) VALUES(1,'Jogo 42','jogo 42',42);
        INSERT INTO sources(game_id,kind,store_id) VALUES(1,'emu','RUNE:42');
        INSERT INTO achievements(id,game_id,api_name,name) VALUES(1,1,'WIN','WIN');
        INSERT INTO unlocks VALUES(1,1,'emu',0);",
            )
            .unwrap();
        (db, vec![watcher::NewUnlock { achievement_id: 1, game_id: 1 }])
    }

    async fn announced(
        s: &httpmock::MockServer,
        limit: Duration,
    ) -> Vec<commands::AchievementView> {
        let (db, events) = unnamed_unlock();
        let public = SteamPublic::new(&s.base_url(), &s.base_url());
        name_unlocks(&db, &events, None, None, &public, limit).await;
        let mut shown = vec![];
        dispatch(&db, events, |_, _| {}, |a, _| {
            shown.push(a.clone());
            Ok(())
        })
        .unwrap();
        shown
    }

    async fn steam_server(delay: Duration) -> httpmock::MockServer {
        let s = httpmock::MockServer::start_async().await;
        // A loja não conhece o número: o título vem da lista.
        s.mock_async(|w, t| {
            w.path("/IStoreBrowseService/GetItems/v1/");
            t.status(200).body(r#"{"response":{}}"#);
        })
        .await;
        s.mock_async(|w, t| {
            w.path("/IPlayerService/GetGameAchievements/v1/");
            t.status(200).delay(delay).body(r#"{"response":{"achievements":[
                {"internal_name":"WIN","localized_name":"Vencer","icon":"a.jpg","icon_gray":"b.jpg","hidden":false,"player_percent_unlocked":"12.5"}
            ]}}"#);
        })
        .await;
        s.mock_async(|w, t| {
            w.path("/stats/42/achievements/");
            t.status(200)
                .body("<playerstats><game><gameName>Nome XML</gameName></game></playerstats>");
        })
        .await;
        s
    }

    #[tokio::test]
    async fn notice_carries_the_achievement_name_and_icon() {
        let s = steam_server(Duration::ZERO).await;
        let shown = announced(&s, Duration::from_secs(6)).await;
        assert_eq!(shown.len(), 1);
        assert_eq!((shown[0].name.as_str(), shown[0].game_name.as_str()), ("Vencer", "Nome XML"));
        assert!(shown[0].icon.as_deref().is_some_and(|i| i.ends_with("42/a.jpg")));
    }

    #[tokio::test]
    async fn the_notice_does_not_wait_for_the_name_repair() {
        let s = steam_server(Duration::ZERO).await;
        let (db, events) = unnamed_unlock();
        db.conn().execute("UPDATE games SET name='Meu', norm_name='meu'", []).unwrap();
        let public = SteamPublic::new(&s.base_url(), &s.base_url());
        name_unlocks(&db, &events, None, None, &public, Duration::from_secs(6)).await;
        assert_eq!(db::settings::get::<i64>(&db, "storeName:1").unwrap(), None);
    }

    #[tokio::test]
    async fn notice_still_shows_when_steam_does_not_answer() {
        let s = steam_server(Duration::from_secs(5)).await;
        let started = std::time::Instant::now();
        let shown = announced(&s, Duration::from_millis(200)).await;
        assert!(started.elapsed() < Duration::from_secs(3));
        assert_eq!(shown.len(), 1);
        assert_eq!(shown[0].name, "WIN");
    }

    #[tokio::test]
    async fn notice_keeps_the_list_when_only_the_title_is_slow() {
        let s = httpmock::MockServer::start_async().await;
        s.mock_async(|w, t| {
            w.path("/IPlayerService/GetGameAchievements/v1/");
            t.status(200).body(
                r#"{"response":{"achievements":[{"internal_name":"WIN","localized_name":"Vencer"}]}}"#,
            );
        })
        .await;
        s.mock_async(|w, t| {
            w.path("/stats/42/achievements/");
            t.status(200).delay(Duration::from_secs(5)).body("<playerstats/>");
        })
        .await;
        let shown = announced(&s, Duration::from_millis(1500)).await;
        assert_eq!(shown.len(), 1);
        assert_eq!(shown[0].name, "Vencer");
    }

    #[test]
    fn regression_paths_read_under_watcher_lock() {
        let db = Arc::new(db::Db::open_in_memory().unwrap());
        let w = watcher::AchievementWatcher::new(db.clone(), |_| {});
        let lock = Mutex::new(Some(w));
        let mut read = false;
        refresh_folders(&lock, || {
            assert!(lock.try_lock().is_err());
            read = true;
            Ok(vec![])
        })
        .unwrap();
        assert!(read);
    }
}
