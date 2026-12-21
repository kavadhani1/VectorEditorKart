use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::Duration;
use tauri::Emitter;

pub const MUSCLE_V53_URL: &str =
    "https://github.com/rcedgar/muscle/releases/download/v5.3/muscle-win64.v5.3.exe";
pub const MUSCLE_V53_SHA256: &str =
    "a86637db99deb3efa1cb6762c4e3160ca33644608270eb167e4214f1f9409711";
pub const PRIMER3_V250_URL: &str =
    "https://github.com/primer3-org/primer3/releases/download/v2.5.0/primer3_v2_5_0_exe_for_windows.zip";
pub const PRIMER3_V250_SHA256: &str =
    "1854b481ad15a574aa5cdeaded0c578ae57ff6657e3a41ae2c8729d1b6533c56";

static APP_DATA_DIR: OnceLock<PathBuf> = OnceLock::new();

pub fn init_app_data_dir(dir: PathBuf) {
    let _ = APP_DATA_DIR.set(dir);
}

pub fn app_data_dir() -> Option<PathBuf> {
    APP_DATA_DIR.get().cloned()
}

pub fn tools_root() -> Option<PathBuf> {
    app_data_dir().map(|d| d.join("tools"))
}

pub fn data_root() -> Option<PathBuf> {
    app_data_dir().map(|d| d.join("data"))
}

pub fn managed_primer3_dir() -> Option<PathBuf> {
    tools_root().map(|t| t.join("primer3"))
}

pub fn managed_muscle_dir() -> Option<PathBuf> {
    tools_root().map(|t| t.join("muscle"))
}

pub fn managed_feature_db_path() -> Option<PathBuf> {
    data_root().map(|d| d.join("auto_annotate_features.json"))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolComponentStatus {
    pub id: String,
    pub name: String,
    pub version: String,
    pub license: String,
    pub homepage_url: String,
    pub suggested_repo_url: String,
    pub download_url: Option<String>,
    pub expected_sha256: Option<String>,
    pub approx_size_label: String,
    pub can_auto_download: bool,
    pub installed: bool,
    pub install_path: Option<String>,
    pub disk_bytes: u64,
    pub note: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolDownloadProgress {
    pub id: String,
    pub stage: String,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub percent: Option<u8>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolActionResult {
    pub id: String,
    pub installed: bool,
    pub install_path: String,
    pub sha256: Option<String>,
    pub checksum_verified: bool,
    pub message: String,
}

fn dir_size_bytes(path: &Path) -> u64 {
    if path.is_file() {
        return fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    }
    if !path.is_dir() {
        return 0;
    }
    let mut total = 0u64;
    if let Ok(entries) = fs::read_dir(path) {
        for entry in entries.flatten() {
            total = total.saturating_add(dir_size_bytes(&entry.path()));
        }
    }
    total
}

fn emit_progress(
    app: Option<&tauri::AppHandle>,
    id: &str,
    stage: &str,
    downloaded_bytes: u64,
    total_bytes: Option<u64>,
    message: impl Into<String>,
) {
    let Some(app) = app else { return };
    let percent = total_bytes
        .filter(|&t| t > 0)
        .map(|t| ((downloaded_bytes.min(t) as f64 / t as f64) * 100.0).round() as u8);
    let _ = app.emit(
        "tool-download-progress",
        ToolDownloadProgress {
            id: id.to_string(),
            stage: stage.to_string(),
            downloaded_bytes,
            total_bytes,
            percent,
            message: message.into(),
        },
    );
}

pub fn get_all_tool_statuses() -> Vec<ToolComponentStatus> {
    let primer3_found = crate::primer3::find_primer3_paths();
    let muscle_found = crate::pipeline::find_muscle_binary();
    let db_found = crate::auto_annotate::find_installed_feature_db_path();

    let broken_managed_missing: Vec<String> = if primer3_found.is_none() {
        managed_primer3_dir()
            .map(|d| d.join(if cfg!(target_os = "windows") { "primer3_core.exe" } else { "primer3_core" }))
            .filter(|exe| exe.is_file())
            .map(|exe| crate::primer3::missing_runtime_dlls(&exe))
            .unwrap_or_default()
    } else {
        Vec::new()
    };

    vec![
        ToolComponentStatus {
            id: "primer3".to_string(),
            name: "Primer3 (primer3_core.exe)".to_string(),
            version: "v2.5.0".to_string(),
            license: "GPL-2.0-or-later".to_string(),
            homepage_url: "https://github.com/primer3-org/primer3".to_string(),
            suggested_repo_url: "https://github.com/primer3-org/primer3".to_string(),
            download_url: Some(PRIMER3_V250_URL.to_string()),
            expected_sha256: Some(PRIMER3_V250_SHA256.to_string()),
            approx_size_label: "~3.9 MB zip".to_string(),
            can_auto_download: cfg!(target_os = "windows"),
            installed: primer3_found.is_some(),
            install_path: primer3_found.as_ref().map(|(e, _)| e.to_string_lossy().to_string()),
            disk_bytes: primer3_found
                .as_ref()
                .and_then(|(e, _)| e.parent())
                .map(dir_size_bytes)
                .unwrap_or(0),
            note: if !broken_managed_missing.is_empty() {
                format!(
                    "Existing primer3_core.exe is missing runtime DLLs ({}). Click Download & Install to replace it with standalone Primer3 v2.5.0.",
                    broken_managed_missing.join(", ")
                )
            } else {
                "Standalone official Windows release archive (SHA-256 verified); invoked as a separate CLI process."
                    .to_string()
            },
        },
        ToolComponentStatus {
            id: "muscle".to_string(),
            name: "MUSCLE v5 Multiple Sequence Aligner".to_string(),
            version: "v5.3".to_string(),
            license: "GPL-3.0".to_string(),
            homepage_url: "https://github.com/rcedgar/muscle".to_string(),
            suggested_repo_url: "https://github.com/rcedgar/muscle".to_string(),
            download_url: Some(MUSCLE_V53_URL.to_string()),
            expected_sha256: Some(MUSCLE_V53_SHA256.to_string()),
            approx_size_label: "~1.3 MB exe".to_string(),
            can_auto_download: cfg!(target_os = "windows"),
            installed: muscle_found.is_some(),
            install_path: muscle_found.as_ref().map(|p| p.to_string_lossy().to_string()),
            disk_bytes: muscle_found.as_deref().map(dir_size_bytes).unwrap_or(0),
            note: "Optional external aligner. Built-in progressive BioMSA works without it."
                .to_string(),
        },
        ToolComponentStatus {
            id: "feature_db".to_string(),
            name: "Auto-Annotate Feature Database".to_string(),
            version: "user-supplied".to_string(),
            license: "Third-party dataset terms (e.g., SnapGene / FPbase / REPP)".to_string(),
            homepage_url: "https://github.com/mmcguffi/pLannotate".to_string(),
            suggested_repo_url: "https://github.com/mmcguffi/pLannotate".to_string(),
            download_url: None,
            expected_sha256: None,
            approx_size_label: "JSON / CSV / FASTA / GenBank".to_string(),
            can_auto_download: false,
            installed: db_found.is_some(),
            install_path: db_found.as_ref().map(|p| p.to_string_lossy().to_string()),
            disk_bytes: db_found.as_deref().map(dir_size_bytes).unwrap_or(0),
            note: "Not bundled under AGPL-3.0 due to upstream dataset restrictions (e.g., SnapGene academic/non-profit terms & REPP GPL-2.0). Upload or import .json, .csv, .tsv, .fasta/.faa, .gb/.gbk/.ape, .embl, .gff3/.gtf, or .bed files anytime."
                .to_string(),
        },
    ]
}

fn download_url_to_file(
    app: Option<&tauri::AppHandle>,
    id: &str,
    url: &str,
    dest: &Path,
) -> Result<(u64, String), String> {
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed to create directory: {}", e))?;
    }
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(20))
        .timeout_read(Duration::from_secs(60))
        .build();
    let resp = agent
        .get(url)
        .set("User-Agent", "VectorEditorKart/1.0")
        .call()
        .map_err(|e| format!("Download failed: {}", e))?;

    let total_bytes = resp
        .header("Content-Length")
        .and_then(|v| v.parse::<u64>().ok());

    let mut reader = resp.into_reader();
    let mut file = File::create(dest).map_err(|e| format!("Failed to create temp file: {}", e))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 32 * 1024];
    let mut downloaded = 0u64;
    let mut last_emit = 0u64;

    loop {
        let n = reader
            .read(&mut buf)
            .map_err(|e| format!("Download read error: {}", e))?;
        if n == 0 {
            break;
        }
        file.write_all(&buf[..n])
            .map_err(|e| format!("Failed to write file: {}", e))?;
        hasher.update(&buf[..n]);
        downloaded += n as u64;
        if downloaded.saturating_sub(last_emit) >= 64 * 1024 || total_bytes == Some(downloaded) {
            last_emit = downloaded;
            emit_progress(
                app,
                id,
                "downloading",
                downloaded,
                total_bytes,
                format!("Downloaded {:.2} MB", downloaded as f64 / (1024.0 * 1024.0)),
            );
        }
    }
    file.flush()
        .map_err(|e| format!("Failed to flush downloaded file: {}", e))?;
    let hex = format!("{:x}", hasher.finalize());
    Ok((downloaded, hex))
}

fn extract_zip_safely(zip_path: &Path, dest_dir: &Path) -> Result<(), String> {
    let file = File::open(zip_path).map_err(|e| format!("Failed to open zip archive: {}", e))?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|e| format!("Invalid zip archive: {}", e))?;
    fs::create_dir_all(dest_dir).map_err(|e| format!("Failed to create target dir: {}", e))?;

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("Failed to read zip entry: {}", e))?;
        let Some(rel_path) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
            return Err("Archive rejected: unsafe path detected (zip-slip guard).".to_string());
        };
        let out_path = dest_dir.join(rel_path);
        if entry.is_dir() {
            fs::create_dir_all(&out_path)
                .map_err(|e| format!("Failed to create extracted dir: {}", e))?;
        } else {
            if let Some(parent) = out_path.parent() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed to create parent dir: {}", e))?;
            }
            let mut out = File::create(&out_path)
                .map_err(|e| format!("Failed to create extracted file: {}", e))?;
            std::io::copy(&mut entry, &mut out)
                .map_err(|e| format!("Failed to extract file: {}", e))?;
        }
    }
    Ok(())
}

fn set_executable_permissions(path: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(meta) = fs::metadata(path) {
            let mut perms = meta.permissions();
            perms.set_mode(0o755);
            let _ = fs::set_permissions(path, perms);
        }
    }
    #[cfg(not(unix))]
    let _ = path;
}

fn find_file_recursive(dir: &Path, predicate: &dyn Fn(&Path) -> bool) -> Option<PathBuf> {
    let entries = fs::read_dir(dir).ok()?;
    let mut subdirs = Vec::new();
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_file() && predicate(&p) {
            return Some(p);
        } else if p.is_dir() {
            subdirs.push(p);
        }
    }
    for sub in subdirs {
        if let Some(found) = find_file_recursive(&sub, predicate) {
            return Some(found);
        }
    }
    None
}

fn find_dir_recursive(dir: &Path, target_name: &str) -> Option<PathBuf> {
    let entries = fs::read_dir(dir).ok()?;
    let mut subdirs = Vec::new();
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_dir() {
            if p.file_name().and_then(|s| s.to_str()) == Some(target_name) {
                return Some(p);
            }
            subdirs.push(p);
        }
    }
    for sub in subdirs {
        if let Some(found) = find_dir_recursive(&sub, target_name) {
            return Some(found);
        }
    }
    None
}

fn stage_extracted_muscle(dir: &Path, exe_name: &str) -> Result<PathBuf, String> {
    let direct = dir.join(exe_name);
    if !direct.is_file() {
        let found = find_file_recursive(dir, &|p| {
            p.file_name()
                .and_then(|s| s.to_str())
                .map(|n| n.to_ascii_lowercase().contains("muscle"))
                .unwrap_or(false)
        })
        .ok_or_else(|| "Downloaded archive did not contain a MUSCLE executable.".to_string())?;
        fs::copy(&found, &direct)
            .map_err(|e| format!("Failed to move MUSCLE binary into place: {}", e))?;
        if let Ok(entries) = fs::read_dir(dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p != direct {
                    if p.is_dir() {
                        let _ = fs::remove_dir_all(&p);
                    } else {
                        let _ = fs::remove_file(&p);
                    }
                }
            }
        }
    }
    set_executable_permissions(&direct);
    Ok(direct)
}

fn collect_files_by_ext_recursive(dir: &Path, ext_lower: &str, out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_file() {
            let matches = p
                .extension()
                .and_then(|s| s.to_str())
                .map(|e| e.eq_ignore_ascii_case(ext_lower))
                .unwrap_or(false);
            if matches {
                out.push(p);
            }
        } else if p.is_dir() {
            collect_files_by_ext_recursive(&p, ext_lower, out);
        }
    }
}

fn flatten_nested_primer3(dest_dir: &Path, prune_nested: bool) -> Result<PathBuf, String> {
    let exe_name = if cfg!(target_os = "windows") {
        "primer3_core.exe"
    } else {
        "primer3_core"
    };
    let direct = dest_dir.join(exe_name);
    let found_opt = find_file_recursive(dest_dir, &|p| {
        p.file_name()
            .and_then(|s| s.to_str())
            .map(|n| n.eq_ignore_ascii_case(exe_name) || n.eq_ignore_ascii_case("primer3_core"))
            .unwrap_or(false)
    });
    if !direct.is_file() {
        let found = found_opt
            .as_ref()
            .ok_or_else(|| format!("Archive/folder did not contain {}.", exe_name))?;
        fs::copy(found, &direct)
            .map_err(|e| format!("Failed to stage {}: {}", exe_name, e))?;
    }
    set_executable_permissions(&direct);

    // Stage any companion runtime DLLs (e.g. from custom MinGW Primer3 builds) alongside primer3_core.exe
    let mut dlls = Vec::new();
    collect_files_by_ext_recursive(dest_dir, "dll", &mut dlls);
    for dll in dlls {
        if let Some(name) = dll.file_name() {
            let dst = dest_dir.join(name);
            if dll != dst && !dst.is_file() {
                let _ = fs::copy(&dll, &dst);
            }
        }
    }

    let direct_cfg = dest_dir.join("primer3_config");
    if !direct_cfg.is_dir() {
        if let Some(found_cfg) = find_dir_recursive(dest_dir, "primer3_config") {
            copy_dir_recursive(&found_cfg, &direct_cfg)?;
        }
    }

    // Remove redundant nested archive subtrees once exe, DLLs, and primer3_config are staged at root
    if prune_nested {
        if let Ok(entries) = fs::read_dir(dest_dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_dir() && p != direct_cfg {
                    let _ = fs::remove_dir_all(&p);
                }
            }
        }
    }
    Ok(direct)
}

fn validate_custom_url(url: &str) -> Result<String, String> {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return Err("Please enter a download URL (https://…).".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    if !lower.starts_with("https://") && !lower.starts_with("http://") {
        return Err("URL must begin with https:// or http://.".to_string());
    }
    Ok(trimmed.to_string())
}

fn install_feature_db_text(
    file_name: &str,
    raw_text: &str,
    import_mode: Option<&str>,
) -> Result<ToolActionResult, String> {
    let canonical_json = crate::auto_annotate::parse_feature_db_any_format(file_name, raw_text)?;
    let dest = managed_feature_db_path()
        .ok_or_else(|| "App data directory is not initialized.".to_string())?;
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create data directory: {}", e))?;
    }
    let mode = import_mode.unwrap_or("replace").to_ascii_lowercase();
    let message = if mode == "merge" && dest.is_file() {
        let existing = fs::read_to_string(&dest)
            .map_err(|e| format!("Failed to read existing feature database: {}", e))?;
        let (merged, added_dna, added_prot) =
            crate::auto_annotate::merge_feature_db_json(&existing, &canonical_json)?;
        fs::write(&dest, merged.as_bytes())
            .map_err(|e| format!("Failed to write merged database: {}", e))?;
        format!(
            "Merged annotation data from '{}' (+{} DNA, +{} protein features).",
            file_name, added_dna, added_prot
        )
    } else {
        fs::write(&dest, canonical_json.as_bytes())
            .map_err(|e| format!("Failed to install database: {}", e))?;
        format!("Annotation data from '{}' validated and installed.", file_name)
    };
    crate::auto_annotate::reload_feature_library();
    Ok(ToolActionResult {
        id: "feature_db".to_string(),
        installed: true,
        install_path: dest.to_string_lossy().to_string(),
        sha256: None,
        checksum_verified: false,
        message,
    })
}

pub fn download_from_url(
    app: Option<&tauri::AppHandle>,
    id: &str,
    url: &str,
    import_mode: Option<&str>,
) -> Result<ToolActionResult, String> {
    let clean_url = validate_custom_url(url)?;
    match id {
        "muscle" => {
            let dir = managed_muscle_dir()
                .ok_or_else(|| "App data directory is not initialized.".to_string())?;
            fs::create_dir_all(&dir).map_err(|e| format!("Failed to create dir: {}", e))?;
            let is_zip = clean_url.to_ascii_lowercase().split('?').next().unwrap_or("").ends_with(".zip");
            let tmp_path = dir.join(if is_zip { "muscle.zip.part" } else { "muscle.exe.part" });
            let (bytes, sha256) = download_url_to_file(app, id, &clean_url, &tmp_path)?;
            let is_official = clean_url == MUSCLE_V53_URL;
            let checksum_verified = if is_official {
                if !sha256.eq_ignore_ascii_case(MUSCLE_V53_SHA256) {
                    let _ = fs::remove_file(&tmp_path);
                    return Err(format!(
                        "SHA-256 mismatch for MUSCLE v5.3 (expected {}, got {}). Download discarded.",
                        MUSCLE_V53_SHA256, sha256
                    ));
                }
                true
            } else {
                false
            };

            let final_path = if is_zip {
                emit_progress(app, id, "extracting", bytes, Some(bytes), "Extracting MUSCLE archive...");
                let ext_res = extract_zip_safely(&tmp_path, &dir);
                let _ = fs::remove_file(&tmp_path);
                ext_res?;
                let exe_name = if cfg!(target_os = "windows") { "muscle.exe" } else { "muscle" };
                stage_extracted_muscle(&dir, exe_name)?
            } else {
                let target = dir.join(if cfg!(target_os = "windows") { "muscle.exe" } else { "muscle" });
                if target.exists() {
                    let _ = fs::remove_file(&target);
                }
                fs::rename(&tmp_path, &target)
                    .map_err(|e| format!("Failed to finalize muscle binary: {}", e))?;
                set_executable_permissions(&target);
                target
            };

            emit_progress(app, id, "done", bytes, Some(bytes), "MUSCLE installed.");
            Ok(ToolActionResult {
                id: id.to_string(),
                installed: true,
                install_path: final_path.to_string_lossy().to_string(),
                sha256: Some(sha256),
                checksum_verified,
                message: if checksum_verified {
                    "MUSCLE v5.3 downloaded and SHA-256 verified.".to_string()
                } else {
                    "MUSCLE downloaded from custom URL (verify source authenticity).".to_string()
                },
            })
        }
        "primer3" => {
            let dir = managed_primer3_dir()
                .ok_or_else(|| "App data directory is not initialized.".to_string())?;
            if dir.exists() {
                let _ = fs::remove_dir_all(&dir);
            }
            fs::create_dir_all(&dir).map_err(|e| format!("Failed to create dir: {}", e))?;
            let zip_path = dir.join("primer3.zip.part");
            let (bytes, sha256) = download_url_to_file(app, id, &clean_url, &zip_path)?;
            let is_official = clean_url == PRIMER3_V250_URL;
            let checksum_verified = if is_official {
                if !sha256.eq_ignore_ascii_case(PRIMER3_V250_SHA256) {
                    let _ = fs::remove_file(&zip_path);
                    let _ = fs::remove_dir_all(&dir);
                    return Err(format!(
                        "SHA-256 mismatch for Primer3 v2.5.0 (expected {}, got {}). Download discarded.",
                        PRIMER3_V250_SHA256, sha256
                    ));
                }
                true
            } else {
                false
            };
            emit_progress(app, id, "extracting", bytes, Some(bytes), "Extracting Primer3 archive...");
            let extract_res = extract_zip_safely(&zip_path, &dir);
            let _ = fs::remove_file(&zip_path);
            if let Err(e) = extract_res {
                let _ = fs::remove_dir_all(&dir);
                return Err(e);
            }
            let exe_path = match flatten_nested_primer3(&dir, true) {
                Ok(p) => p,
                Err(e) => {
                    let _ = fs::remove_dir_all(&dir);
                    return Err(e);
                }
            };
            let missing_dlls = crate::primer3::missing_runtime_dlls(&exe_path);
            if !missing_dlls.is_empty() {
                let _ = fs::remove_dir_all(&dir);
                return Err(format!(
                    "Downloaded Primer3 binary requires missing Windows runtime DLLs ({}) that were not included in the archive. Use the built-in standalone Primer3 v2.5.0 download or supply an archive containing those DLLs.",
                    missing_dlls.join(", ")
                ));
            }
            emit_progress(app, id, "done", bytes, Some(bytes), "Primer3 installed.");
            Ok(ToolActionResult {
                id: id.to_string(),
                installed: true,
                install_path: exe_path.to_string_lossy().to_string(),
                sha256: Some(sha256),
                checksum_verified,
                message: if checksum_verified {
                    "Standalone Primer3 v2.5.0 downloaded and SHA-256 verified.".to_string()
                } else {
                    "Primer3 archive downloaded from custom URL and validated.".to_string()
                },
            })
        }
        "feature_db" => {
            let data_dir = data_root()
                .ok_or_else(|| "App data directory is not initialized.".to_string())?;
            fs::create_dir_all(&data_dir).map_err(|e| format!("Failed to create data dir: {}", e))?;
            let tmp_path = data_dir.join("feature_db_upload.part");
            let (bytes, sha256) = download_url_to_file(app, id, &clean_url, &tmp_path)?;
            let text_res = fs::read_to_string(&tmp_path)
                .map_err(|e| format!("Failed to read downloaded annotation file: {}", e));
            let _ = fs::remove_file(&tmp_path);
            let text = text_res?;
            let url_file_name = clean_url
                .split('?')
                .next()
                .and_then(|u| u.rsplit('/').next())
                .filter(|s| !s.is_empty())
                .unwrap_or("annotation_data.json");
            let mut res = install_feature_db_text(url_file_name, &text, import_mode)?;
            res.sha256 = Some(sha256);
            emit_progress(app, id, "done", bytes, Some(bytes), &res.message);
            Ok(res)
        }
        other => Err(format!("Unknown component id: {}", other)),
    }
}

pub fn download_component(
    app: Option<&tauri::AppHandle>,
    id: &str,
) -> Result<ToolActionResult, String> {
    match id {
        "muscle" => {
            if !cfg!(target_os = "windows") {
                return Err("Auto-download is configured for Windows x64; install `muscle` on your system PATH or use a custom URL.".to_string());
            }
            download_from_url(app, id, MUSCLE_V53_URL, None)
        }
        "primer3" => {
            if !cfg!(target_os = "windows") {
                return Err("Auto-download is configured for Windows x64; install `primer3_core` locally or use a custom URL.".to_string());
            }
            download_from_url(app, id, PRIMER3_V250_URL, None)
        }
        "feature_db" => Err(
            "The feature database has no bundled default URL due to third-party dataset terms. Upload a local JSON file or enter your own JSON URL."
                .to_string(),
        ),
        other => Err(format!("Unknown component id: {}", other)),
    }
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|e| format!("Failed to create {}: {}", dst.display(), e))?;
    for entry in fs::read_dir(src).map_err(|e| format!("Failed to read {}: {}", src.display(), e))? {
        let entry = entry.map_err(|e| format!("Directory entry error: {}", e))?;
        let s = entry.path();
        let d = dst.join(entry.file_name());
        if s.is_dir() {
            copy_dir_recursive(&s, &d)?;
        } else {
            fs::copy(&s, &d).map_err(|e| format!("Failed to copy {}: {}", s.display(), e))?;
        }
    }
    Ok(())
}

pub fn import_local_component(
    id: &str,
    source_path: &str,
    import_mode: Option<&str>,
) -> Result<ToolActionResult, String> {
    let src = PathBuf::from(source_path);
    if !src.exists() {
        return Err(format!("Path does not exist: {}", source_path));
    }
    match id {
        "feature_db" => {
            if !src.is_file() {
                return Err("Please select an annotation file (.json, .csv, .tsv, .fasta, .gb, .gff3, .bed).".to_string());
            }
            let text = fs::read_to_string(&src)
                .map_err(|e| format!("Failed to read annotation file: {}", e))?;
            let file_name = src
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("annotation_data.json");
            install_feature_db_text(file_name, &text, import_mode)
        }
        "muscle" => {
            if !src.is_file() {
                return Err("Please select a muscle executable file.".to_string());
            }
            let dir = managed_muscle_dir()
                .ok_or_else(|| "App data directory is not initialized.".to_string())?;
            fs::create_dir_all(&dir).map_err(|e| format!("Failed to create dir: {}", e))?;
            let dest = dir.join(if cfg!(target_os = "windows") { "muscle.exe" } else { "muscle" });
            fs::copy(&src, &dest).map_err(|e| format!("Failed to copy muscle binary: {}", e))?;
            set_executable_permissions(&dest);
            Ok(ToolActionResult {
                id: id.to_string(),
                installed: true,
                install_path: dest.to_string_lossy().to_string(),
                sha256: None,
                checksum_verified: false,
                message: "MUSCLE binary imported into app data directory.".to_string(),
            })
        }
        "primer3" => {
            let src_dir = if src.is_dir() {
                src
            } else {
                src.parent()
                    .ok_or_else(|| "Invalid Primer3 executable path.".to_string())?
                    .to_path_buf()
            };
            let exe_name = if cfg!(target_os = "windows") {
                "primer3_core.exe"
            } else {
                "primer3_core"
            };
            let has_exe = find_file_recursive(&src_dir, &|p| {
                p.file_name()
                    .and_then(|s| s.to_str())
                    .map(|n| n.eq_ignore_ascii_case(exe_name) || n.eq_ignore_ascii_case("primer3_core"))
                    .unwrap_or(false)
            })
            .is_some();
            if !has_exe {
                return Err(format!("Selected folder does not contain {}.", exe_name));
            }
            let dir = managed_primer3_dir()
                .ok_or_else(|| "App data directory is not initialized.".to_string())?;
            if dir.exists() {
                let _ = fs::remove_dir_all(&dir);
            }
            copy_dir_recursive(&src_dir, &dir)?;
            let installed_exe = match flatten_nested_primer3(&dir, false) {
                Ok(p) => p,
                Err(e) => {
                    let _ = fs::remove_dir_all(&dir);
                    return Err(e);
                }
            };
            let missing_dlls = crate::primer3::missing_runtime_dlls(&installed_exe);
            if !missing_dlls.is_empty() {
                let _ = fs::remove_dir_all(&dir);
                return Err(format!(
                    "Imported Primer3 folder is missing required runtime DLLs ({}) alongside primer3_core.exe.",
                    missing_dlls.join(", ")
                ));
            }
            Ok(ToolActionResult {
                id: id.to_string(),
                installed: true,
                install_path: installed_exe.to_string_lossy().to_string(),
                sha256: None,
                checksum_verified: false,
                message: "Primer3 folder imported into app data directory.".to_string(),
            })
        }
        other => Err(format!("Unknown component id: {}", other)),
    }
}

pub fn remove_component(id: &str) -> Result<(), String> {
    match id {
        "muscle" => {
            if let Some(dir) = managed_muscle_dir() {
                if dir.exists() {
                    fs::remove_dir_all(&dir)
                        .map_err(|e| format!("Failed to remove MUSCLE dir: {}", e))?;
                }
            }
            Ok(())
        }
        "primer3" => {
            if let Some(dir) = managed_primer3_dir() {
                if dir.exists() {
                    fs::remove_dir_all(&dir)
                        .map_err(|e| format!("Failed to remove Primer3 dir: {}", e))?;
                }
            }
            Ok(())
        }
        "feature_db" => {
            if let Some(file) = managed_feature_db_path() {
                if file.exists() {
                    fs::remove_file(&file)
                        .map_err(|e| format!("Failed to remove feature DB: {}", e))?;
                }
            }
            crate::auto_annotate::reload_feature_library();
            Ok(())
        }
        other => Err(format!("Unknown component id: {}", other)),
    }
}
