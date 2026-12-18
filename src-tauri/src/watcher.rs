use crate::{
    db::{
        achievements::{self, UnlockOutcome},
        folders,
        games::NewSource,
        settings, Db,
    },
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
        let read = || {
            let list = emu::read_unlocks(&save)?;
            if list.iter().any(|a| a.unlocked_at <= 0) {
                return Err(AppError::Parse("data de conquista incompleta".into()));
            }
            Ok(list)
        };
        let items = match read() {
            Ok(items) => items,
            Err(_) => {
                std::thread::sleep(Duration::from_secs(1));
                match read() {
                    Ok(items) => items,
                    Err(e) => {
                        eprintln!("Orbit: falha ao ler conquistas: {e}");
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
        for a in items {
            db.conn().execute("INSERT INTO achievements(game_id,api_name,name) VALUES(?1,?2,?2) ON CONFLICT DO NOTHING",params![game_id,a.api_name])?;
            if matches!(
                achievements::record_unlock(db, game_id, &a.api_name, a.unlocked_at, "emu")?,
                UnlockOutcome::New
            ) {
                let achievement_id = db.conn().query_row(
                    "SELECT id FROM achievements WHERE game_id=? AND api_name=?",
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

type Handler = Arc<Mutex<Box<dyn Fn(NewUnlock) + Send>>>;
type Watch = Debouncer<RecommendedWatcher, RecommendedCache>;
pub struct AchievementWatcher {
    db: Arc<Db>,
    callback: Handler,
    active: HashMap<PathBuf, Watch>,
}
fn observe(db: &Db, root: &Path, callback: &Handler) -> AppResult<()> {
    let baseline = !settings::get::<bool>(db, &baseline_key(db, root)?)?.unwrap_or(false);
    for event in scan_achievement_folder(db, root, baseline)? {
        (callback.lock().unwrap_or_else(|e| e.into_inner()))(event);
    }
    Ok(())
}
impl AchievementWatcher {
    pub fn start(
        db: Arc<Db>,
        folders: Vec<PathBuf>,
        on_unlock: impl Fn(NewUnlock) + Send + 'static,
    ) -> AppResult<Self> {
        let mut watcher = Self {
            db,
            callback: Arc::new(Mutex::new(Box::new(on_unlock))),
            active: HashMap::new(),
        };
        watcher.set_folders(folders)?;
        Ok(watcher)
    }
    pub fn set_folders(&mut self, folders: Vec<PathBuf>) -> AppResult<()> {
        self.active.retain(|p, _| folders.contains(p));
        for path in folders {
            if self.active.contains_key(&path) {
                continue;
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
                        eprintln!("Orbit: {errors:?}");
                    }
                    if let Err(e) = observe(&db, &root, &callback) {
                        eprintln!("Orbit: {e}");
                    }
                },
            )
            .map_err(error)?;
            watcher
                .watch(&path, RecursiveMode::Recursive)
                .map_err(error)?;
            observe(&self.db, &path, &self.callback)?;
            self.active.insert(path, watcher);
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
        let mut w = AchievementWatcher::start(db, vec![r.path().into()], move |u| {
            let _ = tx.send(u);
        })
        .unwrap();
        fs::write(&f, "{").unwrap();
        std::thread::sleep(Duration::from_millis(1300));
        fs::write(f, NEW).unwrap();
        rx.recv_timeout(Duration::from_secs(6)).unwrap();
        assert!(rx.recv_timeout(Duration::from_secs(2)).is_err());
        w.set_folders(vec![]).unwrap();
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
}
