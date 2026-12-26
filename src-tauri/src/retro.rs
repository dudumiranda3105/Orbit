//! Sincronização com o RetroAchievements. Cada jogo de lá é um jogo próprio: nunca se junta a outro.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};

use crate::{
    commands::Runtime,
    db::{
        achievements::{self, SchemaAch, UnlockOutcome},
        games::{self, NewSource},
        settings, Db,
    },
    secrets::{self, SecretKey},
    sources::retro::{self as api, Achievement, Game, RetroApi, MEDIA},
    sync::{SyncBar, SyncProgress, BAR},
    watcher::NewUnlock,
    AppError, AppResult,
};

const ACCOUNT_KEY: &str = "retroUser";
const ERROR_KEY: &str = "retroSyncError";
const LAST_KEY: &str = "retroLastSyncAt";
/// Intervalo entre as rodadas completas ao abrir o app.
const OPEN_GAP: i64 = 6 * 60 * 60;
/// Intervalo mínimo quando a pessoa manda sincronizar tudo.
pub const MANUAL_GAP: i64 = 5 * 60;
const POLL: Duration = Duration::from_secs(10 * 60);
/// Só conquista ganha há pouco vira aviso.
const FRESH: i64 = 30 * 60;

/// Uma rodada por vez.
static ROUND: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
/// Trocar de conta e gravar o que veio da API não podem se cruzar.
static ACCOUNT: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Account {
    pub name: String,
    pub ulid: String,
}

/// O que a lista dizia do jogo na última leitura completa dele.
#[derive(Debug, PartialEq, Serialize, Deserialize)]
struct Read {
    awarded: u64,
    max: u64,
    last: String,
}

pub fn account(db: &Db) -> AppResult<Option<Account>> {
    Ok(settings::get::<Option<Account>>(db, ACCOUNT_KEY)?.flatten())
}

fn account_turn() -> std::sync::MutexGuard<'static, ()> {
    ACCOUNT.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn set_account(db: &Db, new: &Account) -> AppResult<()> {
    let _turn = account_turn();
    // Lembrado mesmo depois de desconectar: a mesma conta não precisa ler tudo de novo.
    if settings::get::<String>(db, "retroLastUlid")?.as_ref() != Some(&new.ulid) {
        // O que foi lido era da outra conta.
        db.conn().execute("DELETE FROM settings WHERE key LIKE 'retroRead:%' OR key=?1", [LAST_KEY])?;
    }
    settings::set(db, "retroLastUlid", &new.ulid)?;
    settings::set(db, "retroKeyGen", &(key_generation(db)? + 1))?;
    settings::set(db, ERROR_KEY, &None::<String>)?;
    settings::set(db, ACCOUNT_KEY, new)
}

/// Confere a chave antes de guardar: recusada, a que já havia continua.
pub async fn connect(
    db: &Db,
    api: &RetroApi,
    user: &str,
    keep_key: impl FnOnce() -> AppResult<()>,
) -> AppResult<Account> {
    let profile = api.profile(user).await?;
    keep_key()?;
    let account = Account { name: profile.name, ulid: profile.ulid };
    set_account(db, &account)?;
    Ok(account)
}

/// Jogos e conquistas ficam.
pub fn forget_account(db: &Db) -> AppResult<()> {
    let _turn = account_turn();
    db.conn()
        .execute("DELETE FROM settings WHERE key IN (?1,?2,?3)", [ACCOUNT_KEY, ERROR_KEY, LAST_KEY])?;
    Ok(())
}

fn is_current(db: &Db, ulid: &str) -> AppResult<bool> {
    Ok(account(db)?.is_some_and(|a| a.ulid == ulid))
}

/// Grava só se a conta ainda é a mesma; `None` manda a rodada parar.
fn while_current<T>(db: &Db, ulid: &str, write: impl FnOnce() -> AppResult<T>) -> AppResult<Option<T>> {
    let _turn = account_turn();
    if !is_current(db, ulid)? {
        return Ok(None);
    }
    write().map(Some)
}

/// "~Hack~ Nome" vira "Nome (Hack)".
fn display_name(title: &str) -> String {
    let mut name = title.trim();
    let mut tags = vec![];
    while let Some((tag, rest)) = name.strip_prefix('~').and_then(|r| r.split_once('~')) {
        tags.push(tag.trim());
        name = rest.trim_start();
    }
    if name.is_empty() {
        return title.trim().into();
    }
    tags.iter().fold(name.to_string(), |name, tag| format!("{name} ({tag})"))
}

fn game_of(db: &Db, ra: u64) -> AppResult<Option<i64>> {
    Ok(db
        .conn()
        .query_row(
            "SELECT game_id FROM sources WHERE kind='retro' AND store_id=?1",
            [ra.to_string()],
            |r| r.get(0),
        )
        .optional()?)
}

/// "Jogo 123" dá lugar ao título quando ele chega; nome que a pessoa mudou fica.
fn rename_placeholder(db: &Db, game: i64, ra: u64, title: &str) -> AppResult<bool> {
    if title.is_empty() {
        return Ok(false);
    }
    let name = display_name(title);
    let renamed = db.conn().execute(
        "UPDATE games SET name=?1, norm_name=?2 WHERE id=?3 AND name=?4",
        params![name, games::norm_name(&name), game, format!("Jogo {ra}")],
    )?;
    Ok(renamed > 0)
}

/// Grava o jogo e a lista dele. O que está em `skip` fica para quem vai avisar.
fn store_game(db: &Db, ra: u64, title: &str, data: &Game, skip: &HashSet<String>) -> AppResult<i64> {
    if game_of(db, ra)?.is_none() {
        let title = if title.is_empty() { format!("Jogo {ra}") } else { display_name(title) };
        let mut source = NewSource::new("retro", &ra.to_string(), &title);
        source.installed = false;
        games::upsert_source(db, &source)?;
    }
    let game = game_of(db, ra)?.ok_or_else(|| AppError::NotFound(format!("jogo {ra}")))?;
    rename_placeholder(db, game, ra, title)?;
    let console = Some(&data.console).filter(|c| !c.is_empty());
    // A capa só entra quando não há nenhuma: a escolhida à mão fica.
    db.conn().execute(
        "UPDATE games SET platform=coalesce(?1,platform), icon=coalesce(?2,icon), cover=coalesce(cover,?3)
         WHERE id=?4",
        params![console, data.icon, data.box_art, game],
    )?;
    if data.achievements.is_empty() {
        return Ok(game);
    }
    achievements::upsert_schema(db, game, &data.achievements.iter().map(schema).collect::<Vec<_>>())?;
    let players = data.players.filter(|&p| p > 0);
    {
        let conn = db.conn();
        for a in &data.achievements {
            if let (Some(won), Some(players)) = (a.num_awarded, players) {
                let pct = (won as f64 * 100.0 / players as f64).clamp(0.0, 100.0);
                conn.execute(
                    "UPDATE achievements SET global_pct=?1 WHERE game_id=?2 AND api_name=?3",
                    params![pct, game, a.id],
                )?;
            }
        }
        // Saiu da lista e não foi ganha: sai. A ganha fica.
        let listed = json!(data.achievements.iter().map(|a| &a.id).collect::<Vec<_>>()).to_string();
        conn.execute(
            "DELETE FROM achievements WHERE game_id=?1
             AND api_name NOT IN (SELECT value FROM json_each(?2))
             AND NOT EXISTS(SELECT 1 FROM unlocks WHERE achievement_id=achievements.id)",
            params![game, listed],
        )?;
    }
    for a in data.achievements.iter().filter(|a| !skip.contains(&a.id)) {
        let Some(at) = a.earned else { continue };
        if achievements::record_unlock(db, game, &a.id, at, "retro")? == UnlockOutcome::New {
            db.conn().execute(
                "UPDATE unlocks SET notified=1 WHERE achievement_id=
                   (SELECT id FROM achievements WHERE game_id=?1 AND api_name=?2)",
                params![game, a.id],
            )?;
        }
    }
    Ok(game)
}

fn schema(a: &Achievement) -> SchemaAch {
    let badge = |suffix: &str| a.badge.as_ref().map(|b| format!("{MEDIA}/Badge/{b}{suffix}.png"));
    SchemaAch {
        api_name: a.id.clone(),
        name: a.title.clone(),
        description: a.description.clone(),
        icon: badge(""),
        icon_gray: badge("_lock"),
    }
}

/// "Última vez jogado" do jogo retrô. Nunca volta atrás. Devolve se mudou.
fn set_last_played(db: &Db, game: i64, at: i64) -> AppResult<bool> {
    let key = format!("retroLastPlayed:{game}");
    if at <= settings::get::<i64>(db, &key)?.unwrap_or(0) {
        return Ok(false);
    }
    settings::set(db, &key, &at)?;
    Ok(true)
}

/// Como a rodada terminou.
#[derive(Debug)]
pub enum Round {
    /// Leu até o fim; o erro é de um jogo só.
    Done(Option<AppError>),
    /// A conta saiu no meio.
    Stopped,
}

/// Rodada completa: a lista de progresso e o detalhe só do que mudou.
pub async fn sync_library(
    db: &Db,
    api: &RetroApi,
    progress: impl Fn(u32, u32),
    changed: &mut bool,
) -> AppResult<Round> {
    let Some(account) = account(db)? else {
        return Ok(Round::Stopped);
    };
    let user = account.ulid.as_str();
    let mut list = api.progress(user).await?;
    list.retain(|g| g.max > 0);
    let total = list.len() as u32;
    // Erro de um jogo só não impede os outros; o primeiro é devolvido no fim.
    let mut failed = None;
    let mut timeouts = 0;
    for (done, entry) in list.iter().enumerate() {
        progress(done as u32, total);
        let now = Read { awarded: entry.awarded, max: entry.max, last: entry.last_awarded.clone() };
        let last_played = api::timestamp(&entry.last_awarded);
        if let Some(game) = game_of(db, entry.game_id)? {
            if settings::get::<Read>(db, &format!("retroRead:{game}"))?.as_ref() == Some(&now) {
                let Some(moved) = while_current(db, user, || {
                    let renamed = rename_placeholder(db, game, entry.game_id, &entry.title)?;
                    Ok(set_last_played(db, game, last_played)? || renamed)
                })?
                else {
                    return Ok(Round::Stopped);
                };
                *changed |= moved;
                timeouts = 0;
                continue;
            }
        }
        if !is_current(db, user)? {
            return Ok(Round::Stopped);
        }
        let mut data = match api.game(user, entry.game_id).await {
            Ok(data) => {
                timeouts = 0;
                data
            }
            Err(e) if api::is_fatal(&e) => return Err(e),
            Err(e) => {
                timeouts = if api::is_timeout(&e) { timeouts + 1 } else { 0 };
                // Três seguidos: não é o jogo, é a conexão.
                if timeouts == 3 {
                    return Err(AppError::Api(api::OFFLINE.into()));
                }
                log_error!("RetroAchievements: jogo {}: {e}", entry.game_id);
                failed.get_or_insert(e);
                continue;
            }
        };
        if data.console.is_empty() {
            data.console.clone_from(&entry.console);
        }
        data.icon = data.icon.or_else(|| entry.icon.clone());
        let stored = while_current(db, user, || {
            let title = if entry.title.is_empty() { &data.title } else { &entry.title };
            let game = store_game(db, entry.game_id, title, &data, &HashSet::new())?;
            set_last_played(db, game, last_played)?;
            settings::set(db, &format!("retroRead:{game}"), &now)
        })?;
        if stored.is_none() {
            return Ok(Round::Stopped);
        }
        *changed = true;
    }
    progress(total, total);
    Ok(Round::Done(failed))
}

/// Um pedido das conquistas recentes. Devolve os avisos a mostrar e se algo mudou.
pub async fn poll(db: &Db, api: &RetroApi, local_now: i64) -> AppResult<(Vec<NewUnlock>, bool)> {
    let (mut events, mut changed) = (vec![], false);
    let Some(account) = account(db)? else {
        return Ok((events, changed));
    };
    let user = account.ulid.as_str();
    let (items, server_now) = api.recent(user, (FRESH / 60) as u32).await?;
    // A hora do servidor, para um relógio adiantado não engolir o aviso.
    let now = server_now.unwrap_or(local_now);
    // Softcore e hardcore chegam como duas linhas: vale uma, com a data mais antiga.
    let mut by_game: HashMap<u64, BTreeMap<&str, (&Achievement, i64)>> = HashMap::new();
    for item in &items {
        let a = &item.achievement;
        let at = a.earned.unwrap_or(0);
        let entry = by_game.entry(item.game_id).or_default().entry(&a.id).or_insert((a, at));
        entry.1 = earliest(entry.1, at);
    }
    for (ra, list) in by_game {
        let mut known = game_of(db, ra)?;
        let mut complete = known.is_some();
        if let Some(game) = known {
            for id in list.keys() {
                complete &= crate::merge::has_achievement(db, game, id)?;
            }
        }
        // Jogo novo ou conquista desconhecida: o detalhe vem antes.
        let mut detail: HashMap<String, i64> = HashMap::new();
        if !complete {
            match api.game(user, ra).await {
                Ok(data) => {
                    let skip = list.keys().map(|id| id.to_string()).collect();
                    known = while_current(db, user, || store_game(db, ra, &data.title, &data, &skip))?;
                    changed |= known.is_some();
                    detail.extend(data.achievements.iter().filter_map(|a| Some((a.id.clone(), a.earned?))));
                }
                // Os avisos já juntados não se perdem; o resto fica para a próxima vez.
                Err(e) => log_error!("RetroAchievements: jogo {ra}: {e}"),
            }
        }
        let Some(game) = known else { continue };
        let written = while_current(db, user, || {
            for (id, (a, at)) in &list {
                if !crate::merge::has_achievement(db, game, id)? {
                    achievements::upsert_schema(db, game, &[schema(a)])?;
                }
                changed |= set_last_played(db, game, *at)?;
                // O detalhe pode saber que foi ganha bem antes.
                let at = earliest(*at, detail.get(*id).copied().unwrap_or(0));
                if achievements::record_unlock(db, game, id, at, "retro")? != UnlockOutcome::New {
                    continue;
                }
                changed = true;
                let row: i64 = db.conn().query_row(
                    "SELECT id FROM achievements WHERE game_id=?1 AND api_name=?2",
                    params![game, id],
                    |r| r.get(0),
                )?;
                if at >= now - FRESH {
                    events.push(NewUnlock { achievement_id: row, game_id: game });
                } else {
                    achievements::mark_notified(db, row)?;
                }
            }
            Ok(())
        })?;
        if written.is_none() {
            break;
        }
    }
    Ok((events, changed))
}

/// A menor das duas datas, ignorando 0 (desconhecida).
fn earliest(a: i64, b: i64) -> i64 {
    match (a, b) {
        (0, other) | (other, 0) => other,
        _ => a.min(b),
    }
}

/// Entrada de `account_status`.
pub fn status(db: &Db, has_key: bool) -> AppResult<Value> {
    let count: i64 =
        db.conn()
            .query_row("SELECT count(*) FROM sources WHERE kind='retro'", [], |r| r.get(0))?;
    let user = account(db)?.map(|a| a.name);
    let error = settings::get::<Option<String>>(db, ERROR_KEY)?.flatten();
    let (state, detail) = match (&user, error) {
        (Some(_), Some(error)) if has_key => ("error", error),
        (Some(name), _) if has_key => {
            let games = if count == 1 { "jogo" } else { "jogos" };
            ("connected", format!("Conectado como {name}, {count} {games}"))
        }
        _ => ("missing_key", "Informe o usuário e a chave da API".into()),
    };
    Ok(json!({"kind":"retro","state":state,"detail":detail,"count":count,"user":user}))
}

fn stored_error(db: &Db) -> AppResult<Option<String>> {
    Ok(settings::get::<Option<String>>(db, ERROR_KEY)?.flatten())
}

/// Erro da consulta dos recentes fica para `account_status`. A que dá certo só apaga erro de
/// conta, rede ou limite, e só com a leitura completa em dia. Devolve se o erro gravado mudou.
fn record_poll<T>(db: &Db, ulid: &str, generation: u64, result: &AppResult<T>) -> AppResult<bool> {
    let before = stored_error(db)?;
    while_current(db, ulid, || {
        // Resposta à chave que já foi trocada não diz nada sobre a nova.
        if key_generation(db)? != generation {
            return Ok(());
        }
        let passing = |m: &str| [api::WRONG_ACCOUNT, api::OFFLINE, api::RATE_LIMITED].contains(&m);
        match result {
            Err(e) => settings::set(db, ERROR_KEY, &Some(e.to_string())),
            Ok(_) if settings::get::<i64>(db, LAST_KEY)?.is_some()
                && settings::get::<Option<String>>(db, ERROR_KEY)?.flatten().as_deref().is_some_and(passing) => {
                settings::set(db, ERROR_KEY, &None::<String>)
            }
            Ok(_) => Ok(()),
        }
    })?;
    Ok(stored_error(db)? != before)
}

/// Cliente com a chave guardada; `None` sem conta ligada.
fn connected(db: &Db) -> AppResult<Option<RetroApi>> {
    if account(db)?.is_none() {
        return Ok(None);
    }
    Ok(secrets::get(SecretKey::RetroKey)?.map(RetroApi::new))
}

/// A última rodada não terminou, ou terminou há pelo menos `gap` segundos.
fn round_due(db: &Db, now: i64, gap: i64) -> AppResult<bool> {
    Ok(settings::get::<i64>(db, LAST_KEY)?.is_none_or(|last| now - last >= gap))
}

/// Muda a cada chave aceita.
fn key_generation(db: &Db) -> AppResult<u64> {
    Ok(settings::get(db, "retroKeyGen")?.unwrap_or(0))
}

/// A rodada completa, se a última não está em dia. `silent` não mexe na barra da tela.
#[allow(clippy::too_many_arguments)]
async fn full_round(
    db: &Db,
    api: &RetroApi,
    generation: u64,
    bar: &SyncBar,
    asked: &AtomicBool,
    gap: i64,
    silent: bool,
    emit: &impl Fn(SyncProgress),
    changed: &mut bool,
) -> AppResult<()> {
    let Some(account) = account(db)? else {
        return Ok(());
    };
    let now = chrono::Utc::now().timestamp();
    if !round_due(db, now, gap)? {
        return Ok(());
    }
    // Só volta quando a rodada terminar: interrompida, ela é refeita de onde parou.
    while_current(db, &account.ulid, || {
        db.conn().execute("DELETE FROM settings WHERE key=?1", [LAST_KEY])?;
        Ok(())
    })?;
    let send = |p: Option<SyncProgress>| {
        if let Some(p) = p {
            emit(p);
        }
    };
    // A rodada silenciosa passa a mostrar a barra quando alguém pede.
    let shown = AtomicBool::new(false);
    let show = || {
        if !shown.load(Ordering::SeqCst) && (!silent || asked.load(Ordering::SeqCst)) {
            bar.start();
            shown.store(true, Ordering::SeqCst);
        }
        shown.load(Ordering::SeqCst)
    };
    let step = |done, total| {
        if show() {
            send(bar.step(SyncProgress { phase: "retro", done, total, error: None }));
        }
    };
    step(0, 0);
    let result = sync_library(db, api, step, changed).await;
    let (done, error) = match &result {
        Ok(Round::Done(e)) => (true, e.as_ref().map(ToString::to_string)),
        Ok(Round::Stopped) => (false, None),
        Err(e) => (false, Some(e.to_string())),
    };
    let stopped = matches!(result, Ok(Round::Stopped));
    let recorded = while_current(db, &account.ulid, || {
        if done {
            settings::set(db, LAST_KEY, &now)?;
        }
        // O erro da chave antiga não passa por cima da nova.
        if !stopped && key_generation(db)? == generation {
            settings::set(db, ERROR_KEY, &error)?;
        }
        Ok(())
    });
    let current = is_current(db, &account.ulid).unwrap_or(false)
        && key_generation(db).is_ok_and(|g| g == generation);
    // Um pedido que chegou depois do último passo também recebe o fim.
    // O `idle` sai sempre que a barra apareceu, até com a conta trocada ou desligada no meio. O
    // erro de uma conta ou chave que já saiu não interessa mais.
    if show() {
        send(bar.finish(error.filter(|_| current)));
    }
    // Quem pediu foi atendido; se a conta ou a chave mudaram, o pedido é para a próxima rodada.
    if current {
        asked.store(false, Ordering::SeqCst);
    }
    recorded?;
    match result {
        Ok(Round::Done(Some(e))) | Err(e) => Err(e),
        Ok(_) => Ok(()),
    }
}

/// Espera a vez e roda, com a conta e a chave lidas já dentro dela.
#[allow(clippy::too_many_arguments)]
async fn turn(
    db: &Db,
    connect: impl Fn() -> AppResult<Option<RetroApi>>,
    lock: &tokio::sync::Mutex<()>,
    bar: &SyncBar,
    asked: &AtomicBool,
    gap: i64,
    silent: bool,
    emit: &impl Fn(SyncProgress),
    changed: &mut bool,
) -> AppResult<()> {
    if !silent {
        asked.store(true, Ordering::SeqCst);
    }
    let _turn = lock.lock().await;
    // A rodada que estava em curso já atendeu este pedido.
    if !silent && !asked.swap(false, Ordering::SeqCst) {
        return Ok(());
    }
    // Lido antes da chave: se ela mudar no meio, o erro da antiga não é gravado.
    let generation = key_generation(db)?;
    let Some(api) = connect()? else {
        return Ok(());
    };
    let before = stored_error(db)?;
    let result = full_round(db, &api, generation, bar, asked, gap, silent, emit, changed).await;
    // Sem barra, a tela só fica sabendo do erro novo (ou do fim dele) se mandar reler.
    *changed |= silent && stored_error(db)? != before;
    result
}

async fn round(app: &AppHandle, gap: i64, silent: bool) {
    /// Alguém pediu para sincronizar e ainda não foi atendido.
    static ASKED: AtomicBool = AtomicBool::new(false);
    let db = app.state::<Runtime>().db.clone();
    let emit = |p: SyncProgress| {
        let _ = app.emit("sync-progress", p);
    };
    let mut changed = false;
    let connect = || connected(&db);
    let result = turn(&db, connect, &ROUND, &BAR, &ASKED, gap, silent, &emit, &mut changed).await;
    if let Err(e) = result {
        log_error!("RetroAchievements: {e}");
    }
    if changed {
        let _ = app.emit("library-changed", ());
    }
}

/// Rodada completa com a tela avisada. Erro só é registrado: nada mais depende dela.
pub async fn sync(app: AppHandle, gap: i64) {
    round(&app, gap, false).await
}

/// Consulta silenciosa: não mexe na barra da tela.
async fn watch(app: &AppHandle) -> AppResult<()> {
    let db = app.state::<Runtime>().db.clone();
    let _turn = ROUND.lock().await;
    // Lida antes da chave: se ela mudar no meio, a resposta da antiga não é gravada.
    let generation = key_generation(&db)?;
    let (Some(api), Some(account)) = (connected(&db)?, account(&db)?) else {
        return Ok(());
    };
    let result = poll(&db, &api, chrono::Utc::now().timestamp()).await;
    if record_poll(&db, &account.ulid, generation, &result)? {
        // Faz a tela reler a conta, sem barra.
        let _ = app.emit("library-changed", ());
    }
    let (events, changed) = result?;
    if !events.is_empty() {
        crate::announce(app.clone(), events);
    } else if changed {
        let _ = app.emit("library-changed", ());
    }
    Ok(())
}

/// Segundo plano: a rodada ao abrir e, com o app aberto, os recentes.
pub async fn run(app: AppHandle) {
    sync(app.clone(), OPEN_GAP).await;
    loop {
        tokio::time::sleep(POLL).await;
        if let Err(e) = watch(&app).await {
            log_error!("RetroAchievements: {e}");
        }
        // Leitura que ficou pela metade é retomada sem barra; o erro continua em `account_status`.
        round(&app, OPEN_GAP, true).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::achievements::AchRow;
    use httpmock::{Mock, MockServer};

    fn connected_db() -> Db {
        let db = Db::open_in_memory().unwrap();
        set_account(&db, &Account { name: "Ana".into(), ulid: "U1".into() }).unwrap();
        db
    }

    fn api(s: &MockServer) -> RetroApi {
        RetroApi::for_test(&s.base_url(), "k")
    }

    fn entry(id: u64, title: &str, awarded: u64, max: u64) -> Value {
        json!({"GameID":id,"Title":title,"ConsoleName":"Mega Drive / Genesis","ImageIcon":"/Images/i.png",
            "MaxPossible":max,"NumAwarded":awarded,"MostRecentAwardedDate":"2026-01-02T03:04:05+00:00"})
    }

    async fn progress_mock<'a>(s: &'a MockServer, entries: &[Value]) -> Mock<'a> {
        let body = json!({"Count":entries.len(),"Total":entries.len(),"Results":entries}).to_string();
        s.mock_async(|w, t| {
            w.path("/API_GetUserCompletionProgress.php").query_param("u", "U1");
            t.status(200).body(body);
        })
        .await
    }

    fn ach(id: u64, earned: Option<&str>) -> Value {
        let mut a = json!({"ID":id,"Title":format!("C{id}"),"Description":"d","BadgeName":"9","NumAwarded":"25"});
        if let Some(date) = earned {
            a["DateEarned"] = json!(date);
        }
        a
    }

    async fn game_mock<'a>(s: &'a MockServer, id: u64, list: &[Value]) -> Mock<'a> {
        let achievements: serde_json::Map<String, Value> =
            list.iter().map(|a| (a["ID"].to_string(), a.clone())).collect();
        let body = json!({"ID":id,"Title":"Sonic","ConsoleName":"Mega Drive / Genesis","ImageBoxArt":"/Images/box.png",
            "NumDistinctPlayers":100,"Achievements":achievements})
        .to_string();
        let id = id.to_string();
        s.mock_async(|w, t| {
            w.path("/API_GetGameInfoAndUserProgress.php").query_param("g", id);
            t.status(200).body(body);
        })
        .await
    }

    async fn round(db: &Db, s: &MockServer) -> AppResult<bool> {
        let mut changed = false;
        match sync_library(db, &api(s), |_, _| {}, &mut changed).await? {
            Round::Done(Some(e)) => Err(e),
            _ => Ok(changed),
        }
    }

    fn all(db: &Db) -> Vec<games::GameRow> {
        games::list(db, &games::GameFilter { include_hidden: true, ..Default::default() }).unwrap()
    }

    fn list_of(db: &Db, ra: u64) -> Vec<AchRow> {
        achievements::for_game(db, game_of(db, ra).unwrap().unwrap()).unwrap()
    }

    #[test]
    fn tags_move_to_the_end_of_the_name() {
        assert_eq!(display_name("~Hack~ Super Mario"), "Super Mario (Hack)");
        assert_eq!(display_name("Sonic"), "Sonic");
        assert_eq!(display_name("~Hack~"), "~Hack~");
    }

    #[tokio::test]
    async fn first_round_creates_its_own_games_already_notified() {
        let db = connected_db();
        games::upsert_source(&db, &NewSource::new("steam", "71113", "Sonic")).unwrap();
        let s = MockServer::start_async().await;
        progress_mock(&s, &[entry(1, "Sonic", 1, 2), entry(2, "Vazio", 0, 0)]).await;
        game_mock(&s, 1, &[ach(10, Some("2026-01-02 03:04:05")), ach(11, None)]).await;
        assert!(round(&db, &s).await.unwrap());
        assert_eq!(all(&db).len(), 2);
        let id = game_of(&db, 1).unwrap().unwrap();
        let game = games::get(&db, id).unwrap();
        assert_eq!((game.name.as_str(), game.steam_appid), ("Sonic", None));
        assert_eq!(game.cover.as_deref(), Some("https://media.retroachievements.org/Images/box.png"));
        assert_eq!(game.icon.as_deref(), Some("https://media.retroachievements.org/Images/i.png"));
        let source = &games::sources_of(&db, id).unwrap()[0];
        assert_eq!((source.kind.as_str(), source.store_id.as_str(), source.installed), ("retro", "1", false));
        let platform: String =
            db.conn().query_row("SELECT platform FROM games WHERE id=?", [id], |r| r.get(0)).unwrap();
        assert_eq!(platform, "Mega Drive / Genesis");
        let rows = list_of(&db, 1);
        let won = rows.iter().find(|a| a.api_name == "10").unwrap();
        assert_eq!((won.unlocked_at, won.origin.as_deref(), won.notified), (Some(1_767_323_045), Some("retro"), true));
        assert_eq!(won.global_pct, Some(25.0));
        assert_eq!(won.icon.as_deref(), Some("https://media.retroachievements.org/Badge/9.png"));
        assert_eq!(won.icon_gray.as_deref(), Some("https://media.retroachievements.org/Badge/9_lock.png"));
        assert_eq!(settings::get::<i64>(&db, &format!("retroLastPlayed:{id}")).unwrap(), Some(1_767_323_045));
    }

    #[tokio::test]
    async fn only_changed_games_are_read_again_and_the_chosen_cover_stays() {
        let db = connected_db();
        let s = MockServer::start_async().await;
        let list = progress_mock(&s, &[entry(1, "Sonic", 1, 3)]).await;
        let game = game_mock(&s, 1, &[ach(10, Some("2026-01-02 03:04:05")), ach(11, None), ach(12, None)]).await;
        round(&db, &s).await.unwrap();
        assert!(!round(&db, &s).await.unwrap());
        assert_eq!(game.calls_async().await, 1);
        db.conn().execute("UPDATE games SET cover='minha.png', name='Meu', norm_name='meu'", []).unwrap();
        list.delete_async().await;
        game.delete_async().await;
        progress_mock(&s, &[entry(1, "Sonic", 1, 2)]).await;
        // A ganha saiu da lista junto com uma que faltava ganhar.
        game_mock(&s, 1, &[ach(11, None)]).await;
        assert!(round(&db, &s).await.unwrap());
        let names: Vec<_> = list_of(&db, 1).into_iter().map(|a| a.api_name).collect();
        assert_eq!(names, ["10", "11"]);
        let row = &all(&db)[0];
        assert_eq!((row.cover.as_deref(), row.name.as_str()), (Some("minha.png"), "Meu"));
    }

    #[tokio::test]
    async fn a_stopped_round_resumes_where_it_was() {
        let db = connected_db();
        let s = MockServer::start_async().await;
        progress_mock(&s, &[entry(1, "A", 1, 1), entry(2, "B", 1, 1)]).await;
        let first = game_mock(&s, 1, &[ach(10, None)]).await;
        let limited = s
            .mock_async(|w, t| {
                w.path("/API_GetGameInfoAndUserProgress.php").query_param("g", "2");
                t.status(429);
            })
            .await;
        assert_eq!(round(&db, &s).await.unwrap_err().to_string(), api::RATE_LIMITED);
        assert_eq!(all(&db).len(), 1);
        limited.delete_async().await;
        let second = game_mock(&s, 2, &[ach(20, None)]).await;
        round(&db, &s).await.unwrap();
        assert_eq!((first.calls_async().await, second.calls_async().await), (1, 1));
        assert_eq!(all(&db).len(), 2);
    }

    #[tokio::test]
    async fn one_broken_game_does_not_stop_the_others() {
        let db = connected_db();
        let s = MockServer::start_async().await;
        progress_mock(&s, &[entry(1, "A", 1, 1), entry(2, "B", 1, 1)]).await;
        s.mock_async(|w, t| {
            w.path("/API_GetGameInfoAndUserProgress.php").query_param("g", "1");
            t.status(500);
        })
        .await;
        game_mock(&s, 2, &[ach(20, None)]).await;
        assert!(round(&db, &s).await.is_err());
        assert!(game_of(&db, 1).unwrap().is_none() && game_of(&db, 2).unwrap().is_some());
    }

    #[tokio::test]
    async fn a_disconnected_or_switched_account_writes_nothing_more() {
        for other in [None, Some("U2")] {
            let db = connected_db();
            let s = MockServer::start_async().await;
            progress_mock(&s, &[entry(1, "A", 1, 1)]).await;
            s.mock_async(|w, t| {
                w.path("/API_GetGameInfoAndUserProgress.php");
                t.status(200).delay(Duration::from_millis(600)).body(r#"{"ID":1,"Achievements":[]}"#);
            })
            .await;
            let change = async {
                tokio::time::sleep(Duration::from_millis(250)).await;
                match other {
                    None => forget_account(&db).unwrap(),
                    Some(ulid) => set_account(&db, &Account { name: "Bia".into(), ulid: ulid.into() }).unwrap(),
                }
            };
            let (result, ()) = tokio::join!(round(&db, &s), change);
            assert!(!result.unwrap());
            assert!(all(&db).is_empty());
        }
    }

    fn recent(game: u64, id: u64, at: i64) -> Value {
        let date = chrono::DateTime::from_timestamp(at, 0).unwrap().format("%Y-%m-%d %H:%M:%S").to_string();
        json!({"Date":date,"AchievementID":id,"GameID":game,"Title":format!("C{id}"),"Description":"d","BadgeName":"9"})
    }

    async fn recent_mock<'a>(s: &'a MockServer, items: &[Value], server_now: i64) -> Mock<'a> {
        let body = json!(items).to_string();
        let date = chrono::DateTime::from_timestamp(server_now, 0).unwrap().to_rfc2822();
        s.mock_async(|w, t| {
            w.path("/API_GetUserRecentAchievements.php").query_param("m", "30");
            t.status(200).header("Date", date).body(body);
        })
        .await
    }

    #[tokio::test]
    async fn a_recent_unlock_is_announced_once() {
        let db = connected_db();
        let now = 1_800_000_000;
        let s = MockServer::start_async().await;
        recent_mock(&s, &[recent(1, 10, now - 60), recent(1, 11, now - 3600)], now).await;
        // O detalhe já traz as três como ganhas: só a de agora vira aviso.
        let game = game_mock(
            &s,
            1,
            &[ach(10, Some("2027-01-15 07:59:00")), ach(11, Some("2027-01-15 07:00:00")), ach(12, Some("2026-01-01 00:00:00"))],
        )
        .await;
        let (events, changed) = poll(&db, &api(&s), now).await.unwrap();
        assert!(changed);
        let rows = list_of(&db, 1);
        let by = |id: &str| rows.iter().find(|a| a.api_name == id).unwrap();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].achievement_id, by("10").id);
        assert!(!by("10").notified && by("11").notified && by("12").notified);
        let (events, changed) = poll(&db, &api(&s), now).await.unwrap();
        assert!(events.is_empty() && !changed);
        assert_eq!(game.calls_async().await, 1);
    }

    #[tokio::test]
    async fn a_full_round_does_not_announce() {
        let db = connected_db();
        let s = MockServer::start_async().await;
        progress_mock(&s, &[entry(1, "Sonic", 1, 1)]).await;
        game_mock(&s, 1, &[ach(10, Some("2026-01-02 03:04:05"))]).await;
        round(&db, &s).await.unwrap();
        recent_mock(&s, &[recent(1, 10, 1_767_323_045)], 1_767_323_100).await;
        assert!(poll(&db, &api(&s), 1_767_323_100).await.unwrap().0.is_empty());
    }

    #[tokio::test]
    async fn a_new_key_replaces_the_old_one_only_after_it_is_accepted() {
        let db = connected_db();
        let s = MockServer::start_async().await;
        let refused = s
            .mock_async(|w, t| {
                w.path("/API_GetUserProfile.php");
                t.status(401).body("k");
            })
            .await;
        let mut kept = false;
        let result = connect(&db, &api(&s), "Ana", || {
            kept = true;
            Ok(())
        })
        .await;
        assert_eq!(result.unwrap_err().to_string(), api::WRONG_ACCOUNT);
        assert!(!kept && account(&db).unwrap().is_some());
        refused.delete_async().await;
        s.mock_async(|w, t| {
            w.path("/API_GetUserProfile.php");
            t.status(200).body(r#"{"User":"Ana","ULID":"U1"}"#);
        })
        .await;
        settings::set(&db, LAST_KEY, &5i64).unwrap();
        connect(&db, &api(&s), "Ana", || {
            kept = true;
            Ok(())
        })
        .await
        .unwrap();
        assert!(kept);
        assert_eq!(settings::get::<i64>(&db, LAST_KEY).unwrap(), Some(5));
    }

    #[tokio::test]
    async fn a_refused_key_stays_in_the_status_until_a_round_works() {
        let db = connected_db();
        let s = MockServer::start_async().await;
        let refused = s
            .mock_async(|w, t| {
                w.path_includes("/API_");
                t.status(401);
            })
            .await;
        record_poll(&db, "U1", key_generation(&db).unwrap(), &poll(&db, &api(&s), 0).await).unwrap();
        let v = status(&db, true).unwrap();
        assert_eq!((&v["state"], &v["detail"]), (&json!("error"), &json!(api::WRONG_ACCOUNT)));
        refused.delete_async().await;
        progress_mock(&s, &[]).await;
        full(&db, &api(&s), OPEN_GAP, false).await.0.unwrap();
        assert_eq!(status(&db, true).unwrap()["state"], "connected");
    }

    async fn full(db: &Db, api: &RetroApi, gap: i64, silent: bool) -> (AppResult<()>, Vec<SyncProgress>) {
        let events = std::sync::Mutex::new(vec![]);
        let generation = key_generation(db).unwrap();
        let bar = SyncBar::new();
        let emit = |p| events.lock().unwrap().push(p);
        let asked = AtomicBool::new(false);
        let result = full_round(db, api, generation, &bar, &asked, gap, silent, &emit, &mut false).await;
        (result, events.into_inner().unwrap())
    }

    fn error_of(db: &Db) -> Option<String> {
        settings::get::<Option<String>>(db, ERROR_KEY).unwrap().flatten()
    }

    #[tokio::test]
    async fn an_interrupted_round_is_run_again_quietly_and_reads_only_what_is_left() {
        for offline in [true, false] {
            let db = connected_db();
            let s = MockServer::start_async().await;
            progress_mock(&s, &[entry(1, "A", 1, 1), entry(2, "B", 1, 1)]).await;
            let first = game_mock(&s, 1, &[ach(10, None)]).await;
            s.mock_async(|w, t| {
                w.path("/API_GetGameInfoAndUserProgress.php").query_param("g", "2");
                if offline {
                    // Um endereço que ninguém atende, como a internet caindo no meio.
                    t.status(302).header("Location", "http://127.0.0.1:1/");
                } else {
                    t.status(429);
                }
            })
            .await;
            let message = if offline { api::OFFLINE } else { api::RATE_LIMITED };
            let client = api(&s);
            assert!(full(&db, &client, OPEN_GAP, false).await.0.is_err());
            assert_eq!(settings::get::<i64>(&db, LAST_KEY).unwrap(), None);
            let shown = error_of(&db);
            assert_eq!(shown.as_deref(), Some(message));
            // Os recentes dão certo, mas falta ler: o erro fica.
            recent_mock(&s, &[], 0).await;
            record_poll(&db, "U1", key_generation(&db).unwrap(), &poll(&db, &api(&s), 0).await).unwrap();
            assert_eq!(error_of(&db), shown);
            let again = MockServer::start_async().await;
            progress_mock(&again, &[entry(1, "A", 1, 1), entry(2, "B", 1, 1)]).await;
            let second = game_mock(&again, 2, &[ach(20, None)]).await;
            let reread = game_mock(&again, 1, &[ach(10, None)]).await;
            let (result, events) = full(&db, &api(&again), OPEN_GAP, true).await;
            result.unwrap();
            assert!(events.is_empty());
            assert_eq!((first.calls_async().await, second.calls_async().await, reread.calls_async().await), (1, 1, 0));
            assert!(error_of(&db).is_none());
            assert!(settings::get::<i64>(&db, LAST_KEY).unwrap().is_some());
        }
    }

    #[tokio::test]
    async fn a_broken_game_still_counts_the_round_as_done() {
        let db = connected_db();
        let s = MockServer::start_async().await;
        progress_mock(&s, &[entry(1, "A", 1, 1)]).await;
        s.mock_async(|w, t| {
            w.path("/API_GetGameInfoAndUserProgress.php");
            t.status(500);
        })
        .await;
        assert!(full(&db, &api(&s), OPEN_GAP, false).await.0.is_err());
        assert!(settings::get::<i64>(&db, LAST_KEY).unwrap().is_some());
        assert!(error_of(&db).is_some());
    }

    #[tokio::test]
    async fn slow_games_are_skipped_and_three_in_a_row_end_the_round() {
        for (slow, offline) in [(1, false), (3, true)] {
            let db = connected_db();
            let s = MockServer::start_async().await;
            let entries: Vec<_> = (1..=4).map(|i| entry(i, "J", 1, 1)).collect();
            progress_mock(&s, &entries).await;
            for id in 1..=4u64 {
                let text = id.to_string();
                s.mock_async(|w, t| {
                    w.path("/API_GetGameInfoAndUserProgress.php").query_param("g", text);
                    let t = t.status(200).body(format!(r#"{{"ID":{id},"Achievements":[]}}"#));
                    if id <= slow {
                        t.delay(Duration::from_millis(900));
                    }
                })
                .await;
            }
            let api = api(&s).with_timeout(Duration::from_millis(250));
            let error = full(&db, &api, 0, false).await.0.unwrap_err().to_string();
            assert_eq!(error == api::OFFLINE, offline, "{error}");
            assert_eq!(game_of(&db, 4).unwrap().is_some(), !offline);
            assert_eq!(settings::get::<i64>(&db, LAST_KEY).unwrap().is_some(), !offline);
        }
    }

    #[tokio::test]
    async fn an_answer_without_the_list_is_not_taken_as_read() {
        let db = connected_db();
        let s = MockServer::start_async().await;
        progress_mock(&s, &[entry(1, "A", 1, 1)]).await;
        s.mock_async(|w, t| {
            w.path("/API_GetGameInfoAndUserProgress.php");
            t.status(200).body(r#"{"ID":1,"Achievements":null}"#);
        })
        .await;
        assert!(round(&db, &s).await.is_err());
        assert!(all(&db).is_empty());
    }

    #[tokio::test]
    async fn a_placeholder_name_gives_way_to_the_title() {
        let db = connected_db();
        let data = Game { title: String::new(), console: String::new(), icon: None, box_art: None, players: None, achievements: vec![] };
        let id = store_game(&db, 123, "", &data, &HashSet::new()).unwrap();
        assert_eq!(games::get(&db, id).unwrap().name, "Jogo 123");
        store_game(&db, 123, "~Hack~ Nome", &data, &HashSet::new()).unwrap();
        assert_eq!(games::get(&db, id).unwrap().name, "Nome (Hack)");
        store_game(&db, 123, "Outro", &data, &HashSet::new()).unwrap();
        assert_eq!(games::get(&db, id).unwrap().name, "Nome (Hack)");
    }

    #[tokio::test]
    async fn reconnecting_the_same_account_does_not_read_everything_again() {
        let db = connected_db();
        let s = MockServer::start_async().await;
        progress_mock(&s, &[entry(1, "A", 1, 1)]).await;
        let game = game_mock(&s, 1, &[ach(10, None)]).await;
        round(&db, &s).await.unwrap();
        forget_account(&db).unwrap();
        set_account(&db, &Account { name: "Ana".into(), ulid: "U1".into() }).unwrap();
        round(&db, &s).await.unwrap();
        assert_eq!(game.calls_async().await, 1);
        forget_account(&db).unwrap();
        set_account(&db, &Account { name: "Bia".into(), ulid: "U2".into() }).unwrap();
        assert_eq!(settings::get::<Read>(&db, &format!("retroRead:{}", game_of(&db, 1).unwrap().unwrap())).unwrap(), None);
    }

    #[tokio::test]
    async fn the_old_key_does_not_write_its_error_over_the_new_one() {
        let db = connected_db();
        let s = MockServer::start_async().await;
        s.mock_async(|w, t| {
            w.path("/API_GetUserCompletionProgress.php");
            t.status(401).delay(Duration::from_millis(600));
        })
        .await;
        let client = api(&s);
        let change = async {
            tokio::time::sleep(Duration::from_millis(250)).await;
            set_account(&db, &Account { name: "Ana".into(), ulid: "U1".into() }).unwrap();
        };
        let ((result, events), ()) = tokio::join!(full(&db, &client, 0, false), change);
        assert!(result.is_err());
        assert_eq!(error_of(&db), None);
        assert_eq!(events.last().unwrap().error, None);
    }

    #[tokio::test]
    async fn disconnecting_in_the_middle_still_ends_the_bar() {
        let db = connected_db();
        let s = MockServer::start_async().await;
        progress_mock(&s, &[entry(1, "A", 1, 1)]).await;
        s.mock_async(|w, t| {
            w.path("/API_GetGameInfoAndUserProgress.php");
            t.status(200).delay(Duration::from_millis(600)).body(r#"{"ID":1,"Achievements":[]}"#);
        })
        .await;
        let client = api(&s);
        let change = async {
            tokio::time::sleep(Duration::from_millis(250)).await;
            forget_account(&db).unwrap();
        };
        let ((result, events), ()) = tokio::join!(full(&db, &client, 0, false), change);
        result.unwrap();
        let last = events.last().unwrap();
        assert_eq!((last.phase, last.error.as_deref()), ("idle", None));
        assert_eq!(error_of(&db), None);
        assert_eq!(settings::get::<i64>(&db, LAST_KEY).unwrap(), None);
    }

    #[tokio::test]
    async fn an_old_date_in_the_detail_wins_and_softcore_plus_hardcore_is_one_notice() {
        let db = connected_db();
        let now = 1_800_000_000;
        let s = MockServer::start_async().await;
        // 10 foi ganha há muito tempo e agora no difícil; 11 veio duas vezes.
        recent_mock(&s, &[recent(1, 10, now - 60), recent(1, 11, now - 50), recent(1, 11, now - 40)], now).await;
        game_mock(&s, 1, &[ach(10, Some("2026-01-01 00:00:00")), ach(11, None)]).await;
        let (events, _) = poll(&db, &api(&s), now).await.unwrap();
        let rows = list_of(&db, 1);
        let by = |id: &str| rows.iter().find(|a| a.api_name == id).unwrap();
        assert_eq!(events.iter().map(|e| e.achievement_id).collect::<Vec<_>>(), [by("11").id]);
        assert_eq!(by("10").unlocked_at, Some(1_767_225_600));
        assert!(by("10").notified);
        assert_eq!(by("11").unlocked_at, Some(now - 50));
    }

    #[tokio::test]
    async fn a_fast_clock_does_not_swallow_the_notice() {
        let db = connected_db();
        let server = 1_800_000_000;
        let s = MockServer::start_async().await;
        recent_mock(&s, &[recent(1, 10, server - 60)], server).await;
        game_mock(&s, 1, &[ach(10, None)]).await;
        assert_eq!(poll(&db, &api(&s), server + 7200).await.unwrap().0.len(), 1);
    }

    /// O que as chamadas dividem no app: a trava, a barra e o pedido pendente.
    #[derive(Default)]
    struct Shared {
        lock: tokio::sync::Mutex<()>,
        bar: Option<SyncBar>,
        asked: AtomicBool,
    }

    fn shared() -> Shared {
        Shared { bar: Some(SyncBar::new()), ..Default::default() }
    }

    /// Uma chamada como as do app; devolve os eventos da barra e se mandaria reler a tela.
    async fn call(db: &Db, s: &MockServer, shared: &Shared, gap: i64, silent: bool, after: u64) -> (Vec<SyncProgress>, bool) {
        tokio::time::sleep(Duration::from_millis(after)).await;
        let events = std::sync::Mutex::new(vec![]);
        let emit = |p| events.lock().unwrap().push(p);
        let mut changed = false;
        let connect = || Ok(Some(api(s)));
        let bar = shared.bar.as_ref().unwrap();
        let _ = turn(db, connect, &shared.lock, bar, &shared.asked, gap, silent, &emit, &mut changed).await;
        (events.into_inner().unwrap(), changed)
    }

    async fn slow_game<'a>(s: &'a MockServer, status: u16) -> Mock<'a> {
        s.mock_async(|w, t| {
            w.path("/API_GetGameInfoAndUserProgress.php");
            t.status(status).delay(Duration::from_millis(600)).body(r#"{"ID":1,"Achievements":[]}"#);
        })
        .await
    }

    #[tokio::test]
    async fn asking_during_a_quiet_round_shows_the_bar_and_no_second_round() {
        for (status, error) in [(200, None), (429, Some(api::RATE_LIMITED))] {
            let db = connected_db();
            let s = MockServer::start_async().await;
            let list = progress_mock(&s, &[entry(1, "A", 1, 1)]).await;
            slow_game(&s, status).await;
            let shared = shared();
            let ((quiet, _), (asked, _)) = tokio::join!(
                call(&db, &s, &shared, OPEN_GAP, true, 0),
                call(&db, &s, &shared, 0, false, 250),
            );
            let last = quiet.last().expect("a barra aparece");
            assert_eq!((last.phase, last.error.as_deref()), ("idle", error));
            // Com falha no meio não sobra passo nenhum: vem só o fim, com o erro.
            assert!(error.is_some() || quiet.iter().any(|p| p.phase == "retro"));
            assert!(asked.is_empty());
            assert_eq!(list.calls_async().await, 1);
        }
    }

    #[tokio::test]
    async fn three_requests_together_are_one_round() {
        let db = connected_db();
        let s = MockServer::start_async().await;
        let list = progress_mock(&s, &[entry(1, "A", 1, 1)]).await;
        slow_game(&s, 200).await;
        let shared = shared();
        tokio::join!(
            call(&db, &s, &shared, 0, false, 0),
            call(&db, &s, &shared, 0, false, 100),
            call(&db, &s, &shared, 0, false, 200),
        );
        assert_eq!(list.calls_async().await, 1);
        // Um pedido novo, depois, roda.
        call(&db, &s, &shared, 0, false, 0).await;
        assert_eq!(list.calls_async().await, 2);
    }

    #[tokio::test]
    async fn a_request_for_a_new_key_is_not_answered_by_the_old_round() {
        let db = connected_db();
        let s = MockServer::start_async().await;
        let list = progress_mock(&s, &[entry(1, "A", 1, 1)]).await;
        slow_game(&s, 200).await;
        let shared = shared();
        let change = async {
            tokio::time::sleep(Duration::from_millis(150)).await;
            set_account(&db, &Account { name: "Ana".into(), ulid: "U1".into() }).unwrap();
        };
        tokio::join!(call(&db, &s, &shared, 0, false, 0), change, call(&db, &s, &shared, 0, false, 250));
        assert_eq!(list.calls_async().await, 2);
    }

    #[tokio::test]
    async fn a_quiet_change_of_the_error_reloads_the_screen() {
        let db = connected_db();
        let s = MockServer::start_async().await;
        let refused = s
            .mock_async(|w, t| {
                w.path_includes("/API_");
                t.status(401);
            })
            .await;
        let shared = shared();
        let generation = key_generation(&db).unwrap();
        let (events, changed) = call(&db, &s, &shared, OPEN_GAP, true, 0).await;
        assert!(events.is_empty() && changed, "apareceu");
        assert!(!call(&db, &s, &shared, OPEN_GAP, true, 0).await.1, "igual");
        refused.delete_async().await;
        progress_mock(&s, &[]).await;
        assert!(call(&db, &s, &shared, OPEN_GAP, true, 0).await.1, "sumiu");
        let offline: AppResult<()> = Err(AppError::Api(api::OFFLINE.into()));
        assert!(record_poll(&db, "U1", generation, &offline).unwrap());
        assert!(!record_poll(&db, "U1", generation, &offline).unwrap());
        assert!(record_poll(&db, "U1", generation, &Ok(())).unwrap());
    }

    #[tokio::test]
    async fn an_unchanged_game_breaks_the_run_of_slow_ones() {
        let db = connected_db();
        let s = MockServer::start_async().await;
        let entries: Vec<_> = (1..=4).map(|i| entry(i, "J", 1, 1)).collect();
        progress_mock(&s, &entries).await;
        let data = Game { title: "J".into(), console: String::new(), icon: None, box_art: None, players: None, achievements: vec![] };
        let id = store_game(&db, 3, "J", &data, &HashSet::new()).unwrap();
        let read = Read { awarded: 1, max: 1, last: "2026-01-02T03:04:05+00:00".into() };
        settings::set(&db, &format!("retroRead:{id}"), &read).unwrap();
        s.mock_async(|w, t| {
            w.path("/API_GetGameInfoAndUserProgress.php");
            t.status(200).delay(Duration::from_millis(900));
        })
        .await;
        let api = api(&s).with_timeout(Duration::from_millis(250));
        let error = full(&db, &api, 0, false).await.0.unwrap_err().to_string();
        assert_eq!(error, api::TIMED_OUT);
    }

    #[test]
    fn rounds_respect_the_gap() {
        let db = connected_db();
        assert!(round_due(&db, 1000, OPEN_GAP).unwrap());
        settings::set(&db, LAST_KEY, &1000i64).unwrap();
        assert!(!round_due(&db, 1000 + MANUAL_GAP - 1, MANUAL_GAP).unwrap());
        assert!(round_due(&db, 1000 + MANUAL_GAP, MANUAL_GAP).unwrap());
        assert!(round_due(&db, 1000, 0).unwrap());
    }

    #[test]
    fn status_shows_the_account_the_error_and_no_key() {
        let db = Db::open_in_memory().unwrap();
        assert_eq!(status(&db, false).unwrap()["state"], "missing_key");
        set_account(&db, &Account { name: "Ana".into(), ulid: "U1".into() }).unwrap();
        for i in 0..12 {
            games::upsert_source(&db, &NewSource::new("retro", &i.to_string(), "J")).unwrap();
        }
        let v = status(&db, true).unwrap();
        assert_eq!((&v["state"], &v["detail"], &v["user"]), (&json!("connected"), &json!("Conectado como Ana, 12 jogos"), &json!("Ana")));
        settings::set(&db, ERROR_KEY, &Some(api::OFFLINE)).unwrap();
        let v = status(&db, true).unwrap();
        assert_eq!((&v["state"], &v["detail"], &v["user"]), (&json!("error"), &json!(api::OFFLINE), &json!("Ana")));
        forget_account(&db).unwrap();
        let v = status(&db, false).unwrap();
        assert_eq!((&v["state"], &v["user"], &v["count"]), (&json!("missing_key"), &json!(null), &json!(12)));
    }
}
