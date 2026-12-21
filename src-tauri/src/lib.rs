mod auto_annotate;
mod commands;
mod converter;
mod database;
mod fastq;
mod pipeline;
mod primer3;
mod sanger;
mod seq_core;
mod sqlite_ffi;
mod tool_manager;

use std::path::PathBuf;
use std::sync::Mutex;
use tauri::Manager;

pub struct DbState {
    pub db_path: Mutex<PathBuf>,
}

impl DbState {
    pub(crate) fn path(&self) -> Result<PathBuf, String> {
        self.db_path
            .lock()
            .map(|g| g.clone())
            .map_err(|_| "Failed to acquire DB path lock".to_string())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            commands::analysis::parse_and_detect,
            commands::analysis::run_msa,
            commands::analysis::run_alignment_pipeline,
            commands::files::prompt_save_path,
            commands::files::save_file_with_dialog,
            commands::files::save_file_direct,
            commands::files::read_file_direct,
            commands::files::read_file_binary,
            commands::files::close_app,
            commands::analysis::design_primers,
            commands::files::list_bio_formats,
            commands::files::convert_bio_sequence,
            commands::files::parse_bio_file_text,
            commands::files::convert_bio_batch,
            commands::files::prompt_open_files_for_conversion,
            commands::files::prompt_select_output_dir,
            commands::db::db_get_stats,
            commands::db::db_index_folder,
            commands::db::db_pick_and_index_folder,
            commands::db::db_remove_folder,
            commands::db::db_clear_library,
            commands::db::db_upsert_sequence,
            commands::db::db_search,
            commands::db::db_get_sequence_by_id,
            commands::analysis::get_auto_annotate_stats,
            commands::analysis::auto_annotate_sequence,
            commands::analysis::sanger_pick_ab1_file,
            commands::analysis::sanger_analyze_ab1_path,
            commands::analysis::sanger_analyze_ab1_bytes,
            commands::analysis::sanger_align_to_reference,
            commands::analysis::fastq_pick_file,
            commands::analysis::fastq_is_multiread,
            commands::analysis::fastq_inspect_path,
            commands::analysis::fastq_inspect_bytes,
            commands::analysis::fastq_query_reads,
            commands::analysis::fastq_map_to_reference,
            commands::analysis::get_aligner_capabilities,
            commands::analysis::run_alignment_pipeline_v2,
            commands::history::history_record_checkpoint,
            commands::history::history_list_checkpoints,
            commands::history::history_get_checkpoint,
            commands::history::history_migrate_doc_key,
            commands::tools::tools_get_status,
            commands::tools::tools_download_component,
            commands::tools::tools_download_from_url,
            commands::tools::tools_import_local,
            commands::tools::tools_remove_component,
            commands::tools::tools_pick_local_source
        ])
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("VectorEditorKart"));
            tool_manager::init_app_data_dir(data_dir.clone());
            let db_file = data_dir.join("library.sqlite");
            let _ = database::with_db(&db_file, |_| Ok(()));
            app.manage(DbState {
                db_path: Mutex::new(db_file),
            });

            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
