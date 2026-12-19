mod artwork;
mod commands;
mod db;
mod emu;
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
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}
fn unlocked(app: &AppHandle, events: Vec<watcher::NewUnlock>) -> AppResult<()> {
    let state = app.state::<Runtime>();
    let db = state.db.clone();
    // Sem preferências o aviso falha, mas os desbloqueios ainda são marcados como notificados.
    let prefs = commands::prefs(&db).map_err(|e| AppError::Parse(e.to_string()));
    watcher::deliver(&db, events, |notice| {
        let prefs = prefs.as_ref().map_err(|e| AppError::Parse(e.to_string()))?;
        let a = match notice {
            watcher::Notice::One(a) => {
                let _ = app.emit("unlock", a);
                a.clone()
            }
            watcher::Notice::Group { game_name, count } => toast::grouped(game_name, *count),
        };
        let _ = app.emit("library-changed", ());
        toast::show(app, &a, prefs)
    })
}
fn background(handle: AppHandle) {
    let state = handle.state::<Runtime>();
    let db = state.db.clone();
    tracker::run_tracker(db.clone(), handle.clone());
    tauri::async_runtime::spawn(async move {
        // O observador já existe (criado no setup); aqui só entram as pastas salvas.
        let paths = commands::watch_paths(&db).unwrap_or_else(|e| {
            eprintln!("Orbit: {e}");
            vec![]
        });
        if let Some(w) = handle
            .state::<Runtime>()
            .watcher
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_mut()
        {
            w.set_folders(paths);
        }
        if let Err(e) = commands::synchronize(handle.clone(), true).await {
            eprintln!("Orbit: {e}");
        }
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(1800)).await;
            let active = handle.state::<Runtime>().playing.lock().unwrap().clone();
            if active.iter().any(|(id, source)| {
                db::games::sources_of(&db, *id)
                    .is_ok_and(|s| s.iter().any(|v| v.id == *source && v.kind == "steam"))
            }) {
                if let Err(e) = commands::synchronize(handle.clone(), false).await {
                    eprintln!("Orbit: {e}");
                }
            }
        }
    });
}
pub fn run() {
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
            commands::unlink_steam_account,
            commands::set_secret,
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
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let db = Arc::new(db::Db::open(&dir.join("orbit.db"))?);
            let s = commands::prefs(&db)?;
            let callback = app.handle().clone();
            // Criado vazio já aqui: pastas adicionadas antes do segundo plano começar não se perdem.
            let w = watcher::AchievementWatcher::new(db.clone(), move |events| {
                if let Err(e) = unlocked(&callback, events) {
                    eprintln!("Orbit: {e}");
                }
            });
            app.manage(Runtime {
                db,
                watcher: Mutex::new(Some(w)),
                playing: Mutex::new(vec![]),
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
                eprintln!("Orbit: {e}");
            }
            style_main_window(app.handle());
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
