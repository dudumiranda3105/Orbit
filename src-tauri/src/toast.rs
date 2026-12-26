use crate::{
    artwork,
    commands::{AchievementView, Runtime, Settings},
    db::{games, Db},
    AppError, AppResult,
};
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition};
use tauri_plugin_notification::NotificationExt;
static GENERATION: AtomicU64 = AtomicU64::new(0);
pub fn example() -> AchievementView {
    AchievementView {
        id: 0,
        game_id: 0,
        count: 1,
        game_name: "Orbit".into(),
        name: "Primeira órbita".into(),
        api_name: "ORBIT".into(),
        description: String::new(),
        icon: None,
        icon_gray: None,
        global_pct: Some(4.1),
        unlocked_at: Some(chrono::Utc::now().timestamp()),
        origin: Some("steam".into()),
        origins: vec![],
        hidden: false,
        game_unlocked: Some(27),
        game_total: Some(44),
    }
}
/// Aviso único para um lote grande de desbloqueios (`id` -1 marca o aviso agrupado).
pub fn grouped(game_name: &str, count: usize) -> AchievementView {
    AchievementView {
        id: -1,
        count,
        game_name: game_name.into(),
        name: format!("{count} conquistas desbloqueadas"),
        api_name: String::new(),
        origin: None,
        origins: vec![],
        global_pct: None,
        unlocked_at: Some(chrono::Utc::now().timestamp()),
        game_unlocked: None,
        game_total: None,
        ..example()
    }
}
fn rarity(a: &AchievementView) -> String {
    match a.global_pct {
        Some(p) => format!(
            "{}{}% dos jogadores",
            if p <= 20. { "Rara, " } else { "" },
            format!("{p:.1}").replace('.', ",")
        ),
        None if a.origin.as_deref() == Some("emu") => "Sem loja, sem estatística global".into(),
        None => "Sem estatística global".into(),
    }
}
fn err(e: impl std::fmt::Display) -> AppError {
    AppError::Parse(e.to_string())
}
// Tauri usa SW_SHOW ao reexibir uma janela oculta e pode ativá-la mesmo sem foco inicial.
fn visible(win: &tauri::WebviewWindow, show: bool, token: u64) -> AppResult<()> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE, SW_SHOWNOACTIVATE};
    let window = win.clone();
    win.run_on_main_thread(move || {
        if GENERATION.load(Ordering::SeqCst) != token {
            return;
        }
        if let Ok(hwnd) = window.hwnd() {
            // SAFETY: HWND desta janela, usado na thread de UI enquanto a janela existe.
            unsafe {
                ShowWindow(hwnd.0, if show { SW_SHOWNOACTIVATE } else { SW_HIDE });
            }
        }
    })
    .map_err(err)
}
const CARD_SECS: u64 = 6;
#[derive(Default)]
struct CardQueue {
    cards: std::collections::VecDeque<(AchievementView, Settings)>,
    running: bool,
}
impl CardQueue {
    fn push(&mut self, a: &AchievementView, s: &Settings) -> bool {
        if !s.notify_card {
            return false;
        }
        if self.cards.len() >= 10 {
            if let Some((last, _)) = self.cards.back_mut() {
                *last = grouped("Orbit", last.count.saturating_add(a.count));
            }
        } else {
            self.cards.push_back((a.clone(), s.clone()));
        }
        !std::mem::replace(&mut self.running, true)
    }
    fn next(&mut self) -> Option<(AchievementView, Settings)> {
        let item = self.cards.pop_front();
        if item.is_none() {
            self.running = false
        }
        item
    }
}
static QUEUE: std::sync::LazyLock<std::sync::Mutex<CardQueue>> =
    std::sync::LazyLock::new(Default::default);
pub fn show(app: &AppHandle, ach: &AchievementView, s: &Settings) -> AppResult<()> {
    if s.notify_windows {
        if let Err(e) = app
            .notification()
            .builder()
            .title(if ach.id == -1 {
                ach.name.clone()
            } else {
                format!("Conquista desbloqueada: {}", ach.name)
            })
            .body(if ach.id == -1 {
                ach.game_name.clone()
            } else {
                format!("{}, {}", ach.game_name, rarity(ach))
            })
            .show()
        {
            log_error!("Orbit: {e}");
        }
    }
    if !s.notify_card {
        if s.notify_sound {
            app.emit_to("toast", "toast-sound", ()).map_err(err)?;
        }
        return Ok(());
    }
    if QUEUE.lock().unwrap_or_else(|e| e.into_inner()).push(ach, s) {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                let next = QUEUE.lock().unwrap_or_else(|e| e.into_inner()).next();
                let Some((a, s)) = next else { break };
                if let Err(e) = present(&app, &a, &s) {
                    log_error!("Orbit: {e}");
                    continue;
                }
                tokio::time::sleep(std::time::Duration::from_secs(CARD_SECS)).await;
            }
        });
    }
    Ok(())
}
/// Arte do jogo para o fundo do aviso. Exemplo (0), agrupado (-1) e erro ficam sem.
fn hero_of(db: &Db, a: &AchievementView) -> Option<String> {
    if a.id <= 0 {
        return None;
    }
    let g = games::get(db, a.game_id).ok()?;
    g.hero
        .or_else(|| g.steam_appid.map(|id| artwork::steam_art(id as u32).hero))
}
fn present(app: &AppHandle, ach: &AchievementView, s: &Settings) -> AppResult<()> {
    let win = app
        .get_webview_window("toast")
        .ok_or_else(|| err("Janela de aviso ausente"))?;
    let token = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    if s.notify_card {
        let m = win
            .primary_monitor()
            .map_err(err)?
            .ok_or_else(|| err("Monitor indisponível"))?;
        let area = m.work_area();
        let scale = m.scale_factor();
        let x = area.position.x
            + if s.notify_position == "bottom-left" {
                (24. * scale).round() as i32
            } else {
                area.size.width as i32 - (424. * scale).round() as i32
            };
        let y = area.position.y
            + if s.notify_position == "top-right" {
                (24. * scale).round() as i32
            } else {
                area.size.height as i32 - (188. * scale).round() as i32
            };
        win.set_position(PhysicalPosition::new(x, y)).map_err(err)?;
        win.set_ignore_cursor_events(true).map_err(err)?;
    }
    // antes de mostrar: a janela não aparece vazia enquanto o banco responde
    let hero = app
        .try_state::<Runtime>()
        .and_then(|state| hero_of(&state.db, ach));
    visible(&win, s.notify_card, token)?;
    app.emit_to(
        "toast",
        "toast-show",
        serde_json::json!({"ach":ach,"accent":s.accent,"sound":s.notify_sound,"hero":hero}),
    )
    .map_err(err)?;
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(CARD_SECS)).await;
        if GENERATION.load(Ordering::SeqCst) == token {
            let _ = visible(&win, false, token);
        }
    });
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cards_are_queued_one_after_another() {
        let mut q = CardQueue::default();
        let s = Settings::default();
        assert!(q.push(&example(), &s));
        assert!(!q.push(&grouped("Segundo", 4), &s));
        assert_eq!(q.next().unwrap().0.id, 0);
        assert_eq!(q.next().unwrap().0.game_name, "Segundo");
        assert!(q.next().is_none());
        assert!(q.push(&example(), &s));
    }
    #[test]
    fn grouped_notice_names_count_and_game() {
        let g = grouped("Jogo", 7);
        assert_eq!(g.name, "7 conquistas desbloqueadas");
        assert_eq!(g.game_name, "Jogo");
        assert_eq!(g.id, -1);
    }
    #[test]
    fn hero_comes_from_the_game_or_its_steam_art() {
        use crate::db::games;
        let db = Db::open_in_memory().unwrap();
        let id = games::upsert_source(&db, &games::NewSource::new("gog", "1", "Jogo")).unwrap();
        let mut a = example();
        a.id = 5;
        a.game_id = id;
        assert_eq!(hero_of(&db, &a), None);
        let steam = games::GamePatch {
            steam_appid: Some(Some(570)),
            ..Default::default()
        };
        games::update(&db, id, &steam).unwrap();
        assert_eq!(hero_of(&db, &a), Some(crate::artwork::steam_art(570).hero));
        let own = games::GamePatch {
            hero: Some(Some("C:/arte.jpg".into())),
            ..Default::default()
        };
        games::update(&db, id, &own).unwrap();
        assert_eq!(hero_of(&db, &a).as_deref(), Some("C:/arte.jpg"));
        // exemplo, agrupado e jogo que não existe ficam sem arte
        a.id = 0;
        assert_eq!(hero_of(&db, &a), None);
        a.id = -1;
        assert_eq!(hero_of(&db, &a), None);
        a.id = 5;
        a.game_id = 999;
        assert_eq!(hero_of(&db, &a), None);
    }
    #[test]
    fn native_rarity() {
        let mut a = example();
        assert_eq!(rarity(&a), "Rara, 4,1% dos jogadores");
        a.origin = Some("emu".into());
        assert_eq!(rarity(&a), "Rara, 4,1% dos jogadores");
        a.global_pct = None;
        assert_eq!(rarity(&a), "Sem loja, sem estatística global");
    }
    #[test]
    fn regression_bounded_queue_and_audio_only() {
        let mut queue = CardQueue::default();
        let mut settings = Settings::default();
        settings.notify_card = false;
        assert!(!queue.push(&example(), &settings));
        assert!(queue.cards.is_empty());
        settings.notify_card = true;
        for i in 0..15 {
            let mut a = example();
            a.id = i;
            queue.push(&a, &settings);
        }
        queue.push(&grouped("Outro", 5), &settings);
        assert_eq!(queue.cards.len(), 10);
        assert_eq!(
            queue.cards.back().unwrap().0.name,
            "11 conquistas desbloqueadas"
        );
    }
    #[test]
    fn example_has_progress_and_grouped_omits_progress() {
        let ex = example();
        assert_eq!(ex.game_unlocked, Some(27));
        assert_eq!(ex.game_total, Some(44));
        let gr = grouped("Jogo", 7);
        assert_eq!(gr.game_unlocked, None);
        assert_eq!(gr.game_total, None);
    }
}
