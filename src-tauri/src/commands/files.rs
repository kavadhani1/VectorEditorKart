use crate::{converter, sanger};

#[tauri::command]
pub fn list_bio_formats() -> Vec<converter::FormatMetadata> {
    converter::get_supported_formats()
}

#[tauri::command]
pub async fn convert_bio_sequence(
    request: converter::ConversionRequest,
) -> Result<converter::ConversionResult, String> {
    tauri::async_runtime::spawn_blocking(move || converter::convert_request(&request))
        .await
        .map_err(|e| format!("Sequence conversion task failed: {}", e))?
}

#[tauri::command]
pub async fn parse_bio_file_text(
    file_name: String,
    content: String,
) -> Result<converter::SequenceInput, String> {
    tauri::async_runtime::spawn_blocking(move || {
        converter::parse_sequence_text_rust(&file_name, &content)
    })
    .await
    .map_err(|e| format!("File parse task failed: {}", e))?
}

#[tauri::command]
pub async fn convert_bio_batch(
    files: Vec<converter::BatchConversionFile>,
    output_dir: String,
) -> Result<Vec<converter::BatchConversionResult>, String> {
    tauri::async_runtime::spawn_blocking(move || convert_bio_batch_sync(files, output_dir))
        .await
        .map_err(|e| format!("Batch conversion task failed: {}", e))?
}

fn convert_bio_batch_sync(
    files: Vec<converter::BatchConversionFile>,
    output_dir: String,
) -> Result<Vec<converter::BatchConversionResult>, String> {
    let out_root = std::path::Path::new(&output_dir);
    std::fs::create_dir_all(out_root)
        .map_err(|e| format!("Failed to create output directory '{}': {}", output_dir, e))?;

    let mut results = Vec::with_capacity(files.len());
    for item in files {
        let in_path = std::path::Path::new(&item.input_path);
        let file_name = in_path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("sequence.txt");
        let stem = in_path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("converted");
        let ext = in_path
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();

        let parsed = if ext == "ab1" || ext == "abi" {
            match std::fs::read(in_path) {
                Ok(bytes) => sanger::parse_and_analyze_ab1_bytes(&bytes, file_name, 20, 0.25).map(
                    |ab| converter::SequenceInput {
                        name: ab.name,
                        sequence: ab.sequence,
                        circular: false,
                        features: vec![],
                        primers: vec![],
                        parts: vec![],
                        description: ab.abif_metadata.model.clone().into(),
                        qualities: Some(ab.chromatogram_data.qual_nums),
                    },
                ),
                Err(e) => Err(format!("Failed to read AB1 file: {}", e)),
            }
        } else {
            match std::fs::read_to_string(in_path) {
                Ok(text) => converter::parse_sequence_text_rust(file_name, &text),
                Err(e) => Err(format!("Failed to read file: {}", e)),
            }
        };

        match parsed {
            Ok(seq_data) => {
                let req = converter::ConversionRequest {
                    format: item.target_format.clone(),
                    sequence_data: Some(seq_data),
                    alignment_tracks: None,
                    options: item.options.clone(),
                };
                match converter::convert_request(&req) {
                    Ok(conv) => {
                        let out_file = out_root.join(format!("{}.{}", stem, conv.extension));
                        match std::fs::write(&out_file, conv.content.as_bytes()) {
                            Ok(_) => results.push(converter::BatchConversionResult {
                                input_path: item.input_path,
                                output_path: Some(out_file.to_string_lossy().to_string()),
                                success: true,
                                error: None,
                                record_count: conv.record_count,
                            }),
                            Err(e) => results.push(converter::BatchConversionResult {
                                input_path: item.input_path,
                                output_path: None,
                                success: false,
                                error: Some(format!("Failed to write output: {}", e)),
                                record_count: 0,
                            }),
                        }
                    }
                    Err(e) => results.push(converter::BatchConversionResult {
                        input_path: item.input_path,
                        output_path: None,
                        success: false,
                        error: Some(e),
                        record_count: 0,
                    }),
                }
            }
            Err(e) => results.push(converter::BatchConversionResult {
                input_path: item.input_path,
                output_path: None,
                success: false,
                error: Some(e),
                record_count: 0,
            }),
        }
    }
    Ok(results)
}

#[tauri::command]
pub fn prompt_open_files_for_conversion() -> Result<Vec<String>, String> {
    let dialog = rfd::FileDialog::new()
        .add_filter(
            "All Bioinformatics Files",
            &[
                "gb", "gbk", "gbff", "genbank", "ape", "fasta", "fa", "fna", "faa", "fastq", "fq",
                "gff3", "gff", "gtf", "bed", "embl", "emb", "dna", "json", "ab1", "abi",
            ],
        )
        .add_filter(
            "GenBank (*.gb, *.gbk, *.gbff, *.genbank, *.ape)",
            &["gb", "gbk", "gbff", "genbank", "ape"],
        )
        .add_filter("GFF / GFF3 / GTF (*.gff3, *.gff, *.gtf)", &["gff3", "gff", "gtf"])
        .add_filter("BED (*.bed)", &["bed"])
        .add_filter("EMBL (*.embl, *.emb)", &["embl", "emb"])
        .add_filter("FASTA (*.fasta, *.fa, *.fna, *.faa)", &["fasta", "fa", "fna", "faa"])
        .add_filter("FASTQ (*.fastq, *.fq)", &["fastq", "fq"])
        .add_filter("SnapGene / JSON (*.dna, *.json)", &["dna", "json"]);

    if let Some(paths) = dialog.pick_files() {
        Ok(paths.into_iter().map(|p| p.to_string_lossy().to_string()).collect())
    } else {
        Ok(vec![])
    }
}

#[tauri::command]
pub fn prompt_select_output_dir() -> Result<Option<String>, String> {
    if let Some(dir) = rfd::FileDialog::new().pick_folder() {
        Ok(Some(dir.to_string_lossy().to_string()))
    } else {
        Ok(None)
    }
}

#[tauri::command]
pub fn prompt_save_path(default_name: String) -> Result<Option<String>, String> {
    let mut dialog = rfd::FileDialog::new()
        .set_file_name(&default_name)
        .add_filter("GenBank (*.gb, *.genbank, *.gbk, *.gbff)", &["gb", "genbank", "gbk", "gbff"])
        .add_filter("GFF3 (*.gff3)", &["gff3"])
        .add_filter("GFF2 (*.gff)", &["gff"])
        .add_filter("GTF (*.gtf)", &["gtf"])
        .add_filter("BED (*.bed)", &["bed"])
        .add_filter("EMBL (*.embl)", &["embl"])
        .add_filter("FASTA (*.fasta, *.fa)", &["fasta", "fa"])
        .add_filter("FASTQ (*.fastq, *.fq)", &["fastq", "fq"])
        .add_filter("TSV Feature Table (*.tsv)", &["tsv"])
        .add_filter("CSV Feature Table (*.csv)", &["csv"])
        .add_filter("ClustalW Alignment (*.aln)", &["aln"])
        .add_filter("PHYLIP Alignment (*.phy)", &["phy"])
        .add_filter("Stockholm Alignment (*.sto)", &["sto"])
        .add_filter("JSON (*.json)", &["json"]);

    let _ = &mut dialog;

    if let Some(path) = dialog.save_file() {
        let mut p = path;
        if p.extension().is_none() {
            if let Some(ext) = std::path::Path::new(&default_name)
                .extension()
                .and_then(|e| e.to_str())
            {
                p.set_extension(ext);
            } else {
                p.set_extension("gb");
            }
        }
        Ok(Some(p.to_string_lossy().to_string()))
    } else {
        Ok(None)
    }
}

#[tauri::command]
pub fn save_file_with_dialog(
    content: String,
    default_name: String,
    format_name: String,
    extension: String,
) -> Result<Option<String>, String> {
    let ext = extension.trim_start_matches('.').to_string();
    let dialog = rfd::FileDialog::new()
        .set_file_name(&default_name)
        .add_filter(&format_name, &[&ext])
        .add_filter("All Files (*.*)", &["*"]);

    if let Some(path) = dialog.save_file() {
        std::fs::write(&path, content.as_bytes())
            .map_err(|e| format!("Failed to write file to '{}': {}", path.display(), e))?;
        Ok(Some(path.to_string_lossy().to_string()))
    } else {
        Ok(None)
    }
}

#[tauri::command]
pub fn save_file_direct(path: String, content: String) -> Result<(), String> {
    let p = std::path::Path::new(&path);
    if let Some(parent) = p.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(p, content.as_bytes()).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn read_file_direct(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn read_file_binary(path: String) -> Result<Vec<u8>, String> {
    std::fs::read(&path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn close_app(window: tauri::Window) -> Result<(), String> {
    window.destroy().map_err(|e| e.to_string())
}
