use crate::tool_manager;

#[tauri::command]
pub fn tools_get_status() -> Vec<tool_manager::ToolComponentStatus> {
    tool_manager::get_all_tool_statuses()
}

#[tauri::command]
pub async fn tools_download_component(
    app: tauri::AppHandle,
    id: String,
) -> Result<tool_manager::ToolActionResult, String> {
    tauri::async_runtime::spawn_blocking(move || tool_manager::download_component(Some(&app), &id))
        .await
        .map_err(|e| format!("Tool download task failed: {}", e))?
}

#[tauri::command]
pub async fn tools_download_from_url(
    app: tauri::AppHandle,
    id: String,
    url: String,
    import_mode: Option<String>,
) -> Result<tool_manager::ToolActionResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        tool_manager::download_from_url(Some(&app), &id, &url, import_mode.as_deref())
    })
    .await
    .map_err(|e| format!("Tool URL download task failed: {}", e))?
}

#[tauri::command]
pub async fn tools_import_local(
    id: String,
    path: String,
    import_mode: Option<String>,
) -> Result<tool_manager::ToolActionResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        tool_manager::import_local_component(&id, &path, import_mode.as_deref())
    })
    .await
    .map_err(|e| format!("Tool import task failed: {}", e))?
}

#[tauri::command]
pub async fn tools_remove_component(id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || tool_manager::remove_component(&id))
        .await
        .map_err(|e| format!("Tool remove task failed: {}", e))?
}

#[tauri::command]
pub fn tools_pick_local_source(id: String) -> Option<String> {
    match id.as_str() {
        "feature_db" => rfd::FileDialog::new()
            .add_filter(
                "All Annotation Formats (*.json, *.csv, *.tsv, *.fasta, *.gb, *.gff3, *.bed)",
                &[
                    "json", "csv", "tsv", "fasta", "fa", "fna", "faa", "gb", "gbk", "genbank",
                    "ape", "embl", "emb", "gff3", "gff", "gtf", "bed",
                ],
            )
            .add_filter("CSV / TSV Tables (*.csv, *.tsv)", &["csv", "tsv"])
            .add_filter("Feature DB JSON (*.json)", &["json"])
            .add_filter("FASTA (*.fasta, *.fa, *.fna, *.faa)", &["fasta", "fa", "fna", "faa"])
            .add_filter("GenBank / EMBL (*.gb, *.gbk, *.ape, *.embl)", &["gb", "gbk", "genbank", "ape", "embl", "emb"])
            .add_filter("GFF / GTF / BED (*.gff3, *.gff, *.gtf, *.bed)", &["gff3", "gff", "gtf", "bed"])
            .add_filter("All Files", &["*"])
            .pick_file()
            .map(|p| p.to_string_lossy().to_string()),
        "primer3" => rfd::FileDialog::new()
            .pick_folder()
            .map(|p| p.to_string_lossy().to_string()),
        "muscle" => rfd::FileDialog::new()
            .add_filter("Executable (*.exe, *)", &["exe"])
            .add_filter("All Files", &["*"])
            .pick_file()
            .map(|p| p.to_string_lossy().to_string()),
        _ => None,
    }
}
