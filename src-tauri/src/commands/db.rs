use crate::{converter, database, DbState};

#[tauri::command]
pub async fn db_get_stats(state: tauri::State<'_, DbState>) -> Result<database::LibraryStats, String> {
    let p = state.path()?;
    tauri::async_runtime::spawn_blocking(move || database::get_library_stats(&p))
        .await
        .map_err(|e| format!("Database stats task failed: {}", e))?
}

#[tauri::command]
pub async fn db_index_folder(
    state: tauri::State<'_, DbState>,
    folder_path: String,
) -> Result<database::IndexSummary, String> {
    let p = state.path()?;
    tauri::async_runtime::spawn_blocking(move || database::index_folder(&p, &folder_path))
        .await
        .map_err(|e| format!("Database index task failed: {}", e))?
}

#[tauri::command]
pub async fn db_pick_and_index_folder(
    state: tauri::State<'_, DbState>,
) -> Result<Option<database::IndexSummary>, String> {
    let p = state.path()?;
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(dir) = rfd::FileDialog::new().pick_folder() {
            let summary = database::index_folder(&p, &dir.to_string_lossy())?;
            Ok(Some(summary))
        } else {
            Ok(None)
        }
    })
    .await
    .map_err(|e| format!("Database pick/index task failed: {}", e))?
}

#[tauri::command]
pub async fn db_remove_folder(
    state: tauri::State<'_, DbState>,
    folder_path: String,
) -> Result<(), String> {
    let p = state.path()?;
    tauri::async_runtime::spawn_blocking(move || database::remove_folder(&p, &folder_path))
        .await
        .map_err(|e| format!("Database remove folder task failed: {}", e))?
}

#[tauri::command]
pub async fn db_clear_library(state: tauri::State<'_, DbState>) -> Result<(), String> {
    let p = state.path()?;
    tauri::async_runtime::spawn_blocking(move || database::clear_library(&p))
        .await
        .map_err(|e| format!("Database clear task failed: {}", e))?
}

#[tauri::command]
pub async fn db_upsert_sequence(
    state: tauri::State<'_, DbState>,
    sequence_data: converter::SequenceInput,
    file_path: Option<String>,
    file_name: String,
    format: String,
    source_kind: String,
) -> Result<i64, String> {
    let p = state.path()?;
    tauri::async_runtime::spawn_blocking(move || {
        database::upsert_single_sequence(
            &p,
            &sequence_data,
            file_path.as_deref(),
            &file_name,
            &format,
            &source_kind,
        )
    })
    .await
    .map_err(|e| format!("Database upsert task failed: {}", e))?
}

#[tauri::command]
pub async fn db_search(
    state: tauri::State<'_, DbState>,
    query: database::SearchQuery,
) -> Result<Vec<database::SearchHit>, String> {
    let p = state.path()?;
    tauri::async_runtime::spawn_blocking(move || database::search_library(&p, &query))
        .await
        .map_err(|e| format!("Database search task failed: {}", e))?
}

#[tauri::command]
pub async fn db_get_sequence_by_id(
    state: tauri::State<'_, DbState>,
    id: i64,
) -> Result<converter::SequenceInput, String> {
    let p = state.path()?;
    tauri::async_runtime::spawn_blocking(move || database::get_sequence_by_id(&p, id))
        .await
        .map_err(|e| format!("Database fetch task failed: {}", e))?
}
