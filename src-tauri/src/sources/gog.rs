//! Jogos instalados pelo GOG Galaxy, lidos de `galaxy-2.0.db` (somente leitura).
//!
//! Inspeção do banco real: NÃO FEITA. O arquivo `C:\ProgramData\GOG.com\Galaxy\storage\galaxy-2.0.db`
//! não existe na máquina de desenvolvimento, então o esquema abaixo vem do conhecimento público
//! do Galaxy 2.0 e NÃO foi verificado:
//!   - InstalledBaseProducts(productId, installationPath): jogos instalados
//!   - LimitedDetails(productId, title): título
//!   - PlayTasks(id, productId, isPrimary) + PlayTaskLaunchParameters(playTaskId, executablePath)
//!   - GameTimes(productId, minutesInGame): minutos jogados
//!   - ProductsToReleaseKeys: não usada aqui
//! Conquistas: nenhuma tabela de conquistas foi confirmada, então não há `gog::achievements`.

use std::path::{Path, PathBuf};

use rusqlite::{Connection, OpenFlags};

use crate::error::AppResult;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GogGame {
    pub product_id: i64,
    pub name: String,
    pub install_dir: PathBuf,
    pub exe: Option<PathBuf>,
    pub minutes: Option<i64>,
}

/// Caminho padrão do banco do GOG Galaxy.
pub const DEFAULT_DB_PATH: &str = r"C:\ProgramData\GOG.com\Galaxy\storage\galaxy-2.0.db";

pub fn installed_games(db_path: &Path) -> AppResult<Vec<GogGame>> {
    if !db_path.exists() {
        return Ok(Vec::new());
    }
    let conn = Connection::open_with_flags(db_path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let mut stmt = conn.prepare(
        "SELECT ip.productId,
                COALESCE(ld.title, CAST(ip.productId AS TEXT)),
                ip.installationPath,
                (SELECT ptl.executablePath
                   FROM PlayTasks pt
                   JOIN PlayTaskLaunchParameters ptl ON ptl.playTaskId = pt.id
                  WHERE pt.productId = ip.productId AND pt.isPrimary = 1
                  LIMIT 1),
                gt.minutesInGame
           FROM InstalledBaseProducts ip
           LEFT JOIN LimitedDetails ld ON ld.productId = ip.productId
           LEFT JOIN GameTimes gt ON gt.productId = ip.productId
          ORDER BY 2",
    )?;
    let games = stmt
        .query_map([], |row| {
            let install_dir = PathBuf::from(row.get::<_, Option<String>>(2)?.unwrap_or_default());
            let exe = row
                .get::<_, Option<String>>(3)?
                .map(|e| install_dir.join(e));
            Ok(GogGame {
                product_id: row.get(0)?,
                name: row.get(1)?,
                install_dir,
                exe,
                minutes: row.get(4)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(games)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Cria um banco temporário com as tabelas mínimas (esquema público, não verificado).
    fn criar_banco(dir: &Path) -> PathBuf {
        let path = dir.join("galaxy-2.0.db");
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch(
            r#"CREATE TABLE InstalledBaseProducts (productId INTEGER PRIMARY KEY, installationPath TEXT);
             CREATE TABLE LimitedDetails (productId INTEGER PRIMARY KEY, title TEXT);
             CREATE TABLE PlayTasks (id INTEGER PRIMARY KEY, productId INTEGER, isPrimary INTEGER);
             CREATE TABLE PlayTaskLaunchParameters (playTaskId INTEGER, executablePath TEXT);
             CREATE TABLE GameTimes (productId INTEGER PRIMARY KEY, minutesInGame INTEGER);

             INSERT INTO InstalledBaseProducts VALUES (1001, 'D:\Jogos\Ação 2\Call of Duty® 4');
             INSERT INTO InstalledBaseProducts VALUES (1002, 'E:\GOG\Fake Game');
             INSERT INTO LimitedDetails VALUES (1001, 'Call of Duty® 4 (fixture)');
             INSERT INTO LimitedDetails VALUES (1002, 'Fake Game (fixture)');
             INSERT INTO PlayTasks VALUES (1, 1001, 1);
             INSERT INTO PlayTaskLaunchParameters VALUES (1, 'bin\cod4.exe');
             INSERT INTO GameTimes VALUES (1001, 615);"#,
        )
        .unwrap();
        path
    }

    #[test]
    fn gog_reads_installed_games() {
        let dir = tempfile::tempdir().unwrap();
        let db = criar_banco(dir.path());

        let games = installed_games(&db).unwrap();
        assert_eq!(games.len(), 2);

        let cod = games.iter().find(|g| g.product_id == 1001).unwrap();
        assert_eq!(cod.name, "Call of Duty® 4 (fixture)");
        assert_eq!(cod.install_dir, PathBuf::from(r"D:\Jogos\Ação 2\Call of Duty® 4"));
        assert_eq!(
            cod.exe,
            Some(PathBuf::from(r"D:\Jogos\Ação 2\Call of Duty® 4\bin\cod4.exe"))
        );
        assert_eq!(cod.minutes, Some(615));

        let fake = games.iter().find(|g| g.product_id == 1002).unwrap();
        assert_eq!(fake.exe, None);
        assert_eq!(fake.minutes, None);
    }

    #[test]
    fn gog_missing_database_means_no_games() {
        let games = installed_games(Path::new(r"Z:\nao-existe\galaxy-2.0.db")).unwrap();
        assert!(games.is_empty());
    }

    #[test]
    fn gog_never_writes_to_the_database() {
        let dir = tempfile::tempdir().unwrap();
        let db = criar_banco(dir.path());
        let _ = installed_games(&db).unwrap();
        let conn = Connection::open(&db).unwrap();
        let n: i64 = conn
            .query_row("SELECT COUNT(*) FROM InstalledBaseProducts", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 2);
    }
}
