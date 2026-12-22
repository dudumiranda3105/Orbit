use serde::{Serialize, Serializer};

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("erro no banco de dados: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("erro de arquivo: {0}")]
    Io(#[from] std::io::Error),
    #[error("erro de rede: {0}")]
    Http(#[from] reqwest::Error),
    #[error("{0}")]
    Parse(String),
    #[error("não encontrado: {0}")]
    NotFound(String),
    #[error("erro nas credenciais: {0}")]
    Secret(String),
    #[error("{0}")]
    Api(String),
}

pub type AppResult<T> = Result<T, AppError>;

/// Os comandos do Tauri devolvem o erro ao frontend como texto.
impl Serialize for AppError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        // Único ponto por onde passa todo erro de comando mostrado na tela.
        let message = self.to_string();
        crate::logfile::record(&format!("Comando: {message}"));
        serializer.serialize_str(&message)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_error_serializes_as_message() {
        let json = serde_json::to_string(&AppError::NotFound("jogo 7".into())).unwrap();
        assert!(json.contains("jogo 7"));
    }
}
