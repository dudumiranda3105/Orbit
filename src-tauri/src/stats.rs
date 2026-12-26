use crate::{
    db::{
        achievements::{self, AchRow},
        games, Db,
    },
    AppError, AppResult,
};
use chrono::{Local, NaiveDate, TimeZone};
use rusqlite::params;
use std::collections::BTreeMap;

#[derive(serde::Serialize)]
pub struct ActivityDay {
    pub date: String,
    pub minutes: i64,
    pub unlocks: i64,
    pub level: u8,
}
fn level(minutes: i64, unlocks: i64) -> u8 {
    match minutes {
        0 if unlocks == 0 => 0,
        ..=29 => 1,
        ..=120 => 2,
        ..=240 => 3,
        _ => 4,
    }
}
/// Mais que um dia inteiro num dia só é o total antigo da Steam, somado na primeira sincronização.
pub(crate) const MAX_DAY_MINUTES: i64 = 1440;
fn invalid_date() -> AppError {
    AppError::Parse("Intervalo de datas inválido".into())
}
pub(crate) fn day_start(date: NaiveDate) -> AppResult<i64> {
    // A meia-noite pode não existir na mudança do horário de verão.
    (0..24)
        .find_map(|hour| {
            Local
                .from_local_datetime(&date.and_hms_opt(hour, 0, 0)?)
                .earliest()
        })
        .map(|d| d.timestamp())
        .ok_or_else(invalid_date)
}
pub fn activity(db: &Db, from: NaiveDate, to: NaiveDate) -> AppResult<Vec<ActivityDay>> {
    if from > to {
        return Err(invalid_date());
    }
    let start = day_start(from)?;
    let end = day_start(to.succ_opt().ok_or_else(invalid_date)?)?;
    let mut days = BTreeMap::new();
    for date in from.iter_days().take_while(|d| *d <= to) {
        days.insert(date, (0i64, 0i64, 0i64));
    }
    let conn = db.conn();
    let mut sessions = conn
        .prepare("SELECT t.started_at,t.ended_at FROM sessions t JOIN games g ON g.id=t.game_id LEFT JOIN sources s ON t.source_id=s.id
WHERE t.started_at<?2 AND t.ended_at>?1 AND (s.kind IS NULL OR s.kind!='steam')")?;
    let mut rows = sessions.query(params![start, end])?;
    while let Some(row) = rows.next()? {
        let mut cursor = row.get::<_, i64>(0)?.max(start);
        let stop = row.get::<_, i64>(1)?.min(end);
        while cursor < stop {
            let day = Local
                .timestamp_opt(cursor, 0)
                .single()
                .ok_or_else(invalid_date)?
                .date_naive();
            let next = day_start(day.succ_opt().ok_or_else(invalid_date)?)?.min(stop);
            if next <= cursor {
                return Err(invalid_date());
            }
            days.get_mut(&day).ok_or_else(invalid_date)?.0 += next - cursor;
            cursor = next;
        }
    }
    let mut deltas = conn.prepare(
        "SELECT day,sum(minutes) FROM (SELECT day,sum(minutes) AS minutes FROM steam_deltas d JOIN games g ON g.id=d.game_id
WHERE day BETWEEN ?1 AND ?2 GROUP BY day,game_id HAVING sum(minutes)<=?3) GROUP BY day",
    )?;
    let mut rows = deltas.query(params![from.to_string(), to.to_string(), MAX_DAY_MINUTES])?;
    while let Some(row) = rows.next()? {
        if let Ok(date) = row.get::<_, String>(0)?.parse::<NaiveDate>() {
            if let Some(day) = days.get_mut(&date) {
                day.1 = row.get(1)?;
            }
        }
    }
    let mut unlocks =
        conn.prepare("SELECT unlocked_at FROM unlocks u JOIN achievements a ON a.id=u.achievement_id
                      JOIN games g ON g.id=a.game_id WHERE unlocked_at>=? AND unlocked_at<?")?;
    let mut rows = unlocks.query(params![start, end])?;
    while let Some(row) = rows.next()? {
        let day = Local
            .timestamp_opt(row.get(0)?, 0)
            .single()
            .ok_or_else(invalid_date)?
            .date_naive();
        days.get_mut(&day).ok_or_else(invalid_date)?.2 += 1;
    }
    Ok(days
        .into_iter()
        .map(|(date, (seconds, delta, unlocks))| {
            let minutes = seconds / 60 + delta;
            ActivityDay {
                date: date.to_string(),
                minutes,
                unlocks,
                level: level(minutes, unlocks),
            }
        })
        .collect())
}
pub fn year_minutes(db: &Db, year: i32) -> AppResult<i64> {
    let from = NaiveDate::from_ymd_opt(year, 1, 1).ok_or_else(invalid_date)?;
    let to = NaiveDate::from_ymd_opt(year, 12, 31).ok_or_else(invalid_date)?;
    Ok(activity(db, from, to)?.iter().map(|d| d.minutes).sum())
}
#[derive(Default, serde::Serialize)]
pub struct Totals {
    pub games: i64,
    pub finished: i64,
    pub complete: i64,
    pub achievements: i64,
    pub minutes: i64,
}
struct Summary {
    id: i64,
    finished: bool,
    minutes: i64,
    count: i64,
    earned: i64,
}
fn summaries(db: &Db) -> AppResult<Vec<Summary>> {
    let mut rows = {
        let c = db.conn();
        let mut stmt = c.prepare(
            "SELECT g.id,g.finished,count(a.id),count(u.achievement_id)
FROM games g LEFT JOIN achievements a ON a.game_id=g.id LEFT JOIN unlocks u ON u.achievement_id=a.id
WHERE g.hidden=0 GROUP BY g.id ORDER BY g.id",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(Summary {
                id: r.get(0)?,
                finished: r.get(1)?,
                minutes: 0,
                count: r.get(2)?,
                earned: r.get(3)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>()?
    };
    for row in &mut rows {
        row.minutes = games::minutes(db, row.id)?;
    }
    Ok(rows)
}
pub fn totals(db: &Db) -> AppResult<Totals> {
    let mut t = Totals::default();
    for s in summaries(db)? {
        t.games += 1;
        t.finished += i64::from(s.finished);
        t.complete += i64::from(s.count > 0 && s.earned == s.count);
        t.achievements += s.earned;
        t.minutes += s.minutes;
    }
    Ok(t)
}
pub fn avg_completion(db: &Db) -> AppResult<f64> {
    let mut n = 0;
    let mut sum = 0.;
    for s in summaries(db)?
        .iter()
        .filter(|s| s.count > 0 && s.minutes > 0)
    {
        sum += 100. * s.earned as f64 / s.count as f64;
        n += 1;
    }
    Ok(sum / n.max(1) as f64)
}
pub fn most_played(db: &Db, n: usize) -> AppResult<Vec<(i64, i64)>> {
    let mut games: Vec<_> = summaries(db)?
        .into_iter()
        .filter(|s| s.minutes > 0)
        .map(|s| (s.id, s.minutes))
        .collect();
    games.sort_by_key(|s| std::cmp::Reverse(s.1));
    games.truncate(n);
    Ok(games)
}
pub fn rarest_unlocked(db: &Db, n: usize) -> AppResult<Vec<AchRow>> {
    let mut rows = achievements::recent(db, -1, None)?;
    rows.retain(|a| a.global_pct.is_some());
    rows.sort_by(|a, b| a.global_pct.unwrap().total_cmp(&b.global_pct.unwrap()));
    rows.truncate(n);
    Ok(rows)
}
pub fn unlocks_by_origin(db: &Db) -> AppResult<Vec<(String, i64)>> {
    let c = db.conn();
    let mut stmt =
        c.prepare("SELECT origin,count(*) FROM unlocks u JOIN achievements a ON a.id=u.achievement_id
                   JOIN games g ON g.id=a.game_id GROUP BY origin ORDER BY origin")?;
    let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
    Ok(rows.collect::<Result<_, _>>()?)
}
pub struct Highlights {
    pub top_source: Option<String>,
    pub avg_minutes_per_game: f64,
    pub complete_pct: f64,
    pub complete_count: i64,
    pub rarest: Option<AchRow>,
}
pub fn highlights(db: &Db) -> AppResult<Highlights> {
    use rusqlite::OptionalExtension;
    let t = totals(db)?;
    let top_source=db.conn().query_row("SELECT kind FROM (
SELECT s.kind,sum(t.ended_at-t.started_at) AS seconds FROM sessions t JOIN sources s ON t.source_id=s.id JOIN games g ON g.id=t.game_id WHERE s.kind!='steam' AND g.hidden=0 GROUP BY s.kind
UNION ALL SELECT 'steam',sum(p.minutes)*60 FROM steam_playtime p JOIN games g ON g.id=p.game_id WHERE g.hidden=0)
WHERE seconds>0 ORDER BY seconds DESC,kind LIMIT 1",[],|r|r.get(0)).optional()?;
    let denom = t.games.max(1) as f64;
    Ok(Highlights {
        top_source,
        avg_minutes_per_game: t.minutes as f64 / denom,
        complete_pct: 100. * t.complete as f64 / denom,
        complete_count: t.complete,
        rarest: rarest_unlocked(db, 1)?.pop(),
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;
    fn fixture() -> (Db, NaiveDate, i64) {
        let db = Db::open_in_memory().unwrap();
        db.conn().execute_batch("INSERT INTO games(id,name,norm_name) VALUES(1,'A','a'),(2,'B','b'),(3,'C','c');
INSERT INTO achievements(id,game_id,api_name,name) VALUES(1,1,'x','X'),(2,1,'y','Y'),(3,2,'z','Z');").unwrap();
        let t = Local.with_ymd_and_hms(2026, 5, 2, 0, 0, 0).unwrap();
        (db, t.date_naive(), t.timestamp())
    }
    #[test]
    fn levels_follow_thresholds() {
        for (m, l) in [
            (0, 0),
            (29, 1),
            (30, 2),
            (120, 2),
            (180, 3),
            (240, 3),
            (300, 4),
        ] {
            assert_eq!(level(m, 0), l);
        }
    }
    #[test]
    fn unlock_only_day_is_level_1() {
        let (db, d, t) = fixture();
        db.conn()
            .execute("INSERT INTO unlocks VALUES(1,?,'emu',1)", [t])
            .unwrap();
        assert_eq!(activity(&db, d, d).unwrap()[0].level, 1);
    }
    #[test]
    fn steam_session_is_not_counted_again_over_its_delta() {
        let (db, d, t) = fixture();
        db.conn()
            .execute_batch("INSERT INTO sources(id,game_id,kind,store_id) VALUES(1,1,'steam','1'),(2,2,'folder','f');")
            .unwrap();
        // Jogo da Steam: sessão de 30 min e o delta de 30 min do mesmo dia.
        crate::db::sessions::insert(&db, 1, Some(1), t + 3600, t + 3600 + 1800).unwrap();
        db.conn()
            .execute(
                "INSERT INTO steam_deltas VALUES(1,?,30)",
                [d.to_string()],
            )
            .unwrap();
        // Jogo fora da Steam continua somando a sessão.
        crate::db::sessions::insert(&db, 2, Some(2), t + 7200, t + 7200 + 600).unwrap();
        assert_eq!(activity(&db, d, d).unwrap()[0].minutes, 40);
        assert_eq!(year_minutes(&db, 2026).unwrap(), 40);
    }
    #[test]
    fn delta_longer_than_a_day_is_ignored() {
        let (db, d, _) = fixture();
        let next = d.succ_opt().unwrap();
        for (game, date, minutes) in [(1, d, 1440), (2, d, 1441), (1, next, 1441), (2, next, 30)] {
            db.conn()
                .execute(
                    "INSERT INTO steam_deltas VALUES(?1,?2,?3)",
                    params![game, date.to_string(), minutes],
                )
                .unwrap();
        }
        let days = activity(&db, d, next).unwrap();
        assert_eq!((days[0].minutes, days[1].minutes), (1440, 30));
        assert_eq!(year_minutes(&db, 2026).unwrap(), 1470);
    }
    #[test]
    fn session_across_midnight_splits_minutes() {
        let (db, d, t) = fixture();
        crate::db::sessions::insert(&db, 1, None, t - 600, t + 1200).unwrap();
        let days = activity(&db, d.pred_opt().unwrap(), d).unwrap();
        assert_eq!((days[0].minutes, days[1].minutes), (10, 20));
        assert_eq!(year_minutes(&db, 2026).unwrap(), 30);
    }
    #[test]
    fn avg_completion_ignores_unplayed_and_without_achievements() {
        let (db, _, t) = fixture();
        db.conn()
            .execute("INSERT INTO unlocks VALUES(1,?,'emu',1)", [t])
            .unwrap();
        for id in [1, 3] {
            crate::db::sessions::insert(&db, id, None, t, t + 600).unwrap();
        }
        assert_eq!(avg_completion(&db).unwrap(), 50.);
    }
    #[test]
    fn highlights_rank_real_playtime_and_rare_unlocks() {
        let (db, d, t) = fixture();
        db.conn()
            .execute_batch(
                "INSERT INTO steam_playtime VALUES(1,90,1);
INSERT INTO steam_deltas VALUES(1,'2026-05-02',20);
UPDATE achievements SET global_pct=5 WHERE id=1;
INSERT INTO unlocks VALUES(1,1,'steam',1),(2,2,'emu',1);
UPDATE games SET finished=1 WHERE id=1;",
            )
            .unwrap();
        crate::db::sessions::insert(&db, 2, None, t, t + 600).unwrap();
        assert_eq!(most_played(&db, 2).unwrap(), vec![(1, 90), (2, 10)]);
        assert_eq!(activity(&db, d, d).unwrap()[0].minutes, 30);
        assert_eq!(totals(&db).unwrap().finished, 1);
        let h = highlights(&db).unwrap();
        assert_eq!(h.complete_count, 1);
        assert_eq!(h.top_source.as_deref(), Some("steam"));
        assert_eq!(h.rarest.unwrap().id, 1);
        db.conn().execute("UPDATE achievements SET global_pct=2 WHERE id=2", []).unwrap();
        // conquista de emulador também tem raridade
        assert_eq!(rarest_unlocked(&db, 1).unwrap()[0].id, 2);
        assert_eq!(
            unlocks_by_origin(&db).unwrap(),
            vec![("emu".into(), 1), ("steam".into(), 1)]
        );
    }
}
