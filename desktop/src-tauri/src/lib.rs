mod commands;
mod db;
mod error;
mod models;
#[cfg(desktop)]
mod tray;

use tauri::Manager;

/// iOS shrinks the web view by the safe areas by default, and the CSS adds
/// safe-area space as well, which left an empty band under the tab bar. Let the
/// page fill the screen; the CSS keeps content clear of the notch and home bar.
#[cfg(target_os = "ios")]
fn fill_screen(app: &tauri::App) {
    use objc2::{msg_send, runtime::AnyObject};
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let _ = window.with_webview(|webview| unsafe {
        let wk = webview.inner() as *mut AnyObject;
        if wk.is_null() {
            return;
        }
        let scroll: *mut AnyObject = msg_send![wk, scrollView];
        if !scroll.is_null() {
            // UIScrollViewContentInsetAdjustmentNever
            let never: isize = 2;
            let _: () = msg_send![scroll, setContentInsetAdjustmentBehavior: never];
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init());

    // The tray, launch at login, window state and close-to-tray only exist on
    // the desktop. Mobile builds leave them out entirely.
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let minimize = window
                    .app_handle()
                    .try_state::<commands::AppState>()
                    .and_then(|state| state.db.minimize_to_tray().ok())
                    .unwrap_or(true);
                if minimize {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        });

    builder
        .setup(|app| {
            #[cfg(desktop)]
            let dir = db::default_data_dir();
            #[cfg(mobile)]
            let dir = app.path().app_data_dir()?;

            let db = db::Db::open_at(dir)?;
            let _ = db.auto_backup();
            let dir = db.dir().to_path_buf();
            app.manage(commands::AppState { db, dir });

            #[cfg(desktop)]
            tray::setup(app)?;
            #[cfg(target_os = "ios")]
            fill_screen(app);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::bootstrap,
            commands::get_day,
            commands::toggle_completion,
            commands::toggle_step,
            commands::add_step,
            commands::rename_step,
            commands::delete_step,
            commands::range_summary,
            commands::completions_range,
            commands::list_habits,
            commands::list_archived_habits,
            commands::create_habit,
            commands::rename_habit,
            commands::reorder_habits,
            commands::archive_habit,
            commands::restore_habit,
            commands::delete_habit,
            commands::get_settings,
            commands::update_settings,
            commands::streak,
            commands::stats,
            commands::get_note,
            commands::set_note,
            commands::export_to,
            commands::export_to_documents,
            commands::import_from,
            commands::backup_now,
            commands::import_legacy
        ])
        .run(tauri::generate_context!())
        .expect("error while running span");
}
