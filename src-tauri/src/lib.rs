mod db;
mod error;
mod sources;
mod artwork;
mod secrets;
mod emu;

pub use error::{AppError, AppResult};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[allow(dead_code)]
mod merge;
#[allow(dead_code)]
mod sync;

#[allow(dead_code)]
mod watcher;
#[allow(dead_code)]
mod tracker;
#[allow(dead_code)]
mod stats;
