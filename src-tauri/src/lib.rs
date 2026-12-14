//! Social Sync core: the Rust side of the Tauri app.

mod commands;
mod fetch;
mod net;
mod sources;
// Public so the engine is linked into the app before the speech commands call it.
pub mod speech;
mod storage;

use tauri::Manager;

/// Starts the Tauri application. Also the mobile entry point.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // whisper.cpp prints as it loads and listens; nobody should see that.
    speech::silence_engine_logs();

    let builder = tauri::Builder::default();

    // Opening ncs.io in the system browser and showing a saved export in its folder need the
    // opener, on every platform. Its permissions are scoped in the capabilities.
    let builder = builder.plugin(tauri_plugin_opener::init());

    // Saving a copy of an export and picking files in place need dialogs and file writing; only
    // desktop has them.
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init());

    builder
        .setup(|app| {
            let root = app.path().app_data_dir()?;
            let picks = std::env::var(commands::AUTOMATION_PICKS_VAR).ok();
            app.manage(commands::StorageState::new(root, picks.as_deref()));
            let origin = std::env::var(net::AUTOMATION_ORIGIN_VAR).ok();
            let config = net::NetConfig::new(origin.as_deref());
            app.manage(sources::Sources::new(config)?);
            app.manage(fetch::FetchState::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::project_list,
            commands::project_load,
            commands::project_save,
            commands::project_rename,
            commands::project_delete,
            commands::project_save_poster,
            commands::media_pick,
            commands::media_import_begin,
            commands::media_import_append,
            commands::media_import_finish,
            commands::media_import_cancel,
            commands::media_locate,
            commands::media_read,
            commands::media_sweep,
            commands::image_search,
            commands::image_thumbnail,
            commands::automation_origin,
            commands::media_fetch,
            commands::media_fetch_cancel,
            commands::media_discard,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
