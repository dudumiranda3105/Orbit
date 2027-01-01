use crate::{AppError, AppResult};
use serde::Serialize;
use std::time::Duration;
use tauri::AppHandle;
use tauri_plugin_updater::{Update, UpdaterExt};

const FEED: &str = "https://github.com/dudumiranda3105/Orbit/releases/latest/download/latest.json";
const PUBLIC_KEY: Option<&str> = option_env!("ORBIT_UPDATER_PUBLIC_KEY");
static INSTALLING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[derive(Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum UpdateStatus {
    Unconfigured,
    Current,
    Available { version: String },
}

async fn latest(app: &AppHandle, key: &str, timeout: Duration) -> AppResult<Option<Update>> {
    app.updater_builder()
        .pubkey(key)
        .timeout(timeout)
        .endpoints(vec![FEED.parse().expect("endereço fixo do updater")])
        .and_then(|builder| builder.build())
        .map_err(|e| AppError::Api(e.to_string()))?
        .check()
        .await
        .map_err(|e| AppError::Api(e.to_string()))
}

#[tauri::command]
pub async fn check_update(app: AppHandle) -> AppResult<UpdateStatus> {
    let Some(key) = PUBLIC_KEY.map(str::trim).filter(|key| !key.is_empty()) else {
        return Ok(UpdateStatus::Unconfigured);
    };
    Ok(match latest(&app, key, Duration::from_secs(15)).await? {
        Some(update) => UpdateStatus::Available { version: update.version },
        None => UpdateStatus::Current,
    })
}

#[tauri::command]
pub async fn install_update(app: AppHandle, version: String) -> AppResult<()> {
    let _install = INSTALLING.try_lock()
        .map_err(|_| AppError::Api("Já existe uma atualização em andamento.".into()))?;
    let key = PUBLIC_KEY.map(str::trim).filter(|key| !key.is_empty())
        .ok_or_else(|| AppError::Api("Atualizador indisponível nesta instalação.".into()))?;
    let update = latest(&app, key, Duration::from_secs(300)).await?.filter(|update| update.version == version)
        .ok_or_else(|| AppError::Api("A versão disponível mudou. Verifique novamente.".into()))?;
    update.download_and_install(|_, _| {}, || {}).await
        .map_err(|e| AppError::Api(e.to_string()))?;
    Ok(())
}
