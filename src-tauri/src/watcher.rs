use crate::{
    db::{
        achievements::{self, UnlockOutcome},
        folders,
        games::{self, NewSource},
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
    sync::{Arc, Mutex},
    time::Duration,
};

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

pub fn scan_achievement_folder(db: &Db, root: &Path, baseline: bool) -> AppResult<Vec<NewUnlock>> {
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
        let key = format!("{}:{}", save.emulator.label(), save.appid);
        let name = format!("Jogo {}", save.appid);
        let (game_id, _) = merge::attach(
            db,
            NewSource::new("emu", &key, &name),
            &name,
            Some(save.appid),
        )?;
        emu::metadata::near_save(db, game_id, &save, root)?;
        for a in items {
            db.conn().execute("INSERT INTO achievements(game_id,api_name,name) VALUES(?1,?2,?2) ON CONFLICT DO NOTHING",params![game_id,a.api_name])?;
            if matches!(
                achievements::record_unlock(db, game_id, &a.api_name, a.unlocked_at, "emu")?,
                UnlockOutcome::New
            ) {
                let achievement_id = db.conn().query_row(
                    "SELECT id FROM achievements WHERE game_id=? AND api_name COLLATE NOCASE=?",
                    params![game_id, a.api_name],
                    |r| r.get(0),
                )?;
                if silent {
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
}
fn observe(db: &Db, root: &Path, callback: &Handler) -> AppResult<()> {
    let baseline = !settings::get::<bool>(db, &baseline_key(db, root)?)?.unwrap_or(false);
    let events = scan_achievement_folder(db, root, baseline)?;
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
        }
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
    pub fn error_for(&self, path: &Path) -> Option<&str> {
        self.errors.get(path).map(String::as_str)
    }
    fn add_folder(&mut self, path: PathBuf) -> AppResult<()> {
        {
            if self.active.contains_key(&path) {
                return Ok(());
            }
            let db = self.db.clone();
            let callback = self.callback.clone();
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
                    if let Err(e) = observe(&db, &root, &callback) {
                        log_error!("Orbit: {e}");
                    }
                },
            )
            .map_err(error)?;
            watcher
                .watch(&path, RecursiveMode::Recursive)
                .map_err(error)?;
            // Já vigiada, mesmo que a primeira varredura falhe.
            let first = observe(&self.db, &path, &self.callback);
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
    fn first_scan_is_silent() {
        let (db, r, _) = fixture();
        assert!(scan_achievement_folder(&db, r.path(), true)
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
    fn new_unlock_after_baseline_is_reported_once() {
        let (db, r, f) = fixture();
        scan_achievement_folder(&db, r.path(), true).unwrap();
        fs::write(f, NEW).unwrap();
        for n in [1, 0] {
            assert_eq!(
                scan_achievement_folder(&db, r.path(), false).unwrap().len(),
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
        let events = scan_achievement_folder(&db, r.path(), false).unwrap();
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
        let events = scan_achievement_folder(&db, r.path(), false).unwrap();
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
        scan_achievement_folder(&db, r.path(), true).unwrap();
        assert_eq!(
            settings::get::<bool>(&db, &format!("baseline:{id}")).unwrap(),
            Some(true)
        );
        fs::write(bad.join("achievements.json"), NEW).unwrap();
        fs::write(f, NEW).unwrap();
        assert_eq!(
            scan_achievement_folder(&db, r.path(), false).unwrap().len(),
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
