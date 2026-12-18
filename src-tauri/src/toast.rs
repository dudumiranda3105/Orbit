use crate::{
    commands::{AchievementView, Settings},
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
        game_name: "Orbit".into(),
        name: "Primeira órbita".into(),
        api_name: "ORBIT".into(),
        description: String::new(),
        icon: None,
        icon_gray: None,
        global_pct: Some(4.1),
        unlocked_at: Some(chrono::Utc::now().timestamp()),
        origin: Some("steam".into()),
    }
}
/// Aviso único para um lote grande de desbloqueios (`id` -1 marca o aviso agrupado).
pub fn grouped(game_name: &str, count: usize) -> AchievementView {
    AchievementView {
        id: -1,
        game_name: game_name.into(),
        name: format!("{count} conquistas desbloqueadas"),
        api_name: String::new(),
        origin: None,
        global_pct: None,
        unlocked_at: Some(chrono::Utc::now().timestamp()),
        ..example()
    }
}
fn rarity(a: &AchievementView) -> String {
    if a.origin.as_deref() == Some("emu") {
        return "Emulador, sem estatística global".into();
    }
    match a.global_pct {
        Some(p) => format!(
            "{}{}% dos jogadores",
            if p <= 20. { "Rara, " } else { "" },
            format!("{p:.1}").replace('.', ",")
        ),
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
static NEXT_FREE: std::sync::Mutex<Option<std::time::Instant>> = std::sync::Mutex::new(None);
/// Quanto esperar para exibir um cartão sem cobrir o anterior; reserva o próximo espaço livre.
fn schedule(
    free: &mut std::time::Instant,
    now: std::time::Instant,
    card: std::time::Duration,
) -> std::time::Duration {
    let start = (*free).max(now);
    *free = start + card;
    start - now
}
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
            eprintln!("Orbit: {e}");
        }
    }
    if !s.notify_card && !s.notify_sound {
        return Ok(());
    }
    let now = std::time::Instant::now();
    let delay = {
        let mut free = NEXT_FREE.lock().unwrap_or_else(|e| e.into_inner());
        let mut at = free.unwrap_or(now);
        let d = schedule(&mut at, now, std::time::Duration::from_secs(CARD_SECS));
        *free = Some(at);
        d
    };
    if delay.is_zero() {
        return present(app, ach, s);
    }
    let (app, ach, s) = (app.clone(), ach.clone(), s.clone());
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(delay).await;
        if let Err(e) = present(&app, &ach, &s) {
            eprintln!("Orbit: {e}");
        }
    });
    Ok(())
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
                area.size.width as i32 - (404. * scale).round() as i32
            };
        let y = area.position.y
            + if s.notify_position == "top-right" {
                (24. * scale).round() as i32
            } else {
                area.size.height as i32 - (120. * scale).round() as i32
            };
        win.set_position(PhysicalPosition::new(x, y)).map_err(err)?;
        win.set_ignore_cursor_events(true).map_err(err)?;
    }
    visible(&win, s.notify_card, token)?;
    app.emit_to(
        "toast",
        "toast-show",
        serde_json::json!({"ach":ach,"accent":s.accent,"theme":s.theme,"sound":s.notify_sound}),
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
        let t0 = std::time::Instant::now();
        let mut free = t0;
        let d = std::time::Duration::from_secs(6);
        assert_eq!(schedule(&mut free, t0, d), std::time::Duration::ZERO);
        assert_eq!(schedule(&mut free, t0, d), d);
        assert_eq!(schedule(&mut free, t0, d), d * 2);
        let later = t0 + d * 10;
        assert_eq!(schedule(&mut free, later, d), std::time::Duration::ZERO);
    }
    #[test]
    fn grouped_notice_names_count_and_game() {
        let g = grouped("Jogo", 7);
        assert_eq!(g.name, "7 conquistas desbloqueadas");
        assert_eq!(g.game_name, "Jogo");
        assert_eq!(g.id, -1);
    }
    #[test]
    fn native_rarity() {
        let mut a = example();
        assert_eq!(rarity(&a), "Rara, 4,1% dos jogadores");
        a.origin = Some("emu".into());
        assert_eq!(rarity(&a), "Emulador, sem estatística global");
    }
}
