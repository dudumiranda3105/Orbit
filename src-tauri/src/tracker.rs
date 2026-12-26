use crate::{
    db::{games, sessions, settings, Db},
    secrets::{self, SecretKey},
    sources::{steam_api::SteamApi, steam_local},
    sync::{self, StorePaths, SyncDeps},
    AppError, AppResult,
};
use std::{
    collections::{HashMap, HashSet},
    path::{Component, Path, PathBuf},
    sync::Arc,
    time::Duration,
};
use tauri::Emitter;

pub struct GameDir {
    pub game_id: i64,
    pub source_id: i64,
    pub dir: PathBuf,
    pub exe: Option<PathBuf>,
}
pub(crate) fn normalized(p: &Path) -> PathBuf {
    let text = p.to_string_lossy().replace('/', "\\").to_lowercase();
    let mut out = PathBuf::new();
    for c in Path::new(text.strip_prefix(r"\\?\").unwrap_or(&text)).components() {
        match c {
            Component::ParentDir => {
                out.pop();
            }
            Component::CurDir => (),
            _ => out.push(c),
        }
    }
    out
}
#[derive(Default)]
struct ProcessIndex {
    executables: HashMap<PathBuf, (i64, i64)>,
    directories: HashMap<PathBuf, (i64, i64)>,
}
impl ProcessIndex {
    fn new(dirs: &[GameDir]) -> Self {
        let mut index = Self::default();
        for d in dirs {
            let ids = (d.game_id, d.source_id);
            if let Some(exe) = &d.exe {
                index.executables.insert(normalized(exe), ids);
            }
            let dir = normalized(&d.dir);
            if dir.is_absolute() && dir.parent().is_some() {
                index.directories.insert(dir, ids);
            }
        }
        index
    }
    fn lookup(&self, path: &Path) -> Option<(i64, i64)> {
        let p = normalized(path);
        self.executables
            .get(&p)
            .or_else(|| {
                p.ancestors()
                    .skip(1)
                    .find_map(|dir| self.directories.get(dir))
            })
            .copied()
    }
}
#[cfg(test)]
pub fn match_process(exe_path: &Path, dirs: &[GameDir]) -> Option<(i64, i64)> {
    ProcessIndex::new(dirs).lookup(exe_path)
}
#[derive(Clone, serde::Serialize)]
#[serde(rename_all_fields = "camelCase", untagged)]
pub enum TrackerEvent {
    Started {
        game_id: i64,
    },
    Ended {
        game_id: i64,
        source_id: i64,
        start: i64,
        end: i64,
    },
}
struct Active {
    source: i64,
    start: i64,
    last: i64,
    /// `last` do último checkpoint gravado (`i64::MAX` = parar de gravar).
    saved: i64,
}
/// Intervalo mínimo entre checkpoints de uma sessão.
const CHECKPOINT_SECS: i64 = 30;
/// Segundos sem ver o processo antes de encerrar a sessão. Cobre a troca launcher -> jogo (Ubisoft,
/// EA etc. demoram) e é independente do intervalo de 5 s do tracker.
const GRACE_SECS: i64 = 30;
/// Sessões menores que isso são descartadas.
const MIN_SECS: i64 = 60;
// Nota: se o jogo rodar como administrador e o Orbit não, o Windows pode esconder o `exe()` do
// processo; nesse caso nenhuma sessão é registrada. Rode o Orbit elevado para esses jogos.
pub struct SessionTracker {
    dirs: Vec<GameDir>,
    active: HashMap<i64, Active>,
}
impl SessionTracker {
    pub fn new(dirs: Vec<GameDir>) -> Self {
        Self {
            dirs,
            active: HashMap::new(),
        }
    }
    pub fn tick(&mut self, now: i64, running: &[PathBuf]) -> Vec<TrackerEvent> {
        let mut events = vec![];
        let mut seen = HashSet::new();
        let index = ProcessIndex::new(&self.dirs);
        for (game_id, source) in running.iter().filter_map(|p| index.lookup(p)) {
            seen.insert(game_id);
            let a = self.active.entry(game_id).or_insert_with(|| {
                events.push(TrackerEvent::Started { game_id });
                Active {
                    source,
                    start: now,
                    last: now,
                    saved: now,
                }
            });
            a.last = now;
        }
        self.active.retain(|&game_id, a| {
            if seen.contains(&game_id) {
                return true;
            }
            if now - a.last < GRACE_SECS {
                return true;
            }
            if a.last - a.start >= MIN_SECS {
                events.push(TrackerEvent::Ended {
                    game_id,
                    source_id: a.source,
                    start: a.start,
                    end: a.last,
                });
            }
            false
        });
        events
    }
    /// Acompanha origens que mudaram de jogo (junção) e larga as que não existem mais.
    /// `owners` é origem -> jogo.
    pub fn follow(&mut self, owners: &HashMap<i64, i64>) {
        for (before, mut a) in std::mem::take(&mut self.active) {
            let Some(&now) = owners.get(&a.source) else { continue };
            // Dono novo: grava de novo, mesmo que a gravação no antigo tenha falhado.
            if now != before {
                a.saved = a.start;
            }
            // Os dois jogos abertos viraram um: fica a sessão mais antiga.
            if self.active.get(&now).is_none_or(|other| a.start < other.start) {
                self.active.insert(now, a);
            }
        }
    }
    /// Início do jogo aberto há mais tempo.
    pub fn playing_since(&self) -> Option<i64> {
        self.active.values().map(|a| a.start).min()
    }
    /// Sessões em andamento que já valem registro: (jogo, origem, início, último visto).
    /// No máximo a cada 30 s por sessão, e só se `last` andou.
    pub fn checkpoints(&mut self) -> Vec<(i64, i64, i64, i64)> {
        let mut out = vec![];
        for (&id, a) in self.active.iter_mut() {
            if a.last - a.start >= MIN_SECS
                && a.saved != i64::MAX
                && a.last - a.saved >= CHECKPOINT_SECS
            {
                a.saved = a.last;
                out.push((id, a.source, a.start, a.last));
            }
        }
        out
    }
    /// Para de gravar checkpoints dessa sessão (jogo ou origem apagados no meio dela).
    pub fn stop_checkpoints(&mut self, game_id: i64) {
        if let Some(a) = self.active.get_mut(&game_id) {
            a.saved = i64::MAX;
        }
    }
}
fn source_owners(db: &Db) -> AppResult<HashMap<i64, i64>> {
    let conn = db.conn();
    let mut stmt = conn.prepare("SELECT id, game_id FROM sources")?;
    let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
    Ok(rows.collect::<Result<_, _>>()?)
}
fn directories(db: &Db) -> AppResult<Vec<GameDir>> {
    let conn = db.conn();
    let mut stmt = conn.prepare(
        "SELECT s.game_id, s.id, s.install_dir, s.exe_path \
         FROM sources s \
         JOIN games g ON g.id = s.game_id \
         WHERE s.installed = 1 \
           AND (s.install_dir IS NOT NULL OR s.exe_path IS NOT NULL) \
           AND COALESCE(g.steam_appid, 0) NOT IN (228980, 431960, 1905180) \
           AND g.norm_name NOT IN ('wallpaper engine', 'obs studio', 'steamworks common redistributables') \
         ORDER BY s.id DESC",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(GameDir {
            game_id: r.get(0)?,
            source_id: r.get(1)?,
            dir: r.get::<_, Option<String>>(2)?.unwrap_or_default().into(),
            exe: r.get::<_, Option<String>>(3)?.map(PathBuf::from),
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

async fn refresh(db: Arc<Db>, appid: u32) -> AppResult<()> {
    let user = settings::get::<serde_json::Value>(&db, "settings")?
        .and_then(|s| s["steamId"].as_str().map(String::from));
    let Some(user) = user else { return Ok(()) };
    let Some(key) = secrets::get(SecretKey::SteamApiKey)? else {
        return Ok(());
    };
    let deps = SyncDeps {
        db,
        steam: Some(SteamApi::new("https://api.steampowered.com", key)),
        steam_id: Some(user),
        paths: StorePaths {
            steam_dir: steam_local::find_steam_dir(),
            ..Default::default()
        },
    };
    sync::steam_game(&deps, appid).await
}
pub fn run_tracker(db: Arc<Db>, app: tauri::AppHandle) -> tauri::async_runtime::JoinHandle<()> {
    use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};
    tauri::async_runtime::spawn(async move {
        let mut sys = match System::new() {
            Ok(sys) => sys,
            Err(e) => {
                log_error!("Orbit: {e}");
                return;
            }
        };
        let mut tracker = SessionTracker::new(vec![]);
        let mut timer = tokio::time::interval(Duration::from_secs(5));
        timer.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            timer.tick().await;
            tracker.dirs = match directories(&db) {
                Ok(d) => d,
                Err(e) => {
                    log_error!("Orbit: {e}");
                    continue;
                }
            };
            match source_owners(&db) {
                Ok(owners) => tracker.follow(&owners),
                Err(e) => {
                    log_error!("Orbit: {e}");
                    continue;
                }
            }
            sys.refresh_processes_specifics(
                ProcessesToUpdate::All,
                true,
                ProcessRefreshKind::nothing().with_exe(UpdateKind::OnlyIfNotSet),
            );
            let paths: Vec<_> = sys
                .processes()
                .values()
                .filter_map(|p| p.exe().map(PathBuf::from))
                .collect();
            let events = tracker.tick(chrono::Utc::now().timestamp(), &paths);
            use tauri::Manager;
            let runtime = app.state::<crate::commands::Runtime>();
            runtime.playing_since.store(
                tracker.playing_since().unwrap_or(crate::watcher::NOBODY_PLAYING),
                std::sync::atomic::Ordering::Relaxed,
            );
            // Um jogo aberto pode criar a pasta do emulador agora. Sem esperar, para não atrasar a volta.
            if !tracker.active.is_empty() {
                tauri::async_runtime::spawn(crate::commands::look_for_emulator_folders(app.clone()));
            }
            for (game_id, source, start, last) in tracker.checkpoints() {
                if let Err(e) = sessions::checkpoint(&db, game_id, Some(source), start, last) {
                    log_error!("Orbit: {e}");
                    tracker.stop_checkpoints(game_id);
                }
            }
            *runtime.playing.lock().unwrap() = tracker
                .active
                .iter()
                .map(|(&id, a)| (id, a.source))
                .collect();
            let active_presence = tracker
                .active
                .iter()
                .max_by_key(|(_, a)| a.start)
                .map(|(&game_id, a)| crate::discord::ActivePresence {
                    game_id,
                    source_id: a.source,
                    started_at: a.start,
                });
            runtime.discord.set_active(active_presence);
            for event in events {
                let name = match event {
                    TrackerEvent::Started { .. } => "game-started",
                    TrackerEvent::Ended {
                        game_id,
                        source_id,
                        start,
                        end,
                    } => {
                        if let Err(e) = sessions::checkpoint(&db, game_id, Some(source_id), start, end)
                        {
                            log_error!("Orbit: {e}");
                        }
                        if let Ok(Some(id)) = steam_id(&db, game_id, Some(source_id)) {
                            let db = db.clone();
                            tauri::async_runtime::spawn(async move {
                                if let Err(e) = refresh(db, id).await {
                                    log_error!("Orbit: {e}");
                                }
                            });
                        }
                        "game-ended"
                    }
                };
                if let Err(e) = app.emit(name, event) {
                    log_error!("Orbit: {e}");
                }
            }
        }
    })
}
fn steam_id(db: &Db, game: i64, source: Option<i64>) -> AppResult<Option<u32>> {
    Ok(games::sources_of(db, game)?
        .iter()
        .find(|s| s.kind == "steam" && source.is_none_or(|id| id == s.id))
        .and_then(|s| s.store_id.parse().ok()))
}
fn open(uri: String) -> AppResult<()> {
    tauri_plugin_opener::open_url(uri, None::<&str>)
        .map_err(|e| AppError::Parse(format!("Não foi possível abrir o jogo: {e}")))
}
pub fn install(db: &Db, game_id: i64) -> AppResult<()> {
    let id =
        steam_id(db, game_id, None)?.ok_or_else(|| AppError::NotFound("Origem Steam".into()))?;
    open(format!("steam://install/{id}"))
}
enum Target {
    Uri(String),
    Exe(PathBuf),
}
fn target(db: &Db, game_id: i64) -> AppResult<Target> {
    let sources = games::sources_of(db, game_id)?;
    for kind in ["steam", "epic", "gog", "folder", "manual"] {
        for s in sources.iter().filter(|s| s.installed && s.kind == kind) {
            match kind {
                "steam" => {
                    if let Ok(id) = s.store_id.parse::<u32>() {
                        return Ok(Target::Uri(format!("steam://rungameid/{id}")));
                    }
                }
                "epic" => {
                    if let Some(uri) = s
                        .launch_uri
                        .as_ref()
                        .filter(|u| u.starts_with("com.epicgames.launcher://apps/"))
                    {
                        return Ok(Target::Uri(uri.clone()));
                    }
                }
                _ => {
                    if let Some(p) = s.exe_path.as_deref().map(Path::new).filter(|p| {
                        p.is_absolute()
                            && p.is_file()
                            && p.extension()
                                .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
                    }) {
                        return Ok(Target::Exe(p.into()));
                    }
                }
            }
        }
    }
    Err(AppError::NotFound("Nenhuma instalação disponível".into()))
}
pub fn launch(db: &Db, game_id: i64) -> AppResult<()> {
    match target(db, game_id)? {
        Target::Uri(uri) => open(uri),
        Target::Exe(path) => {
            std::process::Command::new(&path)
                .current_dir(path.parent().unwrap())
                .spawn()?;
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn dirs() -> Vec<GameDir> {
        vec![GameDir {
            game_id: 1,
            source_id: 2,
            dir: r"C:\Ação".into(),
            exe: None,
        }]
    }
    #[test]
    fn a_new_owner_is_saved_again_even_after_a_failed_write() {
        let dirs = |game_id| GameDir { game_id, source_id: 10, dir: r"C:\a".into(), exe: None };
        let mut t = SessionTracker::new(vec![dirs(1)]);
        let running = [PathBuf::from(r"C:\a\x.exe")];
        t.tick(0, &running);
        t.tick(100, &running);
        assert_eq!(t.checkpoints().len(), 1);
        t.stop_checkpoints(1);
        t.follow(&HashMap::from([(10, 3)]));
        assert_eq!(t.checkpoints(), [(3, 10, 0, 100)]);
    }

    #[test]
    fn a_joined_or_deleted_game_leaves_no_session_on_the_old_id() {
        let dirs = |game_id, source_id, dir: &str| GameDir { game_id, source_id, dir: dir.into(), exe: None };
        let mut t = SessionTracker::new(vec![dirs(1, 10, r"C:\a"), dirs(2, 20, r"C:\b")]);
        let running = [PathBuf::from(r"C:\a\x.exe"), PathBuf::from(r"C:\b\y.exe")];
        t.tick(0, &running);
        t.tick(100, &running);
        // A origem 10 passou para o jogo 3; a 20 sumiu.
        t.follow(&HashMap::from([(10, 3)]));
        assert_eq!(t.checkpoints(), [(3, 10, 0, 100)]);
        t.follow(&HashMap::new());
        assert_eq!(t.playing_since(), None);
    }

    #[test]
    fn matches_paths_with_accents_and_different_case() {
        assert_eq!(
            match_process(Path::new("c:/AÇÃO/bin/x.exe"), &dirs()),
            Some((1, 2))
        );
        for p in ["C:/Ação2/a.exe", "C:/Ação/../other/a.exe"] {
            assert_eq!(match_process(Path::new(p), &dirs()), None);
        }
    }
    #[test]
    fn launcher_then_game_is_one_session() {
        let mut t = SessionTracker::new(dirs());
        assert!(matches!(
            t.tick(0, &["c:/ação/launcher.exe".into()])[..],
            [TrackerEvent::Started { game_id: 1 }]
        ));
        assert!(t.tick(90, &["c:/ação/game.exe".into()]).is_empty());
        assert!(t.tick(95, &[]).is_empty());
        assert!(t.tick(100, &[]).is_empty());
        assert!(matches!(
            t.tick(120, &[])[..],
            [TrackerEvent::Ended {
                game_id: 1,
                source_id: 2,
                start: 0,
                end: 90
            }]
        ));
    }
    #[test]
    fn slow_launcher_gap_of_25s_keeps_one_session() {
        let mut t = SessionTracker::new(dirs());
        t.tick(0, &["c:/ação/launcher.exe".into()]);
        for now in [5, 10, 15, 20] {
            assert!(t.tick(now, &[]).is_empty());
        }
        assert!(t.tick(25, &["c:/ação/game.exe".into()]).is_empty());
        assert!(t.tick(90, &["c:/ação/game.exe".into()]).is_empty());
        t.tick(95, &[]);
        assert!(matches!(
            t.tick(125, &[])[..],
            [TrackerEvent::Ended {
                start: 0,
                end: 90,
                ..
            }]
        ));
    }
    #[test]
    fn active_sessions_are_checkpointed_after_a_minute() {
        let mut t = SessionTracker::new(dirs());
        let p = ["c:/ação/game.exe".into()];
        t.tick(0, &p);
        t.tick(30, &p);
        assert!(t.checkpoints().is_empty());
        t.tick(65, &p);
        assert_eq!(t.checkpoints(), vec![(1, 2, 0, 65)]);
    }
    #[test]
    fn checkpoints_are_throttled_to_every_30s_and_can_be_stopped() {
        let mut t = SessionTracker::new(dirs());
        let p = ["c:/ação/game.exe".into()];
        t.tick(0, &p);
        t.tick(65, &p);
        assert_eq!(t.checkpoints().len(), 1);
        t.tick(70, &p);
        assert!(t.checkpoints().is_empty());
        t.tick(100, &p);
        assert_eq!(t.checkpoints(), vec![(1, 2, 0, 100)]);
        t.tick(140, &p);
        t.stop_checkpoints(1);
        assert!(t.checkpoints().is_empty());
    }
    #[test]
    fn playing_since_is_the_oldest_open_game() {
        let mut d = dirs();
        d.push(GameDir { game_id: 3, source_id: 4, dir: r"C:\Outro".into(), exe: None });
        let mut t = SessionTracker::new(d);
        assert_eq!(t.playing_since(), None);
        t.tick(10, &["c:/ação/g.exe".into()]);
        t.tick(20, &["c:/ação/g.exe".into(), "c:/outro/g.exe".into()]);
        assert_eq!(t.playing_since(), Some(10));
        t.tick(100, &["c:/outro/g.exe".into()]);
        assert_eq!(t.playing_since(), Some(20));
        t.tick(200, &[]);
        assert_eq!(t.playing_since(), None);
    }
    #[test]
    fn short_session_is_dropped() {
        let mut t = SessionTracker::new(dirs());
        t.tick(0, &["c:/ação/game.exe".into()]);
        t.tick(55, &["c:/ação/game.exe".into()]);
        t.tick(60, &[]);
        assert!(t.tick(100, &[]).is_empty());
    }
    #[test]
    fn launch_prioritizes_installed_stores() {
        let db = Db::open_in_memory().unwrap();
        db.conn().execute_batch("INSERT INTO games(id,name,norm_name) VALUES(1,'A','a');
INSERT INTO sources(game_id,kind,store_id,launch_uri) VALUES(1,'epic','foo','com.epicgames.launcher://apps/foo'),(1,'steam','42',NULL);").unwrap();
        assert!(matches!(target(&db,1).unwrap(),Target::Uri(u) if u=="steam://rungameid/42"));
        db.conn()
            .execute("UPDATE sources SET installed=0 WHERE kind='steam'", [])
            .unwrap();
        assert!(
            matches!(target(&db,1).unwrap(),Target::Uri(u) if u.starts_with("com.epicgames.launcher://"))
        );
    }
    #[test]
    fn one_missing_tick_does_not_end_a_session() {
        let mut t = SessionTracker::new(dirs());
        let p = ["C:/ação/g.exe".into()];
        t.tick(0, &p);
        t.tick(5, &[]);
        assert!(t.tick(60, &p).is_empty());
        t.tick(65, &[]);
        assert!(t.tick(70, &[]).is_empty());
        assert!(matches!(
            t.tick(90, &[])[..],
            [TrackerEvent::Ended {
                start: 0,
                end: 60,
                ..
            }]
        ));
    }
}
