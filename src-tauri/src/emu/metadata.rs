use super::{local_schema, store_schema, EmuSave};
use crate::{
    db::{games::norm_name, Db},
    sources::steam_api::{is_fatal_sync_error, SteamApi, SteamPublic},
    AppResult,
};
use rusqlite::params;
use std::path::Path;

pub fn near_save(db: &Db, game: i64, save: &EmuSave, root: &Path) -> AppResult<()> {
    for dir in save
        .file
        .ancestors()
        .skip(1)
        .take_while(|d| d.starts_with(root))
    {
        if let Some((id, rows)) = local_schema(dir) {
            if id.is_none_or(|v| v == save.appid) {
                store_schema(db, game, Some(save.appid), &rows)?;
                break;
            }
        }
    }
    Ok(())
}

/// Executado na sincronização, sem bloquear a leitura de saves nem importar
/// horas e desbloqueios do perfil consultado.
pub async fn enrich(
    db: &Db,
    api: Option<&SteamApi>,
    user: Option<&str>,
    public: &SteamPublic,
) -> AppResult<bool> {
    let pending = {
        let conn = db.conn();
        let mut stmt = conn.prepare(
            "SELECT g.id,g.steam_appid FROM games g
        WHERE g.steam_appid IS NOT NULL
        AND EXISTS (SELECT 1 FROM sources WHERE game_id=g.id AND kind='emu')
        AND NOT EXISTS (SELECT 1 FROM sources WHERE game_id=g.id AND kind!='emu')
        AND (g.name='Jogo '||g.steam_appid OR EXISTS
        (SELECT 1 FROM achievements WHERE game_id=g.id AND name=api_name))",
        )?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, u32>(1)?)))?;
        rows.collect::<Result<Vec<_>, _>>()?
    };
    let mut changed = false;
    for (game, id) in pending {
        let result = match api {
            Some(api) => api.game_schema(id).await,
            None => public
                .game_stats(user.unwrap_or_default(), id)
                .await
                .map(|s| (s.game_name, s.schema)),
        };
        let (title, rows) = match result {
            Ok(data) => data,
            Err(e) if is_fatal_sync_error(&e) => return Err(e),
            Err(_) => continue,
        };
        let mut conn = db.conn();
        let tx = conn.transaction()?;
        if let Some(name) = title.filter(|n| !n.trim().is_empty()) {
            changed |= tx.execute(
                "UPDATE games SET name=?,norm_name=? WHERE id=? AND name=?",
                params![name, norm_name(&name), game, format!("Jogo {id}")],
            )? > 0;
        }
        for a in rows {
            if a.api_name.is_empty() {
                continue;
            }
            tx.execute("INSERT INTO achievements(game_id,api_name,name,description,icon,icon_gray)
                VALUES(?,?,?,?,?,?) ON CONFLICT(game_id,api_name COLLATE NOCASE) DO UPDATE SET
                name=CASE WHEN achievements.name=achievements.api_name THEN excluded.name ELSE achievements.name END,
                description=coalesce(nullif(achievements.description,''),excluded.description),
                icon=coalesce(achievements.icon,excluded.icon),
                icon_gray=coalesce(achievements.icon_gray,excluded.icon_gray)",
                params![game,a.api_name,a.name,a.description,a.icon,a.icon_gray])?;
            changed = true;
        }
        tx.commit()?;
    }
    Ok(changed)
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        db::{achievements, games},
        watcher::scan_achievement_folder,
    };
    use std::fs;
    fn fixture(local: bool) -> Db {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("42");
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("achievements.json"),
            r#"{"WIN":{"earned":true,"earned_time":42}}"#,
        )
        .unwrap();
        if local {
            let settings = tmp.path().join("steam_settings");
            fs::create_dir(&settings).unwrap();
            fs::write(
                settings.join("achievements.json"),
                r#"[{"name":"WIN","displayName":"Local","description":"Vitória"}]"#,
            )
            .unwrap();
        }
        let db = Db::open_in_memory().unwrap();
        scan_achievement_folder(&db, tmp.path(), true).unwrap();
        db
    }
    #[test]
    fn local_metadata() {
        let db = fixture(true);
        let rows = achievements::for_game(&db, 1).unwrap();
        assert_eq!(rows[0].name, "Local");
        assert_eq!(rows[0].description, "Vitória");
    }
    const API: &str = r#"{"game":{"gameName":"Nome Steam","availableGameStats":{"achievements":[{"name":"WIN","displayName":"Ganhou","description":"Online"}]}}}"#;
    async fn server() -> httpmock::MockServer {
        let s = httpmock::MockServer::start_async().await;
        s.mock_async(|w, t| {
            w.path("/ISteamUserStats/GetSchemaForGame/v2");
            t.status(200).body(API);
        })
        .await;
        s.mock_async(|w,t|{w.path("/profiles/123/stats/42/");t.status(200).body("<playerstats><game><gameName>Nome XML</gameName></game><achievements><achievement closed=\"0\"><apiname>WIN</apiname><name>Vitória XML</name><description>Descrição</description></achievement></achievements></playerstats>");}).await;
        s
    }
    #[tokio::test]
    async fn keyed_metadata() {
        let db = fixture(false);
        let s = server().await;
        enrich(
            &db,
            Some(&SteamApi::new(&s.base_url(), "test".into())),
            None,
            &SteamPublic::default(),
        )
        .await
        .unwrap();
        assert_eq!(games::get(&db, 1).unwrap().name, "Nome Steam");
        assert_eq!(achievements::for_game(&db, 1).unwrap()[0].name, "Ganhou");
    }
    #[tokio::test]
    async fn xml_metadata() {
        let db = fixture(false);
        let s = server().await;
        enrich(
            &db,
            None,
            Some("123"),
            &SteamPublic::new(&s.base_url(), &s.base_url()),
        )
        .await
        .unwrap();
        assert_eq!(games::get(&db, 1).unwrap().name, "Nome XML");
        assert_eq!(
            achievements::for_game(&db, 1).unwrap()[0].name,
            "Vitória XML"
        );
    }
    #[tokio::test]
    async fn preserves_edits_and_local_labels() {
        let db = fixture(true);
        let s = server().await;
        games::update(
            &db,
            1,
            &games::GamePatch {
                name: Some("Meu jogo".into()),
                ..Default::default()
            },
        )
        .unwrap();
        db.conn()
            .execute(
                "INSERT INTO achievements(game_id,api_name,name) VALUES(1,'UNKNOWN','UNKNOWN')",
                [],
            )
            .unwrap();
        enrich(
            &db,
            Some(&SteamApi::new(&s.base_url(), "test".into())),
            None,
            &SteamPublic::default(),
        )
        .await
        .unwrap();
        assert_eq!(games::get(&db, 1).unwrap().name, "Meu jogo");
        assert_eq!(achievements::for_game(&db, 1).unwrap()[0].name, "Local");
    }
}
