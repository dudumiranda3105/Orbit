//! Chaves de API no Gerenciador de Credenciais do Windows (serviço `orbit`).

use crate::error::{AppError, AppResult};
use keyring::{Entry, Error as KeyringError};

const SERVICE: &str = "orbit";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SecretKey {
    SteamApiKey,
    SteamFamilyToken,
    SteamFamilyRefreshToken,
    SteamGridDbKey,
    LogWebhook,
    RetroKey,
}

impl SecretKey {
    fn user_name(self) -> &'static str {
        match self {
            Self::SteamApiKey => "steam_api_key",
            Self::SteamFamilyToken => "steam_family_token",
            Self::SteamFamilyRefreshToken => "steam_family_refresh_token",
            Self::SteamGridDbKey => "steamgriddb_api_key",
            Self::LogWebhook => "log_webhook",
            Self::RetroKey => "retroachievements_key",
        }
    }
}

pub fn set(key: SecretKey, value: &str) -> AppResult<()> {
    set_for(key.user_name(), value)
}

pub fn get(key: SecretKey) -> AppResult<Option<String>> {
    get_for(key.user_name())
}

pub fn delete(key: SecretKey) -> AppResult<()> {
    delete_for(key.user_name())
}

fn set_for(user: &str, value: &str) -> AppResult<()> {
    Entry::new(SERVICE, user)
        .and_then(|entry| entry.set_password(value))
        .map_err(secret_error)
}

fn get_for(user: &str) -> AppResult<Option<String>> {
    let entry = Entry::new(SERVICE, user).map_err(secret_error)?;
    match entry.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(KeyringError::NoEntry) => Ok(None),
        Err(e) => Err(secret_error(e)),
    }
}

fn delete_for(user: &str) -> AppResult<()> {
    let entry = Entry::new(SERVICE, user).map_err(secret_error)?;
    match entry.delete_credential() {
        Ok(()) | Err(KeyringError::NoEntry) => Ok(()),
        Err(e) => Err(secret_error(e)),
    }
}

/// Só o texto do erro do keyring, nunca o valor guardado.
fn secret_error(e: KeyringError) -> AppError {
    AppError::Secret(e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secret_keys_use_orbit_service_and_expected_names() {
        assert_eq!(SERVICE, "orbit");
        assert_eq!(SecretKey::SteamApiKey.user_name(), "steam_api_key");
        assert_eq!(SecretKey::SteamGridDbKey.user_name(), "steamgriddb_api_key");
    }

    /// Usa o Gerenciador de Credenciais de verdade. Rodar à mão:
    /// `cargo test --manifest-path src-tauri/Cargo.toml secrets_roundtrip -- --ignored`
    /// Usa um nome de teste, para não mexer na chave real do usuário.
    #[test]
    #[ignore]
    fn secrets_roundtrip() {
        let user = "orbit_test_roundtrip";
        delete_for(user).unwrap();
        assert_eq!(get_for(user).unwrap(), None);

        set_for(user, "valor-de-teste").unwrap();
        assert_eq!(get_for(user).unwrap().as_deref(), Some("valor-de-teste"));

        delete_for(user).unwrap();
        assert_eq!(get_for(user).unwrap(), None);
    }
}
