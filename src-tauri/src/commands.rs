use crate::{
    artwork,
    db::{
        achievements::{self, AchRow, UnlockOrigin},
        folders, games, profile, sessions, settings, Db,
    },
    emu, identify, merge, orbit_games,
    secrets::{self, SecretKey},
    sources::{
        epic, folders as scan, gog, names,
        retro::RetroApi,
        steam_api::{SteamApi, SteamPublic},
        steam_local,
    },
    stats,
    sync::{self, SteamSyncScope, StorePaths, SyncDeps},
    toast, tracker,
    watcher::{AchievementWatcher, PlayingSince},
    AppError, AppResult,
};
use chrono::{Datelike, Duration, Local, NaiveDate, TimeZone};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    path::Path,
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use crate::tracker::normalized;
pub struct Runtime {
    pub db: Arc<Db>,
    pub watcher: Mutex<Option<AchievementWatcher>>,
    /// Pares (jogo, origem) para distinguir instalações diferentes do mesmo jogo.
    pub playing: Mutex<Vec<(i64, i64)>>,
    pub playing_since: PlayingSince,
    pub discord: Arc<crate::discord::DiscordRpc>,
    pub syncing: tokio::sync::Mutex<()>,
    /// Um cliente só, para o intervalo entre pedidos valer para chamadas simultâneas.
    pub public: Arc<SteamPublic>,
}
type App<'a> = State<'a, Runtime>;
fn err(e: impl std::fmt::Display) -> AppError {
    AppError::Parse(e.to_string())
}
fn default_discord_rpc_mode() -> String {
    "auto".into()
}
pub(crate) const DEFAULT_DISCORD_APP_ID: &str = "1584014895001632900";
fn default_discord_app_id() -> Option<String> {
    Some(DEFAULT_DISCORD_APP_ID.into())
}
/// Só existe o tema escuro. O campo continua gravado porque um Orbit antigo instalado usa o mesmo
/// banco e não abre as configurações sem `theme`. O valor lido é descartado.
#[derive(Clone, Copy, Default)]
pub(crate) struct LegacyTheme;
impl Serialize for LegacyTheme {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str("dark")
    }
}
impl<'de> Deserialize<'de> for LegacyTheme {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        serde::de::IgnoredAny::deserialize(deserializer).map(|_| Self)
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Settings {
    #[serde(default, rename = "theme")]
    pub(crate) legacy_theme: LegacyTheme,
    pub accent: String,
    pub start_screen: String,
    pub notify_card: bool,
    pub notify_windows: bool,
    pub notify_sound: bool,
    pub notify_position: String,
    pub autostart: bool,
    pub steam_id: Option<String>,
    #[serde(default)]
    pub steam_locked: bool,
    /// Desligado até a pessoa escolher: mostra a outros o que ela joga.
    #[serde(default)]
    pub discord_rpc: bool,
    #[serde(default = "default_discord_rpc_mode")]
    pub discord_rpc_mode: String,
    #[serde(default = "default_discord_app_id")]
    pub discord_app_id: Option<String>,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            legacy_theme: LegacyTheme,
            accent: "#7b5cd6".into(),
            start_screen: "home".into(),
            notify_card: true,
            notify_windows: true,
            notify_sound: true,
            notify_position: "bottom-right".into(),
            autostart: false,
            steam_id: None,
            steam_locked: false,
            discord_rpc: false,
            discord_rpc_mode: "auto".into(),
            discord_app_id: default_discord_app_id(),
        }
    }
}
pub fn prefs(db: &Db) -> AppResult<Settings> {
    Ok(settings::get(db, "settings")?.unwrap_or_default())
}
pub fn autostart_chosen(db: &Db) -> AppResult<bool> {
    Ok(settings::get(db, "autostartChosen")?.unwrap_or(false))
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AchievementView {
    #[serde(skip)]
    pub count: usize,
    pub id: i64,
    pub game_id: i64,
    pub game_name: String,
    pub api_name: String,
    pub name: String,
    pub description: String,
    pub icon: Option<String>,
    pub icon_gray: Option<String>,
    pub global_pct: Option<f64>,
    pub unlocked_at: Option<i64>,
    pub origin: Option<String>,
    pub origins: Vec<UnlockOrigin>,
    pub hidden: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub game_unlocked: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub game_total: Option<i64>,
}
pub fn view(db: &Db, a: AchRow) -> AppResult<AchievementView> {
    let (total, unlocked): (i64, i64) = db.conn().query_row(
        "SELECT count(a.id), count(u.achievement_id) FROM achievements a LEFT JOIN unlocks u ON a.id=u.achievement_id WHERE a.game_id=?1",
        [a.game_id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let game_name = games::get(db, a.game_id)?.name;
    Ok(achievement_view(a, game_name, total, unlocked))
}
fn achievement_view(a: AchRow, game_name: String, total: i64, unlocked: i64) -> AchievementView {
    AchievementView {
        count: 1,
        id: a.id,
        game_id: a.game_id,
        game_name,
        api_name: a.api_name,
        name: a.name,
        description: a.description,
        icon: a.icon,
        icon_gray: a.icon_gray,
        global_pct: a.global_pct,
        unlocked_at: a.unlocked_at,
        origin: a.origin,
        origins: a.origins,
        hidden: a.hidden,
        game_unlocked: (total > 0).then_some(unlocked),
        game_total: (total > 0).then_some(total),
    }
}
#[derive(Clone, Copy)]
struct Progress {
    total: i64,
    unlocked: i64,
    last_unlock: Option<i64>,
}
/// Contagem de conquistas de todos os jogos numa consulta só.
fn progress_by_game(db: &Db) -> AppResult<HashMap<i64, Progress>> {
    let conn = db.conn();
    let mut st = conn.prepare(
        "SELECT a.game_id, count(a.id), count(u.achievement_id),
           max(CASE WHEN u.unlocked_at > 0 THEN u.unlocked_at END)
         FROM achievements a LEFT JOIN unlocks u ON a.id=u.achievement_id GROUP BY a.game_id",
    )?;
    let rows = st
        .query_map([], |r| {
            let progress = Progress {
                total: r.get(1)?,
                unlocked: r.get(2)?,
                last_unlock: r.get(3)?,
            };
            Ok((r.get(0)?, progress))
        })?
        .collect::<Result<_, _>>()?;
    Ok(rows)
}
fn games_by_id(db: &Db) -> AppResult<HashMap<i64, games::GameRow>> {
    let filter = games::GameFilter {
        include_hidden: true,
        ..Default::default()
    };
    Ok(games::list(db, &filter)?.into_iter().map(|g| (g.id, g)).collect())
}
fn views(db: &Db, items: Vec<AchRow>) -> AppResult<Vec<AchievementView>> {
    let progress = progress_by_game(db)?;
    let games = games_by_id(db)?;
    items
        .into_iter()
        .map(|a| {
            let game = games
                .get(&a.game_id)
                .ok_or_else(|| AppError::NotFound(format!("jogo {}", a.game_id)))?;
            let (total, unlocked) = progress
                .get(&a.game_id)
                .map_or((0, 0), |p| (p.total, p.unlocked));
            Ok(achievement_view(a, game.name.clone(), total, unlocked))
        })
        .collect()
}
#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Filter {
    source: Option<String>,
    steam_origin: Option<String>,
    installed_only: bool,
    include_hidden: bool,
    sort: String,
}
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GameCard {
    #[serde(skip)]
    steam_history: bool,
    id: i64,
    name: String,
    steam_appid: Option<i64>,
    cover: Option<String>,
    icon: Option<String>,
    sources: Vec<String>,
    installed: bool,
    hidden: bool,
    minutes: i64,
    unlocked: i64,
    total: i64,
    complete: bool,
    finished: bool,
    folder: Option<String>,
    last_played: Option<i64>,
    shared_by: Vec<crate::db::family::FamilyOwner>,
    /// Ainda sem jogo da Steam: a tela pergunta qual é.
    needs_identify: bool,
}
fn card(db: &Db, g: &games::GameRow) -> AppResult<GameCard> {
    let shared_by = crate::db::family::for_game(db, g.id)?;
    let needs_identify = identify::needing(db, Some(g.id))?.contains(&g.id);
    card_with_owners(db, g, shared_by, needs_identify)
}
fn card_with_owners(
    db: &Db,
    g: &games::GameRow,
    shared_by: Vec<crate::db::family::FamilyOwner>,
    needs_identify: bool,
) -> AppResult<GameCard> {
    let sources = games::sources_of(db, g.id)?;
    let installed = sources.iter().any(|s| s.installed && s.kind != "emu");
    let mut source_kinds = sources
        .iter()
        .flat_map(games::source_kinds)
        .collect::<Vec<_>>();
    source_kinds.sort();
    source_kinds.dedup();
    let (total, unlocked, mut last_played): (i64, i64, Option<i64>) = db.conn().query_row(
        "SELECT count(a.id), count(u.achievement_id),
          (SELECT max(ended_at) FROM sessions WHERE game_id=?1)
         FROM achievements a LEFT JOIN unlocks u ON a.id=u.achievement_id WHERE a.game_id=?1",
        [g.id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    if let Some(steam) = sources.iter().find(|s| s.kind == "steam") {
        let key = format!("steamLastPlayed:{}", steam.store_id);
        last_played = last_played.max(settings::get(db, &key)?);
    }
    if sources.iter().any(|s| s.kind == "retro") {
        last_played = last_played.max(settings::get(db, &format!("retroLastPlayed:{}", g.id))?);
    }
    Ok(GameCard {
        steam_history: sources.iter().any(|s| s.kind == "steam" && s.steam_origin == "history"),
        id: g.id,
        name: g.name.clone(),
        steam_appid: g.steam_appid,
        cover: g
            .cover
            .clone()
            .or_else(|| g.steam_appid.map(|id| artwork::steam_art(id as u32).cover)),
        icon: g.icon.clone(),
        sources: source_kinds,
        installed,
        hidden: g.hidden,
        minutes: games::minutes(db, g.id)?,
        total,
        unlocked,
        complete: total > 0 && unlocked == total,
        finished: g.finished,
        folder: sources.iter().find_map(|s| s.install_dir.clone()),
        last_played,
        shared_by,
        needs_identify,
    })
}
const NON_GAME_STEAM_APPIDS: &[i64] = &[
    431960,  // Wallpaper Engine
    1905180, // OBS Studio
];

fn is_non_game(g: &games::GameRow) -> bool {
    g.steam_appid
        .is_some_and(|id| NON_GAME_STEAM_APPIDS.contains(&id))
        || matches!(
            g.norm_name.as_str(),
            "wallpaper engine" | "obs studio"
        )
}

fn cards(db: &Db, f: Filter) -> AppResult<Vec<GameCard>> {
    let mut list = vec![];
    let mut owners_by_game = crate::db::family::all_by_game(db)?;
    let needing = identify::needing(db, None)?;
    for g in games::list(
        db,
        &games::GameFilter {
            include_hidden: f.include_hidden,
            ..Default::default()
        },
    )? {
        if is_non_game(&g) {
            continue;
        }
        let shared_by = owners_by_game.remove(&g.id).unwrap_or_default();
        let c = card_with_owners(db, &g, shared_by, needing.contains(&g.id))?;
        if (!f.installed_only || c.installed)
            && f.source.as_ref().is_none_or(|s| {
                (s == "steam"
                    && c.sources.iter().any(|kind| {
                        kind == "steam" || kind == "steam_family"
                    }))
                    || c.sources.contains(s)
                    // "Sem loja" junta as pastas, o que foi posto à mão e os saves de PC.
                    || (s == "folder" && c.sources.iter().any(|kind| kind == "manual" || kind == "emu"))
            })
            && f.steam_origin.as_ref().is_none_or(|origin| {
                c.sources.iter().any(|kind| {
                    (origin == "own" && kind == "steam" && !c.steam_history)
                        || (origin == "history" && c.steam_history)
                        || (origin == "family" && kind == "steam_family")
                })
            })
        {
            list.push(c);
        }
    }
    use std::cmp::Reverse;
    match f.sort.as_str() {
        "name" => list.sort_by_cached_key(|g| g.name.to_lowercase()),
        "hours" => list.sort_by_key(|g| Reverse(g.minutes)),
        "completion" => list.sort_by_key(|g| Reverse(g.unlocked * 10000 / g.total.max(1))),
        _ => list.sort_by_key(|g| Reverse((g.last_played, g.minutes))),
    }
    Ok(list)
}
fn detail(db: &Db, id: i64) -> AppResult<Value> {
    let g = games::get(db, id)?;
    let c = card(db, &g)?;
    let list = games::sources_of(db, id)?;
    let art = g.steam_appid.map(|id| artwork::steam_art(id as u32));
    let first: Option<i64> = db.conn().query_row(
        "SELECT min(started_at) FROM sessions WHERE game_id=?",
        [id],
        |r| r.get(0),
    )?;
    let last_session: Option<(i64, i64)> = db
        .conn()
        .query_row(
            "SELECT started_at, ended_at FROM sessions WHERE game_id=? ORDER BY ended_at DESC LIMIT 1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .ok();
    let last_session_json = if let Some((started_at, ended_at)) = last_session {
        let minutes = ((ended_at - started_at).max(0) + 59) / 60;
        let unlocks: i64 = db.conn().query_row(
            "SELECT count(*) FROM unlocks u
             JOIN achievements a ON a.id = u.achievement_id
             WHERE a.game_id = ?1 AND u.unlocked_at BETWEEN ?2 AND ?3",
            rusqlite::params![id, started_at, ended_at],
            |r| r.get(0),
        )?;
        json!({
            "startedAt": started_at,
            "endedAt": ended_at,
            "minutes": minutes,
            "unlocks": unlocks,
        })
    } else {
        Value::Null
    };
    let achievements = views(db, achievements::for_game(db, id)?)?;
    let rarest = achievements
        .iter()
        .filter(|a| a.unlocked_at.is_some() && a.global_pct.is_some())
        .min_by(|a, b| {
            a.global_pct
                .partial_cmp(&b.global_pct)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
    let platform: Option<String> =
        db.conn().query_row("SELECT platform FROM games WHERE id=?", [id], |r| r.get(0))?;
    let mut v = json!(c);
    let fields = json!({
        "platform": platform,
        "hero": g.hero.or_else(|| art.as_ref().map(|a| a.hero.clone())),
        "logo": g.logo.or_else(|| art.map(|a| a.logo)),
        "finished": g.finished, "rating": g.rating, "favoriteRank": g.favorite_rank,
        "hidden": g.hidden, "firstPlayed": first, "lastSession": last_session_json,
        "folder": list.iter().find_map(|s| s.install_dir.as_ref()),
        "rarest": rarest, "achievements": achievements,
        "sourceList": list.iter().flat_map(|s| {
            games::source_kinds(s).into_iter().map(|kind| json!({
                "id": s.id, "kind": kind, "storeId": s.store_id,
                "installDir": s.install_dir, "exePath": s.exe_path
            }))
        }).collect::<Vec<_>>(),
        "epicNotice": c.sources.iter().any(|s| s == "epic") && achievements.is_empty()
    });
    v.as_object_mut()
        .unwrap()
        .extend(fields.as_object().unwrap().clone());
    Ok(v)
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ClosedGame {
    #[serde(flatten)]
    card: GameCard,
    closed_at: Option<i64>,
}
/// Jogos com 100%, do fechado mais recentemente ao mais antigo; sem data vão para o fim.
fn closed_games(db: &Db, list: &[GameCard]) -> AppResult<Vec<ClosedGame>> {
    let dates: std::collections::HashMap<i64, i64> = db
        .conn()
        .prepare(
            "SELECT a.game_id, max(u.unlocked_at) FROM achievements a
             JOIN unlocks u ON u.achievement_id = a.id
             WHERE u.unlocked_at > 0 GROUP BY a.game_id",
        )?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    let mut closed: Vec<ClosedGame> = list
        .iter()
        .filter(|g| g.complete)
        .map(|g| ClosedGame { card: g.clone(), closed_at: dates.get(&g.id).copied() })
        .collect();
    // `None` é menor que qualquer data, então a ordem invertida o deixa no fim.
    closed.sort_by_key(|g| std::cmp::Reverse(g.closed_at));
    Ok(closed)
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OverviewGame {
    id: i64,
    name: String,
    steam_appid: Option<i64>,
    cover: Option<String>,
    hero: Option<String>,
    total: i64,
    unlocked: i64,
    closed_at: Option<i64>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct NextAchievement {
    id: i64,
    name: String,
    description: String,
    icon: Option<String>,
    global_pct: Option<f64>,
    hidden: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct NearGame {
    game_id: i64,
    /// Mesma regra do `GameCard`.
    installed: bool,
    /// Tem origem Steam da própria conta, então dá para mandar instalar.
    steam: bool,
    next: Vec<NextAchievement>,
}
const NEAR_LIMIT: usize = 5;
const NEXT_LIMIT: usize = 3;
/// Jogos visíveis com pelo menos 8 conquistas e 60% feitos, do mais perto de fechar ao mais longe.
fn near_games(
    db: &Db,
    games: &HashMap<i64, games::GameRow>,
    progress: &HashMap<i64, Progress>,
) -> AppResult<Vec<NearGame>> {
    let minutes = games::minutes_all(db)?;
    let mut ids: Vec<i64> = progress
        .iter()
        .filter(|(_, p)| p.total >= 8 && p.unlocked < p.total && p.unlocked * 100 >= p.total * 60)
        .filter(|(id, _)| games.get(id).is_some_and(|g| !g.hidden && !is_non_game(g)))
        .map(|(id, _)| *id)
        .collect();
    ids.sort_by_key(|id| {
        let p = progress[id];
        let played = minutes.get(id).copied().unwrap_or(0);
        (p.total - p.unlocked, std::cmp::Reverse(played), *id)
    });
    ids.truncate(NEAR_LIMIT);
    if ids.is_empty() {
        return Ok(vec![]);
    }
    let marks = vec!["?"; ids.len()].join(",");
    let conn = db.conn();
    let mut st = conn.prepare(&format!(
        "SELECT a.game_id, a.id, a.name, a.description, a.icon, a.global_pct, a.hidden FROM achievements a
         LEFT JOIN unlocks u ON a.id=u.achievement_id
         WHERE u.achievement_id IS NULL AND a.game_id IN ({marks})
         ORDER BY a.global_pct DESC NULLS LAST, a.id"
    ))?;
    let mut next: HashMap<i64, Vec<NextAchievement>> = HashMap::new();
    let mut rows = st.query(rusqlite::params_from_iter(&ids))?;
    while let Some(r) = rows.next()? {
        let list = next.entry(r.get(0)?).or_default();
        if list.len() < NEXT_LIMIT {
            list.push(NextAchievement {
                id: r.get(1)?,
                name: r.get(2)?,
                description: r.get(3)?,
                icon: r.get(4)?,
                global_pct: r.get(5)?,
                hidden: r.get(6)?,
            });
        }
    }
    let mut st = conn.prepare(&format!(
        "SELECT game_id, max(installed AND kind!='emu'),
           max(kind='steam' AND (steam_origin='history' OR instr(','||steam_origin||',', ',own,')>0))
         FROM sources WHERE game_id IN ({marks}) GROUP BY game_id"
    ))?;
    let sources: HashMap<i64, (bool, bool)> = st
        .query_map(rusqlite::params_from_iter(&ids), |r| Ok((r.get(0)?, (r.get(1)?, r.get(2)?))))?
        .collect::<Result<_, _>>()?;
    Ok(ids
        .into_iter()
        .filter_map(|game_id| {
            let (installed, steam) = sources.get(&game_id).copied().unwrap_or_default();
            next.remove(&game_id)
                .map(|next| NearGame { game_id, installed, steam, next })
        })
        .collect())
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PlayDay {
    day: String,
    game_id: i64,
    minutes: i64,
}
/// Menos que isso é ruído; mais que um dia inteiro é total antigo somado na primeira sincronização.
const PLAY_MINUTES: std::ops::RangeInclusive<i64> = 5..=stats::MAX_DAY_MINUTES;
/// Tempo jogado por dia local e jogo, do mesmo jeito de `stats::activity`: as sessões da Steam
/// ficam de fora, porque o tempo dela já está nos deltas.
fn play_days(db: &Db, games: &HashMap<i64, games::GameRow>) -> AppResult<Vec<PlayDay>> {
    let invalid = || AppError::Parse("Data de sessão inválida".into());
    // (dia, jogo) -> (segundos das sessões, minutos da Steam)
    let mut days: BTreeMap<(String, i64), (i64, i64)> = BTreeMap::new();
    let conn = db.conn();
    let mut st = conn.prepare(
        "SELECT t.game_id, t.started_at, t.ended_at FROM sessions t LEFT JOIN sources s ON t.source_id=s.id
         WHERE s.kind IS NULL OR s.kind!='steam'",
    )?;
    let mut rows = st.query([])?;
    while let Some(r) = rows.next()? {
        let (game, mut cursor, stop): (i64, i64, i64) = (r.get(0)?, r.get(1)?, r.get(2)?);
        while cursor < stop {
            let day = Local.timestamp_opt(cursor, 0).single().ok_or_else(invalid)?.date_naive();
            let next = stats::day_start(day.succ_opt().ok_or_else(invalid)?)?.min(stop);
            if next <= cursor {
                return Err(invalid());
            }
            days.entry((day.to_string(), game)).or_default().0 += next - cursor;
            cursor = next;
        }
    }
    let mut st = conn.prepare("SELECT day, game_id, sum(minutes) FROM steam_deltas GROUP BY day, game_id")?;
    let mut rows = st.query([])?;
    while let Some(r) = rows.next()? {
        let day: String = r.get(0)?;
        if day.parse::<NaiveDate>().is_ok() {
            days.entry((day, r.get(1)?)).or_default().1 += r.get::<_, i64>(2)?;
        }
    }
    Ok(days
        .into_iter()
        .map(|((day, game_id), (seconds, delta))| PlayDay { day, game_id, minutes: seconds / 60 + delta })
        .filter(|p| PLAY_MINUTES.contains(&p.minutes))
        .filter(|p| games.get(&p.game_id).is_some_and(|g| !g.hidden && !is_non_game(g)))
        .collect())
}
fn overview_data(db: &Db) -> AppResult<Value> {
    let games = games_by_id(db)?;
    let progress = progress_by_game(db)?;
    let near = near_games(db, &games, &progress)?;
    let play = play_days(db, &games)?;
    let played: HashSet<i64> = play.iter().map(|p| p.game_id).collect();
    let mut list: Vec<OverviewGame> = games
        .values()
        .filter(|g| {
            played.contains(&g.id)
                || progress.get(&g.id).is_some_and(|p| p.unlocked > 0)
                || near.iter().any(|n| n.game_id == g.id)
        })
        .map(|g| {
            let art = g.steam_appid.map(|appid| artwork::steam_art(appid as u32));
            let p = progress.get(&g.id);
            OverviewGame {
                id: g.id,
                name: g.name.clone(),
                steam_appid: g.steam_appid,
                cover: g.cover.clone().or_else(|| art.as_ref().map(|a| a.cover.clone())),
                hero: g.hero.clone().or_else(|| art.map(|a| a.hero)),
                total: p.map_or(0, |p| p.total),
                unlocked: p.map_or(0, |p| p.unlocked),
                closed_at: p.and_then(|p| p.last_unlock.filter(|_| p.unlocked >= p.total)),
            }
        })
        .collect();
    list.sort_by_key(|g| g.id);
    Ok(json!({ "games": list, "near": near, "play": play }))
}
#[tauri::command(async)]
pub fn achievements_overview(state: App) -> AppResult<Value> {
    overview_data(&state.db)
}
fn home_data(db: &Db) -> AppResult<Value> {
    let today = Local::now().date_naive();
    let mut list = cards(db, Filter::default())?;
    let hero = list.first().map(|g| detail(db, g.id)).transpose()?;
    let completed = closed_games(db, &list)?;
    list.retain(|g| g.minutes > 0 || g.last_played.is_some());
    list.truncate(24);
    let p = profile::get(db)?;
    let t = stats::totals(db)?;
    Ok(json!({
        "hero": hero, "continueList": list, "completed": completed,
        "card": {
            "name": p.name, "avatar": p.avatar, "avatarShape": avatar_shape(db),
            "yearMinutes": stats::year_minutes(db, today.year())?,
            "achievements": t.achievements, "complete": t.complete,
            "activity": stats::activity(db, today - Duration::days(139), today)?
        },
        "recent": views(db, achievements::recent(db, 10, None)?)?
    }))
}
#[tauri::command(async)]
pub fn home(state: App) -> AppResult<Value> {
    home_data(&state.db)
}
#[tauri::command(async)]
pub fn list_games(state: App, filter: Filter) -> AppResult<Vec<GameCard>> {
    cards(&state.db, filter)
}
#[tauri::command(async)]
pub fn get_game(state: App, id: i64) -> AppResult<Value> {
    detail(&state.db, id)
}
fn field<T: serde::de::DeserializeOwned>(patch: &Value, key: &str) -> AppResult<Option<T>> {
    patch
        .get(key)
        .map(|v| serde_json::from_value(v.clone()).map_err(err))
        .transpose()
}
#[tauri::command(async)]
pub fn update_game(state: App, id: i64, patch: Value) -> AppResult<()> {
    update_game_inner(&state.db, id, patch)
}
fn update_game_inner(db: &Db, id: i64, patch: Value) -> AppResult<()> {
    let fav: Option<Option<i64>> = field(&patch, "favoriteRank")?;
    let exe: Option<String> = field(&patch, "exePath")?;
    if let Some(exe_path) = &exe {
        let p = Path::new(exe_path);
        if !p.is_absolute()
            || !p
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
        {
            return Err(err("Selecione um executável válido"));
        }
    }
    if exe.is_some() && games::sources_of(db, id)?.iter().any(|s| s.kind == "retro") {
        return Err(err("Jogo retrô não tem executável"));
    }
    let source_id: Option<i64> = field(&patch, "sourceId")?;
    let gp = games::GamePatch {
        name: field(&patch, "name")?,
        steam_appid: field(&patch, "steamAppid")?,
        cover: field(&patch, "cover")?,
        hero: field(&patch, "hero")?,
        logo: field(&patch, "logo")?,
        hidden: field(&patch, "hidden")?,
        finished: field(&patch, "finished")?,
        rating: field(&patch, "rating")?,
        favorite_rank: fav,
    };
    // Quem tinha a posição só a perde se a atualização der certo.
    let mut displaced = None;
    if let Some(Some(rank)) = fav {
        displaced = db
            .conn()
            .query_row(
                "SELECT id FROM games WHERE favorite_rank = ?1 AND id != ?2",
                rusqlite::params![rank, id],
                |r| r.get::<_, i64>(0),
            )
            .ok()
            .map(|other| (other, rank));
        if let Some((other, _)) = displaced {
            db.conn().execute(
                "UPDATE games SET favorite_rank = NULL WHERE id = ?1",
                rusqlite::params![other],
            )?;
        }
    }
    let updated = games::update(db, id, &gp);
    if let Err(e) = updated {
        if let Some((other, rank)) = displaced {
            let _ = db.conn().execute(
                "UPDATE games SET favorite_rank = ?2 WHERE id = ?1",
                rusqlite::params![other, rank],
            );
        }
        return Err(e);
    }
    if let Some(exe_path) = exe {
        let p = Path::new(&exe_path);
        let dir = p
            .parent()
            .map(|d| d.display().to_string())
            .filter(|d| !d.is_empty());
        let sources = games::sources_of(db, id)?;
        let target = source_id
            .and_then(|sid| sources.iter().find(|s| s.id == sid))
            .or_else(|| {
                sources
                    .iter()
                    .find(|s| matches!(s.kind.as_str(), "manual" | "folder" | "gog"))
            })
            .or_else(|| sources.iter().find(|s| s.kind != "emu"));
        if let Some(src) = target {
            db.conn().execute(
                "UPDATE sources SET exe_path = ?1, install_dir = COALESCE(?2, install_dir), installed = 1, exe_user = 1 WHERE id = ?3",
                rusqlite::params![exe_path, dir, src.id],
            )?;
        } else {
            let g = games::get(db, id)?;
            let mut src = games::NewSource::new("manual", &exe_path.to_lowercase(), &g.name);
            src.game_id = Some(id);
            src.exe_path = Some(exe_path);
            src.install_dir = dir;
            let sid = games::upsert_source(db, &src)?;
            db.conn()
                .execute("UPDATE sources SET exe_user = 1 WHERE id = ?1", [sid])?;
        }
    }
    Ok(())
}
#[tauri::command(async)]
pub fn split_source(state: App, source_id: i64) -> AppResult<i64> {
    merge::split(&state.db, source_id)
}
#[tauri::command(async)]
pub fn launch_game(state: App, id: i64) -> AppResult<()> {
    tracker::launch(&state.db, id)
}
#[tauri::command(async)]
pub fn detect_pc_specs() -> AppResult<Vec<Value>> {
    use sysinfo::{Disks, System};
    let mut items: Vec<Value> = Vec::new();

    let mut sys = System::new_all().map_err(err)?;
    sys.refresh_cpu_all();
    sys.refresh_memory();

    if let Some(cpu) = sys.cpus().first() {
        let brand = cpu.brand().trim();
        if !brand.is_empty() {
            items.push(json!({
                "icon": "cpu",
                "name": brand,
                "kind": "Processador",
            }));
        }
    }

    #[cfg(target_os = "windows")]
    {
        if let Ok(out) = std::process::Command::new("powershell")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty Name",
            ])
            .output()
        {
            if out.status.success() {
                let text = String::from_utf8_lossy(&out.stdout);
                let gpus: Vec<&str> = text
                    .lines()
                    .map(str::trim)
                    .filter(|l| !l.is_empty())
                    .collect();
                let picked = gpus
                    .iter()
                    .copied()
                    .find(|n| !n.to_lowercase().contains("basic") && !n.to_lowercase().contains("parsec"))
                    .or_else(|| gpus.first().copied());
                if let Some(gpu) = picked {
                    items.push(json!({
                        "icon": "graphics-card",
                        "name": gpu,
                        "kind": "Placa de vídeo",
                    }));
                }
            }
        }
    }

    let total_gb = (sys.total_memory() as f64 / (1024.0 * 1024.0 * 1024.0)).round() as u64;
    if total_gb > 0 {
        items.push(json!({
            "icon": "memory",
            "name": format!("{total_gb} GB RAM"),
            "kind": "Memória",
        }));
    }

    let disks = Disks::new_with_refreshed_list().map_err(err)?;
    let total_disk_bytes: u64 = disks.iter().map(|d| d.total_space()).sum();
    if total_disk_bytes > 0 {
        let gb = total_disk_bytes as f64 / (1024.0 * 1024.0 * 1024.0);
        let label = if gb >= 1000.0 {
            format!("{:.1} TB", gb / 1024.0)
        } else {
            format!("{:.0} GB", gb)
        };
        items.push(json!({
            "icon": "hard-drives",
            "name": format!("{label} total"),
            "kind": "Armazenamento",
        }));
    }

    Ok(items)
}

#[tauri::command(async)]
pub fn open_game_folder(state: App, id: i64) -> AppResult<()> {
    let sources = games::sources_of(&state.db, id)?;
    let Some(folder) = sources.into_iter().find_map(|s| s.install_dir) else {
        return Err(err("Pasta do jogo não definida"));
    };
    let path = Path::new(&folder);
    if !path.exists() {
        return Err(err("Pasta do jogo não encontrada no disco"));
    }
    #[cfg(target_os = "windows")]
    std::process::Command::new("explorer")
        .arg(path)
        .spawn()
        .map_err(err)?;
    #[cfg(not(target_os = "windows"))]
    let _ = path;
    Ok(())
}
#[tauri::command(async)]
pub fn open_log_folder() -> AppResult<()> {
    let dir = crate::logfile::dir().ok_or_else(|| err("Pasta de registros não encontrada"))?;
    std::fs::create_dir_all(&dir)?;
    #[cfg(target_os = "windows")]
    std::process::Command::new("explorer")
        .arg(&dir)
        .spawn()
        .map_err(err)?;
    Ok(())
}
#[tauri::command]
pub async fn set_log_webhook(state: App<'_>, url: String) -> AppResult<()> {
    crate::logship::connect(&state.db, &url).await
}
#[tauri::command(async)]
pub fn log_webhook_status() -> AppResult<crate::logship::Status> {
    crate::logship::status()
}
#[tauri::command(async)]
pub fn log_frontend_error(message: String) {
    log_error!("Interface: {message}");
}
#[tauri::command(async)]
pub fn install_game(state: App, id: i64) -> AppResult<()> {
    tracker::install(&state.db, id)
}
#[tauri::command(async)]
pub fn recent_unlocks(
    state: App,
    limit: i64,
    origin: Option<String>,
) -> AppResult<Vec<AchievementView>> {
    views(
        &state.db,
        achievements::recent(&state.db, limit, origin.as_deref())?,
    )
}
#[tauri::command(async)]
pub fn unlock_timeline(state: App, origin: Option<String>) -> AppResult<Vec<AchievementView>> {
    recent_unlocks(state, -1, origin)
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionView {
    pub id: i64,
    pub game_id: i64,
    pub game_name: String,
    pub started_at: i64,
    pub ended_at: i64,
    pub minutes: i64,
}
fn recent_sessions_inner(db: &Db, limit: usize) -> AppResult<Vec<SessionView>> {
    sessions::recent(db, limit)?
        .into_iter()
        .map(|s| {
            Ok(SessionView {
                id: s.id,
                game_id: s.game_id,
                game_name: games::get(db, s.game_id)?.name,
                started_at: s.started_at,
                ended_at: s.ended_at,
                minutes: ((s.ended_at - s.started_at) / 60).max(1),
            })
        })
        .collect()
}
#[tauri::command(async)]
pub fn recent_sessions(state: App, limit: Option<usize>) -> AppResult<Vec<SessionView>> {
    recent_sessions_inner(&state.db, limit.unwrap_or(100))
}
async fn seed_profile_from_summary(
    db: &Db,
    summary: crate::sources::steam_api::PlayerSummary,
) -> AppResult<()> {
    if steam_skipped(db)? {
        return Ok(());
    }
    let p = profile::get(db)?;
    if (p.name.trim().is_empty() || p.name == "Jogador")
        && !settings::get::<bool>(db, "profileEdited")?.unwrap_or(false)
    {
        profile::update(
            db,
            &profile::ProfilePatch {
                name: Some(summary.name),
                avatar: p
                    .avatar
                    .is_none()
                    .then_some((!summary.avatar_url.is_empty()).then_some(summary.avatar_url))
                    .flatten()
                    .map(Some),
                ..Default::default()
            },
        )?;
    }
    Ok(())
}
async fn seed_profile(db: &Db, api: &SteamApi, id: &str) -> AppResult<()> {
    let p = profile::get(db)?;
    if (p.name.trim().is_empty() || p.name == "Jogador")
        && !settings::get::<bool>(db, "profileEdited")?.unwrap_or(false)
    {
        let summary = api.player_summary(id).await?;
        seed_profile_from_summary(db, summary).await?;
    }
    Ok(())
}
async fn seed_profile_public(db: &Db, public: &SteamPublic, id: &str) -> AppResult<()> {
    let p = profile::get(db)?;
    if (p.name.trim().is_empty() || p.name == "Jogador")
        && !settings::get::<bool>(db, "profileEdited")?.unwrap_or(false)
    {
        let summary = public.profile_summary(id).await?;
        seed_profile_from_summary(db, summary).await?;
    }
    Ok(())
}
#[tauri::command(async)]
pub fn get_profile(state: App) -> AppResult<Value> {
    let db = &state.db;
    let today = Local::now().date_naive();
    let p = profile::get(db)?;
    let list = cards(db, Filter::default())?;
    let mut fav = vec![];
    let mut recent = vec![];
    let steam_id = prefs(db)?.steam_id.filter(|id| !id.trim().is_empty());
    let accounts = if steam_id.is_some() { vec!["steam"] } else { vec![] };
    let steam_name = steam_id.as_deref().and_then(local_steam_name);
    for c in &list {
        let g = games::get(db, c.id)?;
        if let Some(rank) = g.favorite_rank {
            fav.push((rank, c));
        }
        if recent.len() < 6 && (c.minutes > 0 || c.last_played.is_some()) {
            let mut item = json!(c);
            item["rating"] = json!(g.rating);
            recent.push(item);
        }
    }
    fav.sort_by_key(|f| f.0);
    let active = state.playing.lock().unwrap().clone();
    let h = stats::highlights(db)?;
    let (played,finished):(i64,i64)=db.conn().query_row("SELECT count(*),coalesce(sum(finished),0) FROM games WHERE hidden=0 AND id IN (SELECT game_id FROM sessions WHERE strftime('%Y',ended_at,'unixepoch','localtime')=?1 UNION SELECT game_id FROM steam_deltas WHERE substr(day,1,4)=?1)",[today.year().to_string()],|r|Ok((r.get(0)?,r.get(1)?)))?;
    Ok(json!({
        "name": p.name, "avatar": p.avatar, "banner": p.banner, "bio": p.bio,
        "avatarShape": avatar_shape(db),
        "accounts": accounts, "accountNames": {"steam": steam_name}, "counts": stats::totals(db)?,
        "favorites": fav.into_iter().map(|f| f.1).collect::<Vec<_>>(),
        "recent": recent, "trophies": views(db, stats::rarest_unlocked(db, 6)?)?,
        "playingNow": list.iter().find(|g| active.iter().any(|(id, _)| *id == g.id)),
        "year": {
            "games": played, "finished": finished,
            "minutes": stats::year_minutes(db, today.year())?
        },
        "highlights": {
            "topSource": h.top_source, "avgMinutesPerGame": h.avg_minutes_per_game,
            "completePct": h.complete_pct, "completeCount": h.complete_count,
            "rarest": h.rarest.map(|a| view(db, a)).transpose()?
        },
        "setup": p.setup, "activity90": stats::activity(db, today - Duration::days(89), today)?
    }))
}
/// Formato da foto do perfil. Fica em chave própria, fora de `Settings`.
fn avatar_shape(db: &Db) -> &'static str {
    match settings::get::<String>(db, "avatarShape") {
        Ok(Some(s)) if s == "square" => "square",
        _ => "round",
    }
}
#[tauri::command(async)]
pub fn update_profile(state: App, patch: Value) -> AppResult<()> {
    update_profile_inner(&state.db, patch)
}
fn update_profile_inner(db: &Db, patch: Value) -> AppResult<()> {
    // Validado antes de gravar qualquer campo.
    let shape: Option<String> = field(&patch, "avatarShape")?;
    if shape.as_deref().is_some_and(|s| s != "round" && s != "square") {
        return Err(err("Formato de foto inválido"));
    }
    profile::update(
        db,
        &profile::ProfilePatch {
            name: field(&patch, "name")?,
            avatar: field(&patch, "avatar")?,
            banner: field(&patch, "banner")?,
            bio: field(&patch, "bio")?,
        },
    )?;
    if patch.get("name").is_some() {
        settings::set(db, "profileEdited", &true)?;
    }
    if let Some(shape) = shape {
        settings::set(db, "avatarShape", &shape)?;
    }
    Ok(())
}
#[tauri::command(async)]
pub fn set_setup(state: App, items: Vec<profile::SetupItem>) -> AppResult<()> {
    profile::set_setup(&state.db, &items)
}
#[tauri::command(async)]
pub fn get_stats(state: App) -> AppResult<Value> {
    let db = &state.db;
    let year = Local::now().year();
    let mut v = json!(stats::totals(db)?);
    v["avgCompletion"] = json!(stats::avg_completion(db)?);
    v["activityYear"] = json!(stats::activity(
        db,
        NaiveDate::from_ymd_opt(year, 1, 1).unwrap(),
        NaiveDate::from_ymd_opt(year, 12, 31).unwrap()
    )?);
    let mut played = vec![];
    for (id, minutes) in stats::most_played(db, 10)? {
        let g = games::get(db, id)?;
        let game = card(db, &g)?;
        let hero = g.hero.or_else(|| g.steam_appid.map(|appid| artwork::steam_art(appid as u32).hero));
        played.push(json!({"game":game,"minutes":minutes,"hero":hero}));
    }
    v["mostPlayed"] = json!(played);
    v["rarest"] = json!(views(db, stats::rarest_unlocked(db, 10)?)?);
    v["bySource"] = json!(stats::unlocks_by_origin(db)?
        .into_iter()
        .map(|(origin, count)| json!({"origin":origin,"count":count}))
        .collect::<Vec<_>>());
    Ok(v)
}
#[tauri::command(async)]
pub fn get_settings(state: App) -> AppResult<Value> {
    let mut view = json!(prefs(&state.db)?);
    view["autostartChosen"] = json!(autostart_chosen(&state.db)?);
    Ok(view)
}
#[tauri::command(async)]
pub fn set_discord_screen(state: App, path: String) -> AppResult<()> {
    state.discord.set_screen(&path);
    Ok(())
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AvatarFile {
    pub bytes: Vec<u8>,
    pub content_type: String,
    pub ext: String,
    pub source: String,
}
#[tauri::command(async)]
pub fn read_avatar_file(app: AppHandle, state: App) -> AppResult<Option<AvatarFile>> {
    let Some(raw) = profile::get(&state.db)?.avatar else {
        return Ok(None);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.starts_with("https://")
        || trimmed.starts_with("http://")
    {
        return Ok(None);
    }
    let allowed_dir = app
        .path()
        .app_data_dir()
        .map_err(err)?
        .join("images")
        .canonicalize()
        .map_err(err)?;
    let path = std::path::PathBuf::from(trimmed)
        .canonicalize()
        .map_err(err)?;
    if !path.starts_with(&allowed_dir) {
        return Err(err("Caminho de avatar inválido"));
    }
    let ext = path
        .extension()
        .and_then(|v| v.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let content_type = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        _ => return Err(err("Formato de avatar não suportado")),
    };
    let meta = std::fs::metadata(&path)?;
    if meta.len() > 2 * 1024 * 1024 {
        return Err(err("A foto de perfil passa de 2 MB para enviar ao Discord"));
    }
    let bytes = std::fs::read(&path)?;
    Ok(Some(AvatarFile {
        bytes,
        content_type: content_type.into(),
        ext: if ext == "jpeg" { "jpg".into() } else { ext },
        source: trimmed.to_string(),
    }))
}
#[tauri::command(async)]
pub fn set_discord_avatar_url(state: App, url: Option<String>) -> AppResult<()> {
    match url.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(u) if u.starts_with("https://") || u.starts_with("http://") => {
            settings::set(&state.db, "discordAvatarUrl", &u.to_string())?;
        }
        Some(_) => return Err(err("URL do avatar inválida")),
        None => {
            state
                .db
                .conn()
                .execute("DELETE FROM settings WHERE key = 'discordAvatarUrl'", [])?;
        }
    }
    state.discord.notify();
    Ok(())
}
pub fn autostart(app: &AppHandle, enabled: bool) -> AppResult<bool> {
    use tauri_plugin_autostart::ManagerExt;
    let manager = app.autolaunch();
    let previous = manager.is_enabled().map_err(err)?;
    if enabled != previous {
        if enabled {
            manager.enable()
        } else {
            manager.disable()
        }
        .map_err(err)?;
    }
    Ok(previous)
}
fn merge_settings_patch(old: &Settings, patch: &Value) -> AppResult<Settings> {
    let mut v = json!(old);
    v.as_object_mut().unwrap().extend(
        patch
            .as_object()
            .ok_or_else(|| err("Configuração inválida"))?
            .clone(),
    );
    let mut s: Settings = serde_json::from_value(v).map_err(err)?;
    if !matches!(
            s.notify_position.as_str(),
            "top-right" | "bottom-left" | "bottom-right"
        )
        || !matches!(s.start_screen.as_str(), "home" | "library")
        || !matches!(s.discord_rpc_mode.as_str(), "auto" | "non_steam" | "all")
        || s.accent.len() != 7
        || !s.accent.starts_with('#')
        || !s.accent[1..].bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Err(err("Configuração inválida"));
    }
    if let Some(id) = s.discord_app_id.as_deref() {
        let trimmed = id.trim();
        if trimmed.is_empty() {
            s.discord_app_id = None;
        } else if !trimmed.bytes().all(|b| b.is_ascii_digit()) {
            return Err(err("Application ID do Discord deve conter apenas números"));
        } else {
            s.discord_app_id = Some(trimmed.to_string());
        }
    }
    if let Some(id) = s.steam_id.as_deref() {
        let trimmed = id.trim();
        s.steam_id = if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        };
    }
    if old.steam_locked {
        if !s.steam_locked || s.steam_id != old.steam_id {
            return Err(err(
                "A conta principal da Steam já foi vinculada e não pode ser alterada",
            ));
        }
    } else if s.steam_locked && s.steam_id.is_none() {
        return Err(err(
            "Selecione uma conta principal da Steam antes de vincular",
        ));
    }
    Ok(s)
}
#[tauri::command]
pub async fn set_settings(app: AppHandle, state: App<'_>, patch: Value) -> AppResult<()> {
    let old = prefs(&state.db)?;
    let mut s = merge_settings_patch(&old, &patch)?;
    if s.steam_id != old.steam_id {
        if let Some(id) = s.steam_id.as_deref() {
            if !id.bytes().all(|b| b.is_ascii_digit()) {
                let resolved = if let Some(api) = steam()? {
                    api.resolve_steam_id(id).await?
                } else {
                    SteamPublic::default().resolve_steam_id(id).await?
                };
                s.steam_id = Some(resolved);
            }
        }
    }
    if patch.get("autostart").is_some() {
        let text = serde_json::to_string(&s).map_err(err)?;
        let previous = autostart(&app, s.autostart)?;
        let saved = state.db.conn().execute(
            "INSERT OR REPLACE INTO settings(key,value) VALUES('settings',?1),('autostartChosen','true')",
            [text],
        );
        if let Err(e) = saved {
            let _ = autostart(&app, previous);
            return Err(e.into());
        }
    } else {
        settings::set(&state.db, "settings", &s)?;
    }
    state.discord.notify();
    Ok(())
}
fn unlink_steam_inner(db: &Db) -> AppResult<()> {
    let mut s = prefs(db)?;
    s.steam_locked = false;
    s.steam_id = None;
    let mut conn = db.conn();
    let tx = conn.transaction()?;
    tx.execute("INSERT OR REPLACE INTO settings(key,value) VALUES('settings',?1),('steamAutoPickDisabled','true')",
        [serde_json::to_string(&s).map_err(err)?])?;
    tx.execute("DELETE FROM settings WHERE key IN ('steamSyncError', 'steamQueuedFullSync')", [])?;
    tx.commit()?;
    Ok(())
}

/// Segura a escolha da conta: a sincronização não pode gravar por cima do "Agora não".
static STEAM_ID: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// "Agora não" na configuração inicial: desfaz a conta que a subida já tenha escolhido sozinha e
/// para de vincular. Não espera a sincronização em andamento; ela relê com `steam_skipped`.
fn skip_local_steam_inner(db: &Db) -> AppResult<()> {
    let _choice = STEAM_ID.lock().unwrap_or_else(|e| e.into_inner());
    if prefs(db)?.steam_locked {
        return Ok(());
    }
    unlink_steam_inner(db)
}

#[tauri::command(async)]
pub fn skip_local_steam(state: App) -> AppResult<()> {
    skip_local_steam_inner(&state.db)
}

#[tauri::command]
pub async fn unlink_steam_account(state: App<'_>) -> AppResult<()> {
    let _guard = state.syncing.lock().await;
    unlink_steam_inner(&state.db)
}

pub(crate) fn steam() -> AppResult<Option<SteamApi>> {
    let family_token = secrets::get(SecretKey::SteamFamilyToken)?;
    Ok(secrets::get(SecretKey::SteamApiKey)?
        .map(|key| SteamApi::new("https://api.steampowered.com", key).with_family_token(family_token)))
}
#[tauri::command(async)]
pub async fn steam_family_qr_begin() -> AppResult<crate::sources::steam_auth::QrSession> {
    crate::sources::steam_auth::SteamAuthClient::default()
        .begin_qr()
        .await
}
#[tauri::command(async)]
pub async fn steam_family_qr_poll(client_id: String, request_id: String) -> AppResult<Value> {
    match crate::sources::steam_auth::SteamAuthClient::default()
        .poll_qr(&client_id, &request_id)
        .await?
    {
        crate::sources::steam_auth::QrPollResult::Pending {
            new_client_id,
            new_challenge_url,
            had_remote_interaction,
        } => Ok(json!({
            "status": "pending",
            "newClientId": new_client_id,
            "newChallengeUrl": new_challenge_url,
            "hadRemoteInteraction": had_remote_interaction,
        })),
        crate::sources::steam_auth::QrPollResult::Approved {
            account_name,
            refresh_token,
            access_token,
        } => {
            secrets::set(SecretKey::SteamFamilyRefreshToken, refresh_token.trim())?;
            secrets::set(SecretKey::SteamFamilyToken, access_token.trim())?;
            Ok(json!({
                "status": "approved",
                "accountName": account_name,
            }))
        }
    }
}
#[tauri::command(async)]
pub fn steam_family_disconnect() -> AppResult<()> {
    let _ = secrets::delete(SecretKey::SteamFamilyToken);
    let _ = secrets::delete(SecretKey::SteamFamilyRefreshToken);
    Ok(())
}
#[tauri::command(async)]
pub fn set_secret(key: String, value: String) -> AppResult<()> {
    let key = match key.as_str() {
        "steamApiKey" => SecretKey::SteamApiKey,
        "steamFamilyToken" => SecretKey::SteamFamilyToken,
        "steamGridDbKey" => SecretKey::SteamGridDbKey,
        _ => return Err(err("Credencial inválida")),
    };
    if value.trim().is_empty() {
        secrets::delete(key)
    } else {
        secrets::set(key, value.trim())
    }
}
#[cfg(test)]
fn steam_status(key: bool, user: Option<&str>, count: i64) -> Value {
    steam_status_detail(key, user, count, None, None)
}
fn local_steam_name(id: &str) -> Option<String> {
    let dir = steam_local::find_steam_dir()?;
    steam_local::list_users(&dir).into_iter()
        .find(|user| user.steam_id == id)
        .map(|user| user.persona_name)
        .filter(|name| !name.trim().is_empty())
}
fn steam_status_detail(
    key: bool,
    user: Option<&str>,
    count: i64,
    profile_name: Option<&str>,
    sync_error: Option<&str>,
) -> Value {
    let (state, detail) = if user.is_none() {
        if !key {
            (
                "missing_key",
                "Selecione sua conta principal da Steam".to_string(),
            )
        } else {
            ("not_found", "Informe o perfil da Steam".to_string())
        }
    } else if !key {
        (
            "missing_key",
            "Chave da Steam Web API necessária para jogos não instalados".to_string(),
        )
    } else if let Some(err) = sync_error.filter(|s| !s.trim().is_empty()) {
        ("error", err.to_string())
    } else {
        let label = match profile_name.map(str::trim).filter(|s| !s.is_empty()) {
            Some(name) => format!("Conectado como {name}, {count} jogos"),
            None => format!("Steam conectada, {count} jogos"),
        };
        ("connected", label)
    };
    json!({"kind":"steam","state":state,"detail":detail,"count":count,"hasKey":key})
}
#[tauri::command(async)]
pub fn account_status(state: App) -> AppResult<Vec<Value>> {
    let db = &state.db;
    let count =
        db.conn()
            .query_row("SELECT count(*) FROM sources WHERE kind='steam'", [], |r| {
                r.get(0)
            })?;
    let s = prefs(db)?;
    let local_name = s.steam_id.as_deref().and_then(local_steam_name);
    let p = profile::get(db).ok();
    let display_name = local_name
        .as_deref()
        .or_else(|| p.as_ref().map(|v| v.name.as_str()));
    let sync_error = settings::get::<Option<String>>(db, "steamSyncError")?.flatten();
    let mut steam_entry = steam_status_detail(
        steam()?.is_some(),
        s.steam_id.as_deref(),
        count,
        display_name,
        sync_error.as_deref(),
    );
    let has_family_token = secrets::get(SecretKey::SteamFamilyToken)?.is_some()
        || secrets::get(SecretKey::SteamFamilyRefreshToken)?.is_some();
    if let Some(obj) = steam_entry.as_object_mut() {
        obj.insert("hasFamilyToken".into(), json!(has_family_token));
    }
    let mut list = vec![steam_entry];
    for (kind, path) in [
        ("epic", epic::DEFAULT_MANIFESTS_DIR),
        ("gog", gog::DEFAULT_DB_PATH),
    ] {
        let path = Path::new(path);
        let status = if path.exists() {
            let result = if kind == "epic" {
                epic::installed_games(path).map(|g| g.len())
            } else {
                gog::installed_games(path).map(|g| g.len())
            };
            match result {
                Ok(n) => {
                    json!({"kind":kind,"state":"found","detail":counted(n, "jogo"),"count":n})
                }
                Err(e) => json!({"kind":kind,"state":"error","detail":e.to_string(),"count":null}),
            }
        } else {
            json!({"kind":kind,"state":"not_found","detail":"Não encontrado neste PC","count":null})
        };
        list.push(status);
    }
    let grid = secrets::get(SecretKey::SteamGridDbKey)?.is_some();
    list.push(crate::retro::status(db, secrets::get(SecretKey::RetroKey)?.is_some())?);
    list.push(json!({"kind":"steamgriddb","state":if grid{"connected"}else{"missing_key"},"detail":if grid{"Chave configurada"}else{"Informe a chave do SteamGridDB"},"count":null}));
    Ok(list)
}
/// Pastas a observar. Uma pasta que outra da lista já alcança fica de fora, para o mesmo arquivo
/// não ser lido duas vezes; o cadastro dela continua nas Configurações.
pub fn watch_paths(db: &Db) -> AppResult<Vec<std::path::PathBuf>> {
    let list: Vec<_> = folders::list(db, "achievements")?
        .into_iter()
        .filter(|f| f.enabled && Path::new(&f.path).is_dir())
        .map(|f| (tracker::normalized(Path::new(&f.path)), f.path))
        .collect();
    let covered = |i: usize| {
        list.iter().enumerate().any(|(j, (outer, _))| {
            j != i
                && list[i].0.strip_prefix(outer).is_ok_and(|rest| {
                    // Um nível (`RUNE\<appid>`) a varredura de fora alcança inteiro; mais fundo que
                    // isso, não dá para garantir. Ela também não segue link nem junção.
                    match rest.components().count() {
                        0 => j < i,
                        1 => !Path::new(&list[i].1).is_symlink(),
                        _ => false,
                    }
                })
        })
    };
    Ok(list
        .iter()
        .enumerate()
        .filter(|(i, _)| !covered(*i))
        .map(|(_, (_, path))| path.into())
        .collect())
}
/// Erro de uma pasta fica no observador (aparece em `list_folders`) e não faz a ação, já salva, falhar.
fn reload(state: &Runtime) -> AppResult<()> {
    if let Some(w) = state
        .watcher
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_mut()
    {
        w.set_folders(watch_paths(&state.db)?);
    }
    Ok(())
}
/// Cadastra os lugares comuns dos emuladores que já existem e passa a observar os novos.
/// Devolve se cadastrou alguma pasta.
pub fn find_emulator_folders(state: &Runtime) -> AppResult<bool> {
    let new = !emu::places::register(&state.db, &emu::places::known_places())?.is_empty();
    if new {
        reload(state)?;
    }
    Ok(new)
}
/// Completa os jogos que a leitura silenciosa criou e avisa a tela.
async fn complete_found_games(app: AppHandle) -> AppResult<()> {
    let db = app.state::<Runtime>().db.clone();
    let user = prefs(&db)?.steam_id;
    let public = SteamPublic::default();
    let result = emu::metadata::enrich_untitled(&db, steam()?.as_ref(), user.as_deref(), &public).await;
    // Um erro pode vir depois de alguns jogos já completos: a tela também precisa saber.
    if !matches!(result, Ok(false)) {
        app.emit("library-changed", ()).map_err(err)?;
    }
    result.map(|_| ())
}
/// Dos jogos novos, os que só podem ganhar capa pela busca por nome.
fn cover_search_targets(db: &Db, ids: &[i64]) -> AppResult<Vec<(i64, String)>> {
    let mut targets = vec![];
    for &id in ids {
        // Sumiu numa junção: o outro jogo já tem a capa dele.
        let game = match games::get(db, id) {
            Ok(game) => game,
            Err(AppError::NotFound(_)) => continue,
            Err(e) => return Err(e),
        };
        if game.steam_appid.is_none() && game.cover.is_none() {
            targets.push((id, game.name));
        }
    }
    Ok(targets)
}
/// Um `.exe` já cadastrado em que a pessoa confirmou outro jogo na tela: a confirmação vale, pelas
/// mesmas regras da troca. Devolve o id do jogo que ficou.
fn apply_confirmed(db: &Db, game: i64, confirmed: bool, appid: Option<u32>) -> AppResult<i64> {
    let Some(appid) = appid.filter(|_| confirmed) else {
        return Ok(game);
    };
    if games::get(db, game)?.steam_appid.is_none_or(|current| current == i64::from(appid)) {
        return Ok(game);
    }
    merge::set_appid(db, game, appid, None)
}
/// A lista que veio na pasta só vale se for do número confirmado (ou se ela não disser qual é).
fn schema_fits(declared: Option<u32>, appid: Option<u32>) -> bool {
    declared.is_none_or(|id| matches!(id, 0 | 480) || Some(id) == appid)
}
/// Saves dentro da pasta do `.exe`, sem os da OrbitGames que esteja dentro dela.
fn saves_near(db: &Db, dir: &Path) -> AppResult<Vec<emu::EmuSave>> {
    let mut saves = emu::find_near_game(dir);
    if let Some(folder) = orbit_games::current(db)? {
        let dir = normalized(dir);
        let inner = normalized(Path::new(&folder.path));
        if inner != dir && inner.starts_with(&dir) {
            saves.retain(|s| !normalized(&s.file).starts_with(&inner));
        }
    }
    Ok(saves)
}
/// Sem conseguir ler a chave, segue sem ela: a capa e a lista pública não dependem dela.
fn steam_or_none(read: AppResult<Option<SteamApi>>) -> Option<SteamApi> {
    read.unwrap_or_else(|e| {
        log_error!("Orbit: chave da Steam: {e}");
        None
    })
}
/// Lista de conquistas e capa dos jogos que acabaram de entrar pela OrbitGames.
pub async fn complete_added_games(app: AppHandle, ids: Vec<i64>) -> AppResult<()> {
    let db = app.state::<Runtime>().db.clone();
    let user = prefs(&db)?.steam_id;
    let api = steam_or_none(steam());
    let public = app.state::<Runtime>().public.clone();
    for &id in &ids {
        if let Err(e) =
            emu::metadata::enrich_one(&db, api.as_ref(), user.as_deref(), &public, id).await
        {
            log_error!("Orbit: conquistas do jogo {id}: {e}");
        }
    }
    if let (Some(dir), Ok(data)) = (steam_local::find_steam_dir(), app.path().app_data_dir()) {
        if let Err(e) = cache_local_steam_art(&db, &dir, &data.join("images")) {
            log_error!("Orbit: {e}");
        }
    }
    // Com número da Steam a capa vem dele; sem número, só pela busca por nome.
    for &id in &ids {
        if let Err(e) = identify::ensure_cover(&db, &public, id).await {
            log_error!("Orbit: capa do jogo {id}: {e}");
        }
    }
    for (id, name) in cover_search_targets(&db, &ids)? {
        match search_covers(name).await {
            Ok(covers) => {
                // O jogo pode ter sido juntado a outro durante a busca.
                if let Some(cover) = covers.into_iter().next().filter(|_| games::get(&db, id).is_ok()) {
                    let patch = games::GamePatch { cover: Some(Some(cover.clone())), ..Default::default() };
                    games::update(&db, id, &patch)?;
                    settings::set(&db, &identify::auto_cover_key(id), &cover)?;
                }
            }
            Err(e) => log_error!("Orbit: capa do jogo {id}: {e}"),
        }
    }
    reread_saves(&app).await;
    app.emit("library-changed", ()).map_err(err)
}
/// Com a lista nova gravada, os saves que esperavam por ela são lidos de novo.
async fn reread_saves(app: &AppHandle) {
    // O cadeado do observador só vale para montar a releitura.
    let job = app
        .state::<Runtime>()
        .watcher
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
        .map(|w| w.rescan_job());
    if let Some(job) = job
        && let Err(e) = tauri::async_runtime::spawn_blocking(job).await
    {
        log_error!("Orbit: {e}");
    }
}
/// `find_emulator_folders` fora do laço assíncrono: a primeira leitura de uma pasta pode demorar.
pub async fn look_for_emulator_folders(app: AppHandle) {
    let handle = app.clone();
    let task = tauri::async_runtime::spawn_blocking(move || {
        find_emulator_folders(&handle.state::<Runtime>())
    });
    match task.await {
        Ok(Ok(false)) => {}
        Ok(Ok(true)) => {
            if let Err(e) = app.emit("library-changed", ()) {
                log_error!("Orbit: {e}");
            }
            // Em segundo plano: a Steam pode demorar.
            tauri::async_runtime::spawn(async move {
                if let Err(e) = complete_found_games(app).await {
                    log_error!("Orbit: {e}");
                }
            });
        }
        Ok(Err(e)) => log_error!("Orbit: {e}"),
        Err(e) => log_error!("Orbit: {e}"),
    }
}
fn counted(n: usize, noun: &str) -> String {
    let plural = if n == 1 { "" } else { "s" };
    format!("{n} {noun}{plural}")
}
fn watch_summary(count: usize, error: Option<&str>) -> String {
    error.map_or_else(|| counted(count, "arquivo"), String::from)
}
/// Uma pasta com erro de leitura mostra o aviso na própria linha, sem esconder as outras.
fn folder_summary(count: AppResult<usize>, noun: &str) -> String {
    match count {
        Ok(n) => counted(n, noun),
        Err(e) => {
            log_error!("Orbit: {e}");
            "Não foi possível ler a pasta".into()
        }
    }
}
fn folder_view(state: &Runtime, f: folders::FolderRow) -> AppResult<Value> {
    let path = Path::new(&f.path);
    let summary = if !f.enabled {
        "Desativada".into()
    } else if !path.is_dir() {
        "Pasta indisponível".into()
    } else if f.kind == "games" {
        let hint = match orbit_games::current(&state.db)? {
            Some(orbit) if orbit.id == f.id => orbit_games::install_hint(&state.db, path)
                .unwrap_or_else(|e| {
                    log_error!("Orbit: {e}");
                    None
                }),
            _ => None,
        };
        hint.unwrap_or_else(|| folder_summary(orbit_games::game_count(&state.db, path), "jogo"))
    } else {
        let watcher = state.watcher.lock().unwrap_or_else(|e| e.into_inner());
        let error = watcher.as_ref().and_then(|w| w.error_for(path));
        watch_summary(emu::discover(path).len(), error)
    };
    let auto = emu::places::is_auto(&state.db, f.id)?;
    Ok(json!({
        "id":f.id,"kind":f.kind,"path":f.path,"enabled":f.enabled,"summary":summary,"auto":auto
    }))
}
#[tauri::command(async)]
pub fn list_folders(state: App) -> AppResult<Vec<Value>> {
    let mut list = vec![];
    for kind in ["games", "achievements"] {
        for f in folders::list(&state.db, kind)? {
            list.push(folder_view(&state, f)?);
        }
    }
    Ok(list)
}
#[tauri::command(async)]
pub fn orbit_games_suggestion(
    app: AppHandle,
    state: App,
    parent: Option<String>,
) -> AppResult<orbit_games::Suggestion> {
    let parent = match parent {
        Some(parent) => parent.into(),
        None => app.path().document_dir().map_err(err)?,
    };
    orbit_games::suggestion(&state.db, &parent, &orbit_games::onedrive_roots())
}
/// Só roda quando a pessoa clica. Sem `parent`, usa a pasta Documentos.
#[tauri::command(async)]
pub fn create_orbit_games(app: AppHandle, state: App, parent: Option<String>) -> AppResult<Value> {
    let parent = match parent {
        Some(parent) => parent.into(),
        None => app.path().document_dir().map_err(err)?,
    };
    let folder = orbit_games::create(&state.db, &parent)?;
    folder_view(&state, folder)
}
#[tauri::command(async)]
pub fn add_folder(state: App, kind: String, path: String) -> AppResult<i64> {
    if !Path::new(&path).is_dir() {
        return Err(err("Pasta indisponível"));
    }
    let id = add_folder_inner(&state.db, &kind, &path)?;
    reload(&state)?;
    Ok(id)
}
fn add_folder_inner(db: &Db, kind: &str, path: &str) -> AppResult<i64> {
    if kind != "achievements" {
        return folders::add(db, kind, path);
    }
    let known = folders::list(db, kind)?
        .into_iter()
        .find(|f| emu::places::same(&f.path, path));
    let id = match known {
        Some(folder) => folder.id,
        None => folders::add(db, kind, path)?,
    };
    emu::places::allow(db, path)?;
    Ok(id)
}
#[tauri::command(async)]
pub fn set_folder_enabled(state: App, id: i64, enabled: bool) -> AppResult<()> {
    folders::set_enabled(&state.db, id, enabled)?;
    reload(&state)
}
#[tauri::command(async)]
pub fn remove_folder(state: App, id: i64) -> AppResult<()> {
    remove_folder_inner(&state.db, id)?;
    reload(&state)
}
fn remove_folder_inner(db: &Db, id: i64) -> AppResult<()> {
    emu::places::forget(db, id)?;
    orbit_games::forget(db, id)?;
    folders::remove(db, id)?;
    settings::set(db, &format!("baseline:{id}"), &false)
}
#[tauri::command]
pub async fn search_covers(name: String) -> AppResult<Vec<String>> {
    let Some(key) = secrets::get(SecretKey::SteamGridDbKey)? else {
        return Ok(vec![]);
    };
    artwork::SteamGridDb::new(artwork::STEAMGRIDDB_BASE_URL, key)
        .search_covers(&name)
        .await
}
fn parent(path: &str) -> AppResult<&Path> {
    let p = Path::new(path);
    if !p.is_absolute()
        || !p.is_file()
        || !p
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
    {
        return Err(err("Selecione um executável válido"));
    }
    p.parent().ok_or_else(|| err("Pasta inválida"))
}
#[tauri::command]
pub async fn inspect_exe(state: App<'_>, path: String) -> AppResult<Value> {
    let dir = parent(&path)?;
    let stops: Vec<_> = folders::list(&state.db, "games")?
        .into_iter()
        .map(|f| f.path.into())
        .collect();
    let name = names::candidate_names(Path::new(&path), &stops)
        .into_iter()
        .next()
        .unwrap_or_else(|| scan::suggest_name(dir));
    let (appid, schema) = emu::local_schema(dir).unwrap_or_default();
    let save = saves_near(&state.db, dir)?
        .into_iter()
        .find(|s| appid.is_none_or(|id| id == s.appid));
    let found = save.as_ref().map(|s| {
        json!({
            "emulator":s.emulator.label(),
            "count":schema.len().max(emu::read_unlocks(s).unwrap_or_default().len()),
            "appid":s.appid
        })
    });
    let mut covers = search_covers(name.clone()).await.unwrap_or_default();
    if let Some(id) = appid.or_else(|| save.map(|s| s.appid)) {
        covers.insert(0, artwork::steam_art(id).cover);
    }
    Ok(json!({"suggestedName":name,"covers":covers,"emu":found}))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManualGame {
    exe_path: String,
    name: String,
    cover: Option<String>,
    appid: Option<u32>,
    achievements_dir: Option<String>,
    /// A pessoa escolheu o jogo na tela; não vale para número tirado de um save.
    #[serde(default)]
    confirmed: bool,
}
#[tauri::command(async)]
pub fn add_manual_game(app: AppHandle, state: App, game: ManualGame) -> AppResult<i64> {
    let dir = parent(&game.exe_path)?;
    if game.name.trim().is_empty() {
        return Err(err("Informe o nome do jogo"));
    }
    if game
        .achievements_dir
        .as_ref()
        .is_some_and(|p| !Path::new(p).is_dir())
    {
        return Err(err("Pasta de conquistas inválida"));
    }
    let (id, schema) = emu::local_schema(dir).unwrap_or_default();
    let mut src = games::NewSource::new("manual", &game.exe_path.to_lowercase(), &game.name);
    src.install_dir = Some(dir.display().to_string());
    src.exe_path = Some(game.exe_path.clone());
    let mut appid = game.appid.or(id);
    let mut watch = game.achievements_dir;
    // O número de um save achado, para saber se o confirmado também veio dele.
    let mut saved = None;
    if let Some(path) = &watch {
        let saves = emu::discover(Path::new(path));
        if let [save] = saves.as_slice() {
            saved = Some(save.appid);
            appid = appid.or(Some(save.appid));
        }
    } else if let Some(save) = saves_near(&state.db, dir)?
        .into_iter()
        .find(|s| appid.is_none_or(|id| id == s.appid))
    {
        saved = Some(save.appid);
        appid = Some(save.appid);
        watch = save.file.parent().map(|p| p.display().to_string());
    }
    let (game_id, _) = merge::attach(&state.db, src, &game.name, appid)?;
    let game_id = apply_confirmed(&state.db, game_id, game.confirmed, game.appid)?;
    if schema_fits(id, appid) {
        emu::store_schema(&state.db, game_id, appid, &schema)?;
    }
    if let Some(number) = game.appid.filter(|&n| appid == Some(n)) {
        let from_file = id == Some(number) || saved == Some(number);
        merge::mark_confirmed(&state.db, game_id, number, from_file)?;
    }
    if let Some(cover) = game.cover.as_ref().filter(|c| !c.is_empty()) {
        // A arte da própria Steam vale só para este número.
        if appid.is_some_and(|id| cover.contains(&format!("/apps/{id}/"))) {
            settings::set(&state.db, &identify::auto_cover_key(game_id), cover)?;
        }
        games::update(
            &state.db,
            game_id,
            &games::GamePatch {
                cover: Some(Some(cover.clone())),
                ..Default::default()
            },
        )?;
    }
    let db = state.db.clone();
    let public = state.public.clone();
    if let Some(path) = watch {
        add_folder(state, "achievements".into(), path)?;
    }
    if appid.is_some() {
        // Em segundo plano: sem rede ou com a Steam fora, o jogo entra do mesmo jeito.
        tauri::async_runtime::spawn(async move {
            match enrich_added_game(&db, &public, game_id).await {
                Ok(true) => {
                    let _ = app.emit("library-changed", ());
                }
                Ok(false) => {}
                Err(e) => log_error!("Orbit: conquistas do jogo {game_id}: {e}"),
            }
        });
    }
    Ok(game_id)
}
/// A capa não depende de a lista ter vindo.
async fn then_cover(
    db: &Db,
    public: &SteamPublic,
    game_id: i64,
    list: AppResult<bool>,
) -> AppResult<bool> {
    let had = games::get(db, game_id)?.cover.is_some();
    // Sem a capa, a lista gravada vale do mesmo jeito.
    if let Err(e) = identify::ensure_cover(db, public, game_id).await {
        log_error!("Orbit: capa do jogo {game_id}: {e}");
    }
    Ok(list? || !had && games::get(db, game_id)?.cover.is_some())
}
async fn enrich_added_game(db: &Db, public: &SteamPublic, game_id: i64) -> AppResult<bool> {
    let user = prefs(db)?.steam_id;
    let list = emu::metadata::enrich_game(db, steam()?.as_ref(), user.as_deref(), public, game_id).await;
    then_cover(db, public, game_id, list).await
}
#[tauri::command]
pub async fn identify_game(
    state: App<'_>,
    exe_path: Option<String>,
    game_id: Option<i64>,
    query: Option<String>,
) -> AppResult<identify::Identified> {
    identify::identify(&state.db, &state.public, exe_path.as_deref(), game_id, query.as_deref()).await
}
/// Grava o jogo da Steam escolhido (também serve para trocar) e busca lista, capa e ícone de novo.
#[tauri::command(async)]
pub fn set_game_appid(
    app: AppHandle,
    state: App,
    game_id: i64,
    appid: u32,
    name: Option<String>,
) -> AppResult<Value> {
    let kept = merge::set_appid(&state.db, game_id, appid, name.as_deref())?;
    app.emit("library-changed", ()).map_err(err)?;
    tauri::async_runtime::spawn(async move {
        if let Err(e) = complete_added_games(app, vec![kept]).await {
            log_error!("Orbit: {e}");
        }
    });
    Ok(json!({ "gameId": kept }))
}
#[tauri::command(async)]
pub fn dismiss_identify(state: App, game_id: i64) -> AppResult<()> {
    identify::dismiss(&state.db, game_id)
}
#[tauri::command]
pub async fn pick_image(
    app: AppHandle,
    target: String,
    game_id: Option<i64>,
) -> AppResult<Option<String>> {
    if !matches!(target.as_str(), "cover" | "avatar" | "banner") {
        return Err(err("Destino inválido"));
    }
    let Some(file) = app
        .dialog()
        .file()
        .add_filter("Imagens", &["jpg", "jpeg", "webp", "png"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let src = file.into_path().map_err(err)?;
    let ext = src
        .extension()
        .and_then(|v| v.to_str())
        .unwrap_or("")
        .to_lowercase();
    if !matches!(ext.as_str(), "jpg" | "jpeg" | "webp" | "png") {
        return Err(err("Imagem inválida"));
    }
    let dir = app.path().app_data_dir().map_err(err)?.join("images");
    std::fs::create_dir_all(&dir)?;
    let dest = dir.join(format!(
        "{}-{}-{}.{}",
        target,
        game_id.unwrap_or_default(),
        Local::now().timestamp_millis(),
        ext
    ));
    std::fs::copy(src, &dest)?;
    Ok(Some(dest.display().to_string()))
}
#[tauri::command(async)]
pub fn test_toast(app: AppHandle, state: App) -> AppResult<()> {
    let a = stats::rarest_unlocked(&state.db, 1)?
        .pop()
        .map(|a| view(&state.db, a))
        .transpose()?
        .unwrap_or_else(toast::example);
    toast::show(&app, &a, &prefs(&state.db)?)
}
#[tauri::command(async)]
pub fn detect_steam(app: AppHandle) -> Value {
    let steam_dir = steam_local::find_steam_dir();
    let images_dir = app.path().app_data_dir().ok().map(|d| d.join("images"));
    let users = steam_dir
        .as_deref()
        .map(steam_local::list_users)
        .unwrap_or_default();
    let first = users.first().cloned();
    let user_values: Vec<Value> = users
        .into_iter()
        .map(|u| {
            let avatar = u.avatar_path.as_deref().and_then(|src| {
                let dir = images_dir.as_deref()?;
                std::fs::create_dir_all(dir).ok()?;
                let dest = dir.join(format!("steam-avatar-{}.png", u.steam_id));
                std::fs::copy(src, &dest).ok()?;
                Some(dest.display().to_string())
            });
            json!({
                "steamId": u.steam_id,
                "personaName": u.persona_name,
                "accountName": u.account_name,
                "mostRecent": u.most_recent,
                "avatar": avatar,
            })
        })
        .collect();
    let installed_count = steam_dir
        .as_deref()
        .and_then(|d| steam_local::installed_games(d).ok())
        .map_or(0, |g| g.len());
    json!({
        "found": steam_dir.is_some(),
        "steamDir": steam_dir.map(|d| d.display().to_string()),
        "steamId": first.as_ref().map(|u| u.steam_id.clone()),
        "personaName": first.map(|u| u.persona_name),
        "installedCount": installed_count,
        "users": user_values,
    })
}
/// A pessoa recusou ou desvinculou a conta: nada mais da Steam deve ser gravado.
pub(crate) fn steam_skipped(db: &Db) -> AppResult<bool> {
    Ok(settings::get::<bool>(db, "steamAutoPickDisabled")?.unwrap_or(false)
        && prefs(db)?.steam_id.is_none())
}
fn ensure_local_steam_id(db: &Db, steam_dir: Option<&Path>) -> AppResult<Option<String>> {
    let _choice = STEAM_ID.lock().unwrap_or_else(|e| e.into_inner());
    let mut s = prefs(db)?;
    if s.steam_id.is_none() && !settings::get::<bool>(db, "steamAutoPickDisabled")?.unwrap_or(false)
    {
        if let Some(dir) = steam_dir {
            let users = steam_local::list_users(dir);
            if users.len() == 1 {
                s.steam_id = Some(users[0].steam_id.clone());
                settings::set(db, "settings", &s)?;
            }
        }
    }
    Ok(s.steam_id)
}
fn cache_local_steam_art(db: &Db, steam_dir: &Path, images_dir: &Path) -> AppResult<()> {
    let copy_slot =
        |appid: u32, slot: &str, default_ext: &str, src: Option<&Path>| -> Option<String> {
            let src = src?;
            std::fs::create_dir_all(images_dir).ok()?;
            let is_png = src
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or(default_ext)
                .eq_ignore_ascii_case("png");
            let ext = if is_png { "png" } else { "jpg" };
            let dest = images_dir.join(format!("steam-{appid}-{slot}.{ext}"));
            std::fs::copy(src, &dest).ok()?;
            Some(dest.display().to_string())
        };
    for g in games::list(
        db,
        &games::GameFilter {
            include_hidden: true,
            ..Default::default()
        },
    )? {
        let Some(appid) = g.steam_appid.and_then(|id| u32::try_from(id).ok()) else {
            continue;
        };
        let needs_cover = g.cover.as_deref().is_none_or(|p| {
            let path = Path::new(p);
            path.is_absolute() && !path.is_file()
        });
        if !needs_cover && g.hero.is_some() && g.logo.is_some() {
            continue;
        }
        let art = steam_local::cached_art(steam_dir, appid);
        let mut patch = games::GamePatch::default();
        if needs_cover {
            if let Some(path) = copy_slot(appid, "cover", "jpg", art.cover.as_deref()) {
                patch.cover = Some(Some(path));
            }
        }
        if g.hero.is_none() {
            if let Some(path) = copy_slot(appid, "hero", "jpg", art.hero.as_deref()) {
                patch.hero = Some(Some(path));
            }
        }
        if g.logo.is_none() {
            if let Some(path) = copy_slot(appid, "logo", "png", art.logo.as_deref()) {
                patch.logo = Some(Some(path));
            }
        }
        if patch.cover.is_some() || patch.hero.is_some() || patch.logo.is_some() {
            games::update(db, g.id, &patch)?;
        }
    }
    Ok(())
}
const STEAM_SYNC_GAP_SECONDS: i64 = 6 * 60 * 60;

fn steam_sync_retry_at(db: &Db, now: i64) -> AppResult<Option<i64>> {
    let last = match settings::get::<i64>(db, "steamLastSyncAttemptAt")? {
        Some(last) => Some(last),
        None => settings::get::<i64>(db, "steamLastSyncAt")?,
    };
    Ok(last
        .map(|last| last.saturating_add(STEAM_SYNC_GAP_SECONDS))
        .filter(|&retry_at| retry_at > now))
}

#[derive(serde::Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum SteamSyncResult {
    Updated,
    NoAccount,
    Queued { retry_at: i64 },
    CoolingDown { retry_at: i64 },
}

fn steam_sync_scope(
    db: &Db,
    user: &str,
    now: i64,
    full: bool,
) -> AppResult<SteamSyncScope> {
    if full {
        return Ok(SteamSyncScope::Full);
    }
    let last = match settings::get::<(String, i64)>(db, "steamSyncCheckpoint")? {
        Some((account, last)) if account == user => Some(last),
        Some(_) => None,
        None => settings::get::<i64>(db, "steamLastSyncAt")?,
    };
    // Sobrepõe as consultas recentes para cobrir atrasos na publicação da atividade.
    Ok(last.map_or(SteamSyncScope::Full, |at| {
        SteamSyncScope::RecentSince(at.min(now - 24 * 60 * 60))
    }))
}

pub async fn synchronize(app: AppHandle, local: bool, full: bool) -> AppResult<SteamSyncResult> {
    look_for_emulator_folders(app.clone()).await;
    let state = app.state::<Runtime>();
    let _guard = state.syncing.lock().await;
    let db = state.db.clone();
    if !local {
        if let Some(retry_at) = steam_sync_retry_at(&db, chrono::Utc::now().timestamp())? {
            return Ok(SteamSyncResult::CoolingDown { retry_at });
        }
    }
    sync::BAR.start();
    let progress = |p| {
        if let Some(p) = sync::BAR.step(p) {
            let _ = app.emit("sync-progress", p);
        }
    };
    let result: AppResult<SteamSyncResult> = async {
        let steam_dir = steam_local::find_steam_dir();
        let steam_id = ensure_local_steam_id(&db, steam_dir.as_deref())?;
        if !local && steam_id.is_none() {
            return Ok(SteamSyncResult::NoAccount);
        }
        let images_dir = app.path().app_data_dir().ok().map(|d| d.join("images"));
        let mut deps = SyncDeps {
            db: db.clone(),
            steam: None,
            steam_id,
            paths: StorePaths {
                steam_dir,
                epic_manifests: epic::DEFAULT_MANIFESTS_DIR.into(),
                gog_db: gog::DEFAULT_DB_PATH.into(),
            },
        };
        if local {
            sync::stores(&deps, progress)?;
        }
        if steam_skipped(&db)? {
            deps.steam_id = None;
        }
        if let (Some(dir), Some(user)) = (deps.paths.steam_dir.as_deref(), deps.steam_id.as_deref()) {
            sync::import_family_collection(&deps, dir, user)?;
            sync::cached_achievements(&db, dir, user)?;
        }
        if local || deps.steam_id.is_some() {
            if let (Some(dir), Some(images)) = (deps.paths.steam_dir.as_deref(), images_dir.as_deref()) {
                cache_local_steam_art(&db, dir, images)?;
            }
            let _ = app.emit("library-changed", ());
        }
        let mut outcome = SteamSyncResult::NoAccount;
        if steam_skipped(&db)? {
            deps.steam_id = None;
        }
        if let Some(id) = &deps.steam_id {
            let now = chrono::Utc::now().timestamp();
            if let Some(retry_at) = steam_sync_retry_at(&db, now)? {
                outcome = if full {
                    settings::set(&db, "steamQueuedFullSync", id)?;
                    SteamSyncResult::Queued { retry_at }
                } else {
                    SteamSyncResult::CoolingDown { retry_at }
                };
            } else {
                let queued = settings::get::<Option<String>>(&db, "steamQueuedFullSync")?.flatten();
                let scope = steam_sync_scope(&db, id, now, full || queued.as_ref() == Some(id))?;
                settings::set(&db, "steamLastSyncAttemptAt", &now)?;
                if queued.is_some() {
                    settings::set::<Option<String>>(&db, "steamQueuedFullSync", &None)?;
                }
                if let Ok(Some(refresh)) = secrets::get(SecretKey::SteamFamilyRefreshToken) {
                    let needs_refresh = secrets::get(SecretKey::SteamFamilyToken)
                        .ok()
                        .flatten()
                        .is_none_or(|tok| tok.trim().is_empty());
                    if needs_refresh {
                        if let Ok((new_access, new_refresh)) =
                            crate::sources::steam_auth::SteamAuthClient::default()
                                .refresh_access_token(&refresh, id)
                                .await
                        {
                            let _ = secrets::set(SecretKey::SteamFamilyToken, new_access.trim());
                            if let Some(r) = new_refresh {
                                let _ = secrets::set(SecretKey::SteamFamilyRefreshToken, r.trim());
                            }
                        }
                    }
                }
                deps.steam = steam()?;
                if let Some(api) = &deps.steam {
                    if let Err(e) = seed_profile(&db, api, id).await {
                        log_error!("Orbit: {e}");
                    }
                    if let Err(e) = sync::steam_library(&deps, scope, progress).await {
                        let _ = settings::set(&db, "steamSyncError", &Some(e.to_string()));
                        return Err(e);
                    }
                } else {
                    let public = SteamPublic::default();
                    if let Err(e) = seed_profile_public(&db, &public, id).await {
                        log_error!("Orbit: {e}");
                    }
                    if let Err(e) = sync::steam_public_sync(&deps, &public, scope, progress).await {
                        let _ = settings::set(&db, "steamSyncError", &Some(e.to_string()));
                        return Err(e);
                    }
                }
                // Recusada no meio: a varredura parou pela metade.
                if !steam_skipped(&db)? {
                    settings::set(&db, "steamSyncCheckpoint", &(id, now))?;
                    outcome = SteamSyncResult::Updated;
                }
                if let (Some(sdir), Some(idir)) =
                    (deps.paths.steam_dir.as_deref(), images_dir.as_deref())
                {
                    let _ = cache_local_steam_art(&db, sdir, idir);
                }
                let _ = settings::set::<Option<String>>(&db, "steamSyncError", &None);
                let _ = app.emit("library-changed", ());
            }
        }
        if local
            && emu::metadata::enrich(
                &db,
                steam()?.as_ref(),
                deps.steam_id.as_deref(),
                &SteamPublic::default(),
            )
            .await?
        {
            reread_saves(&app).await;
            let _ = app.emit("library-changed", ());
        }
        Ok(outcome)
    }
    .await;
    if let Some(idle) = sync::BAR.finish(result.as_ref().err().map(ToString::to_string)) {
        let _ = app.emit("sync-progress", idle);
    }
    result
}
#[tauri::command]
pub async fn sync_now(app: AppHandle) -> AppResult<SteamSyncResult> {
    let result = synchronize(app.clone(), true, true).await;
    // Depois da Steam e à parte: erro ou demora de lá não mexe neste resultado.
    tauri::async_runtime::spawn(crate::retro::sync(app, crate::retro::MANUAL_GAP));
    result
}
#[tauri::command]
pub async fn retro_connect(app: AppHandle, state: App<'_>, user: String, key: String) -> AppResult<Value> {
    let (user, key) = (user.trim(), key.trim());
    if user.is_empty() || key.is_empty() {
        return Err(err("Informe o usuário e a chave da API"));
    }
    let api = RetroApi::new(key.to_string());
    let account =
        crate::retro::connect(&state.db, &api, user, || secrets::set(SecretKey::RetroKey, key)).await?;
    tauri::async_runtime::spawn(crate::retro::sync(app, 0));
    Ok(json!({ "user": account.name }))
}
#[tauri::command(async)]
pub fn retro_disconnect(state: App) -> AppResult<()> {
    // A conta sai primeiro: é o que para uma rodada em andamento.
    crate::retro::forget_account(&state.db)?;
    secrets::delete(SecretKey::RetroKey)
}
#[tauri::command(async)]
pub fn retro_sync(app: AppHandle, state: App) -> AppResult<()> {
    if crate::retro::account(&state.db)?.is_none() {
        return Err(err("Conecte o RetroAchievements primeiro"));
    }
    tauri::async_runtime::spawn(crate::retro::sync(app, 0));
    Ok(())
}
/// Sem número: a página de onde se copia a chave.
fn retro_url(id: Option<u64>) -> String {
    match id {
        Some(id) => format!("https://retroachievements.org/game/{id}"),
        None => "https://retroachievements.org/settings".into(),
    }
}
#[tauri::command(async)]
pub fn open_retro_page(id: Option<u64>) -> AppResult<()> {
    tauri_plugin_opener::open_url(retro_url(id), None::<&str>)
        .map_err(|e| err(format!("Não foi possível abrir a página: {e}")))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn avatar_shape_defaults_to_round_and_is_sent_with_the_home_card() {
        let db = Db::open_in_memory().unwrap();
        assert_eq!(home_data(&db).unwrap()["card"]["avatarShape"], json!("round"));
        update_profile_inner(&db, json!({"avatarShape": "square"})).unwrap();
        assert_eq!(avatar_shape(&db), "square");
        assert_eq!(home_data(&db).unwrap()["card"]["avatarShape"], json!("square"));
        update_profile_inner(&db, json!({"avatarShape": "round"})).unwrap();
        assert_eq!(avatar_shape(&db), "round");
        // valor estranho gravado por fora cai no padrão
        settings::set(&db, "avatarShape", &7).unwrap();
        assert_eq!(avatar_shape(&db), "round");
    }
    #[test]
    fn invalid_avatar_shape_saves_nothing() {
        let db = Db::open_in_memory().unwrap();
        for bad in [json!("triangle"), json!(null), json!(1)] {
            let patch = json!({"name": "Outro", "bio": "x", "avatarShape": bad});
            assert!(update_profile_inner(&db, patch).is_err());
        }
        let p = profile::get(&db).unwrap();
        assert_ne!(p.name, "Outro");
        assert_eq!(p.bio, "");
        assert_eq!(settings::get::<bool>(&db, "profileEdited").unwrap(), None);
        assert_eq!(avatar_shape(&db), "round");
    }
    #[test]
    fn home_on_empty_db_has_no_hero() {
        let db = Db::open_in_memory().unwrap();
        assert!(home_data(&db).unwrap()["hero"].is_null());
    }
    #[test]
    fn list_games_installed_only_filters() {
        let db = Db::open_in_memory().unwrap();
        let mut s = games::NewSource::new("steam", "1", "A");
        s.installed = false;
        games::upsert_source(&db, &s).unwrap();
        games::upsert_source(&db, &games::NewSource::new("gog", "2", "B")).unwrap();
        let list = cards(
            &db,
            Filter {
                installed_only: true,
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].name, "B");
    }
    #[test]
    fn steam_sync_is_allowed_once_every_six_hours() {
        let db = Db::open_in_memory().unwrap();
        settings::set(&db, "steamLastSyncAt", &10_000_i64).unwrap();
        assert_eq!(steam_sync_retry_at(&db, 10_000 + 21_599).unwrap(), Some(31_600));
        assert_eq!(steam_sync_retry_at(&db, 10_000 + 21_600).unwrap(), None);
        // Uma tentativa agora impede outra mesmo sem gravar um sucesso.
        settings::set(&db, "steamLastSyncAttemptAt", &31_600_i64).unwrap();
        assert_eq!(steam_sync_retry_at(&db, 10_000 + 21_601).unwrap(), Some(53_200));
        assert_eq!(steam_sync_retry_at(&db, 10_000 + 2 * 21_600).unwrap(), None);
    }

    #[test]
    fn automatic_steam_sync_uses_recent_activity_after_import() {
        let db = Db::open_in_memory().unwrap();
        let now = 200_000;
        assert!(matches!(
            steam_sync_scope(&db, "123", now, false).unwrap(),
            SteamSyncScope::Full
        ));
        settings::set(&db, "steamLastSyncAt", &(now - 21_600)).unwrap();
        assert!(matches!(
            steam_sync_scope(&db, "123", now, false).unwrap(),
            SteamSyncScope::RecentSince(113_600)
        ));
        settings::set(&db, "steamSyncCheckpoint", &("123", now - 100_000)).unwrap();
        assert!(matches!(
            steam_sync_scope(&db, "123", now, false).unwrap(),
            SteamSyncScope::RecentSince(100_000)
        ));
        assert!(matches!(
            steam_sync_scope(&db, "123", now, true).unwrap(),
            SteamSyncScope::Full
        ));
        assert!(matches!(
            steam_sync_scope(&db, "456", now, false).unwrap(),
            SteamSyncScope::Full
        ));
    }
    #[test]
    fn steam_filter_combines_own_and_family_and_separates_origins() {
        let db = Db::open_in_memory().unwrap();
        games::upsert_source(&db, &games::NewSource::new("steam", "1", "Conta")).unwrap();
        let mut family = games::NewSource::new("steam", "2", "Família");
        family.steam_origin = "family".into();
        games::upsert_source(&db, &family).unwrap();

        let all = cards(
            &db,
            Filter {
                source: Some("steam".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(all.len(), 2);

        let family = cards(
            &db,
            Filter {
                source: Some("steam".into()),
                steam_origin: Some("family".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(family.len(), 1);
        assert_eq!(family[0].name, "Família");
    }
    #[tokio::test]
    async fn profile_defaults_to_steam_name_when_empty() {
        let db = Db::open_in_memory().unwrap();
        let server = httpmock::MockServer::start_async().await;
        server.mock_async(|_,then|{then.status(200).body(r#"{"response":{"players":[{"personaname":"Teste","avatarfull":"https://example.invalid/a"}]}}"#);}).await;
        seed_profile(&db, &SteamApi::new(&server.base_url(), "test".into()), "1")
            .await
            .unwrap();
        assert_eq!(profile::get(&db).unwrap().name, "Teste");
    }
    #[test]
    fn account_status_reports_missing_steam_key() {
        assert_eq!(steam_status(false, None, 0)["state"], "missing_key");
        let ok = steam_status_detail(true, Some("1"), 31, Some("iSoft"), None);
        assert_eq!(ok["state"], "connected");
        assert_eq!(ok["detail"], "Conectado como iSoft, 31 jogos");
        let missing = steam_status_detail(
            false,
            Some("1"),
            31,
            Some("iSoft"),
            None,
        );
        assert_eq!(missing["state"], "missing_key");
        assert_eq!(
            missing["detail"],
            "Chave da Steam Web API necessária para jogos não instalados"
        );
        let err = steam_status_detail(
            true,
            Some("1"),
            31,
            Some("iSoft"),
            Some("chave da Steam recusada"),
        );
        assert_eq!(err["state"], "error");
        assert_eq!(err["detail"], "chave da Steam recusada");
    }
    #[test]
    fn storeless_filter_includes_manual_games_and_reports_hidden_state() {
        let db = Db::open_in_memory().unwrap();
        for kind in ["manual", "folder", "steam"] {
            games::upsert_source(&db, &games::NewSource::new(kind, kind, kind)).unwrap();
        }
        db.conn()
            .execute("UPDATE games SET hidden=1 WHERE name='manual'", [])
            .unwrap();
        let mut filter = Filter {
            source: Some("folder".into()),
            ..Default::default()
        };
        filter.include_hidden = true;
        let list = cards(&db, filter).unwrap();
        assert_eq!(list.len(), 2);
        assert!(list.iter().any(|g| g.hidden && g.name == "manual"));
        assert!(!cards(&db, Filter::default())
            .unwrap()
            .iter()
            .any(|g| g.hidden));
    }
    #[test]
    fn storeless_saves_are_no_store_and_retro_is_the_emulator() {
        let db = Db::open_in_memory().unwrap();
        for kind in ["emu", "retro", "steam"] {
            games::upsert_source(&db, &games::NewSource::new(kind, kind, kind)).unwrap();
        }
        let names = |source: &str| {
            let filter = Filter { source: Some(source.into()), ..Default::default() };
            cards(&db, filter).unwrap().into_iter().map(|c| c.name).collect::<Vec<_>>()
        };
        assert_eq!(names("folder"), ["emu"]);
        assert_eq!(names("retro"), ["retro"]);
    }

    #[test]
    fn a_retro_game_close_to_the_end_is_not_steam_nor_installed() {
        let db = Db::open_in_memory().unwrap();
        let id = game_with(&db, "1", "Sonic", 10, 9);
        db.conn().execute("UPDATE sources SET kind='retro', installed=0", []).unwrap();
        let v = overview_data(&db).unwrap();
        let near = &v["near"][0];
        assert_eq!((&near["gameId"], &near["steam"], &near["installed"]), (&json!(id), &json!(false), &json!(false)));
    }

    #[test]
    fn retro_game_has_platform_last_played_and_no_executable() {
        let db = Db::open_in_memory().unwrap();
        games::upsert_source(&db, &games::NewSource::new("retro", "1", "Sonic")).unwrap();
        let id = games::list(&db, &games::GameFilter::default()).unwrap()[0].id;
        db.conn().execute("UPDATE games SET platform='Mega Drive / Genesis'", []).unwrap();
        settings::set(&db, &format!("retroLastPlayed:{id}"), &500i64).unwrap();
        let v = detail(&db, id).unwrap();
        assert_eq!(v["platform"], "Mega Drive / Genesis");
        assert_eq!(v["lastPlayed"], 500);
        assert_eq!(v["needsIdentify"], false);
        assert_eq!(v["sourceList"][0]["storeId"], "1");
        assert!(update_game_inner(&db, id, json!({"exePath": "C:\\a\\a.exe"})).is_err());
        assert_eq!(games::sources_of(&db, id).unwrap().len(), 1);
        crate::merge::forget_game(&db.conn(), id).unwrap();
        assert_eq!(settings::get::<i64>(&db, &format!("retroLastPlayed:{id}")).unwrap(), None);
    }

    #[test]
    fn home_uses_steam_activity_without_inventing_local_sessions() {
        let db = Db::open_in_memory().unwrap();
        for (id, name, time) in [("1", "A", 100), ("2", "B", 200)] {
            games::upsert_source(&db, &games::NewSource::new("steam", id, name)).unwrap();
            settings::set(&db, &format!("steamLastPlayed:{id}"), &time).unwrap();
        }
        let home = home_data(&db).unwrap();
        assert_eq!(home["hero"]["name"], "B");
        assert_eq!(home["hero"]["lastPlayed"], 200);
        assert_eq!(home["hero"]["sourceList"][0]["storeId"], "2");
        assert_eq!(home["card"]["yearMinutes"], 0);
    }
    #[test]
    fn settings_and_nullable_patches_follow_the_web_contract() {
        let db = Db::open_in_memory().unwrap();
        let defaults = json!(prefs(&db).unwrap());
        assert_eq!(defaults["notifyPosition"], "bottom-right");
        assert_eq!(defaults["autostart"], false);
        let patch = json!({"rating":null});
        assert_eq!(field::<Option<i64>>(&patch, "rating").unwrap(), Some(None));
        assert_eq!(field::<Option<i64>>(&patch, "favoriteRank").unwrap(), None);
    }
    #[test]
    fn update_game_reassigns_favorite_rank_and_updates_exe() {
        let db = Db::open_in_memory().unwrap();
        games::upsert_source(&db, &games::NewSource::new("manual", "a", "Jogo A")).unwrap();
        games::upsert_source(&db, &games::NewSource::new("manual", "b", "Jogo B")).unwrap();
        let all = games::list(&db, &games::GameFilter::default()).unwrap();
        let (a, b) = (all[0].id, all[1].id);
        update_game_inner(&db, a, json!({"favoriteRank": 1})).unwrap();
        update_game_inner(&db, b, json!({"favoriteRank": 1})).unwrap();
        assert_eq!(games::get(&db, a).unwrap().favorite_rank, None);
        assert_eq!(games::get(&db, b).unwrap().favorite_rank, Some(1));
        update_game_inner(&db, a, json!({"exePath": "D:\\Jogos\\A\\game.exe"})).unwrap();
        let src = &games::sources_of(&db, a).unwrap()[0];
        assert_eq!(src.exe_path.as_deref(), Some("D:\\Jogos\\A\\game.exe"));
        assert_eq!(src.install_dir.as_deref(), Some("D:\\Jogos\\A"));
    }
    #[test]
    fn exe_chosen_by_user_survives_next_scan() {
        let db = Db::open_in_memory().unwrap();
        let mut scan = games::NewSource::new("folder", "d:\\jogos\\a", "Jogo A");
        scan.exe_path = Some("D:\\Jogos\\A\\auto.exe".into());
        scan.install_dir = Some("D:\\Jogos\\A".into());
        games::upsert_source(&db, &scan).unwrap();
        let a = games::list(&db, &games::GameFilter::default()).unwrap()[0].id;
        update_game_inner(&db, a, json!({"exePath": "D:\\Jogos\\A\\bin\\real.exe"})).unwrap();
        games::upsert_source(&db, &scan).unwrap();
        let src = &games::sources_of(&db, a).unwrap()[0];
        assert_eq!(src.exe_path.as_deref(), Some("D:\\Jogos\\A\\bin\\real.exe"));
    }
    #[test]
    fn failed_update_keeps_the_previous_favorite() {
        let db = Db::open_in_memory().unwrap();
        games::upsert_source(&db, &games::NewSource::new("manual", "a", "Jogo A")).unwrap();
        let a = games::list(&db, &games::GameFilter::default()).unwrap()[0].id;
        update_game_inner(&db, a, json!({"favoriteRank": 1})).unwrap();
        assert!(update_game_inner(&db, 9999, json!({"favoriteRank": 1})).is_err());
        assert_eq!(games::get(&db, a).unwrap().favorite_rank, Some(1));
    }
    #[test]
    fn achievements_folder_shows_the_watcher_error() {
        assert_eq!(watch_summary(4, None), "4 arquivos");
        assert_eq!(watch_summary(1, None), "1 arquivo");
        assert_eq!(
            watch_summary(4, Some("Erro ao observar pasta")),
            "Erro ao observar pasta"
        );
    }
    #[test]
    fn folder_summary_survives_a_scan_error() {
        assert_eq!(folder_summary(Ok(3), "jogo"), "3 jogos");
        assert_eq!(folder_summary(Ok(1), "jogo"), "1 jogo");
        assert_eq!(folder_summary(Ok(0), "jogo"), "0 jogos");
        assert_eq!(
            folder_summary(Err(err("x")), "jogo"),
            "Não foi possível ler a pasta"
        );
    }
    #[test]
    fn watch_paths_leaves_out_folders_inside_another_watched_one() {
        let db = Db::open_in_memory().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let outer = tmp.path().join("RUNE");
        let inner = outer.join("1451810");
        let deep = outer.join("a").join("b");
        std::fs::create_dir_all(&inner).unwrap();
        std::fs::create_dir_all(&deep).unwrap();
        let add = |p: &Path| folders::add(&db, "achievements", p.to_str().unwrap()).unwrap();
        add(&inner);
        let id = add(&outer);
        // A dois níveis a pasta de fora já não alcança tudo: continua observada.
        add(&deep);
        assert_eq!(watch_paths(&db).unwrap(), [outer.clone(), deep.clone()]);
        folders::set_enabled(&db, id, false).unwrap();
        assert_eq!(watch_paths(&db).unwrap(), [inner, deep]);
    }
    #[test]
    fn watch_paths_keeps_a_folder_behind_a_junction() {
        let db = Db::open_in_memory().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let outer = tmp.path().join("RUNE");
        let target = tmp.path().join("fora");
        std::fs::create_dir_all(&outer).unwrap();
        std::fs::create_dir_all(&target).unwrap();
        let inner = outer.join("1451810");
        let made = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .args([&inner, &target])
            .output()
            .unwrap();
        assert!(made.status.success());
        for p in [&outer, &inner] {
            folders::add(&db, "achievements", p.to_str().unwrap()).unwrap();
        }
        assert_eq!(watch_paths(&db).unwrap(), [outer, inner]);
    }
    #[test]
    fn watch_paths_keeps_one_of_two_spellings_of_a_folder() {
        let db = Db::open_in_memory().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let a = tmp.path().to_str().unwrap().to_string();
        folders::add(&db, "achievements", &a).unwrap();
        folders::add(&db, "achievements", &a.to_uppercase()).unwrap();
        assert_eq!(watch_paths(&db).unwrap(), [std::path::PathBuf::from(a)]);
    }
    #[test]
    fn removing_and_adding_an_automatic_folder() {
        let db = Db::open_in_memory().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let place = vec![tmp.path().to_path_buf()];
        let path = tmp.path().to_str().unwrap();
        let id = emu::places::register(&db, &place).unwrap()[0];
        // Adicionar na mão o que já foi achado devolve a mesma pasta.
        assert_eq!(add_folder_inner(&db, "achievements", &path.to_uppercase()).unwrap(), id);
        remove_folder_inner(&db, id).unwrap();
        assert!(folders::list(&db, "achievements").unwrap().is_empty());
        assert!(emu::places::register(&db, &place).unwrap().is_empty());
        let id = add_folder_inner(&db, "achievements", path).unwrap();
        assert!(!emu::places::is_auto(&db, id).unwrap());
        remove_folder_inner(&db, id).unwrap();
        assert_eq!(emu::places::register(&db, &place).unwrap().len(), 1);
    }
    #[test]
    fn recent_sessions_returns_newest_first_with_game_name() {
        let db = Db::open_in_memory().unwrap();
        games::upsert_source(&db, &games::NewSource::new("steam", "1", "Satisfactory")).unwrap();
        let g = games::list(&db, &games::GameFilter::default()).unwrap()[0].id;
        sessions::insert(&db, g, None, 1000, 4600).unwrap();
        sessions::insert(&db, g, None, 5000, 6800).unwrap();
        let list = recent_sessions_inner(&db, 10).unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].started_at, 5000);
        assert_eq!(list[0].minutes, 30);
        assert_eq!(list[0].game_name, "Satisfactory");
        assert_eq!(list[1].minutes, 60);
    }
    #[test]
    fn auto_detects_local_steam_id_and_caches_local_steam_art() {
        let db = Db::open_in_memory().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let steam_dir = tmp.path().join("Steam");
        let images_dir = tmp.path().join("images");
        std::fs::create_dir_all(steam_dir.join("config")).unwrap();
        std::fs::write(
            steam_dir.join("config").join("loginusers.vdf"),
            r#""users" { "76561198123456789" { "PersonaName" "OrbitUser" "MostRecent" "1" } }"#,
        )
        .unwrap();

        let detected = ensure_local_steam_id(&db, Some(&steam_dir)).unwrap();
        assert_eq!(detected.as_deref(), Some("76561198123456789"));
        assert_eq!(
            prefs(&db).unwrap().steam_id.as_deref(),
            Some("76561198123456789")
        );

        let hash_dir = steam_dir
            .join("appcache")
            .join("librarycache")
            .join("5228920")
            .join("abcdef123456");
        std::fs::create_dir_all(&hash_dir).unwrap();
        std::fs::write(hash_dir.join("library_capsule.jpg"), b"cover").unwrap();
        std::fs::write(hash_dir.join("library_hero.jpg"), b"hero").unwrap();
        std::fs::write(hash_dir.join("logo.png"), b"logo").unwrap();

        let mut src = games::NewSource::new("steam", "5228920", "Novo Jogo");
        src.steam_appid = Some(5228920);
        games::upsert_source(&db, &src).unwrap();

        cache_local_steam_art(&db, &steam_dir, &images_dir).unwrap();

        let row = &games::list(&db, &games::GameFilter::default()).unwrap()[0];
        assert_eq!(
            row.cover.as_deref(),
            Some(
                images_dir
                    .join("steam-5228920-cover.jpg")
                    .display()
                    .to_string()
                    .as_str()
            )
        );
        assert_eq!(
            row.hero.as_deref(),
            Some(
                images_dir
                    .join("steam-5228920-hero.jpg")
                    .display()
                    .to_string()
                    .as_str()
            )
        );
        assert_eq!(
            row.logo.as_deref(),
            Some(
                images_dir
                    .join("steam-5228920-logo.png")
                    .display()
                    .to_string()
                    .as_str()
            )
        );

        let serialized = json!(card(&db, row).unwrap());
        assert_eq!(serialized["steamAppid"], 5228920);
    }

    #[test]
    fn unlink_keeps_library_and_does_not_relink_on_sync() {
        let db = Db::open_in_memory().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        std::fs::create_dir(tmp.path().join("config")).unwrap();
        std::fs::write(
            tmp.path().join("config/loginusers.vdf"),
            r#""users" { "76561198123456789" { "PersonaName" "OrbitUser" "MostRecent" "1" } }"#,
        )
        .unwrap();
        let linked = Settings {
            steam_id: Some("76561198123456789".into()),
            steam_locked: true,
            ..Default::default()
        };
        settings::set(&db, "settings", &linked).unwrap();
        games::upsert_source(&db, &games::NewSource::new("steam", "42", "Exemplo")).unwrap();
        db.conn().execute_batch("INSERT INTO achievements(game_id,api_name,name) VALUES(1,'A','A');INSERT INTO unlocks VALUES(1,123,'steam',1);").unwrap();
        unlink_steam_inner(&db).unwrap();
        assert!(!prefs(&db).unwrap().steam_locked);
        assert_eq!(ensure_local_steam_id(&db, Some(tmp.path())).unwrap(), None);
        assert_eq!(games::get(&db, 1).unwrap().name, "Exemplo");
        assert_eq!(
            achievements::for_game(&db, 1).unwrap()[0].unlocked_at,
            Some(123)
        );
    }
    #[test]
    fn discord_is_off_until_the_user_turns_it_on() {
        assert!(!Settings::default().discord_rpc);

        // Configuração salva antes de a opção existir: ninguém escolheu ligar.
        let mut saved = serde_json::to_value(Settings::default()).unwrap();
        saved.as_object_mut().unwrap().remove("discordRpc");
        assert!(!serde_json::from_value::<Settings>(saved.clone()).unwrap().discord_rpc);

        // Quem já escolheu continua com a própria escolha.
        saved["discordRpc"] = json!(true);
        assert!(serde_json::from_value::<Settings>(saved).unwrap().discord_rpc);
    }
    #[test]
    fn saved_light_theme_from_older_versions_still_opens() {
        let db = Db::open_in_memory().unwrap();
        for old in ["light", "system", "dark"] {
            let mut saved = serde_json::to_value(Settings::default()).unwrap();
            saved["theme"] = json!(old);
            saved["notifySound"] = json!(false);
            settings::set(&db, "settings", &saved).unwrap();

            let loaded = prefs(&db).unwrap();
            assert!(!loaded.notify_sound);
            // Ao salvar de novo, a versão antiga instalada ainda encontra o campo.
            settings::set(&db, "settings", &loaded).unwrap();
            let again: Value = settings::get(&db, "settings").unwrap().unwrap();
            assert_eq!(again["theme"], json!("dark"));
            let patched = merge_settings_patch(&loaded, &json!({"theme": old})).unwrap();
            assert_eq!(serde_json::to_value(&patched).unwrap()["theme"], json!("dark"));
        }
        // Chave desconhecida continua recusada.
        assert!(merge_settings_patch(&Settings::default(), &json!({"temaNovo": 1})).is_err());
    }
    #[test]
    fn steam_locked_prevents_changing_or_unlocking_primary_account() {
        let initial = Settings::default();
        let locked = merge_settings_patch(
            &initial,
            &json!({"steamId": "76561199078333878", "steamLocked": true}),
        )
        .unwrap();
        assert_eq!(locked.steam_id.as_deref(), Some("76561199078333878"));
        assert!(locked.steam_locked);

        // Alterar outra preferência continua permitido com a conta travada
        let sound_only = merge_settings_patch(&locked, &json!({"notifySound": false})).unwrap();
        assert!(!sound_only.notify_sound);
        assert!(sound_only.steam_locked);

        // Trocar steamId falha
        let err = merge_settings_patch(&locked, &json!({"steamId": "76561198246739894"}))
            .err()
            .unwrap();
        assert!(err.to_string().contains("não pode ser alterada"));

        // Destravar falha
        let err = merge_settings_patch(&locked, &json!({"steamLocked": false}))
            .err()
            .unwrap();
        assert!(err.to_string().contains("não pode ser alterada"));

        // Travar sem escolher conta falha
        let err = merge_settings_patch(&initial, &json!({"steamLocked": true}))
            .err()
            .unwrap();
        assert!(err.to_string().contains("Selecione uma conta principal"));
    }

    #[test]
    fn ensure_local_steam_id_does_not_auto_pick_when_multiple_accounts_exist() {
        let db = Db::open_in_memory().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let steam_dir = tmp.path().join("Steam");
        std::fs::create_dir_all(steam_dir.join("config")).unwrap();
        std::fs::write(
            steam_dir.join("config").join("loginusers.vdf"),
            r#"
"users"
{
    "76561199078333878" { "PersonaName" "iSoft" "AutoLogin" "1" }
    "76561198246739894" { "PersonaName" "Akenaton71" "AutoLogin" "0" }
}
"#,
        )
        .unwrap();

        let id = ensure_local_steam_id(&db, Some(&steam_dir)).unwrap();
        assert_eq!(id, None);
    }
    #[test]
    fn skipping_local_steam_stops_the_auto_pick_without_unlinking() {
        let db = Db::open_in_memory().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let steam_dir = tmp.path().join("Steam");
        std::fs::create_dir_all(steam_dir.join("config")).unwrap();
        std::fs::write(
            steam_dir.join("config").join("loginusers.vdf"),
            r#""users" { "76561199078333878" { "PersonaName" "iSoft" "AutoLogin" "1" } }"#,
        )
        .unwrap();
        let disabled = |db: &Db| settings::get::<bool>(db, "steamAutoPickDisabled").unwrap();

        skip_local_steam_inner(&db).unwrap();
        assert_eq!(disabled(&db), Some(true));
        assert_eq!(ensure_local_steam_id(&db, Some(&steam_dir)).unwrap(), None);

        // A sincronização da subida já escolheu a única conta: "Agora não" desfaz.
        let db = Db::open_in_memory().unwrap();
        assert!(ensure_local_steam_id(&db, Some(&steam_dir)).unwrap().is_some());
        assert!(!steam_skipped(&db).unwrap());
        skip_local_steam_inner(&db).unwrap();
        assert_eq!(prefs(&db).unwrap().steam_id, None);
        assert!(steam_skipped(&db).unwrap());
        assert_eq!(ensure_local_steam_id(&db, Some(&steam_dir)).unwrap(), None);

        // Conta travada fica como está.
        let db = Db::open_in_memory().unwrap();
        let id = ensure_local_steam_id(&db, Some(&steam_dir)).unwrap();
        let mut locked = prefs(&db).unwrap();
        locked.steam_locked = true;
        settings::set(&db, "settings", &locked).unwrap();
        skip_local_steam_inner(&db).unwrap();
        assert_eq!(prefs(&db).unwrap().steam_id, id);
        assert_eq!(disabled(&db), None);
    }

    #[test]
    fn a_failing_key_read_becomes_no_key() {
        assert!(steam_or_none(Err(AppError::Parse("cofre".into()))).is_none());
    }

    #[test]
    fn regression_bad_exe_does_not_rename_game() {
        let db = Db::open_in_memory().unwrap();
        games::upsert_source(&db, &games::NewSource::new("manual", "x", "Original")).unwrap();
        assert!(
            update_game_inner(&db, 1, json!({"name":"Novo","exePath":"C:/Games/file.txt"}))
                .is_err()
        );
        assert_eq!(games::get(&db, 1).unwrap().name, "Original");
    }

    #[test]
    fn home_data_includes_completed_games_and_empty_when_none() {
        let db = Db::open_in_memory().unwrap();
        games::upsert_source(&db, &games::NewSource::new("steam", "10", "Incompleto")).unwrap();
        games::upsert_source(&db, &games::NewSource::new("steam", "20", "Completo A")).unwrap();
        games::upsert_source(&db, &games::NewSource::new("steam", "30", "Completo B")).unwrap();
        db.conn()
            .execute_batch(
                "INSERT INTO achievements(id, game_id, api_name, name) VALUES
                    (1, 1, 'a1', 'A1'),
                    (2, 1, 'a2', 'A2'),
                    (3, 2, 'b1', 'B1'),
                    (4, 3, 'c1', 'C1');
                 INSERT INTO unlocks(achievement_id, unlocked_at, origin, notified) VALUES
                    (1, 100, 'steam', 1);",
            )
            .unwrap();

        // Nenhum jogo 100% ainda
        let initial = home_data(&db).unwrap();
        assert_eq!(initial["completed"], json!([]));

        // Completa jogos 2 e 3, com lastPlayed maior no 3 para verificar a ordem
        // A foi jogado por último, mas B fechou depois: a ordem segue o fechamento.
        settings::set(&db, "steamLastPlayed:20", &900_i64).unwrap();
        settings::set(&db, "steamLastPlayed:30", &500_i64).unwrap();
        db.conn()
            .execute_batch(
                "INSERT INTO unlocks(achievement_id, unlocked_at, origin, notified) VALUES
                    (3, 200, 'steam', 1),
                    (4, 300, 'steam', 1);",
            )
            .unwrap();

        let after = home_data(&db).unwrap();
        let completed = after["completed"].as_array().unwrap();
        assert_eq!(completed.len(), 2);
        assert_eq!(completed[0]["name"], "Completo B");
        assert_eq!(completed[0]["complete"], true);
        assert_eq!(completed[1]["name"], "Completo A");
        assert_eq!(completed[1]["complete"], true);
        assert_eq!(completed[0]["closedAt"], 300);
        assert_eq!(completed[1]["closedAt"], 200);

        // Sem data válida: closedAt nulo e no fim da lista
        games::upsert_source(&db, &games::NewSource::new("steam", "40", "Sem Data")).unwrap();
        settings::set(&db, "steamLastPlayed:40", &9000_i64).unwrap();
        db.conn()
            .execute_batch(
                "INSERT INTO achievements(id, game_id, api_name, name) VALUES (5, 4, 'd1', 'D1');
                 INSERT INTO unlocks(achievement_id, unlocked_at, origin, notified) VALUES
                    (5, 0, 'steam', 1);",
            )
            .unwrap();
        let undated = home_data(&db).unwrap();
        assert_eq!(undated["completed"][2]["name"], "Sem Data");
        assert_eq!(undated["completed"][2]["closedAt"], Value::Null);
    }

    #[test]
    fn home_data_sends_the_game_icon() {
        let db = Db::open_in_memory().unwrap();
        games::upsert_source(&db, &games::NewSource::new("steam", "10", "Fechado")).unwrap();
        settings::set(&db, "steamLastPlayed:10", &1_i64).unwrap();
        db.conn()
            .execute_batch(
                "UPDATE games SET icon = 'https://x/i.ico';
                 INSERT INTO achievements(id, game_id, api_name, name) VALUES (1, 1, 'a', 'A');
                 INSERT INTO unlocks(achievement_id, unlocked_at, origin, notified) VALUES (1, 5, 'steam', 1);",
            )
            .unwrap();
        let home = home_data(&db).unwrap();
        assert_eq!(home["continueList"][0]["icon"], "https://x/i.ico");
        assert_eq!(home["completed"][0]["icon"], "https://x/i.ico");
    }

    #[test]
    fn home_data_limits_continue_list_to_24() {
        let db = Db::open_in_memory().unwrap();
        for i in 1..=30 {
            let store = (1000 + i).to_string();
            games::upsert_source(&db, &games::NewSource::new("steam", &store, &format!("Jogo {i}")))
                .unwrap();
            settings::set(&db, &format!("steamLastPlayed:{store}"), &(i as i64)).unwrap();
        }
        let home = home_data(&db).unwrap();
        assert_eq!(home["continueList"].as_array().unwrap().len(), 24);
    }

    #[test]
    fn view_populates_game_unlocked_and_total() {
        let db = Db::open_in_memory().unwrap();
        games::upsert_source(&db, &games::NewSource::new("steam", "526870", "Satisfactory"))
            .unwrap();
        db.conn()
            .execute_batch(
                "INSERT INTO achievements(id, game_id, api_name, name) VALUES
                    (1, 1, 'A1', 'Primeira'),
                    (2, 1, 'A2', 'Segunda'),
                    (3, 1, 'A3', 'Terceira');
                 INSERT INTO unlocks(achievement_id, unlocked_at, origin, notified) VALUES
                    (1, 100, 'steam', 1),
                    (2, 200, 'steam', 1);",
            )
            .unwrap();

        let rows = achievements::for_game(&db, 1).unwrap();
        let v = view(&db, rows.into_iter().next().unwrap()).unwrap();
        assert_eq!(v.game_unlocked, Some(2));
        assert_eq!(v.game_total, Some(3));

        let serialized = json!(v);
        assert_eq!(serialized["gameUnlocked"], 2);
        assert_eq!(serialized["gameTotal"], 3);
    }

    /// Jogo da Steam com `total` conquistas, das quais as `done` primeiras desbloqueadas em 100, 200...
    fn game_with(db: &Db, appid: &str, name: &str, total: i64, done: i64) -> i64 {
        let id = games::upsert_source(db, &games::NewSource::new("steam", appid, name)).unwrap();
        for i in 1..=total {
            db.conn()
                .execute(
                    "INSERT INTO achievements(game_id, api_name, name) VALUES (?1, ?2, ?2)",
                    rusqlite::params![id, format!("{name} {i}")],
                )
                .unwrap();
            if i <= done {
                db.conn()
                    .execute(
                        "INSERT INTO unlocks(achievement_id, unlocked_at, origin, notified)
                         VALUES (last_insert_rowid(), ?1, 'steam', 1)",
                        [i * 100],
                    )
                    .unwrap();
            }
        }
        id
    }

    #[test]
    fn achievements_overview_on_empty_db_is_empty() {
        let db = Db::open_in_memory().unwrap();
        let v = overview_data(&db).unwrap();
        assert_eq!(v["games"], json!([]));
        assert_eq!(v["near"], json!([]));
        assert_eq!(v["play"], json!([]));
    }

    #[test]
    fn achievements_overview_lists_games_with_unlocks_and_closing_date() {
        let db = Db::open_in_memory().unwrap();
        let closed = game_with(&db, "10", "Fechado", 3, 3);
        let open = game_with(&db, "20", "Aberto", 4, 1);
        game_with(&db, "30", "Intocado", 4, 0);
        db.conn()
            .execute("UPDATE games SET steam_appid = 10, hidden = 1 WHERE id = ?1", [closed])
            .unwrap();
        db.conn()
            .execute("UPDATE games SET cover = 'c.png', hero = 'h.png' WHERE id = ?1", [open])
            .unwrap();
        let v = overview_data(&db).unwrap();
        let list = v["games"].as_array().unwrap();
        assert_eq!(list.len(), 2);
        let find = |id: i64| list.iter().find(|g| g["id"] == id).unwrap();
        let a = find(closed);
        assert_eq!(a["name"], "Fechado");
        assert_eq!(a["total"], 3);
        assert_eq!(a["unlocked"], 3);
        assert_eq!(a["closedAt"], 300);
        assert_eq!(a["steamAppid"], 10);
        assert_eq!(a["cover"], json!(artwork::steam_art(10).cover));
        assert_eq!(a["hero"], json!(artwork::steam_art(10).hero));
        let b = find(open);
        assert_eq!(b["closedAt"], Value::Null);
        assert_eq!(b["cover"], "c.png");
        assert_eq!(b["hero"], "h.png");
    }

    #[test]
    fn achievements_overview_near_is_ordered_and_filtered() {
        let db = Db::open_in_memory().unwrap();
        // falta 1, poucos minutos
        let one = game_with(&db, "1", "Falta um", 10, 9);
        // falta 2: empatam em conquistas, ganha quem tem mais minutos
        let few = game_with(&db, "2", "Pouco jogado", 10, 8);
        let much = game_with(&db, "3", "Muito jogado", 10, 8);
        game_with(&db, "4", "Menos de sessenta", 10, 5);
        game_with(&db, "5", "Pequeno", 7, 6);
        game_with(&db, "6", "Completo", 8, 8);
        let hidden = game_with(&db, "7", "Escondido", 10, 9);
        let six = game_with(&db, "8", "Sessenta", 10, 6);
        let seven = game_with(&db, "9", "Setenta", 10, 7);
        let extra = game_with(&db, "11", "Sexto da fila", 20, 12);
        db.conn()
            .execute("UPDATE games SET hidden = 1 WHERE id = ?1", [hidden])
            .unwrap();
        db.conn()
            .execute("INSERT INTO steam_playtime VALUES (?1, 500, 1)", [much])
            .unwrap();
        db.conn()
            .execute_batch(
                "UPDATE achievements SET global_pct = 3.0 WHERE api_name = 'Falta um 1';
                 UPDATE achievements SET global_pct = 90.0 WHERE api_name = 'Muito jogado 9';
                 UPDATE achievements SET global_pct = 40.0 WHERE api_name = 'Pouco jogado 10';",
            )
            .unwrap();
        let v = overview_data(&db).unwrap();
        let near = v["near"].as_array().unwrap();
        let ids: Vec<i64> = near.iter().map(|n| n["gameId"].as_i64().unwrap()).collect();
        assert_eq!(ids, vec![one, much, few, seven, six]);
        assert!(!ids.contains(&extra));
        assert_eq!(near[0]["next"][0]["name"], "Falta um 10");
        // a bloqueada com maior porcentagem; sem porcentagem vai para o fim
        assert_eq!(near[1]["next"][0]["name"], "Muito jogado 9");
        assert_eq!(near[2]["next"][0]["name"], "Pouco jogado 10");
    }

    #[test]
    fn emulator_views_keep_rarity_and_secret_flag() {
        let db = Db::open_in_memory().unwrap();
        game_with(&db, "1", "Jogo", 10, 6);
        db.conn()
            .execute_batch(
                "UPDATE achievements SET global_pct = 7.0, hidden = 1;
                 UPDATE unlocks SET origin = 'emu';",
            )
            .unwrap();
        let row = achievements::recent(&db, 1, None).unwrap().remove(0);
        let v = serde_json::to_value(view(&db, row).unwrap()).unwrap();
        assert_eq!(v["globalPct"], 7.0);
        assert_eq!(v["hidden"], true);
        assert_eq!(overview_data(&db).unwrap()["near"][0]["next"][0]["hidden"], true);
    }

    #[test]
    fn achievements_overview_near_brings_up_to_three_locked_in_order() {
        let db = Db::open_in_memory().unwrap();
        game_with(&db, "1", "Jogo", 10, 6);
        db.conn()
            .execute_batch(
                "UPDATE achievements SET global_pct = 1.0 WHERE api_name = 'Jogo 8';
                 UPDATE achievements SET global_pct = 50.0, description = 'Faz', icon = 'i.jpg'
                   WHERE api_name = 'Jogo 9';",
            )
            .unwrap();
        let near = overview_data(&db).unwrap()["near"].clone();
        let next = near[0]["next"].as_array().unwrap();
        let names: Vec<&str> = next.iter().map(|a| a["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["Jogo 9", "Jogo 8", "Jogo 7"]);
        assert_eq!(next[0]["description"], "Faz");
        assert_eq!(next[0]["icon"], "i.jpg");
        assert_eq!(next[0]["globalPct"], 50.0);
        assert!(next[0]["id"].is_i64());
        assert_eq!(next[2]["globalPct"], Value::Null);
    }

    #[test]
    fn achievements_overview_near_says_if_installed_like_the_card() {
        let db = Db::open_in_memory().unwrap();
        let on = game_with(&db, "1", "Instalado", 10, 9);
        let off = game_with(&db, "2", "Desinstalado", 10, 8);
        // só o save do emulador não conta como instalado
        let mut emu = games::NewSource::new("emu", "e2", "Desinstalado");
        emu.game_id = Some(off);
        games::upsert_source(&db, &emu).unwrap();
        db.conn()
            .execute("UPDATE sources SET installed = 0 WHERE game_id = ?1 AND kind = 'steam'", [off])
            .unwrap();
        let near = overview_data(&db).unwrap()["near"].clone();
        for (i, id) in [on, off].into_iter().enumerate() {
            let card = card(&db, &games::get(&db, id).unwrap()).unwrap();
            assert_eq!(near[i]["installed"], json!(card.installed));
            assert_eq!(near[i]["steam"], json!(card.sources.iter().any(|s| s == "steam")));
        }
        assert_eq!(near[0]["installed"], true);
        assert_eq!(near[1]["installed"], false);
        assert_eq!(near[1]["steam"], true);
    }

    #[test]
    fn achievements_overview_near_only_offers_install_for_own_steam_games() {
        let db = Db::open_in_memory().unwrap();
        let family = game_with(&db, "1", "Só família", 10, 9);
        let gog = game_with(&db, "2", "Outra loja", 10, 8);
        db.conn()
            .execute("UPDATE sources SET steam_origin = 'family' WHERE game_id = ?1", [family])
            .unwrap();
        db.conn()
            .execute("UPDATE sources SET kind = 'gog' WHERE game_id = ?1", [gog])
            .unwrap();
        let near = overview_data(&db).unwrap()["near"].clone();
        for (i, id) in [family, gog].into_iter().enumerate() {
            assert_eq!(near[i]["gameId"], id);
            assert_eq!(near[i]["steam"], false);
            assert_eq!(near[i]["installed"], true);
        }
    }

    fn local_ts(day: &str, hour: u32, min: u32) -> i64 {
        use chrono::TimeZone;
        let date: NaiveDate = day.parse().unwrap();
        Local
            .from_local_datetime(&date.and_hms_opt(hour, min, 0).unwrap())
            .earliest()
            .unwrap()
            .timestamp()
    }

    fn session(db: &Db, game: i64, kind: Option<&str>, from: i64, to: i64) {
        db.conn()
            .execute(
                "INSERT INTO sessions(game_id, source_id, started_at, ended_at)
                 VALUES (?1, (SELECT id FROM sources WHERE game_id = ?1 AND kind = ?2), ?3, ?4)",
                rusqlite::params![game, kind, from, to],
            )
            .unwrap();
    }

    fn delta(db: &Db, game: i64, day: &str, minutes: i64) {
        db.conn()
            .execute("INSERT INTO steam_deltas VALUES (?1, ?2, ?3)", rusqlite::params![game, day, minutes])
            .unwrap();
    }

    fn play_of(db: &Db) -> Vec<(String, i64, i64)> {
        overview_data(db).unwrap()["play"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| {
                (
                    p["day"].as_str().unwrap().to_owned(),
                    p["gameId"].as_i64().unwrap(),
                    p["minutes"].as_i64().unwrap(),
                )
            })
            .collect()
    }

    #[test]
    fn achievements_overview_play_sums_by_local_day_without_doubling_steam() {
        let db = Db::open_in_memory().unwrap();
        let id = game_with(&db, "1", "Jogo", 0, 0);
        let mut emu = games::NewSource::new("emu", "e1", "Jogo");
        emu.game_id = Some(id);
        games::upsert_source(&db, &emu).unwrap();
        delta(&db, id, "2026-03-10", 20);
        delta(&db, id, "2026-03-10", 10);
        // a sessão da Steam já está nos deltas
        session(&db, id, Some("steam"), local_ts("2026-03-10", 9, 0), local_ts("2026-03-10", 10, 0));
        session(&db, id, Some("emu"), local_ts("2026-03-10", 11, 0), local_ts("2026-03-10", 11, 15));
        // atravessa a meia-noite
        session(&db, id, None, local_ts("2026-03-10", 23, 50), local_ts("2026-03-11", 0, 8));
        assert_eq!(
            play_of(&db),
            [("2026-03-10".into(), id, 55), ("2026-03-11".into(), id, 8)]
        );
    }

    #[test]
    fn achievements_overview_play_drops_short_huge_hidden_and_non_games() {
        let db = Db::open_in_memory().unwrap();
        let id = game_with(&db, "1", "Jogo", 0, 0);
        let hidden = game_with(&db, "2", "Escondido", 0, 0);
        let tool = game_with(&db, "3", "Wallpaper Engine", 0, 0);
        db.conn()
            .execute("UPDATE games SET hidden = 1 WHERE id = ?1", [hidden])
            .unwrap();
        db.conn()
            .execute("UPDATE games SET steam_appid = 431960 WHERE id = ?1", [tool])
            .unwrap();
        delta(&db, id, "2026-03-01", 4);
        delta(&db, id, "2026-03-02", 5);
        delta(&db, id, "2026-03-03", 1440);
        delta(&db, id, "2026-03-04", 1441);
        delta(&db, id, "2026-03-05", 11424);
        delta(&db, hidden, "2026-03-02", 60);
        delta(&db, tool, "2026-03-02", 60);
        assert_eq!(
            play_of(&db),
            [("2026-03-02".into(), id, 5), ("2026-03-03".into(), id, 1440)]
        );
        let games = overview_data(&db).unwrap()["games"].clone();
        assert_eq!(games.as_array().unwrap().len(), 1);
        assert_eq!(games[0]["id"], id);
        assert_eq!(games[0]["total"], 0);
        assert_eq!(games[0]["unlocked"], 0);
        assert_eq!(games[0]["closedAt"], Value::Null);
    }

    #[test]
    fn listed_views_match_the_single_view() {
        let db = Db::open_in_memory().unwrap();
        game_with(&db, "1", "Um", 3, 2);
        game_with(&db, "2", "Dois", 5, 4);
        let rows = achievements::recent(&db, -1, None).unwrap();
        let single: Vec<Value> = rows.iter().map(|a| json!(view(&db, a.clone()).unwrap())).collect();
        let many: Vec<Value> = views(&db, rows).unwrap().iter().map(|a| json!(a)).collect();
        assert_eq!(many, single);
        assert_eq!(many[0]["gameTotal"], 5);
    }

    #[test]
    fn a_game_gone_in_a_join_is_skipped() {
        let db = Db::open_in_memory().unwrap();
        games::upsert_source(&db, &games::NewSource::new("manual", "a", "A")).unwrap();
        assert_eq!(cover_search_targets(&db, &[99, 1]).unwrap(), [(1, "A".to_string())]);
    }

    #[test]
    fn saves_of_the_orbit_games_inside_the_folder_are_not_from_this_game() {
        let db = Db::open_in_memory().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let orbit = orbit_games::create(&db, tmp.path()).unwrap();
        let inner = Path::new(&orbit.path).join("Dentro").join("42");
        std::fs::create_dir_all(&inner).unwrap();
        std::fs::write(inner.join("achievements.json"), "{}").unwrap();
        assert!(saves_near(&db, tmp.path()).unwrap().is_empty());
        let own = tmp.path().join("saves").join("7");
        std::fs::create_dir_all(&own).unwrap();
        std::fs::write(own.join("achievements.json"), "{}").unwrap();
        assert_eq!(saves_near(&db, tmp.path()).unwrap().len(), 1);
    }

    #[test]
    fn only_the_list_of_the_confirmed_number_is_saved() {
        for declared in [None, Some(0), Some(480), Some(20)] {
            assert!(schema_fits(declared, Some(20)), "{declared:?}");
        }
        assert!(!schema_fits(Some(10), Some(20)));
    }

    #[test]
    fn confirming_another_number_on_an_existing_game_changes_it() {
        let db = Db::open_in_memory().unwrap();
        let (id, _) = merge::attach(&db, games::NewSource::new("manual", "m", "Meu"), "Meu", Some(10)).unwrap();
        let number = |id| games::get(&db, id).unwrap().steam_appid;
        // Número que veio de um save, ou nenhum: o do jogo fica.
        assert_eq!(apply_confirmed(&db, id, false, Some(30)).unwrap(), id);
        apply_confirmed(&db, id, true, None).unwrap();
        assert_eq!(number(id), Some(10));
        assert_eq!(apply_confirmed(&db, id, true, Some(30)).unwrap(), id);
        assert_eq!(number(id), Some(30));
        // Já há um jogo com o confirmado: viram um só.
        let (other, _) = merge::attach(&db, games::NewSource::new("folder", "f", "Outro"), "Outro", Some(40)).unwrap();
        assert_eq!(apply_confirmed(&db, id, true, Some(40)).unwrap(), other);
        let (store, _) = merge::attach(&db, games::NewSource::new("steam", "5", "Loja"), "Loja", Some(5)).unwrap();
        assert!(apply_confirmed(&db, store, true, Some(6)).is_err());
    }

    #[tokio::test]
    async fn the_cover_is_fetched_even_when_the_list_fails() {
        let s = httpmock::MockServer::start_async().await;
        s.mock_async(|w, t| {
            w.path("/IStoreBrowseService/GetItems/v1/");
            t.status(200).body(r#"{"response":{"store_items":[{"appid":42,"success":1,"name":"J","assets":{"asset_url_format":"a/${FILENAME}","header":"h.jpg"}}]}}"#);
        })
        .await;
        let public = SteamPublic::new(&s.base_url(), &s.base_url());
        let db = Db::open_in_memory().unwrap();
        let (id, _) = merge::attach(&db, games::NewSource::new("manual", "m", "Meu"), "Meu", Some(42)).unwrap();
        assert!(then_cover(&db, &public, id, Err(err("chave recusada"))).await.is_err());
        assert!(games::get(&db, id).unwrap().cover.is_some());
    }
}
