pub mod assets;
pub mod convert14;
pub mod convert16;
pub mod gta5;
pub mod col_index;
pub mod commands;
pub mod custom_models;
pub mod diagnostic;
pub mod db;
pub mod error;
pub mod ide_catalog;
pub mod img_discovery;
pub mod resolver;
pub mod models;
pub mod scenes;
pub mod templates;

use std::sync::atomic::AtomicBool;
use std::sync::Mutex;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let database = db::init(app.handle())?;
            // Any run left in `running` state from a previous session is marked
            // failed so the UI never shows a stuck import.
            if let Ok(conn) = database.lock() {
                let _ = crate::assets::store::fail_stale_runs(&conn);
            }
            app.manage(Mutex::new(database));
            app.manage(AtomicBool::new(false));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::db_status,
            commands::search_objects,
            commands::get_object,
            commands::list_categories,
            commands::scan_img_archive,
            commands::import_ide_file,
            commands::cancel_import,
            commands::asset_overview,
            commands::list_img_entries,
            commands::list_ide_models,
            commands::probe_img_entry,
            commands::decode_dff_entry,
            commands::decode_txd_entry,
            commands::decode_col_entry,
            commands::collision_payload,
            commands::convert_entry_to_glb,
            commands::list_conversions,
            commands::explorer_models,
            commands::model_details,
            commands::ensure_glb,
            commands::read_glb_bytes,
            commands::glb_texture_info,
            commands::texture_thumbnail,
            commands::texture_image,
            commands::texture_browser,
            commands::glb_cache_info,
            commands::clear_glb_cache,
            commands::favorites_list,
            commands::favorites_toggle,
            commands::pawn_preset_save,
            commands::pawn_preset_list,
            commands::pawn_preset_delete,
            commands::scene_list,
            commands::scene_create,
            commands::scene_load,
            commands::scene_save,
            commands::scene_rename,
            commands::scene_duplicate,
            commands::scene_delete,
            commands::scene_bookmarks_save,
            commands::scene_remove_buildings_save,
            commands::scene_draft_save,
            commands::scene_draft_list,
            commands::scene_draft_load,
            commands::scene_draft_clear,
            commands::scene_export_preset_save,
            commands::export_preset_global_load,
            commands::scene_export_history_record,
            commands::group_template_list,
            commands::group_template_save,
            commands::group_template_rename,
            commands::group_template_delete,
            commands::export_pawn_file,
            commands::export_folder_get,
            commands::export_folder_set,
            commands::export_folder_reset,
            commands::ide_discover,
            commands::ide_latest_discovery,
            commands::ide_coverage,
            commands::img_discover,
            commands::img_scan_batch,
            commands::img_discovery_report,
            commands::backfill_col_index,
            commands::relink_col_relations,
            commands::col_link_report,
            commands::resolver_decisions,
            commands::resolver_report,
            commands::export_resolver_report,
            commands::model_diagnostic,
            commands::corpus_report,
            commands::corpus_benchmark,
            commands::gta5_open_path,
            commands::gta5_inspect_path,
            commands::gta5_convert_inspect,
            commands::gta5_convert_export,
            commands::gta5_convert_batch,
            commands::gta5_convert_cancel,
            commands::gta5_convert_benchmark,
            commands::gta5_mlo_load,
            commands::convert16_analyze,
            commands::convert16_export,
            commands::convert16_batch,
            commands::convert16_cancel,
            commands::convert16_benchmark,
            custom_models::custom_models_scan,
            custom_models::custom_model_payload,
            custom_models::custom_collision_load,
            custom_models::custom_collision_save,
        ])
        .run(tauri::generate_context!())
        .expect("failed to run GTA SA-MP Object Explorer");
}
