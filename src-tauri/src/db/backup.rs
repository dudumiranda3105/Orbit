use super::{Db, migrate, supported_version};
use crate::{AppError, AppResult};
use rusqlite::{Connection, OpenFlags, backup::Backup};
use std::{fs, path::Path, time::Duration};
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

const DATABASE: &str = "orbit.db";
const PENDING: &str = "orbit-restore-pending.db";

fn copy(source: &Connection, target: &mut Connection) -> AppResult<()> {
    Backup::new(source, target)?.run_to_completion(128, Duration::from_millis(10), None)?;
    Ok(())
}

fn snapshot(source: &Connection, path: &Path) -> AppResult<()> {
    let mut target = Connection::open(path)?;
    copy(source, &mut target)?;
    // O arquivo exportado precisa funcionar sozinho, inclusive se a origem usava WAL.
    target.pragma_update_and_check(None, "journal_mode", "DELETE", |_| Ok(()))?;
    Ok(())
}

fn parent(path: &Path) -> AppResult<&Path> {
    path.parent().ok_or_else(|| AppError::Parse("Pasta do banco inválida.".into()))
}

fn publish(file: tempfile::NamedTempFile, path: &Path) -> AppResult<()> {
    file.as_file().sync_all()?;
    file.persist_noclobber(path).map_err(|e| e.error)?;
    Ok(())
}

pub(super) fn automatic(source: &Connection, database: &Path, reason: &str) -> AppResult<()> {
    let dir = parent(database)?.join("backups");
    fs::create_dir_all(&dir)?;
    let file = tempfile::Builder::new()
        .prefix(&format!("orbit-{reason}-"))
        .suffix(".db")
        .tempfile_in(dir)?;
    snapshot(source, file.path())?;
    file.as_file().sync_all()?;
    file.keep().map_err(|e| e.error)?;
    Ok(())
}

fn validate(conn: &Connection) -> AppResult<()> {
    if supported_version(conn)? == 0
        || conn.query_row("PRAGMA integrity_check", [], |row| row.get::<_, String>(0))? != "ok"
    {
        return Err(AppError::Parse("O arquivo não é um backup íntegro do Orbit.".into()));
    }
    let tables: i64 = conn.query_row(
        "SELECT count(*) FROM sqlite_schema WHERE type='table'
         AND name IN ('games','sources','achievements','unlocks','sessions','settings','profile','folders')",
        [],
        |row| row.get(0),
    )?;
    if tables != 8 {
        return Err(AppError::Parse("O arquivo não contém os dados do Orbit.".into()));
    }
    Ok(())
}

fn stage(source: &Path, dir: &Path) -> AppResult<()> {
    let source = Connection::open_with_flags(source, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let file = tempfile::NamedTempFile::new_in(dir)?;
    snapshot(&source, file.path())?;
    {
        let mut candidate = Connection::open(file.path())?;
        candidate.pragma_update(None, "trusted_schema", false)?;
        validate(&candidate)?;
        candidate.pragma_update(None, "foreign_keys", true)?;
        migrate(&mut candidate)?;
    }
    publish(file, &dir.join(PENDING))
}

pub(crate) fn open(dir: &Path) -> AppResult<Db> {
    let database = dir.join(DATABASE);
    let pending = dir.join(PENDING);
    if pending.try_exists()? {
        let source = Connection::open_with_flags(&pending, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        validate(&source)?;
        let mut target = Connection::open(&database)?;
        supported_version(&target)?;
        automatic(&target, &database, "antes-da-restauracao")?;
        copy(&source, &mut target)?;
        drop(source);
        fs::remove_file(pending)?;
    }
    Db::open(&database)
}

#[tauri::command]
pub async fn export_database(app: AppHandle, path: std::path::PathBuf) -> AppResult<()> {
    let file = tempfile::NamedTempFile::new_in(parent(&path)?)?;
    snapshot(&app.state::<crate::commands::Runtime>().db.conn(), file.path())?;
    match publish(file, &path) {
        Err(AppError::Io(e)) if e.kind() == std::io::ErrorKind::AlreadyExists => {
            Err(AppError::Parse("Já existe um arquivo com esse nome. Escolha outro nome para o backup.".into()))
        }
        result => result,
    }
}

#[tauri::command]
pub async fn open_backup_folder(app: AppHandle) -> AppResult<()> {
    let dir = app.path().app_data_dir().map_err(|e| AppError::Api(e.to_string()))?.join("backups");
    fs::create_dir_all(&dir)?;
    app.opener().open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(|e| AppError::Api(e.to_string()))
}

#[tauri::command]
pub async fn restore_database(app: AppHandle, path: std::path::PathBuf) -> AppResult<()> {
    let dir = app.path().app_data_dir().map_err(|e| AppError::Io(std::io::Error::other(e)))?;
    stage(&path, &dir)?;
    app.request_restart();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_existing_data_before_migration_and_rejects_future_versions() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(DATABASE);
        let mut conn = Connection::open(&path).unwrap();
        super::super::migrate_upto(&mut conn, 1).unwrap();
        conn.execute("INSERT INTO games(name,norm_name) VALUES('Jogo','jogo')", []).unwrap();
        drop(conn);
        let db = open(dir.path()).unwrap();
        let backup = fs::read_dir(dir.path().join("backups")).unwrap().next().unwrap().unwrap();
        let before = Connection::open(backup.path()).unwrap();
        assert_eq!(supported_version(&before).unwrap(), 1);
        assert_eq!(before.query_row("SELECT name FROM games", [], |r| r.get::<_, String>(0)).unwrap(), "Jogo");
        db.conn().pragma_update(None, "user_version", 999).unwrap();
        drop(db);
        assert!(open(dir.path()).is_err());
    }

    #[test]
    fn restores_a_snapshot_on_next_open_and_keeps_the_previous_database() {
        let dir = tempfile::tempdir().unwrap();
        let db = open(dir.path()).unwrap();
        db.conn().execute("INSERT INTO games(name,norm_name) VALUES('Antes','antes')", []).unwrap();
        let exported = dir.path().join("export.db");
        snapshot(&db.conn(), &exported).unwrap();
        db.conn().execute("UPDATE games SET name='Depois'", []).unwrap();
        stage(&exported, dir.path()).unwrap();
        drop(db);
        let restored = open(dir.path()).unwrap();
        assert_eq!(restored.conn().query_row("SELECT name FROM games", [], |r| r.get::<_, String>(0)).unwrap(), "Antes");
        assert!(!dir.path().join(PENDING).exists());
        let backup = fs::read_dir(dir.path().join("backups")).unwrap().next().unwrap().unwrap();
        assert_eq!(Connection::open(backup.path()).unwrap().query_row("SELECT name FROM games", [], |r| r.get::<_, String>(0)).unwrap(), "Depois");
    }
}
