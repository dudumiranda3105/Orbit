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
        DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_CAPTION_COLOR,
        DWMWA_USE_IMMERSIVE_DARK_MODE, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND,
    };
    let Some(w) = app.get_webview_window("main") else {
        return;
    };
    let Ok(hwnd) = w.hwnd() else {
        return;
    };
    let hwnd = hwnd.0 as _;
    let corner: u32 = DWMWCP_ROUND as u32;
    let dark: u32 = 1;
    let caption: u32 = 0x00000000;
    let border: u32 = 0x001a1a1a;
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
            DWMWA_CAPTION_COLOR as u32,
            (&caption as *const u32).cast(),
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
fn unlocked(app: &AppHandle, u: watcher::NewUnlock) -> AppResult<()> {
    let state = app.state::<Runtime>();
    let db = &state.db;
    if let Some(row) = db::achievements::for_game(db, u.game_id)?
        .into_iter()
        .find(|a| a.id == u.achievement_id && !a.notified)
    {
        let a = commands::view(db, row)?;
        let _ = app.emit("unlock", &a);
        let _ = app.emit("library-changed", ());
        toast::show(app, &a, &commands::prefs(db)?)?;
        db::achievements::mark_notified(db, a.id)?;
    }
    Ok(())
}
fn background(handle: AppHandle) {
    let state = handle.state::<Runtime>();
    let db = state.db.clone();
    tracker::run_tracker(db.clone(), handle.clone());
    tauri::async_runtime::spawn(async move {
        let callback = handle.clone();
        let setup = commands::watch_paths(&db).and_then(|paths| {
            watcher::AchievementWatcher::start(db.clone(), paths, move |u| {
                if let Err(e) = unlocked(&callback, u) {
                    eprintln!("Orbit: {e}");
                }
            })
        });
        match setup {
            Ok(w) => *handle.state::<Runtime>().watcher.lock().unwrap() = Some(w),
            Err(e) => eprintln!("Orbit: {e}"),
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
            commands::sync_now
        ])
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let db = Arc::new(db::Db::open(&dir.join("orbit.db"))?);
            let s = commands::prefs(&db)?;
            app.manage(Runtime {
                db,
                watcher: Mutex::new(None),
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
