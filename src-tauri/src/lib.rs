#[macro_use]
mod logfile;
mod artwork;
mod commands;
mod db;
mod discord;
mod emu;
mod logship;
mod error;
mod merge;
mod secrets;
mod sources;
mod stats;
mod sync;
mod toast;
mod tracker;
mod watcher;
use commands::Runtime;
pub use error::{AppError, AppResult};
use std::sync::{Arc, Mutex};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager,
};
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
    tauri::async_runtime::spawn(async move {
        if let Err(e) = refresh_folders(&handle.state::<Runtime>().watcher, || {
            commands::watch_paths(&db)
        }) {
            log_error!("Orbit: {e}");
        }
        if let Err(e) = commands::synchronize(handle.clone(), true, false).await {
            log_error!("Orbit: {e}");
        }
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
        .invoke_handler(tauri::generate_handler![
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
            commands::set_secret,
            commands::steam_family_qr_begin,
            commands::steam_family_qr_poll,
            commands::steam_family_disconnect,
            commands::account_status,
            commands::list_folders,
            commands::add_folder,
            commands::set_folder_enabled,
            commands::remove_folder,
            commands::inspect_exe,
            commands::add_manual_game,
            commands::search_covers,
            commands::pick_image,
            commands::test_toast,
            commands::sync_now,
            commands::detect_steam
        ])
        .setup(|app| {
            logfile::record(concat!("Orbit ", env!("CARGO_PKG_VERSION"), " iniciado"));
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let db = Arc::new(db::Db::open(&dir.join("orbit.db"))?);
            let s = commands::prefs(&db)?;
            let callback = app.handle().clone();
            // Criado vazio já aqui: pastas adicionadas antes do segundo plano começar não se perdem.
            let w = watcher::AchievementWatcher::new(db.clone(), move |events| {
                if let Err(e) = unlocked(&callback, events) {
                    log_error!("Orbit: {e}");
                }
            });
            app.manage(Runtime {
                db,
                watcher: Mutex::new(Some(w)),
                playing: Mutex::new(vec![]),
                discord: Arc::new(discord::DiscordRpc::new()),
                syncing: tokio::sync::Mutex::new(()),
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
            if let Err(e) = commands::autostart(app.handle(), s.autostart) {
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
                let _ = w.hide();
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
