use crate::{
    db::{
        achievements::{self, UnlockOutcome},
        folders,
        games,
        settings, Db,
    },
    commands::{self, AchievementView},
    emu, merge, AppError, AppResult,
};
use notify_debouncer_full::{
    new_debouncer,
    notify::{RecommendedWatcher, RecursiveMode},
    DebounceEventResult, Debouncer, RecommendedCache,
};
use rusqlite::params;
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicI64, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};

/// Início do jogo aberto há mais tempo, escrito pelo tracker e lido na primeira leitura de uma pasta.
pub type PlayingSince = Arc<AtomicI64>;
/// Sem jogo aberto: nenhum desbloqueio é "de agora".
pub const NOBODY_PLAYING: i64 = i64::MAX;

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewUnlock {
    pub achievement_id: i64,
    pub game_id: i64,
}

fn baseline_key(db: &Db, root: &Path) -> AppResult<String> {
    let id = folders::list(db, "achievements")?
        .into_iter()
        .find(|f| Path::new(&f.path) == root)
        .map(|f| f.id.to_string())
        .unwrap_or_else(|| root.display().to_string());
    Ok(format!("baseline:{id}"))
}

fn has_pending(db: &Db, root: &Path) -> AppResult<bool> {
    let key = format!("{}:pending", baseline_key(db, root)?);
    let pending = settings::get::<std::collections::HashSet<PathBuf>>(db, &key)?;
    Ok(pending.is_some_and(|p| !p.is_empty()))
}

/// Uma leitura de saves por vez: duas juntas perderiam marcas de `pending` uma da outra, e a
/// troca ou separação de um jogo no meio dela mandaria conquista para o jogo errado.
///
/// Ordem das travas, sempre nesta: `Runtime::watcher` -> `SCAN` -> `Db::conn`. Quem já segura o
/// banco não pede `SCAN`, e quem segura `SCAN` não pede o observador. Não é reentrante.
static SCAN: Mutex<()> = Mutex::new(());

/// Segura as leituras de save enquanto o dono deles muda.
pub(crate) fn hold_scans() -> std::sync::MutexGuard<'static, ()> {
    SCAN.lock().unwrap_or_else(|e| e.into_inner())
}

/// `baseline` é a primeira leitura da pasta: silenciosa, menos para o que foi ganho a partir de `since`.
#[cfg(test)]
pub fn scan_achievement_folder(
    db: &Db,
    root: &Path,
    baseline: bool,
    since: i64,
) -> AppResult<Vec<NewUnlock>> {
    let _turn = hold_scans();
    scan_held(db, root, baseline, since)
}

/// A leitura, para quem já segura a vez (`hold_scans`).
fn scan_held(
    db: &Db,
    root: &Path,
    baseline: bool,
    since: i64,
) -> AppResult<Vec<NewUnlock>> {
    let mut events = vec![];
    std::fs::read_dir(root)?;
    let key = baseline_key(db, root)?;
    let pending_key = format!("{key}:pending");
    let mut pending =
        settings::get::<std::collections::HashSet<PathBuf>>(db, &pending_key)?.unwrap_or_default();
    let previous = pending.clone();
    for save in emu::discover(root) {
        // Uma entrada com data 0 ainda está sendo escrita: só ela é ignorada, sem esperar.
        let read = || {
            let mut list = emu::read_unlocks(&save)?;
            list.retain(|a| a.unlocked_at > 0);
            Ok::<_, AppError>(list)
        };
        let items = match read() {
            Ok(items) => items,
            Err(_) => {
                std::thread::sleep(Duration::from_secs(1));
                match read() {
                    Ok(items) => items,
                    Err(e) => {
                        log_error!("Orbit: falha ao ler conquistas: {e}");
                        if baseline {
                            pending.insert(save.file.clone());
                        }
                        continue;
                    }
                }
            }
        };
        let silent = pending.remove(&save.file) || baseline;
        let name = format!("Jogo {}", save.appid);
        let (game_id, _) =
            merge::attach_save(db, save.emulator.label(), save.appid, &save.file, &name)?;
        emu::metadata::near_save(db, game_id, &save, root)?;
        // De um número trocado, só o que existe na lista nova.
        let old = merge::is_replaced(db, game_id, save.appid)?;
        // Sem a lista ainda, a próxima leitura continua valendo como a primeira.
        if old && !merge::list_arrived(db, game_id)? {
            pending.insert(save.file.clone());
        }
        for a in items {
            if old {
                if !merge::has_achievement(db, game_id, &a.api_name)? {
                    continue;
                }
            } else {
                db.conn().execute("INSERT INTO achievements(game_id,api_name,name) VALUES(?1,?2,?2) ON CONFLICT DO NOTHING",params![game_id,a.api_name])?;
            }
            if matches!(
                achievements::record_unlock(db, game_id, &a.api_name, a.unlocked_at, "emu")?,
                UnlockOutcome::New
            ) {
                let achievement_id = db.conn().query_row(
                    "SELECT id FROM achievements WHERE game_id=? AND api_name COLLATE NOCASE=?",
                    params![game_id, a.api_name],
                    |r| r.get(0),
                )?;
                if silent && a.unlocked_at < since {
                    achievements::mark_notified(db, achievement_id)?;
                } else {
                    events.push(NewUnlock {
                        game_id,
                        achievement_id,
                    });
                }
            }
        }
    }
    if pending != previous {
        settings::set(db, &pending_key, &pending)?;
    }
    if baseline {
        settings::set(db, &key, &true)?;
    }
    Ok(events)
}

/// Acima disso, os desbloqueios de um mesmo jogo viram um aviso só.
const GROUP_ABOVE: usize = 3;
#[derive(Clone)]
pub enum Notice {
    One(AchievementView),
    Group { game_name: String, count: usize },
}
/// Monta os avisos de um lote e marca todos os desbloqueios como notificados, mesmo se o aviso
/// falhar (senão `record_unlock` nunca devolveria `New` de novo e o aviso se perderia).
pub fn deliver(
    db: &Db,
    events: Vec<NewUnlock>,
    mut show: impl FnMut(&Notice) -> AppResult<()>,
) -> AppResult<()> {
    let mut by_game: Vec<(i64, Vec<i64>)> = vec![];
    for e in events {
        match by_game.iter_mut().find(|(g, _)| *g == e.game_id) {
            Some((_, ids)) => ids.push(e.achievement_id),
            None => by_game.push((e.game_id, vec![e.achievement_id])),
        }
    }
    for (game_id, ids) in by_game {
        let rows = match achievements::for_game(db, game_id) {
            Ok(rows) => rows,
            Err(e) => {
                log_error!("Orbit: falha ao ler conquistas do jogo {game_id}: {e}");
                continue;
            }
        };
        let rows: Vec<_> = rows
            .into_iter()
            .filter(|a| ids.contains(&a.id) && !a.notified)
            .collect();
        // Erro ao montar o aviso de um jogo não pode perder os outros jogos do lote.
        let notices = if rows.len() > GROUP_ABOVE {
            games::get(db, game_id)
                .map(|g| {
                    vec![Notice::Group {
                        game_name: g.name,
                        count: rows.len(),
                    }]
                })
                .map_err(|e| log_error!("Orbit: {e}"))
                .unwrap_or_default()
        } else {
            rows.iter()
                .filter_map(|r| {
                    commands::view(db, r.clone())
                        .map(Notice::One)
                        .map_err(|e| log_error!("Orbit: {e}"))
                        .ok()
                })
                .collect()
        };
        for n in &notices {
            if let Err(e) = show(n) {
                log_error!("Orbit: {e}");
            }
        }
        for r in rows {
            if let Err(e) = achievements::mark_notified(db, r.id) {
                log_error!("Orbit: {e}");
            }
        }
    }
    Ok(())
}
/// Recebe os desbloqueios novos de uma varredura de uma vez. Sem `Mutex`: o callback pode falar com
/// a janela principal e não deve segurar trava nenhuma enquanto isso.
type Handler = Arc<dyn Fn(Vec<NewUnlock>) + Send + Sync>;
type Watch = Debouncer<RecommendedWatcher, RecommendedCache>;
pub struct AchievementWatcher {
    db: Arc<Db>,
    callback: Handler,
    active: HashMap<PathBuf, Watch>,
    errors: HashMap<PathBuf, String>,
    since: PlayingSince,
    opening: Arc<Opening>,
}
/// Lugares de emulador que não existiam quando o Orbit abriu, e a hora da abertura.
#[derive(Default)]
struct Opening {
    at: i64,
    absent: Vec<PathBuf>,
}
impl Opening {
    /// Pasta que nasceu depois da abertura: o que foi ganho desde então é novo.
    fn since(&self, root: &Path, playing: i64) -> i64 {
        let root = root.to_string_lossy();
        let late = self
            .absent
            .iter()
            .any(|p| emu::places::same(&p.to_string_lossy(), &root));
        if late {
            playing.min(self.at)
        } else {
            playing
        }
    }
}
/// Com `only_pending`, só lê se houver save esperando; a pergunta vale dentro da vez da leitura.
fn observe(db: &Db, root: &Path, callback: &Handler, since: i64, only_pending: bool) -> AppResult<()> {
    let events = {
        let _turn = hold_scans();
        if only_pending && !has_pending(db, root)? {
            return Ok(());
        }
        let baseline = !settings::get::<bool>(db, &baseline_key(db, root)?)?.unwrap_or(false);
        scan_held(db, root, baseline, since)?
    };
    if !events.is_empty() {
        callback(events);
    }
    Ok(())
}
impl AchievementWatcher {
    /// Observador sem pastas; `set_folders` as acrescenta depois.
    pub fn new(db: Arc<Db>, on_unlock: impl Fn(Vec<NewUnlock>) + Send + Sync + 'static) -> Self {
        Self {
            db,
            callback: Arc::new(on_unlock),
            active: HashMap::new(),
            errors: HashMap::new(),
            since: Arc::new(AtomicI64::new(NOBODY_PLAYING)),
            opening: Arc::default(),
        }
    }
    /// Chamado uma vez, antes de qualquer pasta ser observada.
    pub fn opened(&mut self, at: i64, absent: Vec<PathBuf>) {
        self.opening = Arc::new(Opening { at, absent });
    }
    pub fn since(&self) -> PlayingSince {
        self.since.clone()
    }
    #[cfg(test)]
    pub fn start(
        db: Arc<Db>,
        folders: Vec<PathBuf>,
        on_unlock: impl Fn(Vec<NewUnlock>) + Send + Sync + 'static,
    ) -> Self {
        let mut watcher = Self::new(db, on_unlock);
        watcher.set_folders(folders);
        watcher
    }
    /// Observa todas as pastas que der. Uma pasta ruim não atrapalha as outras: o erro fica
    /// guardado por pasta (`error_for`) para a interface mostrar.
    pub fn set_folders(&mut self, folders: Vec<PathBuf>) {
        self.active.retain(|p, _| folders.contains(p));
        self.errors.retain(|p, _| folders.contains(p));
        for path in folders {
            match self.add_folder(path.clone()) {
                Ok(()) => {
                    self.errors.remove(&path);
                }
                Err(e) => {
                    log_error!("Orbit: {e}");
                    self.errors.insert(path, e.to_string());
                }
            }
        }
    }
    /// Releitura das pastas com save esperando a lista de um jogo, que pode ter chegado depois.
    /// Não segura o observador: rode fora da thread assíncrona.
    pub fn rescan_job(&self) -> impl FnOnce() + Send + 'static + use<> {
        let db = self.db.clone();
        let callback = self.callback.clone();
        let playing = self.since.clone();
        let opening = self.opening.clone();
        let paths: Vec<PathBuf> = self.active.keys().cloned().collect();
        move || {
            for path in paths {
                let since = opening.since(&path, playing.load(Ordering::Relaxed));
                if let Err(e) = observe(&db, &path, &callback, since, true) {
                    log_error!("Orbit: {e}");
                }
            }
        }
    }
    /// Erro da pasta, ou da pasta de fora que a observa no lugar dela.
    pub fn error_for(&self, path: &Path) -> Option<&str> {
        // Pasta observada por conta própria responde só por si.
        let up = if self.active.contains_key(path) { 1 } else { usize::MAX };
        path.ancestors()
            .take(up)
            .find_map(|p| self.errors.get(p))
            .map(String::as_str)
    }
    fn add_folder(&mut self, path: PathBuf) -> AppResult<()> {
        {
            if self.active.contains_key(&path) {
                return Ok(());
            }
            let db = self.db.clone();
            let callback = self.callback.clone();
            let since = self.since.clone();
            let opening = self.opening.clone();
            let root = path.clone();
            let initial = Arc::new(Mutex::new(()));
            let ready = initial.clone();
            let _guard = initial.lock().unwrap();
            let error = |e: notify_debouncer_full::notify::Error| {
                AppError::Parse(format!("Erro ao observar pasta: {e}"))
            };
            let mut watcher = new_debouncer(
                Duration::from_millis(750),
                None,
                move |events: DebounceEventResult| {
                    let _guard = ready.lock().unwrap_or_else(|e| e.into_inner());
                    if let Err(errors) = events {
                        log_error!("Orbit: {errors:?}");
                    }
                    let since = opening.since(&root, since.load(Ordering::Relaxed));
                    if let Err(e) = observe(&db, &root, &callback, since, false) {
                        log_error!("Orbit: {e}");
                    }
                },
            )
            .map_err(error)?;
            watcher
                .watch(&path, RecursiveMode::Recursive)
                .map_err(error)?;
            // Já vigiada, mesmo que a primeira varredura falhe.
            let since = self.opening.since(&path, self.since.load(Ordering::Relaxed));
            let first = observe(&self.db, &path, &self.callback, since, false);
            self.active.insert(path, watcher);
            first?;
        }
        Ok(())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, sync::mpsc};
    fn fixture() -> (Arc<Db>, tempfile::TempDir, PathBuf) {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("42");
        fs::create_dir(&dir).unwrap();
        let file = dir.join("achievements.json");
        fs::write(&file,r#"{"a":{"earned":true,"earned_time":1},"b":{"earned":true,"earned_time":2},"c":{"earned":true,"earned_time":3}}"#).unwrap();
        (Arc::new(Db::open_in_memory().unwrap()), root, file)
    }
    const NEW: &str = r#"{"d":{"earned":true,"earned_time":4}}"#;
    #[test]
    fn a_reread_sees_the_mark_left_by_the_read_it_waited_for() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("AppData");
        fs::create_dir_all(root.join("10")).unwrap();
        let db = Arc::new(Db::open_in_memory().unwrap());
        let watcher = AchievementWatcher::start(db.clone(), vec![root.clone()], |_| {});
        let job = watcher.rescan_job();
        drop(watcher);
        let file = root.join("10").join("achievements.json");
        fs::write(&file, r#"{"A":{"earned":true,"earned_time":100}}"#).unwrap();

        let reading = hold_scans();
        let reread = std::thread::spawn(job);
        std::thread::sleep(Duration::from_millis(300));
        // A leitura em andamento deixa o save marcado antes de soltar a vez.
        let key = format!("{}:pending", baseline_key(&db, &root).unwrap());
        settings::set(&db, &key, &std::collections::HashSet::from([file])).unwrap();
        drop(reading);
        reread.join().unwrap();
        let unlocks: i64 = db.conn().query_row("SELECT count(*) FROM unlocks", [], |r| r.get(0)).unwrap();
        assert_eq!(unlocks, 1);
    }

    #[test]
    fn an_old_number_save_waits_for_the_new_list_and_stays_quiet() {
        let tmp = tempfile::tempdir().unwrap();
        let game = tmp.path().join("Meu");
        let file = game.join("saves").join("10").join("achievements.json");
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(&file, r#"{"win":{"earned":true,"earned_time":100},"OTHER":{"earned":true,"earned_time":100}}"#).unwrap();
        let db = Arc::new(Db::open_in_memory().unwrap());
        let mut src = crate::db::games::NewSource::new("manual", "a", "Meu");
        src.install_dir = Some(game.display().to_string());
        let (id, _) = merge::attach(&db, src, "Meu", Some(10)).unwrap();
        merge::set_appid(&db, id, 20, None).unwrap();
        let (tx, rx) = mpsc::channel();
        let watcher = AchievementWatcher::start(db.clone(), vec![game.clone()], move |e| tx.send(e).unwrap());
        let list = || achievements::for_game(&db, id).unwrap();
        assert!(list().is_empty());

        db.conn().execute("INSERT INTO achievements(game_id,api_name,name) VALUES(?,'WIN','Do B')", [id]).unwrap();
        watcher.rescan_job()();
        assert_eq!(list().len(), 1);
        assert!(list()[0].unlocked_at.is_some() && list()[0].notified);
        assert!(rx.try_recv().is_err());

        // Sem nada esperando, a pasta nem é lida.
        db.conn().execute("DELETE FROM unlocks", []).unwrap();
        db.conn().execute("DELETE FROM settings WHERE key LIKE 'baseline:%:pending'", []).unwrap();
        watcher.rescan_job()();
        assert!(list()[0].unlocked_at.is_none());
    }

    #[test]
    fn first_scan_is_silent() {
        let (db, r, _) = fixture();
        assert!(scan_achievement_folder(&db, r.path(), true, NOBODY_PLAYING)
            .unwrap()
            .is_empty());
        assert_eq!(
            db.conn()
                .query_row("SELECT count(*) FROM unlocks WHERE notified=1", [], |r| r
                    .get::<_, i64>(
                    0
                ))
                .unwrap(),
            3
        );
    }
    #[test]
    fn first_scan_with_a_game_open_reports_only_unlocks_since_it_started() {
        let (db, r, _) = fixture();
        let events = scan_achievement_folder(&db, r.path(), true, 2).unwrap();
        assert_eq!(events.len(), 2);
        assert_eq!(
            db.conn()
                .query_row("SELECT unlocked_at FROM unlocks WHERE notified=1", [], |r| r
                    .get::<_, i64>(0))
                .unwrap(),
            1
        );
        assert!(scan_achievement_folder(&db, r.path(), false, 2).unwrap().is_empty());
    }
    #[test]
    fn watcher_reads_who_is_playing_at_the_time_of_the_first_scan() {
        let (db, r, _) = fixture();
        let (tx, rx) = mpsc::channel();
        let mut w = AchievementWatcher::new(db, move |us| {
            let _ = tx.send(us.len());
        });
        w.since().store(3, Ordering::Relaxed);
        w.set_folders(vec![r.path().into()]);
        assert_eq!(rx.try_recv(), Ok(1));
    }
    #[test]
    fn folder_left_out_shows_the_error_of_the_one_around_it() {
        let (db, r, _) = fixture();
        let missing = r.path().join("nao-existe");
        let w = AchievementWatcher::start(db, vec![missing.clone()], |_| {});
        assert!(w.error_for(&missing.join("42")).is_some());
        assert!(w.error_for(r.path()).is_none());
    }
    #[test]
    fn watched_folder_does_not_inherit_the_error_of_the_one_around_it() {
        let (db, r, _) = fixture();
        let mut w = AchievementWatcher::start(db, vec![r.path().into()], |_| {});
        w.errors.insert(r.path().parent().unwrap().into(), "falhou".into());
        assert!(w.error_for(r.path()).is_none());
    }
    #[test]
    fn folder_around_takes_over_without_old_notices() {
        let (db, r, _) = fixture();
        scan_achievement_folder(&db, &r.path().join("42"), true, NOBODY_PLAYING).unwrap();
        assert!(scan_achievement_folder(&db, r.path(), true, NOBODY_PLAYING).unwrap().is_empty());
        assert!(scan_achievement_folder(&db, r.path(), false, NOBODY_PLAYING).unwrap().is_empty());
    }
    fn notices_of_late_folder(absent: bool, opened_at: i64) -> usize {
        let (db, r, _) = fixture();
        let (tx, rx) = mpsc::channel();
        let mut w = AchievementWatcher::new(db, move |us| {
            let _ = tx.send(us.len());
        });
        // Outra escrita do mesmo caminho: o lugar conhecido vem das variáveis do Windows.
        let place = PathBuf::from(r.path().to_str().unwrap().to_uppercase());
        w.opened(opened_at, if absent { vec![place] } else { vec![] });
        w.set_folders(vec![r.path().into()]);
        rx.try_iter().sum()
    }
    #[test]
    fn place_created_after_opening_reports_what_was_earned_since_then() {
        assert_eq!(notices_of_late_folder(true, 2), 2);
        // Arquivo copiado, com datas de antes da abertura.
        assert_eq!(notices_of_late_folder(true, 100), 0);
    }
    #[test]
    fn place_that_was_there_at_opening_stays_silent() {
        assert_eq!(notices_of_late_folder(false, 0), 0);
    }
    #[test]
    fn folder_inside_comes_back_without_old_notices() {
        for remove in [false, true] {
            let (db, r, _) = fixture();
            let inner = r.path().join("42");
            let add = |p: &Path| folders::add(&db, "achievements", p.to_str().unwrap()).unwrap();
            let outer = add(r.path());
            add(&inner);
            let (tx, rx) = mpsc::channel();
            let mut w = AchievementWatcher::new(db.clone(), move |us| {
                let _ = tx.send(us.len());
            });
            w.set_folders(commands::watch_paths(&db).unwrap());
            assert!(!w.active.contains_key(&inner));
            if remove {
                folders::remove(&db, outer).unwrap();
            } else {
                folders::set_enabled(&db, outer, false).unwrap();
            }
            w.set_folders(commands::watch_paths(&db).unwrap());
            assert!(w.active.contains_key(&inner));
            assert!(!w.active.contains_key(r.path()));
            assert!(rx.try_recv().is_err());
        }
    }
    #[test]
    fn new_unlock_after_baseline_is_reported_once() {
        let (db, r, f) = fixture();
        scan_achievement_folder(&db, r.path(), true, NOBODY_PLAYING).unwrap();
        fs::write(f, NEW).unwrap();
        for n in [1, 0] {
            assert_eq!(
                scan_achievement_folder(&db, r.path(), false, NOBODY_PLAYING).unwrap().len(),
                n
            );
        }
    }
    #[test]
    fn watcher_survives_half_written_file() {
        let (db, r, f) = fixture();
        let (tx, rx) = mpsc::channel();
        let mut w = AchievementWatcher::start(db, vec![r.path().into()], move |us| {
            for u in us {
                let _ = tx.send(u);
            }
        });
        fs::write(&f, "{").unwrap();
        std::thread::sleep(Duration::from_millis(1300));
        fs::write(f, NEW).unwrap();
        rx.recv_timeout(Duration::from_secs(6)).unwrap();
        assert!(rx.recv_timeout(Duration::from_secs(2)).is_err());
        w.set_folders(vec![]);
    }
    #[test]
    fn bad_folder_does_not_stop_the_others() {
        let (db, r, _) = fixture();
        let missing = r.path().join("nao-existe");
        let mut w = AchievementWatcher::start(db, vec![missing.clone(), r.path().into()], |_| {});
        assert!(w.active.contains_key(r.path()));
        assert!(w.error_for(&missing).is_some());
        assert!(w.error_for(r.path()).is_none());
        w.set_folders(vec![missing.clone(), r.path().into()]);
        assert!(w.error_for(&missing).is_some());
        assert!(w.active.contains_key(r.path()));
        w.set_folders(vec![r.path().into()]);
        assert!(w.error_for(&missing).is_none());
    }
    #[test]
    fn empty_watcher_picks_up_folders_added_later() {
        let (db, r, _) = fixture();
        let mut w = AchievementWatcher::new(db, |_| {});
        assert!(w.active.is_empty());
        w.set_folders(vec![r.path().into()]);
        assert!(w.active.contains_key(r.path()));
    }
    #[test]
    fn one_failing_game_does_not_lose_the_rest_of_the_batch() {
        let (db, _r, events) = five_unlocks();
        let other = db
            .conn()
            .query_row("SELECT game_id FROM achievements LIMIT 1", [], |r| {
                r.get::<_, i64>(0)
            })
            .unwrap();
        db.conn()
            .execute_batch(&format!(
                "INSERT INTO games(id,name,norm_name) VALUES(900,'Outro','outro');
                 INSERT INTO achievements(id,game_id,api_name,name) VALUES(900,900,'z','z');
                 INSERT INTO unlocks(achievement_id,unlocked_at,origin,notified) VALUES(900,1,'emu',0);
                 PRAGMA foreign_keys=OFF;
                 DELETE FROM games WHERE id={other};"
            ))
            .unwrap();
        let mut batch = events;
        batch.push(NewUnlock {
            game_id: 900,
            achievement_id: 900,
        });
        let mut shown = 0;
        deliver(&db, batch, |_| {
            shown += 1;
            Ok(())
        })
        .unwrap();
        assert_eq!(shown, 1);
        assert_eq!(notified(&db), 6);
    }
    #[test]
    fn zero_timestamp_skips_only_that_entry() {
        let (db, r, f) = fixture();
        fs::write(
            f,
            r#"{"a":{"earned":true,"earned_time":0},"b":{"earned":true,"earned_time":5}}"#,
        )
        .unwrap();
        let t = std::time::Instant::now();
        let events = scan_achievement_folder(&db, r.path(), false, NOBODY_PLAYING).unwrap();
        assert_eq!(events.len(), 1);
        assert!(t.elapsed() < Duration::from_millis(900));
    }
    fn five_unlocks() -> (Arc<Db>, tempfile::TempDir, Vec<NewUnlock>) {
        let (db, r, f) = fixture();
        let body = (1..=5)
            .map(|i| format!(r#""a{i}":{{"earned":true,"earned_time":{i}}}"#))
            .collect::<Vec<_>>()
            .join(",");
        fs::write(f, format!("{{{body}}}")).unwrap();
        let events = scan_achievement_folder(&db, r.path(), false, NOBODY_PLAYING).unwrap();
        (db, r, events)
    }
    fn notified(db: &Db) -> i64 {
        db.conn()
            .query_row("SELECT count(*) FROM unlocks WHERE notified=1", [], |r| {
                r.get(0)
            })
            .unwrap()
    }
    #[test]
    fn many_unlocks_become_one_grouped_notice() {
        let (db, _r, events) = five_unlocks();
        assert_eq!(events.len(), 5);
        let mut notices = vec![];
        deliver(&db, events, |n| {
            notices.push(n.clone());
            Ok(())
        })
        .unwrap();
        assert!(matches!(&notices[..], [Notice::Group { count: 5, .. }]));
        assert_eq!(notified(&db), 5);
    }
    #[test]
    fn up_to_three_unlocks_stay_individual() {
        let (db, _r, events) = five_unlocks();
        let mut notices = vec![];
        deliver(&db, events[..3].to_vec(), |n| {
            notices.push(n.clone());
            Ok(())
        })
        .unwrap();
        assert_eq!(notices.len(), 3);
        assert!(notices.iter().all(|n| matches!(n, Notice::One(_))));
    }
    #[test]
    fn failed_notice_is_still_marked_as_notified() {
        let (db, _r, events) = five_unlocks();
        deliver(&db, events[..2].to_vec(), |_| {
            Err(AppError::Parse("janela ausente".into()))
        })
        .unwrap();
        assert_eq!(notified(&db), 2);
    }
    #[test]
    fn baseline_is_persistent_and_isolates_unreadable_saves() {
        let (db, r, f) = fixture();
        let id = folders::add(&db, "achievements", r.path().to_str().unwrap()).unwrap();
        let bad = r.path().join("43");
        fs::create_dir(&bad).unwrap();
        fs::write(bad.join("achievements.json"), "{").unwrap();
        scan_achievement_folder(&db, r.path(), true, NOBODY_PLAYING).unwrap();
        assert_eq!(
            settings::get::<bool>(&db, &format!("baseline:{id}")).unwrap(),
            Some(true)
        );
        fs::write(bad.join("achievements.json"), NEW).unwrap();
        fs::write(f, NEW).unwrap();
        assert_eq!(
            scan_achievement_folder(&db, r.path(), false, NOBODY_PLAYING).unwrap().len(),
            1
        );
    }
    #[test]
    fn rune_detection_is_relative_and_depth_limited() {
        let r = tempfile::tempdir().unwrap();
        let root = r.path().join("RUNE/saves");
        for dir in ["1", "rune/a/b/2", "a/b/c/d/3"] {
            let p = root.join(dir);
            fs::create_dir_all(&p).unwrap();
            fs::write(p.join("achievements.ini"), "").unwrap();
        }
        let saves = emu::discover(&root);
        assert_eq!(saves.len(), 2);
        assert!(saves
            .iter()
            .any(|s| s.appid == 1 && s.emulator == emu::Emulator::Codex));
        assert!(saves
            .iter()
            .any(|s| s.appid == 2 && s.emulator == emu::Emulator::Rune));
    }
    #[test]
    fn regression_bad_achievement_row_does_not_stop_batch() {
        let (db,_r,mut events)=five_unlocks();
        db.conn().execute_batch("UPDATE achievements SET name=x'FF';
            INSERT INTO games(id,name,norm_name) VALUES(900,'Outro','outro');
            INSERT INTO achievements(id,game_id,api_name,name) VALUES(900,900,'z','z');
            INSERT INTO unlocks VALUES(900,1,'emu',0);").unwrap();
        events.push(NewUnlock{game_id:900,achievement_id:900});
        let mut shown=0;
        deliver(&db,events,|_|{shown+=1;Ok(())}).unwrap();
        assert_eq!(shown,1);
    }
}
