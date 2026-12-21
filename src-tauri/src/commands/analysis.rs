use crate::{auto_annotate, fastq, pipeline, primer3, sanger};

#[tauri::command]
pub async fn design_primers(input: primer3::Primer3Input) -> Result<primer3::Primer3Response, String> {
    tauri::async_runtime::spawn_blocking(move || primer3::run_primer3_design(input))
        .await
        .map_err(|e| format!("Primer design task failed: {}", e))?
}

#[tauri::command]
pub fn parse_and_detect(seq: String) -> String {
    pipeline::detect_sequence_type(&seq)
}

#[tauri::command]
pub async fn run_msa(
    sequences: Vec<pipeline::Sequence>,
) -> Result<Vec<pipeline::AlignmentResult>, String> {
    tauri::async_runtime::spawn_blocking(move || pipeline::run_simplified_alignment(sequences))
        .await
        .map_err(|e| format!("MSA task failed: {}", e))
}

#[tauri::command]
pub async fn run_alignment_pipeline(
    input: pipeline::AlignmentInput,
) -> Result<pipeline::AlignmentResponse, String> {
    tauri::async_runtime::spawn_blocking(move || pipeline::run_msa_pipeline(input))
        .await
        .map_err(|e| format!("Alignment pipeline task failed: {}", e))
}

#[tauri::command]
pub fn get_aligner_capabilities() -> pipeline::AlignerCapabilities {
    pipeline::get_aligner_capabilities()
}

#[tauri::command]
pub async fn run_alignment_pipeline_v2(
    input: pipeline::AlignmentV2Input,
) -> Result<pipeline::AlignmentV2Response, String> {
    tauri::async_runtime::spawn_blocking(move || pipeline::run_msa_pipeline_v2(input))
        .await
        .map_err(|e| format!("Alignment task failed: {}", e))?
}

#[tauri::command]
pub async fn get_auto_annotate_stats() -> Result<auto_annotate::FeatureDbStats, String> {
    tauri::async_runtime::spawn_blocking(auto_annotate::get_stats)
        .await
        .map_err(|e| format!("Auto-annotate stats task failed: {}", e))?
}

#[tauri::command]
pub async fn auto_annotate_sequence(
    request: auto_annotate::AutoAnnotateRequest,
) -> Result<auto_annotate::AutoAnnotateResponse, String> {
    tauri::async_runtime::spawn_blocking(move || auto_annotate::annotate_sequence(request))
        .await
        .map_err(|e| format!("Auto-annotate task failed: {}", e))?
}

#[tauri::command]
pub fn sanger_pick_ab1_file() -> Option<String> {
    rfd::FileDialog::new()
        .add_filter("ABI Chromatogram (*.ab1, *.abi)", &["ab1", "abi"])
        .add_filter("All Files", &["*"])
        .pick_file()
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn sanger_analyze_ab1_path(
    path: String,
    q_cutoff: Option<u8>,
    min_secondary_ratio: Option<f64>,
) -> Result<sanger::Ab1AnalyzeResponse, String> {
    tauri::async_runtime::spawn_blocking(move || {
        sanger::parse_and_analyze_ab1_path(
            &path,
            q_cutoff.unwrap_or(20),
            min_secondary_ratio.unwrap_or(0.25),
        )
    })
    .await
    .map_err(|e| format!("Sanger AB1 analysis task failed: {}", e))?
}

#[tauri::command]
pub async fn sanger_analyze_ab1_bytes(
    bytes: Vec<u8>,
    file_name: String,
    q_cutoff: Option<u8>,
    min_secondary_ratio: Option<f64>,
) -> Result<sanger::Ab1AnalyzeResponse, String> {
    tauri::async_runtime::spawn_blocking(move || {
        sanger::parse_and_analyze_ab1_bytes(
            &bytes,
            &file_name,
            q_cutoff.unwrap_or(20),
            min_secondary_ratio.unwrap_or(0.25),
        )
    })
    .await
    .map_err(|e| format!("Sanger AB1 bytes analysis task failed: {}", e))?
}

#[tauri::command]
pub async fn sanger_align_to_reference(
    request: sanger::SangerAlignRequest,
) -> Result<sanger::SangerAlignResponse, String> {
    tauri::async_runtime::spawn_blocking(move || sanger::align_sanger_to_reference(request))
        .await
        .map_err(|e| format!("Sanger alignment task failed: {}", e))?
}

#[tauri::command]
pub fn fastq_pick_file() -> Option<String> {
    rfd::FileDialog::new()
        .add_filter("FASTQ (*.fastq, *.fq, *.fastq.gz, *.fq.gz)", &["fastq", "fq", "gz"])
        .add_filter("All Files", &["*"])
        .pick_file()
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn fastq_is_multiread(path: String) -> Result<bool, String> {
    let lower = path.to_ascii_lowercase();
    if lower.ends_with(".fastq.gz") || lower.ends_with(".fq.gz") {
        return Ok(true);
    }
    tauri::async_runtime::spawn_blocking(move || fastq::is_fastq_multiread_path(&path))
        .await
        .map_err(|e| format!("FASTQ peek task failed: {}", e))?
}

#[tauri::command]
pub async fn fastq_inspect_path(path: String) -> Result<fastq::FastqInspectResponse, String> {
    tauri::async_runtime::spawn_blocking(move || fastq::inspect_fastq_path(&path))
        .await
        .map_err(|e| format!("FASTQ inspect task failed: {}", e))?
}

#[tauri::command]
pub async fn fastq_inspect_bytes(
    bytes: Vec<u8>,
    file_name: String,
) -> Result<fastq::FastqInspectResponse, String> {
    tauri::async_runtime::spawn_blocking(move || fastq::inspect_fastq_bytes(&bytes, &file_name))
        .await
        .map_err(|e| format!("FASTQ bytes inspect task failed: {}", e))?
}

#[tauri::command]
pub async fn fastq_query_reads(
    request: fastq::FastqQueryRequest,
) -> Result<fastq::FastqQueryResponse, String> {
    tauri::async_runtime::spawn_blocking(move || fastq::query_fastq_reads(request))
        .await
        .map_err(|e| format!("FASTQ query task failed: {}", e))?
}

#[tauri::command]
pub async fn fastq_map_to_reference(
    request: fastq::FastqMapRequest,
) -> Result<fastq::FastqMapResponse, String> {
    tauri::async_runtime::spawn_blocking(move || fastq::map_fastq_to_reference(request))
        .await
        .map_err(|e| format!("FASTQ reference map task failed: {}", e))?
}
