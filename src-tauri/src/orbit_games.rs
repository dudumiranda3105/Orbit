//! A pasta OrbitGames: o jogo copiado para lá aparece sozinho na Biblioteca.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::fs;
use std::os::windows::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime};

use rusqlite::OptionalExtension;
use tauri::{AppHandle, Emitter, Manager};

use crate::commands::{self, Runtime};
use crate::db::{folders, folders::FolderRow, settings, Db};
use crate::sources::folders as scan;
use crate::tracker::normalized;
use crate::{sync, AppError, AppResult};

/// Chave em `settings` com o id da pasta em `folders`.
const KEY: &str = "orbitGames";
const EVERY: Duration = Duration::from_secs(10);
/// Tempo que a pasta precisa ficar parada antes de virar jogo.
const SETTLE: Duration = Duration::from_secs(30);

/// De quanto em quanto tempo reler por inteiro uma pasta que não virou jogo.
const RECHECK: Duration = Duration::from_secs(60);

/// Subpastas novas à espera de parar de mudar.
#[derive(Default)]
pub struct Watch {
    pending: HashMap<PathBuf, Pending>,
    /// Subpastas só com instalador, para avisar a tela quando a lista mudar.
    installers: BTreeSet<PathBuf>,
}

struct Pending {
    found: Signature,
    since: Instant,
    /// Arquivo que ainda estava em uso: é o primeiro a ser testado na volta seguinte.
    busy: Option<PathBuf>,
    rejected: Option<Rejected>,
}

/// Parada, mas sem `.exe` de jogo.
#[derive(Clone, Copy)]
struct Rejected {
    /// Só o primeiro nível, barato de ler.
    top: Signature,
    at: Instant,
    installer: bool,
}

#[derive(Debug, Default, Clone, Copy, PartialEq)]
struct Signature {
    files: u64,
    bytes: u64,
    newest: Option<SystemTime>,
}

#[derive(Debug, Default)]
pub struct Tick {
    /// Jogos que entraram nesta volta.
    pub added: Vec<i64>,
    pub changed: bool,
}

pub fn current(db: &Db) -> AppResult<Option<FolderRow>> {
    let Some(id) = settings::get::<Option<i64>>(db, KEY)?.flatten() else {
        return Ok(None);
    };
    Ok(folders::list(db, "games")?.into_iter().find(|f| f.id == id))
}

/// Ao remover a pasta do cadastro. Nenhum arquivo é apagado.
pub fn forget(db: &Db, id: i64) -> AppResult<()> {
    if settings::get::<Option<i64>>(db, KEY)?.flatten() == Some(id) {
        settings::set(db, KEY, &None::<i64>)?;
    }
    Ok(())
}

pub fn onedrive_roots() -> Vec<PathBuf> {
    ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"]
        .iter()
        .filter_map(|name| std::env::var_os(name).map(PathBuf::from))
        .collect()
}

pub fn in_onedrive(path: &Path, roots: &[PathBuf]) -> bool {
    let path = normalized(path);
    roots
        .iter()
        .any(|root| !root.as_os_str().is_empty() && path.starts_with(normalized(root)))
}

/// O que o Orbit mostra antes de criar.
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Suggestion {
    pub path: String,
    pub exists: bool,
    pub one_drive: bool,
    /// Pasta OrbitGames já cadastrada.
    pub current: Option<String>,
}

/// Onde a OrbitGames fica se a pessoa escolher `parent`: a própria pasta, se já tiver esse nome.
fn destination(parent: &Path) -> PathBuf {
    if parent.file_name().is_some_and(|n| n.eq_ignore_ascii_case("OrbitGames")) {
        parent.into()
    } else {
        parent.join("OrbitGames")
    }
}

/// Só olha: não cria nada.
pub fn suggestion(db: &Db, parent: &Path, onedrive: &[PathBuf]) -> AppResult<Suggestion> {
    let dir = destination(parent);
    Ok(Suggestion {
        path: dir.display().to_string(),
        exists: dir.is_dir(),
        one_drive: in_onedrive(&dir, onedrive),
        current: current(db)?.map(|f| f.path),
    })
}

const NOT_FOUND: &str = "Local não encontrado. Escolha uma pasta que exista neste PC.";

fn folder_error(e: &std::io::Error) -> AppError {
    log_error!("Orbit: criar a OrbitGames: {e}");
    AppError::Parse(
        match e.kind() {
            std::io::ErrorKind::PermissionDenied => "Sem permissão para criar a pasta nesse local.",
            std::io::ErrorKind::NotFound => NOT_FOUND,
            _ => "Não foi possível criar a pasta nesse local.",
        }
        .into(),
    )
}

/// Cria a OrbitGames em `parent` se não existir e a cadastra como pasta de jogos.
pub fn create(db: &Db, parent: &Path) -> AppResult<FolderRow> {
    let invalid = || AppError::Parse(NOT_FOUND.into());
    if !parent.is_absolute() || !parent.is_dir() {
        return Err(invalid());
    }
    let dir = destination(parent);
    if dir.is_file() {
        return Err(AppError::Parse("Já existe um arquivo chamado OrbitGames nesse local.".into()));
    }
    if !dir.is_dir() {
        fs::create_dir(&dir).map_err(|e| folder_error(&e))?;
    }
    let path = dir.to_str().ok_or_else(invalid)?;
    let known = folders::list(db, "games")?
        .into_iter()
        .find(|f| crate::emu::places::same(&f.path, path));
    let id = match known {
        Some(folder) => folder.id,
        None => folders::add(db, "games", path)?,
    };
    folders::set_enabled(db, id, true)?;
    settings::set(db, KEY, &Some(id))?;
    current(db)?.ok_or_else(invalid)
}

/// `installed` da origem de pasta deste caminho; `None` se o Orbit ainda não a conhece.
pub fn installed(db: &Db, path: &str) -> AppResult<Option<bool>> {
    Ok(db
        .conn()
        .query_row(
            "SELECT installed FROM sources WHERE kind='folder' AND store_id=?1",
            [path],
            |r| r.get(0),
        )
        .optional()?)
}

/// O executável que a pessoa escolheu para esta subpasta, se ainda existir.
fn chosen_exe(db: &Db, path: &str) -> AppResult<Option<PathBuf>> {
    let exe: Option<Option<String>> = db
        .conn()
        .query_row(
            "SELECT exe_path FROM sources WHERE kind='folder' AND store_id=?1 AND exe_user=1",
            [path],
            |r| r.get(0),
        )
        .optional()?;
    Ok(exe.flatten().map(PathBuf::from).filter(|exe| exe.is_file()))
}

/// Quantos jogos a pasta tem, sem contar a OrbitGames quando ela está dentro.
pub fn game_count(db: &Db, root: &Path) -> AppResult<usize> {
    let orbit = current(db)?;
    Ok(scan::subfolders(root)?
        .iter()
        .filter(|dir| {
            let dir = dir.to_string_lossy();
            !orbit.as_ref().is_some_and(|f| crate::emu::places::same(&f.path, &dir))
        })
        .count())
}

/// Aviso para as subpastas que só têm o instalador.
pub fn install_hint(db: &Db, root: &Path) -> AppResult<Option<String>> {
    let mut names = vec![];
    for dir in scan::subfolders(root)? {
        if installed(db, &dir.to_string_lossy())?.is_none()
            && scan::pick_main_exe(&dir).is_none()
            && scan::has_exe(&dir)
        {
            names.extend(dir.file_name().map(|n| n.to_string_lossy().into_owned()));
        }
    }
    if names.is_empty() {
        return Ok(None);
    }
    let shown = names[..names.len().min(2)].join(", ");
    let more = match names.len().saturating_sub(2) {
        0 => String::new(),
        n => format!(" e mais {n}"),
    };
    Ok(Some(format!("Instale o jogo dentro desta pasta: {shown}{more}")))
}

fn files_in(dir: &Path, out: &mut Vec<(PathBuf, u64, Option<SystemTime>)>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let Ok(file_type) = entry.file_type() else { continue };
        if file_type.is_dir() {
            files_in(&entry.path(), out);
        } else if file_type.is_file() {
            let Ok(meta) = entry.metadata() else { continue };
            out.push((entry.path(), meta.len(), meta.modified().ok()));
        }
    }
}

fn signature(files: &[(PathBuf, u64, Option<SystemTime>)]) -> Signature {
    Signature {
        files: files.len() as u64,
        bytes: files.iter().map(|f| f.1).sum(),
        newest: files.iter().filter_map(|f| f.2).max(),
    }
}

/// Assinatura só do que está direto na pasta, sem entrar nas subpastas.
fn top_level(dir: &Path) -> Signature {
    let mut found = Signature::default();
    let Ok(entries) = fs::read_dir(dir) else { return found };
    for meta in entries.flatten().filter_map(|e| e.metadata().ok()) {
        found.files += 1;
        if meta.is_file() {
            found.bytes += meta.len();
        }
        found.newest = found.newest.max(meta.modified().ok());
    }
    found
}

/// O Explorer reserva o tamanho no começo da cópia: só tentando abrir dá para saber se alguém ainda
/// escreve. Permitir outros leitores (FILE_SHARE_READ) deixa de fora o jogo aberto e o antivírus.
fn is_busy(path: &Path) -> bool {
    fs::OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(path)
        // ERROR_SHARING_VIOLATION e ERROR_LOCK_VIOLATION; outro erro não indica cópia.
        .is_err_and(|e| matches!(e.raw_os_error(), Some(32 | 33)))
}

/// O primeiro arquivo ainda em uso, procurando dos mais novos para os mais antigos.
fn busy_file(mut files: Vec<(PathBuf, u64, Option<SystemTime>)>) -> Option<PathBuf> {
    files.sort_by(|a, b| b.2.cmp(&a.2));
    files.into_iter().map(|f| f.0).find(|path| is_busy(path))
}

/// Uma volta do observador. Não espera: o que ainda não parou fica guardado em `watch`.
pub fn tick(db: &Db, watch: &mut Watch, now: Instant) -> AppResult<Tick> {
    let mut out = Tick::default();
    let Some(folder) = current(db)?.filter(|f| f.enabled) else {
        *watch = Watch::default();
        return Ok(out);
    };
    let root = Path::new(&folder.path);
    // Pasta fora do ar (disco desligado) não apaga nada.
    let Ok(dirs) = scan::subfolders(root) else {
        return Ok(out);
    };
    let seen: HashSet<String> = dirs.iter().map(|d| d.to_string_lossy().into_owned()).collect();
    out.changed = sync::mark_missing(db, "folder", &seen, |store| {
        Path::new(store).parent() == Some(root)
    })? > 0;
    watch.pending.retain(|dir, _| dirs.contains(dir));
    for dir in dirs {
        if installed(db, &dir.to_string_lossy())? == Some(true) {
            watch.pending.remove(&dir);
            continue;
        }
        if let Some(pending) = watch.pending.get(&dir) {
            if pending.busy.as_deref().is_some_and(is_busy) {
                continue;
            }
            if pending.rejected.is_some_and(|r| {
                now.duration_since(r.at) < RECHECK && r.top == top_level(&dir)
            }) {
                continue;
            }
        }
        let mut files = vec![];
        files_in(&dir, &mut files);
        let found = signature(&files);
        let pending = match watch.pending.get_mut(&dir) {
            Some(pending) if pending.found == found => pending,
            _ => {
                let fresh = Pending { found, since: now, busy: None, rejected: None };
                watch.pending.insert(dir, fresh);
                continue;
            }
        };
        if now.duration_since(pending.since) < SETTLE {
            continue;
        }
        let Some(exe) = chosen_exe(db, &dir.to_string_lossy())?.or_else(|| scan::pick_main_exe(&dir))
        else {
            let installer = scan::has_exe(&dir);
            pending.rejected = Some(Rejected { top: top_level(&dir), at: now, installer });
            continue;
        };
        pending.rejected = None;
        pending.busy = busy_file(files);
        if pending.busy.is_some() {
            continue;
        }
        let game = scan::FolderGame {
            suggested_name: scan::suggest_name(&dir),
            exe: Some(exe),
            dir,
        };
        match sync::import_game_dir(db, &game, None) {
            Ok(id) => {
                watch.pending.remove(&game.dir);
                out.added.push(id);
                out.changed = true;
            }
            Err(e) => log_error!("Orbit: {e}"),
        }
    }
    let installers: BTreeSet<PathBuf> = watch
        .pending
        .iter()
        .filter(|(_, p)| p.rejected.is_some_and(|r| r.installer))
        .map(|(dir, _)| dir.clone())
        .collect();
    if installers != watch.installers {
        watch.installers = installers;
        out.changed = true;
    }
    Ok(out)
}

pub fn run(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut watch = Watch::default();
        loop {
            let db = app.state::<Runtime>().db.clone();
            let task = tauri::async_runtime::spawn_blocking(move || {
                let result = tick(&db, &mut watch, Instant::now());
                (watch, result)
            });
            match task.await {
                Ok((back, result)) => {
                    watch = back;
                    match result {
                        Ok(done) => {
                            if done.changed {
                                if let Err(e) = app.emit("library-changed", ()) {
                                    log_error!("Orbit: {e}");
                                }
                            }
                            if !done.added.is_empty() {
                                // Em segundo plano: a Steam pode demorar.
                                let app = app.clone();
                                tauri::async_runtime::spawn(async move {
                                    if let Err(e) =
                                        commands::complete_added_games(app, done.added).await
                                    {
                                        log_error!("Orbit: {e}");
                                    }
                                });
                            }
                        }
                        Err(e) => log_error!("Orbit: {e}"),
                    }
                }
                Err(e) => {
                    log_error!("Orbit: {e}");
                    watch = Watch::default();
                }
            }
            tokio::time::sleep(EVERY).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::{self, StorePaths, SyncDeps};
    use std::fs;
    use std::os::windows::fs::OpenOptionsExt;
    use std::sync::Arc;

    fn write(path: &Path, size: usize) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, vec![0u8; size]).unwrap();
    }

    struct Setup {
        _tmp: tempfile::TempDir,
        db: Arc<Db>,
        root: PathBuf,
        watch: Watch,
        start: Instant,
    }
    impl Setup {
        fn new() -> Self {
            let tmp = tempfile::tempdir().unwrap();
            let db = Arc::new(Db::open_in_memory().unwrap());
            let root = PathBuf::from(create(&db, tmp.path()).unwrap().path);
            Setup { _tmp: tmp, db, root, watch: Watch::default(), start: Instant::now() }
        }
        fn at(&mut self, secs: u64) -> Tick {
            tick(&self.db, &mut self.watch, self.start + Duration::from_secs(secs)).unwrap()
        }
        fn sync(&self) {
            let d = SyncDeps { db: self.db.clone(), steam: None, steam_id: None, paths: StorePaths::default() };
            sync::stores(&d, |_| {}).unwrap();
        }
        fn hint(&self) -> String {
            install_hint(&self.db, &self.root).unwrap().unwrap_or_default()
        }
        /// `installed` de cada origem de pasta, por nome de subpasta.
        fn sources(&self) -> Vec<(String, bool)> {
            let conn = self.db.conn();
            let mut st = conn.prepare("SELECT store_id, installed FROM sources WHERE kind='folder' ORDER BY store_id").unwrap();
            st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?)))
                .unwrap()
                .map(|r| r.unwrap())
                .map(|(p, i)| (Path::new(&p).file_name().unwrap().to_string_lossy().into_owned(), i))
                .collect()
        }
    }
    fn one(name: &str, installed: bool) -> Vec<(String, bool)> {
        vec![(name.into(), installed)]
    }

    #[test]
    fn creates_the_folder_registers_it_and_keeps_what_is_inside() {
        let tmp = tempfile::tempdir().unwrap();
        let db = Db::open_in_memory().unwrap();
        assert!(current(&db).unwrap().is_none());
        let row = create(&db, tmp.path()).unwrap();
        assert_eq!(Path::new(&row.path), tmp.path().join("OrbitGames"));
        assert_eq!((row.kind.as_str(), row.enabled), ("games", true));
        assert_eq!(current(&db).unwrap().unwrap().id, row.id);
        write(&tmp.path().join("OrbitGames").join("Alfa").join("a.exe"), 10);
        folders::set_enabled(&db, row.id, false).unwrap();
        let again = create(&db, tmp.path()).unwrap();
        assert_eq!((again.id, again.enabled), (row.id, true));
        assert!(tmp.path().join("OrbitGames").join("Alfa").join("a.exe").is_file());
        assert_eq!(folders::list(&db, "games").unwrap().len(), 1);
    }

    #[test]
    fn refuses_a_bad_destination() {
        let tmp = tempfile::tempdir().unwrap();
        let db = Db::open_in_memory().unwrap();
        assert!(create(&db, Path::new("relativo")).is_err());
        assert!(create(&db, &tmp.path().join("nao-existe")).is_err());
        assert!(!tmp.path().join("nao-existe").exists());
        write(&tmp.path().join("OrbitGames"), 1);
        assert!(create(&db, tmp.path()).is_err());
        assert!(current(&db).unwrap().is_none());
    }

    #[test]
    fn forgetting_the_folder_keeps_the_files() {
        let tmp = tempfile::tempdir().unwrap();
        let db = Db::open_in_memory().unwrap();
        let row = create(&db, tmp.path()).unwrap();
        forget(&db, row.id + 1).unwrap();
        assert!(current(&db).unwrap().is_some());
        forget(&db, row.id).unwrap();
        assert!(current(&db).unwrap().is_none());
        assert!(Path::new(&row.path).is_dir());
    }

    #[test]
    fn suggests_a_place_without_creating_anything() {
        let tmp = tempfile::tempdir().unwrap();
        let db = Db::open_in_memory().unwrap();
        let drive = tmp.path().join("OneDrive");
        fs::create_dir(&drive).unwrap();
        let roots = [drive.clone()];
        let got = suggestion(&db, &drive, &roots).unwrap();
        assert_eq!(got.path, drive.join("OrbitGames").to_str().unwrap());
        assert_eq!((got.exists, got.one_drive, got.current), (false, true, None));
        assert!(!drive.join("OrbitGames").exists());
        let row = create(&db, tmp.path()).unwrap();
        let got = suggestion(&db, tmp.path(), &roots).unwrap();
        assert_eq!((got.exists, got.one_drive, got.current), (true, false, Some(row.path)));
    }

    #[test]
    fn a_chosen_folder_already_called_orbit_games_is_used_as_it_is() {
        let tmp = tempfile::tempdir().unwrap();
        let db = Db::open_in_memory().unwrap();
        let chosen = tmp.path().join("orbitgames");
        fs::create_dir(&chosen).unwrap();
        assert_eq!(suggestion(&db, &chosen, &[]).unwrap().path, chosen.to_str().unwrap());
        assert_eq!(Path::new(&create(&db, &chosen).unwrap().path), chosen);
        assert!(!chosen.join("OrbitGames").exists());
    }

    #[test]
    fn creation_errors_are_in_plain_words() {
        let tmp = tempfile::tempdir().unwrap();
        let db = Db::open_in_memory().unwrap();
        let message = |parent: &Path| create(&db, parent).unwrap_err().to_string();
        assert_eq!(
            message(&tmp.path().join("nao-existe")),
            "Local não encontrado. Escolha uma pasta que exista neste PC."
        );
        write(&tmp.path().join("OrbitGames"), 1);
        assert_eq!(message(tmp.path()), "Já existe um arquivo chamado OrbitGames nesse local.");
        let denied = std::io::Error::from(std::io::ErrorKind::PermissionDenied);
        assert_eq!(folder_error(&denied).to_string(), "Sem permissão para criar a pasta nesse local.");
    }

    #[test]
    fn knows_when_a_path_is_inside_onedrive() {
        let roots = [PathBuf::from(r"C:\Users\x\OneDrive")];
        assert!(in_onedrive(Path::new(r"c:\users\x\onedrive\Documentos\OrbitGames"), &roots));
        assert!(!in_onedrive(Path::new(r"C:\Users\x\OneDrive - Outra\OrbitGames"), &roots));
        assert!(!in_onedrive(Path::new(r"C:\Users\x\Documents"), &[]));
        assert!(!in_onedrive(Path::new(r"C:\Users\x"), &[PathBuf::new()]));
    }

    #[test]
    fn a_folder_enters_only_after_thirty_still_seconds() {
        let mut s = Setup::new();
        write(&s.root.join("Alfa").join("Alfa.exe"), 10);
        assert!(s.at(0).added.is_empty());
        assert!(s.at(29).added.is_empty());
        let t = s.at(30);
        assert_eq!((t.added.len(), t.changed), (1, true));
        assert_eq!(s.sources(), one("Alfa", true));
        let t = s.at(40);
        assert_eq!((t.added.len(), t.changed), (0, false));
    }

    #[test]
    fn a_change_restarts_the_wait() {
        let mut s = Setup::new();
        write(&s.root.join("Alfa").join("Alfa.exe"), 10);
        s.at(0);
        write(&s.root.join("Alfa").join("data").join("pak.bin"), 5);
        assert!(s.at(30).added.is_empty());
        assert!(s.at(59).added.is_empty());
        assert_eq!(s.at(60).added.len(), 1);
    }

    #[test]
    fn a_file_still_in_use_keeps_the_folder_out() {
        let mut s = Setup::new();
        write(&s.root.join("Alfa").join("Alfa.exe"), 10);
        let pak = s.root.join("Alfa").join("pak.bin");
        write(&pak, 5);
        let copying = fs::OpenOptions::new().write(true).share_mode(7).open(&pak).unwrap();
        s.at(0);
        assert!(s.at(30).added.is_empty());
        assert!(s.sources().is_empty());
        drop(copying);
        assert_eq!(s.at(40).added.len(), 1);
    }

    #[test]
    fn sync_does_not_skip_the_wait() {
        let mut s = Setup::new();
        write(&s.root.join("Alfa").join("Alfa.exe"), 10);
        s.sync();
        assert!(s.sources().is_empty());
        s.at(0);
        s.at(30);
        s.sync();
        assert_eq!(s.sources(), one("Alfa", true));
        fs::remove_dir_all(s.root.join("Alfa")).unwrap();
        s.sync();
        assert_eq!(s.sources(), one("Alfa", false));
    }

    #[test]
    fn a_returning_folder_is_not_taken_by_sync_halfway() {
        let mut s = Setup::new();
        let exe = s.root.join("Alfa").join("Alfa.exe");
        write(&exe, 10);
        s.at(0);
        s.at(30);
        fs::remove_dir_all(s.root.join("Alfa")).unwrap();
        s.sync();
        write(&s.root.join("Alfa").join("Parcial.exe"), 1);
        s.sync();
        assert_eq!(s.sources(), one("Alfa", false));
        let kept: String = s.db.conn()
            .query_row("SELECT exe_path FROM sources WHERE kind='folder'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(Path::new(&kept), exe);
    }

    #[test]
    fn orbit_games_inside_another_games_folder_is_not_a_game() {
        let tmp = tempfile::tempdir().unwrap();
        let db = Arc::new(Db::open_in_memory().unwrap());
        let outer = tmp.path().join("Jogos");
        write(&outer.join("Beta").join("b.exe"), 10);
        folders::add(&db, "games", outer.to_str().unwrap()).unwrap();
        let orbit = create(&db, &outer).unwrap().path;
        write(&Path::new(&orbit).join("Alfa").join("a.exe"), 10);
        let d = SyncDeps { db: db.clone(), steam: None, steam_id: None, paths: StorePaths::default() };
        sync::stores(&d, |_| {}).unwrap();
        let names = || {
            let conn = db.conn();
            let mut st = conn.prepare("SELECT name, installed FROM sources JOIN games g ON g.id=game_id ORDER BY name").unwrap();
            st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?)))
                .unwrap()
                .map(|r| r.unwrap())
                .collect::<Vec<_>>()
        };
        assert_eq!(names(), [("Beta".to_string(), true)]);
        assert_eq!(game_count(&db, &outer).unwrap(), 1);
        // Cadastrada antes por engano: vira sumida, sem apagar.
        let wrong = crate::db::games::NewSource::new("folder", &orbit, "OrbitGames");
        crate::merge::attach(&db, wrong, "OrbitGames", None).unwrap();
        sync::stores(&d, |_| {}).unwrap();
        assert_eq!(names(), [("Beta".to_string(), true), ("OrbitGames".to_string(), false)]);
        assert!(Path::new(&orbit).join("Alfa").join("a.exe").is_file());
    }

    #[test]
    fn a_game_with_a_hand_picked_exe_comes_back_even_if_the_scan_refuses_it() {
        let mut s = Setup::new();
        let dir = s.root.join("Alfa");
        write(&dir.join("Alfa.exe"), 10);
        s.at(0);
        s.at(30);
        let chosen = dir.join("setup.exe");
        s.db.conn()
            .execute("UPDATE sources SET exe_user=1, exe_path=?1 WHERE kind='folder'", [chosen.to_str().unwrap()])
            .unwrap();
        fs::remove_dir_all(&dir).unwrap();
        s.at(40);
        write(&chosen, 10);
        s.at(50);
        s.at(90);
        assert_eq!(s.sources(), one("Alfa", true));
    }

    #[test]
    fn a_folder_holding_orbit_games_is_only_a_game_with_its_own_exe() {
        let tmp = tempfile::tempdir().unwrap();
        let db = Arc::new(Db::open_in_memory().unwrap());
        let outer = tmp.path().join("Jogos");
        let middle = outer.join("SemLoja");
        write(&outer.join("Beta").join("b.exe"), 10);
        fs::create_dir_all(&middle).unwrap();
        folders::add(&db, "games", outer.to_str().unwrap()).unwrap();
        let orbit = create(&db, &middle).unwrap().path;
        write(&Path::new(&orbit).join("Alfa").join("a.exe"), 100);
        let d = SyncDeps { db: db.clone(), steam: None, steam_id: None, paths: StorePaths::default() };
        let exes = || {
            let conn = db.conn();
            let mut st = conn.prepare("SELECT exe_path FROM sources WHERE installed=1 ORDER BY store_id").unwrap();
            st.query_map([], |r| r.get::<_, String>(0))
                .unwrap()
                .map(|r| Path::new(&r.unwrap()).file_name().unwrap().to_string_lossy().into_owned())
                .collect::<Vec<_>>()
        };
        sync::stores(&d, |_| {}).unwrap();
        assert_eq!(exes(), ["b.exe"]);
        write(&middle.join("Jogo.exe"), 10);
        sync::stores(&d, |_| {}).unwrap();
        assert_eq!(exes(), ["b.exe", "Jogo.exe"]);
    }

    #[test]
    fn the_folder_around_orbit_games_does_not_take_the_number_of_the_game_inside() {
        let tmp = tempfile::tempdir().unwrap();
        let db = Arc::new(Db::open_in_memory().unwrap());
        let root = tmp.path().join("Jogos");
        let around = root.join("SemLoja");
        write(&around.join("semloja.exe"), 10);
        let orbit = create(&db, &around).unwrap();
        let inner = Path::new(&orbit.path).join("Dentro");
        write(&inner.join("dentro.exe"), 10);
        std::fs::write(inner.join("steam_appid.txt"), "42").unwrap();
        std::fs::create_dir_all(inner.join("saves").join("42")).unwrap();
        std::fs::write(inner.join("saves").join("42").join("achievements.json"), "{}").unwrap();
        folders::add(&db, "games", root.to_str().unwrap()).unwrap();
        let d = SyncDeps {
            db: db.clone(),
            steam: None,
            steam_id: None,
            paths: StorePaths::default(),
        };

        sync::stores(&d, |_| {}).unwrap();

        let rows: Vec<(String, Option<i64>)> = db
            .conn()
            .prepare("SELECT s.kind, g.steam_appid FROM sources s JOIN games g ON g.id=s.game_id")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(rows, [("folder".to_string(), None)]);
    }

    #[test]
    fn a_replaced_number_does_not_come_back_from_the_game_folder() {
        use crate::db::achievements as ach;
        let tmp = tempfile::tempdir().unwrap();
        let db = Arc::new(Db::open_in_memory().unwrap());
        let root = tmp.path().join("Jogos");
        let game = root.join("Meu");
        write(&game.join("meu.exe"), 10);
        let text = |path: PathBuf, body: &str| {
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, body).unwrap();
        };
        text(game.join("steam_appid.txt"), "10");
        text(game.join("steam_settings").join("achievements.json"), r#"[{"name":"OLD","displayName":"Antiga"}]"#);
        let in_folder = game.join("saves").join("10").join("achievements.json");
        text(in_folder.clone(), r#"{"WON":{"earned":true,"earned_time":100}}"#);
        folders::add(&db, "games", root.to_str().unwrap()).unwrap();
        let d = SyncDeps { db: db.clone(), steam: None, steam_id: None, paths: StorePaths::default() };
        sync::stores(&d, |_| {}).unwrap();
        let id: i64 = db.conn().query_row("SELECT id FROM games", [], |r| r.get(0)).unwrap();
        crate::merge::set_appid(&db, id, 20, None).unwrap();
        db.conn()
            .execute("INSERT INTO achievements(game_id,api_name,name) VALUES(?1,'B1','Do B'),(?1,'new','Nova')", [id])
            .unwrap();

        sync::stores(&d, |_| {}).unwrap();
        sync::stores(&d, |_| {}).unwrap();
        text(in_folder, r#"{"WON":{"earned":true,"earned_time":100},"NEW":{"earned":true,"earned_time":200},"XX":{"earned":true,"earned_time":200}}"#);
        crate::watcher::scan_achievement_folder(&db, &game, false, 0).unwrap();

        let count = || -> i64 { db.conn().query_row("SELECT count(*) FROM games", [], |r| r.get(0)).unwrap() };
        assert_eq!(count(), 1);
        let keys = |id| {
            let mut keys: Vec<String> = ach::for_game(&db, id).unwrap().into_iter().map(|a| a.api_name).collect();
            keys.sort();
            keys
        };
        assert_eq!(keys(id), ["B1", "WON", "new"]);
        let new = ach::for_game(&db, id).unwrap().into_iter().find(|a| a.api_name == "new").unwrap();
        assert!(new.unlocked_at.is_some());
        let emu: i64 = db.conn().query_row("SELECT count(*) FROM sources WHERE kind='emu'", [], |r| r.get(0)).unwrap();
        assert_eq!(emu, 1);
        assert_eq!(crate::db::games::get(&db, id).unwrap().steam_appid, Some(20));

        let outside = tmp.path().join("fora");
        // O 10 veio de arquivo: continua deste jogo mesmo com um jogo 10 na Biblioteca.
        let (real, _) = crate::merge::attach(&db, crate::db::games::NewSource::new("steam", "10", "Dez"), "Dez", Some(10)).unwrap();
        text(outside.join("10").join("achievements.json"), r#"{"REAL":{"earned":true,"earned_time":400}}"#);
        crate::watcher::scan_achievement_folder(&db, &outside, false, 0).unwrap();
        assert!(keys(real).is_empty());
        sync::stores(&d, |_| {}).unwrap();
        assert_eq!((count(), keys(id).len(), keys(real).len()), (2, 3, 0));
    }

    #[test]
    fn only_a_writer_counts_as_still_copying() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("pak.bin");
        write(&file, 5);
        let busy = || {
            let mut files = vec![];
            files_in(tmp.path(), &mut files);
            busy_file(files)
        };
        let reading = fs::File::open(&file).unwrap();
        assert_eq!(busy(), None);
        drop(reading);
        let _writing = fs::OpenOptions::new().write(true).open(&file).unwrap();
        assert_eq!(busy(), Some(file.clone()));
    }

    #[test]
    fn remembers_the_busy_file_to_try_it_first() {
        let mut s = Setup::new();
        write(&s.root.join("Alfa").join("Alfa.exe"), 10);
        let pak = s.root.join("Alfa").join("pak.bin");
        write(&pak, 5);
        let _copying = fs::OpenOptions::new().write(true).open(&pak).unwrap();
        s.at(0);
        s.at(30);
        assert_eq!(s.watch.pending[&s.root.join("Alfa")].busy, Some(pak.clone()));
        assert!(s.at(40).added.is_empty());
    }

    #[test]
    fn a_rejected_folder_is_only_reread_after_a_while() {
        let mut s = Setup::new();
        let deep = s.root.join("Alfa").join("a").join("b");
        write(&s.root.join("Alfa").join("setup.exe"), 10);
        write(&deep.join("x.txt"), 1);
        s.at(0);
        s.at(30);
        write(&deep.join("Alfa.exe"), 10);
        // Nada mudou no primeiro nível: não varre de novo antes de um minuto.
        assert!(s.at(50).added.is_empty());
        assert!(s.at(80).added.is_empty());
        assert!(s.at(90).added.is_empty());
        assert_eq!(s.at(120).added.len(), 1);
    }

    #[test]
    fn tells_the_screen_when_the_installer_notice_changes() {
        let mut s = Setup::new();
        write(&s.root.join("Alfa").join("setup.exe"), 10);
        assert!(!s.at(0).changed);
        assert!(s.at(30).changed);
        assert!(!s.at(40).changed);
        fs::remove_dir_all(s.root.join("Alfa")).unwrap();
        assert!(s.at(50).changed);
        assert!(!s.at(60).changed);
    }

    #[test]
    fn a_folder_with_only_an_installer_asks_to_be_installed() {
        let mut s = Setup::new();
        write(&s.root.join("Alfa").join("setup.exe"), 10);
        write(&s.root.join("Vazia").join("leiame.txt"), 10);
        s.at(0);
        assert!(s.at(30).added.is_empty());
        assert!(s.sources().is_empty());
        assert_eq!(s.hint(), "Instale o jogo dentro desta pasta: Alfa");
        for name in ["Beta", "Gama", "Zeta"] {
            write(&s.root.join(name).join("install.exe"), 10);
        }
        assert_eq!(s.hint(), "Instale o jogo dentro desta pasta: Alfa, Beta e mais 2");
        fs::remove_dir_all(s.root.join("Gama")).unwrap();
        fs::remove_dir_all(s.root.join("Zeta")).unwrap();
        assert_eq!(s.hint(), "Instale o jogo dentro desta pasta: Alfa, Beta");
        write(&s.root.join("Alfa").join("Game").join("Alfa.exe"), 10);
        s.at(40);
        assert_eq!(s.at(70).added.len(), 1);
        assert_eq!(s.hint(), "Instale o jogo dentro desta pasta: Beta");
    }

    #[test]
    fn a_folder_that_vanishes_and_returns() {
        let mut s = Setup::new();
        let exe = s.root.join("Alfa").join("Alfa.exe");
        write(&exe, 10);
        s.at(0);
        let game = s.at(30).added[0];
        s.db.conn().execute("INSERT INTO sessions(game_id,started_at,ended_at) VALUES(?1,0,600)", [game]).unwrap();
        fs::remove_dir_all(s.root.join("Alfa")).unwrap();
        assert!(s.at(40).changed);
        assert_eq!(s.sources(), one("Alfa", false));
        assert_eq!(crate::db::games::minutes(&s.db, game).unwrap(), 10);
        write(&exe, 10);
        assert!(s.at(50).added.is_empty());
        assert_eq!(s.at(80).added, [game]);
        assert_eq!(s.sources(), one("Alfa", true));
    }

    #[test]
    fn a_disabled_or_unreachable_folder_is_left_alone() {
        let mut s = Setup::new();
        write(&s.root.join("Alfa").join("Alfa.exe"), 10);
        let id = current(&s.db).unwrap().unwrap().id;
        folders::set_enabled(&s.db, id, false).unwrap();
        s.at(0);
        assert!(s.at(30).added.is_empty());
        folders::set_enabled(&s.db, id, true).unwrap();
        s.at(40);
        s.at(70);
        fs::remove_dir_all(&s.root).unwrap();
        assert!(!s.at(80).changed);
        assert_eq!(s.sources(), one("Alfa", true));
    }
}
