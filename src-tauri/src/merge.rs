use crate::{
    db::{
        achievements::origin_rank,
        folders,
        games::{self, NewSource},
        Db,
    },
    identify::auto_cover_key,
    orbit_games,
    sources::{folders as scan, names},
    tracker::normalized,
    watcher::hold_scans,
    AppError, AppResult,
};
use rusqlite::{params, Connection, OptionalExtension};
use std::path::{Path, PathBuf};

pub fn attach(
    db: &Db,
    mut src: NewSource,
    name: &str,
    appid: Option<u32>,
) -> AppResult<(i64, i64)> {
    let mut conn = db.conn();
    let tx = conn.transaction()?;
    src.name = name.into();
    src.steam_appid = appid.map(i64::from).or(src.steam_appid);
    // Jogo retrô nunca se junta a outro pelo nome ou número, em nenhum dos sentidos.
    if !src.no_merge && src.kind != "retro" && src.game_id.is_none() {
        src.game_id = tx
            .query_row(
                "SELECT id FROM games g WHERE
(g.steam_appid=?1 OR (norm_name=?2 AND norm_name<>'' AND (?1 IS NULL OR steam_appid IS NULL)))
AND NOT EXISTS(SELECT 1 FROM sources WHERE game_id=g.id AND (no_merge=1 OR kind='retro'))
ORDER BY CASE WHEN steam_appid=?1 THEN 0 ELSE 1 END,id LIMIT 1",
                params![src.steam_appid, games::norm_name(name)],
                |r| r.get(0),
            )
            .optional()?;
    }
    let id = games::upsert_in(&tx, &src)?;
    let game: i64 = tx.query_row("SELECT game_id FROM sources WHERE id=?", [id], |r| r.get(0))?;
    if let Some(app) = src.steam_appid {
        tx.execute(
            "UPDATE games SET steam_appid=? WHERE id=? AND steam_appid IS NULL",
            params![app, game],
        )?;
    }
    tx.commit()?;
    Ok((game, id))
}

/// Apaga o que o jogo deixou em `settings`: o SQLite pode dar o mesmo id a outro jogo.
pub(crate) fn forget_game(conn: &Connection, game: i64) -> AppResult<()> {
    conn.execute(
        "DELETE FROM settings WHERE key IN ('replacedAppid:'||?1, 'chosenAppid:'||?1, 'replacedChosen:'||?1, 'autoCover:'||?1, 'identifyDismissed:'||?1, 'retroLastPlayed:'||?1, 'retroRead:'||?1)
           OR key='storeName:'||?1 OR key LIKE 'steamAchievements:'||?1||':%'",
        [game],
    )?;
    Ok(())
}

/// Anota que o número confirmado ao adicionar foi escolha da pessoa: só num jogo novo e quando
/// nenhum arquivo ou save diz o mesmo.
pub(crate) fn mark_confirmed(db: &Db, game: i64, appid: u32, from_file: bool) -> AppResult<()> {
    // Um `.exe` já cadastrado continua com o número dele: confirmar outro não conta aqui.
    let current = games::get(db, game)?.steam_appid == Some(appid.into());
    if !current || from_file || declares(db, game, appid)? || origins(&db.conn(), game)? != 1 {
        return Ok(());
    }
    write_key(&db.conn(), &chosen_key(game), &appid)
}

fn origins(conn: &Connection, game: i64) -> AppResult<i64> {
    Ok(conn.query_row("SELECT count(*) FROM sources WHERE game_id=?", [game], |r| r.get(0))?)
}

fn replaced_key(game: i64) -> String {
    format!("replacedAppid:{game}")
}

/// O número atual, quando quem o escolheu foi a pessoa.
fn chosen_key(game: i64) -> String {
    format!("chosenAppid:{game}")
}

/// Dos números trocados, os que só existiram por escolha da pessoa: os saves deles podem ser de
/// outro jogo. Os que vieram de arquivo ou save continuam sendo deste.
fn replaced_chosen_key(game: i64) -> String {
    format!("replacedChosen:{game}")
}

fn read_key<T: serde::de::DeserializeOwned + Default>(conn: &Connection, key: &str) -> AppResult<T> {
    let value: Option<String> = conn
        .query_row("SELECT value FROM settings WHERE key=?", [key], |r| r.get(0))
        .optional()?;
    Ok(value.and_then(|v| serde_json::from_str(&v).ok()).unwrap_or_default())
}

fn write_key(conn: &Connection, key: &str, value: &impl serde::Serialize) -> AppResult<()> {
    conn.execute(
        "INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        params![key, serde_json::json!(value).to_string()],
    )?;
    Ok(())
}

/// Números que o jogo já teve e a pessoa trocou.
pub(crate) fn replaced_appids(conn: &Connection, game: i64) -> AppResult<Vec<u32>> {
    read_key(conn, &replaced_key(game))
}

/// Jogos que já tiveram esse número. Sem nenhuma troca guardada, volta vazio sem olhar mais nada.
fn replacers(conn: &Connection, appid: u32) -> AppResult<Vec<i64>> {
    let mut st = conn.prepare(
        "SELECT g.id,s.value FROM settings s JOIN games g ON s.key='replacedAppid:'||g.id
         WHERE s.key LIKE 'replacedAppid:%'",
    )?;
    let rows = st
        .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows
        .into_iter()
        .filter(|(_, value)| serde_json::from_str::<Vec<u32>>(value).is_ok_and(|ids| ids.contains(&appid)))
        .map(|(game, _)| game)
        .collect())
}

/// As pastas onde os jogos estão instalados, pelas origens que não são de emulador.
fn game_dirs(conn: &Connection) -> AppResult<Vec<(i64, PathBuf)>> {
    let mut st = conn.prepare("SELECT game_id,install_dir,exe_path FROM sources WHERE kind<>'emu'")?;
    let rows = st
        .query_map([], |r| {
            Ok((r.get::<_, i64>(0)?, r.get::<_, Option<String>>(1)?, r.get::<_, Option<String>>(2)?))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows
        .into_iter()
        .filter_map(|(game, dir, exe)| {
            let dir = dir.map(PathBuf::from).or_else(|| Some(Path::new(&exe?).parent()?.to_path_buf()))?;
            Some((game, dir))
        })
        .collect())
}

/// O jogo cuja pasta (a mais funda) tem o arquivo, se for um dos que trocaram o número.
fn replaced_owner(conn: &Connection, replacers: &[i64], file: &Path) -> AppResult<Option<i64>> {
    let file = normalized(file);
    let owner = game_dirs(conn)?
        .into_iter()
        .filter_map(|(game, dir)| {
            let dir = normalized(&dir);
            (dir.parent().is_some() && file.starts_with(&dir)).then(|| (dir.components().count(), game))
        })
        .max();
    Ok(owner.map(|(_, game)| game).filter(|game| replacers.contains(game)))
}

/// A pasta do jogo ainda diz esse número: o emulador dele grava os saves com ele.
fn declares(db: &Db, game: i64, appid: u32) -> AppResult<bool> {
    let stops: Vec<PathBuf> = folders::list(db, "games")?.into_iter().map(|f| f.path.into()).collect();
    let orbit = orbit_games::current(db)?.map(|f| normalized(Path::new(&f.path)));
    let dirs = game_dirs(&db.conn())?;
    Ok(dirs.into_iter().filter(|(id, _)| *id == game).any(|(_, dir)| {
        let up = names::climb(&dir, &stops, 3);
        // Pasta geral (Downloads, raiz de jogos): só o que está ao lado do `.exe`.
        if up.is_empty() {
            return scan::appids_in(&dir).any(|id| id == appid);
        }
        let here = normalized(&dir);
        let inner = orbit.as_deref().filter(|o| *o != here && o.starts_with(&here));
        up.iter().any(|d| scan::appids_in(d).any(|id| id == appid))
            || scan::declares_appid(&dir, appid, inner)
    }))
}

/// `attach` de um save. Um número trocado que veio de arquivo ou save continua sendo do jogo; o
/// que só a pessoa escolheu é de outro jogo, a não ser que o save esteja na pasta ou ela o declare.
/// Nunca tira de um jogo a última origem dele.
pub fn attach_save(
    db: &Db,
    emulator: &str,
    appid: u32,
    file: &Path,
    name: &str,
) -> AppResult<(i64, i64)> {
    let key = format!("{emulator}:{appid}");
    // Origem que a pessoa separou continua recebendo os saves dela, seja qual for o número.
    let separated: bool = db.conn().query_row(
        "SELECT EXISTS(SELECT 1 FROM sources WHERE kind='emu' AND store_id=? AND no_merge=1)",
        [&key],
        |r| r.get(0),
    )?;
    let replacers = if separated { vec![] } else { replacers(&db.conn(), appid)? };
    if !replacers.is_empty() {
        let mut mine = replaced_owner(&db.conn(), &replacers, file)?;
        if mine.is_none() {
            let current: Option<i64> = db
                .conn()
                .query_row("SELECT game_id FROM sources WHERE kind='emu' AND store_id=?", [&key], |r| r.get(0))
                .optional()?;
            let mut owners = vec![];
            for &game in &replacers {
                let chosen: Vec<u32> = read_key(&db.conn(), &replaced_chosen_key(game))?;
                if !chosen.contains(&appid) || declares(db, game, appid)? {
                    owners.push(game);
                }
            }
            mine = current.filter(|game| owners.contains(game)).or(match owners.as_slice() {
                [only] => Some(*only),
                // Com mais de um, fica com quem já recebia os saves desse número.
                _ => db
                    .conn()
                    .query_row(
                        "SELECT game_id FROM sources WHERE kind='emu' AND store_id=?1||'@'||game_id
                         AND game_id IN (SELECT value FROM json_each(?2)) ORDER BY id LIMIT 1",
                        params![key, serde_json::json!(owners).to_string()],
                        |r| r.get(0),
                    )
                    .optional()?,
            });
            // Sobrou num jogo que só teve o número por engano: sai dele, se não for a última origem.
            if let Some(game) = current.filter(|game| mine.is_none() && replacers.contains(game)) {
                let conn = db.conn();
                if origins(&conn, game)? > 1 {
                    let real: Option<i64> = conn
                        .query_row("SELECT id FROM games WHERE steam_appid=? ORDER BY id LIMIT 1", [appid], |r| r.get(0))
                        .optional()?;
                    match real {
                        Some(real) => conn.execute(
                            "UPDATE sources SET game_id=?1 WHERE kind='emu' AND store_id=?2",
                            params![real, key],
                        )?,
                        None => conn.execute("DELETE FROM sources WHERE kind='emu' AND store_id=?", [&key])?,
                    };
                }
            }
        }
        if let Some(game) = mine {
            // Chave própria: a de sempre fica livre para o jogo daquele número.
            let own = format!("{key}@{game}");
            db.conn().execute(
                "UPDATE OR IGNORE sources SET store_id=?1 WHERE kind='emu' AND store_id=?2 AND game_id=?3",
                params![own, key, game],
            )?;
            let mut src = NewSource::new("emu", &own, name);
            src.game_id = Some(game);
            return attach(db, src, name, Some(appid));
        }
    }
    attach(db, NewSource::new("emu", &key, name), name, Some(appid))
}

/// O número é um que a pessoa trocou neste jogo.
pub(crate) fn is_replaced(db: &Db, game: i64, appid: u32) -> AppResult<bool> {
    Ok(replaced_appids(&db.conn(), game)?.contains(&appid))
}

/// A lista do número novo já chegou: há conquista por ganhar ou a loja já respondeu.
pub(crate) fn list_arrived(db: &Db, game: i64) -> AppResult<bool> {
    Ok(db.conn().query_row(
        "SELECT EXISTS(SELECT 1 FROM achievements a WHERE a.game_id=?1
                 AND NOT EXISTS(SELECT 1 FROM unlocks WHERE achievement_id=a.id))
             OR EXISTS(SELECT 1 FROM settings s JOIN games g ON g.id=?1
                 AND s.key='steamAchievements:'||g.id||':'||g.steam_appid)",
        [game],
        |r| r.get(0),
    )?)
}

pub(crate) fn has_achievement(db: &Db, game: i64, key: &str) -> AppResult<bool> {
    Ok(db.conn().query_row(
        "SELECT EXISTS(SELECT 1 FROM achievements WHERE game_id=?1 AND api_name COLLATE NOCASE=?2)",
        params![game, key],
        |r| r.get(0),
    )?)
}

/// Grava o jogo da Steam que a pessoa escolheu para um jogo sem loja. Se a Biblioteca já tem um
/// jogo com esse número, os dois viram um. Devolve o id do jogo que ficou.
pub fn set_appid(db: &Db, game: i64, appid: u32, name: Option<&str>) -> AppResult<i64> {
    if matches!(appid, 0 | 480) {
        return Err(AppError::Parse("Esse número não é de um jogo da Steam.".into()));
    }
    // A leitura de saves não pode ver o dono mudar no meio (ordem das travas em `watcher::SCAN`).
    let _turn = hold_scans();
    // Lido antes: a consulta olha as pastas e usa o banco.
    let declared = declares(db, game, appid)?;
    let mut conn = db.conn();
    let tx = conn.transaction()?;
    let retro: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM sources WHERE game_id=?1 AND kind='retro')",
        [game],
        |r| r.get(0),
    )?;
    if retro {
        return Err(AppError::Parse("Este jogo é do RetroAchievements.".into()));
    }
    let store: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM sources WHERE game_id=?1 AND kind IN ('steam','epic','gog'))",
        [game],
        |r| r.get(0),
    )?;
    if store {
        return Err(AppError::Parse("Este jogo já vem de uma loja.".into()));
    }
    // Com mais de um candidato, fica o que veio de uma loja.
    let other: Option<i64> = tx
        .query_row(
            "SELECT id FROM games g WHERE steam_appid=?1 AND id<>?2
             ORDER BY EXISTS(SELECT 1 FROM sources WHERE game_id=g.id AND kind IN ('steam','epic','gog')) DESC, id
             LIMIT 1",
            params![appid, game],
            |r| r.get(0),
        )
        .optional()?;
    change_appid(&tx, game, appid, name.map(str::trim).filter(|n| !n.is_empty()), declared)?;
    if let Some(into) = other {
        join(&tx, game, into, appid)?;
    }
    tx.commit()?;
    Ok(other.unwrap_or(game))
}

fn change_appid(
    conn: &Connection,
    game: i64,
    appid: u32,
    name: Option<&str>,
    declared: bool,
) -> AppResult<()> {
    let (old, current, cover, hero, logo): (Option<i64>, String, Option<String>, Option<String>, Option<String>) = conn
        .query_row(
            "SELECT steam_appid,name,cover,hero,logo FROM games WHERE id=?",
            [game],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("jogo {game}")))?;
    let placeholder = old.is_some_and(|old| current == format!("Jogo {old}"));
    if let Some(name) = name.map(str::to_string).or_else(|| placeholder.then(|| format!("Jogo {appid}"))) {
        conn.execute(
            "UPDATE games SET name=?, norm_name=? WHERE id=?",
            params![name, games::norm_name(&name), game],
        )?;
    }
    if old == Some(appid.into()) {
        return Ok(());
    }
    let old_number = old.and_then(|o| u32::try_from(o).ok());
    let mut replaced = replaced_appids(conn, game)?;
    let mut chosen: Vec<u32> = read_key(conn, &replaced_chosen_key(game))?;
    let was_chosen = old_number.is_some() && read_key::<Option<u32>>(conn, &chosen_key(game))? == old_number;
    // Se o número também veio de arquivo ou save, não é só escolha da pessoa.
    let saved: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sources WHERE game_id=?1 AND kind='emu'
           AND (store_id LIKE '%:'||?2 OR store_id LIKE '%:'||?2||'@%'))",
        params![game, appid],
        |r| r.get(0),
    )?;
    let from_file = declared || saved || replaced.contains(&appid) && !chosen.contains(&appid);
    if let Some(old) = old_number {
        replaced.retain(|&id| id != old);
        replaced.push(old);
        chosen.retain(|&id| id != old);
        if was_chosen {
            chosen.push(old);
        }
    }
    replaced.retain(|&id| id != appid);
    chosen.retain(|&id| id != appid);
    write_key(conn, &replaced_key(game), &replaced)?;
    write_key(conn, &replaced_chosen_key(game), &chosen)?;
    write_key(conn, &chosen_key(game), &(!from_file).then_some(appid))?;
    if old.is_some() {
        // O que foi ganho fica; o resto da lista era do número antigo.
        conn.execute(
            "DELETE FROM achievements WHERE game_id=?1
             AND NOT EXISTS(SELECT 1 FROM unlocks WHERE achievement_id=achievements.id)",
            [game],
        )?;
        conn.execute("UPDATE achievements SET global_pct=NULL WHERE game_id=?", [game])?;
    }
    conn.execute("UPDATE games SET steam_appid=?, icon=NULL WHERE id=?", params![appid, game])?;
    // Só sai a arte que o Orbit pôs sozinho; a escolhida à mão fica.
    let auto: Option<String> = conn
        .query_row("SELECT value FROM settings WHERE key=?", [auto_cover_key(game)], |r| r.get(0))
        .optional()?;
    let auto: Option<String> = auto.and_then(|v| serde_json::from_str(&v).ok());
    for (column, value) in [("cover", cover), ("hero", hero), ("logo", logo)] {
        let Some(value) = value else { continue };
        let cached = old.is_some_and(|old| {
            Path::new(&value)
                .file_name()
                .is_some_and(|f| f.to_string_lossy().starts_with(&format!("steam-{old}-")))
        });
        if cached || column == "cover" && auto.as_ref() == Some(&value) {
            conn.execute(&format!("UPDATE games SET {column}=NULL WHERE id=?"), [game])?;
        }
    }
    conn.execute("DELETE FROM settings WHERE key=?", [auto_cover_key(game)])?;
    forget_list_date(conn, game)
}

/// Apaga o prazo da lista de conquistas, para ela ser pedida de novo.
fn forget_list_date(conn: &Connection, game: i64) -> AppResult<()> {
    conn.execute("DELETE FROM settings WHERE key LIKE 'steamAchievements:'||?||':%'", [game])?;
    Ok(())
}

/// Leva tudo de `from` para `into` e apaga `from`.
fn join(conn: &Connection, from: i64, into: i64, appid: u32) -> AppResult<()> {
    let split: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sources WHERE game_id IN (?1,?2) AND no_merge=1)",
        [from, into],
        |r| r.get(0),
    )?;
    if split {
        return Err(AppError::Parse(
            "Você separou estes jogos antes, por isso o Orbit não vai juntar os dois.".into(),
        ));
    }
    conn.execute("UPDATE sessions SET game_id=?2 WHERE game_id=?1", [from, into])?;
    conn.execute("UPDATE sources SET game_id=?2 WHERE game_id=?1", [from, into])?;
    join_achievements(conn, from, into)?;
    conn.execute(
        "INSERT INTO steam_playtime(game_id,minutes,observed_at)
         SELECT ?2,minutes,observed_at FROM steam_playtime WHERE game_id=?1
         ON CONFLICT(game_id) DO UPDATE SET minutes=max(minutes,excluded.minutes)",
        [from, into],
    )?;
    conn.execute("UPDATE steam_deltas SET game_id=?2 WHERE game_id=?1", [from, into])?;
    conn.execute(
        "INSERT OR IGNORE INTO game_family_owners(game_id,steam_id)
         SELECT ?2,steam_id FROM game_family_owners WHERE game_id=?1",
        [from, into],
    )?;
    let (favorite, rating): (Option<i64>, Option<i64>) = conn.query_row(
        "SELECT favorite_rank,rating FROM games WHERE id=?",
        [from],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    // A posição de favorito é única: solta antes de passar.
    conn.execute("UPDATE games SET favorite_rank=NULL WHERE id=?", [from])?;
    conn.execute(
        "UPDATE games SET favorite_rank=coalesce(games.favorite_rank,?3), rating=coalesce(games.rating,?4),
           finished=games.finished OR o.finished, hidden=games.hidden AND o.hidden,
           cover=coalesce(games.cover,o.cover), hero=coalesce(games.hero,o.hero),
           logo=coalesce(games.logo,o.logo), icon=coalesce(games.icon,o.icon)
         FROM games o WHERE games.id=?2 AND o.id=?1",
        params![from, into, favorite, rating],
    )?;
    // Quem fica ainda sem título usa o nome do outro.
    conn.execute(
        "UPDATE games SET name=o.name, norm_name=o.norm_name FROM games o
         WHERE games.id=?2 AND o.id=?1 AND games.name='Jogo '||?3 AND o.name<>games.name",
        params![from, into, appid],
    )?;
    // De onde veio cada número acompanha o jogo; veio de arquivo de um lado, vale para os dois.
    let (mine, theirs) = (replaced_appids(conn, into)?, replaced_appids(conn, from)?);
    let my_chosen: Vec<u32> = read_key(conn, &replaced_chosen_key(into))?;
    let their_chosen: Vec<u32> = read_key(conn, &replaced_chosen_key(from))?;
    let mut old_ids = [mine.as_slice(), theirs.as_slice()].concat();
    old_ids.sort_unstable();
    old_ids.dedup();
    old_ids.retain(|&id| id != appid);
    if !old_ids.is_empty() {
        let chosen: Vec<u32> = old_ids
            .iter()
            .copied()
            .filter(|id| !mine.contains(id) || my_chosen.contains(id))
            .filter(|id| !theirs.contains(id) || their_chosen.contains(id))
            .collect();
        write_key(conn, &replaced_key(into), &old_ids)?;
        write_key(conn, &replaced_chosen_key(into), &chosen)?;
    }
    if read_key::<Option<u32>>(conn, &chosen_key(from))? != Some(appid) {
        conn.execute("DELETE FROM settings WHERE key=?", [chosen_key(into)])?;
    }
    conn.execute(
        "UPDATE OR IGNORE sources SET store_id=substr(store_id,1,length(store_id)-length(?1))||?2
         WHERE kind='emu' AND store_id LIKE '%@'||?1",
        [from, into],
    )?;
    // Sobra quando o que fica já tinha a mesma origem própria.
    conn.execute("DELETE FROM sources WHERE kind='emu' AND store_id LIKE '%@'||?1", [from])?;
    conn.execute(
        "UPDATE OR IGNORE settings SET key=?2 WHERE key=?1",
        [auto_cover_key(from), auto_cover_key(into)],
    )?;
    forget_game(conn, from)?;
    forget_list_date(conn, into)?;
    conn.execute("DELETE FROM games WHERE id=?", [from])?;
    Ok(())
}

/// Junta as listas pela chave, sem diferenciar maiúsculas.
fn join_achievements(conn: &Connection, from: i64, into: i64) -> AppResult<()> {
    let pairs: Vec<(i64, Option<i64>)> = conn
        .prepare(
            "SELECT f.id, t.id FROM achievements f LEFT JOIN achievements t
             ON t.game_id=?2 AND t.api_name=f.api_name COLLATE NOCASE WHERE f.game_id=?1",
        )?
        .query_map([from, into], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    for (old, kept) in pairs {
        let Some(kept) = kept else {
            conn.execute("UPDATE achievements SET game_id=?1 WHERE id=?2", [into, old])?;
            continue;
        };
        conn.execute(
            "UPDATE achievements SET
               name=CASE WHEN achievements.name=achievements.api_name AND o.name<>o.api_name THEN o.name
                 ELSE achievements.name END,
               description=coalesce(nullif(achievements.description,''),o.description),
               icon=coalesce(achievements.icon,o.icon), icon_gray=coalesce(achievements.icon_gray,o.icon_gray),
               global_pct=coalesce(achievements.global_pct,o.global_pct)
             FROM achievements o WHERE achievements.id=?2 AND o.id=?1",
            [old, kept],
        )?;
        conn.execute(
            "INSERT INTO unlock_origins(achievement_id,origin,unlocked_at)
             SELECT ?2,origin,unlocked_at FROM unlock_origins WHERE achievement_id=?1
             ON CONFLICT(achievement_id,origin) DO UPDATE SET unlocked_at=excluded.unlocked_at
             WHERE excluded.unlocked_at>0
               AND (unlock_origins.unlocked_at=0 OR excluded.unlocked_at<unlock_origins.unlocked_at)",
            [old, kept],
        )?;
        let mut unlocks: Vec<(i64, String, bool)> = conn
            .prepare("SELECT unlocked_at,origin,notified FROM unlocks WHERE achievement_id IN (?1,?2)")?
            .query_map([old, kept], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<Result<_, _>>()?;
        unlocks.sort_by_key(|(_, origin, _)| std::cmp::Reverse(origin_rank(origin)));
        if let Some((_, origin, _)) = unlocks.first() {
            conn.execute(
                "INSERT INTO unlocks(achievement_id,unlocked_at,origin,notified) VALUES(?1,?2,?3,?4)
                 ON CONFLICT(achievement_id) DO UPDATE SET unlocked_at=excluded.unlocked_at,
                   origin=excluded.origin, notified=excluded.notified",
                params![
                    kept,
                    unlocks.iter().map(|u| u.0).min(),
                    origin,
                    unlocks.iter().any(|u| u.2)
                ],
            )?;
        }
        conn.execute("DELETE FROM achievements WHERE id=?", [old])?;
    }
    Ok(())
}

pub fn split(db: &Db, id: i64) -> AppResult<i64> {
    let _turn = hold_scans();
    let mut conn = db.conn();
    let tx = conn.transaction()?;
    let (old, kind): (i64, String) =
        tx.query_row("SELECT game_id,kind FROM sources WHERE id=?", [id], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })?;
    let count: i64 = tx.query_row("SELECT count(*) FROM sources WHERE game_id=?", [old], |r| {
        r.get(0)
    })?;
    if count < 2 {
        return Err(crate::AppError::Parse(
            "O jogo tem apenas uma origem".into(),
        ));
    }
    tx.execute("INSERT INTO games(name,norm_name,steam_appid,icon) SELECT name,norm_name,steam_appid,icon FROM games WHERE id=?",[old])?;
    let new = tx.last_insert_rowid();
    tx.execute(
        "UPDATE sources SET game_id=?,no_merge=1 WHERE id=?",
        [new, id],
    )?;
    tx.execute("UPDATE sessions SET game_id=? WHERE source_id=?", [new, id])?;
    // A pasta que sai continua gravando com o número antigo.
    if matches!(kind.as_str(), "folder" | "manual") {
        for (from, to) in [
            (replaced_key(old), replaced_key(new)),
            (replaced_chosen_key(old), replaced_chosen_key(new)),
            (chosen_key(old), chosen_key(new)),
        ] {
            tx.execute(
                "INSERT INTO settings(key,value) SELECT ?2,value FROM settings WHERE key=?1",
                [from, to],
            )?;
        }
    }
    split_achievements(&tx, old, new, &kind)?;
    if kind == "steam" {
        tx.execute(
            "UPDATE steam_playtime SET game_id=? WHERE game_id=?",
            [new, old],
        )?;
        tx.execute(
            "UPDATE steam_deltas SET game_id=? WHERE game_id=?",
            [new, old],
        )?;
    }
    // O jogo antigo ficou sem parte das conquistas: esquece o prazo para a lista voltar inteira.
    tx.execute(
        "DELETE FROM settings WHERE key LIKE 'steamAchievements:'||?||':%'",
        [old],
    )?;
    tx.commit()?;
    Ok(new)
}

/// Leva para o jogo novo o que foi ganho na origem que saiu. Conquista ganha também em outra
/// origem passa a existir nos dois jogos, cada um com a sua.
fn split_achievements(conn: &rusqlite::Connection, old: i64, new: i64, kind: &str) -> AppResult<()> {
    let ids: Vec<i64> = conn
        .prepare(
            "SELECT a.id FROM achievements a JOIN unlock_origins o ON o.achievement_id=a.id
             WHERE a.game_id=?1 AND o.origin=?2",
        )?
        .query_map(params![old, kind], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    for id in ids {
        let mut rest: Vec<(String, i64)> = conn
            .prepare("SELECT origin,unlocked_at FROM unlock_origins WHERE achievement_id=?1 AND origin<>?2")?
            .query_map(params![id, kind], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<_, _>>()?;
        if rest.is_empty() {
            conn.execute("UPDATE achievements SET game_id=?1 WHERE id=?2", [new, id])?;
            continue;
        }
        conn.execute(
            "INSERT INTO achievements(game_id,api_name,name,description,icon,icon_gray,global_pct,hidden)
             SELECT ?1,api_name,name,description,icon,icon_gray,global_pct,hidden FROM achievements WHERE id=?2",
            [new, id],
        )?;
        let copy = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO unlocks(achievement_id,unlocked_at,origin,notified)
             SELECT ?1,CASE WHEN o.unlocked_at>0 THEN o.unlocked_at ELSE u.unlocked_at END,o.origin,u.notified
             FROM unlock_origins o
             JOIN unlocks u ON u.achievement_id=o.achievement_id
             WHERE o.achievement_id=?2 AND o.origin=?3",
            params![copy, id, kind],
        )?;
        conn.execute(
            "UPDATE unlock_origins SET achievement_id=?1 WHERE achievement_id=?2 AND origin=?3",
            params![copy, id, kind],
        )?;
        rest.sort_by_key(|(origin, _)| std::cmp::Reverse(origin_rank(origin)));
        // 0 é data desconhecida: não conta no mínimo.
        let earliest = rest.iter().map(|(_, at)| *at).filter(|at| *at > 0).min();
        conn.execute(
            "UPDATE unlocks SET origin=?2, unlocked_at=coalesce(?3,unlocked_at) WHERE achievement_id=?1",
            params![id, rest[0].0, earliest],
        )?;
    }
    Ok(())
}

/// Chaves que um jogo pode deixar em `settings`, para os testes de limpeza.
#[cfg(test)]
pub(crate) fn leave_settings(db: &Db, game: i64) {
    for key in ["replacedAppid", "autoCover", "identifyDismissed", "steamAchievements"] {
        let suffix = if key == "steamAchievements" { ":620" } else { "" };
        db.conn()
            .execute("INSERT INTO settings(key,value) VALUES(?,'[]')", [format!("{key}:{game}{suffix}")])
            .unwrap();
    }
}

#[cfg(test)]
pub(crate) fn settings_of(db: &Db, game: i64) -> i64 {
    db.conn()
        .query_row(
            "SELECT count(*) FROM settings WHERE key LIKE '%:'||?1 OR key LIKE '%:'||?1||':%'",
            [game],
            |r| r.get(0),
        )
        .unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn steam_and_emu_with_same_appid_become_one_game() {
        let db = Db::open_in_memory().unwrap();
        let a = attach(&db, NewSource::new("steam", "42", "A"), "A", Some(42)).unwrap();
        let b = attach(&db, NewSource::new("emu", "codex:42", "B"), "B", Some(42)).unwrap();
        assert_eq!(a.0, b.0);
    }
    #[test]
    fn a_retro_game_is_never_joined_by_name_or_number() {
        let db = Db::open_in_memory().unwrap();
        let (retro, _) = attach(&db, NewSource::new("retro", "1", "Sonic"), "Sonic", None).unwrap();
        for (kind, store, appid) in [("steam", "71113", Some(71113)), ("folder", "f", None), ("emu", "codex:5", Some(5))] {
            let (game, _) = attach(&db, NewSource::new(kind, store, "Sonic"), "Sonic", appid).unwrap();
            assert_ne!(game, retro, "{kind}");
        }
        // No outro sentido: o retrô de mesmo nome também não entra no jogo que já existe.
        let (master, _) = attach(&db, NewSource::new("retro", "2", "Sonic"), "Sonic", None).unwrap();
        let other: i64 = db.conn().query_row("SELECT count(*) FROM sources WHERE game_id=?", [master], |r| r.get(0)).unwrap();
        assert_eq!(other, 1);
        assert_ne!(master, retro);
        assert!(set_appid(&db, retro, 71113, None).is_err());
    }

    #[test]
    fn same_name_with_trademark_merges() {
        let db = Db::open_in_memory().unwrap();
        let a = attach(
            &db,
            NewSource::new("folder", "a", ""),
            "Call of Duty® 4",
            None,
        )
        .unwrap();
        let b = attach(&db, NewSource::new("gog", "b", ""), "Call of Duty 4", None).unwrap();
        assert_eq!(a.0, b.0);
    }
    #[test]
    fn split_forgets_the_list_date_of_the_old_game_only() {
        let db = Db::open_in_memory().unwrap();
        let (old, _) = attach(&db, NewSource::new("manual", "a", "A"), "A", Some(42)).unwrap();
        let (_, emu) = attach(&db, NewSource::new("emu", "e", "A"), "A", Some(42)).unwrap();
        let other = format!("steamAchievements:{old}1:42");
        for key in [format!("steamAchievements:{old}:42"), format!("steamAchievements:{old}:7"), other.clone()] {
            crate::db::settings::set(&db, &key, &1).unwrap();
        }
        split(&db, emu).unwrap();
        let left: Vec<String> = db
            .conn()
            .prepare("SELECT key FROM settings WHERE key LIKE 'steamAchievements:%'")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(left, [other]);
    }
    /// Jogo com origem Steam e emulador; "BOTH" ganha nas duas, "EMU" só no emulador.
    fn two_origins() -> (Db, i64, i64, i64) {
        use crate::db::achievements::{mark_notified, record_unlock};
        let db = Db::open_in_memory().unwrap();
        let (old, steam) = attach(&db, NewSource::new("steam", "42", "A"), "A", Some(42)).unwrap();
        let (_, emu) = attach(&db, NewSource::new("emu", "e", "A"), "A", Some(42)).unwrap();
        db.conn()
            .execute_batch(&format!(
                "INSERT INTO achievements(game_id,api_name,name,description,icon,icon_gray,global_pct,hidden)
                 VALUES({old},'BOTH','Nome','Desc','i','g',3.5,1),({old},'EMU','E','','','',NULL,0);"
            ))
            .unwrap();
        record_unlock(&db, old, "BOTH", 100, "emu").unwrap();
        record_unlock(&db, old, "BOTH", 200, "steam").unwrap();
        record_unlock(&db, old, "EMU", 50, "emu").unwrap();
        for a in crate::db::achievements::for_game(&db, old).unwrap() {
            mark_notified(&db, a.id).unwrap();
        }
        (db, old, steam, emu)
    }

    type State = (String, Option<String>, Option<i64>, bool, usize);

    fn state(db: &Db, game: i64) -> Vec<State> {
        crate::db::achievements::for_game(db, game)
            .unwrap()
            .into_iter()
            .map(|a| (a.api_name, a.origin, a.unlocked_at, a.notified, a.origins.len()))
            .collect()
    }

    fn row(api: &str, origin: &str, at: i64) -> State {
        (api.into(), Some(origin.into()), Some(at), true, 1)
    }

    #[test]
    fn split_emulator_copies_the_achievement_with_both_origins() {
        let (db, old, _, emu) = two_origins();
        let new = split(&db, emu).unwrap();
        assert_eq!(state(&db, old), [row("BOTH", "steam", 200)]);
        assert_eq!(state(&db, new), [row("EMU", "emu", 50), row("BOTH", "emu", 100)]);
        let copy = crate::db::achievements::for_game(&db, new).unwrap().pop().unwrap();
        assert_eq!(
            (copy.name.as_str(), copy.description.as_str(), copy.icon.as_deref(), copy.icon_gray.as_deref()),
            ("Nome", "Desc", Some("i"), Some("g"))
        );
        assert_eq!((copy.global_pct, copy.hidden), (Some(3.5), true));
    }

    #[test]
    fn split_steam_copies_the_achievement_with_both_origins() {
        let (db, old, steam, _) = two_origins();
        let new = split(&db, steam).unwrap();
        assert_eq!(state(&db, old), [row("BOTH", "emu", 100), row("EMU", "emu", 50)]);
        assert_eq!(state(&db, new), [row("BOTH", "steam", 200)]);
    }

    #[test]
    fn split_ignores_unknown_dates() {
        let (db, old, _, emu) = two_origins();
        // A Steam sem data não vira o dia 0 em quem fica, nem em quem sai.
        db.conn().execute("UPDATE unlock_origins SET unlocked_at=0 WHERE origin='steam'", []).unwrap();
        let new = split(&db, emu).unwrap();
        assert_eq!(state(&db, old)[0].2, Some(100));
        assert_eq!(state(&db, new)[1].2, Some(100));
        let (db, _, steam, _) = two_origins();
        db.conn().execute("UPDATE unlock_origins SET unlocked_at=0 WHERE origin='steam'", []).unwrap();
        let new = split(&db, steam).unwrap();
        assert_eq!(state(&db, new)[0].2, Some(100));
    }

    /// Jogo sem loja com o número errado (99): "WON" ganha, "LOCKED" não.
    fn wrong_number() -> (Db, i64) {
        use crate::db::achievements::record_unlock;
        let db = Db::open_in_memory().unwrap();
        let (game, _) = attach(&db, NewSource::new("manual", "a", "Jogo 99"), "Jogo 99", Some(99)).unwrap();
        db.conn()
            .execute_batch(&format!(
                "INSERT INTO achievements(game_id,api_name,name,global_pct)
                 VALUES({game},'WON','W',5.0),({game},'LOCKED','L',6.0);
                 UPDATE games SET icon='i', cover='C:\\img\\steam-99-cover.jpg', hero='C:\\minha.jpg' WHERE id={game};"
            ))
            .unwrap();
        record_unlock(&db, game, "WON", 100, "emu").unwrap();
        crate::db::settings::set(&db, &format!("steamAchievements:{game}:99"), &1).unwrap();
        (db, game)
    }

    fn keys(db: &Db) -> i64 {
        db.conn()
            .query_row("SELECT count(*) FROM settings WHERE key LIKE 'steamAchievements:%'", [], |r| r.get(0))
            .unwrap()
    }

    #[test]
    fn changing_the_number_keeps_what_was_earned() {
        let (db, game) = wrong_number();
        assert_eq!(set_appid(&db, game, 620, None).unwrap(), game);
        let rows = crate::db::achievements::for_game(&db, game).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!((rows[0].api_name.as_str(), rows[0].unlocked_at, rows[0].global_pct), ("WON", Some(100), None));
        let row = games::get(&db, game).unwrap();
        assert_eq!((row.steam_appid, row.icon, row.cover), (Some(620), None, None));
        assert_eq!(row.hero.as_deref(), Some("C:\\minha.jpg"));
        assert_eq!(row.name, "Jogo 620");
        assert_eq!(keys(&db), 0);
    }

    #[test]
    fn the_name_changes_only_when_it_comes_and_a_chosen_cover_stays() {
        let (db, game) = wrong_number();
        db.conn().execute("UPDATE games SET name='Meu', cover='https://x/c.jpg' WHERE id=?", [game]).unwrap();
        set_appid(&db, game, 620, None).unwrap();
        assert_eq!(games::get(&db, game).unwrap().name, "Meu");
        set_appid(&db, game, 621, Some("Portal 2")).unwrap();
        let row = games::get(&db, game).unwrap();
        assert_eq!((row.name.as_str(), row.norm_name.as_str()), ("Portal 2", "portal2"));
        assert_eq!(row.cover.as_deref(), Some("https://x/c.jpg"));
    }

    #[test]
    fn store_games_keep_their_number() {
        let db = Db::open_in_memory().unwrap();
        for kind in ["steam", "epic", "gog"] {
            let (game, _) = attach(&db, NewSource::new(kind, kind, kind), kind, None).unwrap();
            let e = set_appid(&db, game, 620, None).unwrap_err().to_string();
            assert!(e.contains("Este jogo já vem de uma loja."), "{e}");
        }
        assert!(set_appid(&db, 99, 620, None).is_err());
    }

    /// Dois jogos com a conquista "a" repetida (caixa diferente) e uma própria cada.
    fn twins() -> (Db, i64, i64) {
        use crate::db::achievements::{mark_notified, record_unlock};
        let db = Db::open_in_memory().unwrap();
        let (one, _) = attach(&db, NewSource::new("manual", "a", "Um"), "Um", Some(620)).unwrap();
        let (two, _) = attach(&db, NewSource::new("folder", "b", "Dois"), "Dois", None).unwrap();
        db.conn()
            .execute_batch(&format!(
                "INSERT INTO achievements(game_id,api_name,name) VALUES({one},'A','A'),({one},'ONE','One'),
                   ({two},'a','Nome'),({two},'TWO','Two');
                 INSERT INTO sessions(game_id,started_at,ended_at) VALUES({one},0,60),({two},100,160);
                 INSERT INTO steam_playtime VALUES({two},30,1);
                 UPDATE games SET favorite_rank=1, rating=2 WHERE id={one};
                 UPDATE games SET favorite_rank=3, finished=1, rating=5 WHERE id={two};"
            ))
            .unwrap();
        record_unlock(&db, one, "A", 200, "emu").unwrap();
        record_unlock(&db, one, "ONE", 5, "emu").unwrap();
        record_unlock(&db, two, "a", 100, "emu").unwrap();
        record_unlock(&db, two, "a", 300, "gog").unwrap();
        let first = crate::db::achievements::for_game(&db, one).unwrap()[0].id;
        mark_notified(&db, first).unwrap();
        (db, one, two)
    }

    fn check_joined(db: &Db, kept: i64, gone: i64) {
        assert!(games::get(db, gone).is_err());
        assert_eq!(games::sources_of(db, kept).unwrap().len(), 2);
        let rows = crate::db::achievements::for_game(db, kept).unwrap();
        assert_eq!(rows.len(), 3);
        let a = rows.iter().find(|r| r.api_name.eq_ignore_ascii_case("a")).unwrap();
        assert_eq!((a.name.as_str(), a.origin.as_deref(), a.unlocked_at, a.notified), ("Nome", Some("gog"), Some(100), true));
        let origins: Vec<_> = a.origins.iter().map(|o| (o.origin.as_str(), o.unlocked_at)).collect();
        assert_eq!(origins, [("gog", 300), ("emu", 100)]);
        assert_eq!(games::minutes(db, kept).unwrap(), 32);
        assert!(games::get(db, kept).unwrap().finished);
    }

    #[test]
    fn joins_the_game_without_a_number_into_the_one_that_has_it() {
        let (db, one, two) = twins();
        assert_eq!(set_appid(&db, two, 620, None).unwrap(), one);
        check_joined(&db, one, two);
        let row = games::get(&db, one).unwrap();
        assert_eq!((row.favorite_rank, row.rating), (Some(1), Some(2)));
    }

    #[test]
    fn joins_in_the_other_direction_too() {
        let (db, one, two) = twins();
        db.conn()
            .execute_batch(&format!(
                "UPDATE games SET steam_appid=NULL WHERE id={one};
                 UPDATE games SET steam_appid=620, rating=NULL, favorite_rank=NULL WHERE id={two};"
            ))
            .unwrap();
        assert_eq!(set_appid(&db, one, 620, None).unwrap(), two);
        check_joined(&db, two, one);
        let row = games::get(&db, two).unwrap();
        assert_eq!((row.favorite_rank, row.rating), (Some(1), Some(2)));
    }

    #[test]
    fn the_joined_game_is_hidden_only_if_both_were() {
        for (first, second, hidden) in [(true, false, false), (false, true, false), (true, true, true)] {
            let (db, one, two) = twins();
            db.conn().execute("UPDATE games SET hidden=? WHERE id=?", params![first, one]).unwrap();
            db.conn().execute("UPDATE games SET hidden=? WHERE id=?", params![second, two]).unwrap();
            set_appid(&db, two, 620, None).unwrap();
            assert_eq!(games::get(&db, one).unwrap().hidden, hidden, "{first} {second}");
        }
    }

    #[test]
    fn a_new_save_of_a_replaced_number_goes_to_its_only_owner() {
        let db = Db::open_in_memory().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let add = |key: &str| {
            let mut s = NewSource::new("manual", key, key);
            s.install_dir = Some(tmp.path().join(key).display().to_string());
            attach(&db, s, key, None).unwrap().0
        };
        let (one, two, wrong) = (add("a"), add("b"), add("c"));
        // O número veio de arquivo ou save (gravado pelo `attach`); no terceiro, a pessoa escolheu.
        for (game, number) in [(one, 10), (two, 11)] {
            db.conn().execute("UPDATE games SET steam_appid=? WHERE id=?", params![number, game]).unwrap();
        }
        set_appid(&db, wrong, 30, None).unwrap();
        let outside = tmp.path().join("AppData").join("achievements.json");
        let save = |emu: &str, appid| attach_save(&db, emu, appid, &outside, &format!("Jogo {appid}")).unwrap().0;
        let all = [one, two, wrong];
        // Ninguém teve o número: jogo novo.
        assert!(!all.contains(&save("goldberg", 99)));
        set_appid(&db, one, 20, None).unwrap();
        assert_eq!(save("goldberg", 10), one);
        set_appid(&db, wrong, 31, None).unwrap();
        assert!(!all.contains(&save("goldberg", 30)));
        // Dois já tiveram: sem como escolher um save novo; o que já era de um continua dele.
        db.conn().execute("UPDATE games SET steam_appid=10 WHERE id=?", [two]).unwrap();
        set_appid(&db, two, 21, None).unwrap();
        assert!(!all.contains(&save("codex", 10)));
        assert_eq!(save("goldberg", 10), one);
    }

    #[test]
    fn an_old_source_of_a_wrong_number_leaves_the_game() {
        let db = Db::open_in_memory().unwrap();
        let (game, _) = attach(&db, NewSource::new("manual", "a", "Meu"), "Meu", None).unwrap();
        set_appid(&db, game, 30, None).unwrap();
        attach(&db, NewSource::new("emu", "goldberg:30", "Meu"), "Meu", Some(30)).unwrap();
        set_appid(&db, game, 31, None).unwrap();
        let file = Path::new(r"C:\AppData\30\achievements.json");
        assert_ne!(attach_save(&db, "goldberg", 30, file, "Jogo 30").unwrap().0, game);
        assert_eq!(games::sources_of(&db, game).unwrap().len(), 1);
    }

    #[test]
    fn a_join_renames_the_own_save_origin() {
        let db = Db::open_in_memory().unwrap();
        let (one, _) = attach(&db, NewSource::new("manual", "a", "Um"), "Um", Some(10)).unwrap();
        attach(&db, NewSource::new("emu", "goldberg:10", "Um"), "Um", Some(10)).unwrap();
        let (two, _) = attach(&db, NewSource::new("folder", "b", "Dois"), "Dois", Some(20)).unwrap();
        set_appid(&db, one, 30, None).unwrap();
        attach_save(&db, "goldberg", 10, Path::new(r"C:\AppData\x.json"), "Um").unwrap();
        assert_eq!(set_appid(&db, one, 20, None).unwrap(), two);
        let keys: Vec<String> = games::sources_of(&db, two)
            .unwrap()
            .into_iter()
            .filter(|s| s.kind == "emu")
            .map(|s| s.store_id)
            .collect();
        assert_eq!(keys, [format!("goldberg:10@{two}")]);
    }

    #[test]
    fn splitting_the_folder_origin_copies_the_replaced_numbers() {
        let db = Db::open_in_memory().unwrap();
        let (game, _) = attach(&db, NewSource::new("manual", "a", "Meu"), "Meu", Some(10)).unwrap();
        let (_, folder) = attach(&db, NewSource::new("folder", "b", "Meu"), "Meu", Some(10)).unwrap();
        set_appid(&db, game, 20, None).unwrap();
        let new = split(&db, folder).unwrap();
        assert_eq!(replaced_appids(&db.conn(), new).unwrap(), [10]);
    }

    #[test]
    fn a_separated_save_origin_keeps_receiving_its_saves() {
        for inside in [false, true] {
            let db = Db::open_in_memory().unwrap();
            let tmp = tempfile::tempdir().unwrap();
            let mut src = NewSource::new("manual", "m", "Meu");
            src.install_dir = Some(tmp.path().join("Meu").display().to_string());
            let (game, _) = attach(&db, src, "Meu", Some(10)).unwrap();
            let (_, emu) = attach(&db, NewSource::new("emu", "goldberg:10", "Meu"), "Meu", Some(10)).unwrap();
            set_appid(&db, game, 20, None).unwrap();
            let new = split(&db, emu).unwrap();
            let file = tmp.path().join(if inside { "Meu" } else { "AppData" }).join("x.json");
            assert_eq!(attach_save(&db, "goldberg", 10, &file, "Meu").unwrap(), (new, emu), "{inside}");
            assert_eq!(games::sources_of(&db, game).unwrap().len(), 1);
        }
    }

    #[test]
    fn a_confirmation_of_another_number_is_not_noted() {
        let db = Db::open_in_memory().unwrap();
        let (game, _) = attach(&db, NewSource::new("manual", "m", "Meu"), "Meu", Some(10)).unwrap();
        mark_confirmed(&db, game, 30, false).unwrap();
        assert_eq!(read_key::<Option<u32>>(&db.conn(), &chosen_key(game)).unwrap(), None);
    }

    #[test]
    fn a_join_drops_the_spare_own_origin() {
        let db = Db::open_in_memory().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let add = |k: &str| {
            let mut s = NewSource::new("manual", k, k);
            s.install_dir = Some(tmp.path().join(k).display().to_string());
            let game = attach(&db, s, k, Some(10)).unwrap().0;
            set_appid(&db, game, if k == "um" { 20 } else { 30 }, None).unwrap();
            attach_save(&db, "goldberg", 10, &tmp.path().join(k).join("x.json"), k).unwrap();
            game
        };
        let one = add("um");
        let two = add("dois");
        assert_eq!(set_appid(&db, two, 20, None).unwrap(), one);
        let keys: Vec<String> = games::sources_of(&db, one)
            .unwrap()
            .into_iter()
            .filter(|s| s.kind == "emu")
            .map(|s| s.store_id)
            .collect();
        assert_eq!(keys, [format!("goldberg:10@{one}")]);
    }

    #[test]
    fn swapping_and_splitting_wait_for_a_read_in_progress() {
        let db = std::sync::Arc::new(Db::open_in_memory().unwrap());
        let (game, _) = attach(&db, NewSource::new("manual", "m", "Meu"), "Meu", Some(10)).unwrap();
        let (_, other) = attach(&db, NewSource::new("folder", "f", "Meu"), "Meu", Some(10)).unwrap();
        for swap in [true, false] {
            let reading = crate::watcher::hold_scans();
            let (tx, rx) = std::sync::mpsc::channel();
            let db = db.clone();
            let change = std::thread::spawn(move || {
                if swap {
                    set_appid(&db, game, 20, None).unwrap();
                } else {
                    split(&db, other).unwrap();
                }
                tx.send(()).unwrap();
            });
            assert!(rx.recv_timeout(std::time::Duration::from_millis(300)).is_err(), "{swap}");
            drop(reading);
            change.join().unwrap();
        }
    }

    #[test]
    fn a_joined_game_leaves_no_settings_behind() {
        let (db, one, two) = twins();
        leave_settings(&db, two);
        set_appid(&db, two, 620, None).unwrap();
        assert!(games::get(&db, two).is_err());
        assert_eq!(settings_of(&db, two), 0);
        assert_ne!(one, two);
    }

    #[test]
    fn split_games_are_not_joined_again() {
        let (db, _, two) = twins();
        db.conn().execute("UPDATE sources SET no_merge=1 WHERE game_id=?", [two]).unwrap();
        let e = set_appid(&db, two, 620, None).unwrap_err().to_string();
        assert!(e.contains("Você separou estes jogos antes"), "{e}");
        assert_eq!(games::get(&db, two).unwrap().steam_appid, None);
    }

    #[test]
    fn split_source_is_not_merged_again() {
        let db = Db::open_in_memory().unwrap();
        let s = NewSource::new("steam", "42", "A");
        let (old, id) = attach(&db, s.clone(), "A", Some(42)).unwrap();
        attach(&db, NewSource::new("emu", "e", "A"), "A", Some(42)).unwrap();
        db.conn()
            .execute(
                "INSERT INTO achievements(game_id,api_name,name) VALUES (?,?,?)",
                params![old, "X", "X"],
            )
            .unwrap();
        crate::db::achievements::record_unlock(&db, old, "X", 42, "steam").unwrap();
        db.conn().execute("UPDATE games SET icon='i.ico' WHERE id=?", [old]).unwrap();
        let new = split(&db, id).unwrap();
        assert_ne!(new, old);
        assert_eq!(games::get(&db, new).unwrap().icon.as_deref(), Some("i.ico"));
        assert_eq!(attach(&db, s, "A", Some(42)).unwrap(), (new, id));
        assert_eq!(
            crate::db::achievements::for_game(&db, new).unwrap().len(),
            1
        );
        assert_eq!(
            attach(&db, NewSource::new("gog", "g", "A"), "A", None)
                .unwrap()
                .0,
            old
        );
    }
}
