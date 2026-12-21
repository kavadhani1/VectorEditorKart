use crate::{database, DbState};

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn history_record_checkpoint(
    state: tauri::State<'_, DbState>,
    doc_key: String,
    file_name: String,
    label: String,
    reason: String,
    sequence_length: usize,
    feature_count: usize,
    payload_json: String,
) -> Result<database::CheckpointSummary, String> {
    let p = state.path()?;
    tauri::async_runtime::spawn_blocking(move || {
        database::record_checkpoint(
            &p,
            &doc_key,
            &file_name,
            &label,
            &reason,
            sequence_length,
            feature_count,
            &payload_json,
        )
    })
    .await
    .map_err(|e| format!("Checkpoint save task failed: {}", e))?
}

#[tauri::command]
pub async fn history_list_checkpoints(
    state: tauri::State<'_, DbState>,
    doc_key: String,
    limit: Option<usize>,
) -> Result<Vec<database::CheckpointSummary>, String> {
    let p = state.path()?;
    tauri::async_runtime::spawn_blocking(move || database::list_checkpoints(&p, &doc_key, limit))
        .await
        .map_err(|e| format!("Checkpoint list task failed: {}", e))?
}

#[tauri::command]
pub async fn history_get_checkpoint(
    state: tauri::State<'_, DbState>,
    checkpoint_id: i64,
) -> Result<database::CheckpointRecord, String> {
    let p = state.path()?;
    tauri::async_runtime::spawn_blocking(move || database::get_checkpoint(&p, checkpoint_id))
        .await
        .map_err(|e| format!("Checkpoint fetch task failed: {}", e))?
}

#[tauri::command]
pub async fn history_migrate_doc_key(
    state: tauri::State<'_, DbState>,
    old_doc_key: String,
    new_doc_key: String,
) -> Result<usize, String> {
    let p = state.path()?;
    tauri::async_runtime::spawn_blocking(move || {
        database::migrate_checkpoint_doc_key(&p, &old_doc_key, &new_doc_key)
    })
    .await
    .map_err(|e| format!("Checkpoint migration task failed: {}", e))?
}
