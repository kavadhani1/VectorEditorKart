use super::*;

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct InputSequence {
    pub name: String,
    pub sequence: String,
    #[serde(default)]
    pub id: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct AlignmentParameters {
    #[serde(default)]
    pub gap_open: Option<i32>,
    #[serde(default)]
    pub gap_extend: Option<i32>,
    #[serde(default)]
    pub match_score: Option<i32>,
    #[serde(default)]
    pub mismatch_penalty: Option<i32>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct AlignmentInput {
    #[serde(rename = "sequencesToAlign")]
    pub sequences_to_align: Vec<InputSequence>,
    #[serde(rename = "isPairwiseAlignment", default)]
    pub is_pairwise_alignment: Option<bool>,
    #[serde(rename = "isAlignToRefSeq", default)]
    pub is_align_to_ref_seq: Option<bool>,
    #[serde(rename = "alignmentMode", default)]
    pub alignment_mode: Option<String>,
    #[serde(default)]
    pub parameters: Option<AlignmentParameters>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct AlignedTrack {
    pub name: String,
    pub sequence: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub score: Option<i32>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct AlignmentSummary {
    #[serde(rename = "alignmentLength")]
    pub alignment_length: usize,
    #[serde(rename = "numSequences")]
    pub num_sequences: usize,
    #[serde(rename = "identicalSites")]
    pub identical_sites: usize,
    #[serde(rename = "mismatchSites")]
    pub mismatch_sites: usize,
    #[serde(rename = "totalGaps")]
    pub total_gaps: usize,
    #[serde(rename = "gapPercentage")]
    pub gap_percentage: f64,
    #[serde(rename = "overallIdentityScore")]
    pub overall_identity_score: f64,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct AlignmentResponse {
    #[serde(rename = "alignedSequences", skip_serializing_if = "Option::is_none")]
    pub aligned_sequences: Option<Vec<AlignedTrack>>,
    #[serde(rename = "pairwiseAlignments", skip_serializing_if = "Option::is_none")]
    pub pairwise_alignments: Option<Vec<Vec<AlignedTrack>>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub summary: Option<AlignmentSummary>,
}

// Backward compatibility struct for direct invoke
#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct Sequence {
    pub id: String,
    pub seq: String,
    pub seq_type: String,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct AlignmentResult {
    pub score: i32,
    pub seq1_id: String,
    pub seq2_id: String,
    pub aligned_seq1: String,
    pub aligned_seq2: String,
    pub matches: String,
}

/// Detects if a sequence is DNA, RNA, or PROTEIN based on character frequencies
pub fn detect_sequence_type(seq: &str) -> String {
    let s = seq.trim().to_ascii_uppercase();
    let total = s.bytes().filter(|b| !b.is_ascii_whitespace() && *b != b'-').count();
    if total == 0 {
        return "DNA".to_string();
    }

    let mut acgtn = 0usize;
    let mut t_count = 0usize;
    let mut u_count = 0usize;
    let mut prot_only = 0usize;

    for b in s.bytes() {
        match b {
            b'A' | b'C' | b'G' | b'N' => acgtn += 1,
            b'T' => {
                acgtn += 1;
                t_count += 1;
            }
            b'U' => {
                acgtn += 1;
                u_count += 1;
            }
            b'E' | b'F' | b'I' | b'L' | b'P' | b'Q' | b'X' | b'Z' | b'*' => prot_only += 1,
            _ => {}
        }
    }

    if prot_only > 0 {
        return "PROTEIN".to_string();
    }
    let nuc_ratio = (acgtn as f64) / (total as f64);
    if nuc_ratio >= 0.75 {
        if u_count > t_count {
            "RNA".to_string()
        } else {
            "DNA".to_string()
        }
    } else {
        "PROTEIN".to_string()
    }
}

/// Discovers the location of the bundled MUSCLE executable
pub fn find_muscle_binary() -> Option<PathBuf> {
    let binary_names = [
        "muscle-x86_64-pc-windows-msvc.exe",
        "muscle.exe",
        "muscle-x86_64-pc-windows-msvc",
        "muscle",
    ];

    // 0. Check user-managed app data tools directory first
    if let Some(managed) = crate::tool_manager::managed_muscle_dir() {
        for name in &binary_names {
            let candidate = managed.join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }

    // 1. Check relative to current executable (production app / release directory)
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            for name in &binary_names {
                let candidate = exe_dir.join(name);
                if candidate.is_file() {
                    return Some(candidate);
                }
                let candidate_bin = exe_dir.join("binaries").join(name);
                if candidate_bin.is_file() {
                    return Some(candidate_bin);
                }
            }
        }
    }

    // 2. Check current working directory and src-tauri paths (dev / test mode)
    if let Ok(cwd) = std::env::current_dir() {
        let search_dirs = [
            cwd.clone(),
            cwd.join("binaries"),
            cwd.join("src-tauri").join("binaries"),
            cwd.join("..").join("src-tauri").join("binaries"),
            cwd.join("..").join("binaries"),
        ];

        for dir in &search_dirs {
            for name in &binary_names {
                let candidate = dir.join(name);
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
    }

    // 3. Fallback: check system PATH
    find_binary_on_path(&binary_names)
}

pub(super) fn find_binary_on_path(names: &[&str]) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        for name in names {
            let candidate = dir.join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

pub(super) fn find_aligner_binary(tool: &str) -> Option<PathBuf> {
    let names: Vec<&str> = match tool {
        "muscle" => vec![
            "muscle-x86_64-pc-windows-msvc.exe",
            "muscle.exe",
            "muscle-x86_64-pc-windows-msvc",
            "muscle",
        ],
        "mafft" => {
            if cfg!(windows) {
                vec!["mafft.bat", "mafft.exe", "mafft.cmd", "mafft-win.exe", "mafft"]
            } else {
                vec!["mafft", "mafft.sh"]
            }
        }
        "clustalo" => {
            if cfg!(windows) {
                vec!["clustalo.exe", "clustalo-x86_64-pc-windows-msvc.exe", "clustalo"]
            } else {
                vec!["clustalo", "clustalo-x86_64-unknown-linux-gnu"]
            }
        }
        _ => return None,
    };

    if tool == "muscle" {
        if let Some(managed) = crate::tool_manager::managed_muscle_dir() {
            for name in &names {
                let cand = managed.join(name);
                if cand.is_file() {
                    return Some(cand);
                }
            }
        }
    }

    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            let dirs = [
                exe_dir.to_path_buf(),
                exe_dir.join("binaries"),
                exe_dir.join("bin"),
                exe_dir.join("bin").join("aligners"),
                exe_dir.join("aligners"),
            ];
            for dir in &dirs {
                for name in &names {
                    let cand = dir.join(name);
                    if cand.is_file() {
                        return Some(cand);
                    }
                }
            }
        }
    }

    if let Ok(cwd) = std::env::current_dir() {
        let dirs = [
            cwd.clone(),
            cwd.join("binaries"),
            cwd.join("bin").join("aligners"),
            cwd.join("src-tauri").join("binaries"),
            cwd.join("src-tauri").join("bin").join("aligners"),
            cwd.join("..").join("src-tauri").join("binaries"),
            cwd.join("..").join("src-tauri").join("bin").join("aligners"),
            cwd.join("..").join("binaries"),
        ];
        for dir in &dirs {
            for name in &names {
                let cand = dir.join(name);
                if cand.is_file() {
                    return Some(cand);
                }
            }
        }
    }

    find_binary_on_path(&names)
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct AlignerCapabilities {
    #[serde(rename = "muscleAvailable")]
    pub muscle_available: bool,
    #[serde(rename = "musclePath")]
    pub muscle_path: Option<String>,
    #[serde(rename = "mafftAvailable")]
    pub mafft_available: bool,
    #[serde(rename = "mafftPath")]
    pub mafft_path: Option<String>,
    #[serde(rename = "clustaloAvailable")]
    pub clustalo_available: bool,
    #[serde(rename = "clustaloPath")]
    pub clustalo_path: Option<String>,
    #[serde(rename = "biomsaAvailable")]
    pub biomsa_available: bool,
    #[serde(rename = "supportedModes")]
    pub supported_modes: Vec<String>,
}

pub fn get_aligner_capabilities() -> AlignerCapabilities {
    let muscle = find_aligner_binary("muscle");
    let mafft = find_aligner_binary("mafft");
    let clustalo = find_aligner_binary("clustalo");
    AlignerCapabilities {
        muscle_available: muscle.is_some(),
        muscle_path: muscle.map(|p| p.to_string_lossy().to_string()),
        mafft_available: mafft.is_some(),
        mafft_path: mafft.map(|p| p.to_string_lossy().to_string()),
        clustalo_available: clustalo.is_some(),
        clustalo_path: clustalo.map(|p| p.to_string_lossy().to_string()),
        biomsa_available: true,
        supported_modes: vec![
            "muscle".to_string(),
            "biomsa".to_string(),
            "mafft".to_string(),
            "clustalo".to_string(),
            "pairwise_global".to_string(),
            "pairwise_local".to_string(),
            "pairwise_semiglobal".to_string(),
        ],
    }
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct AlignmentV2Input {
    #[serde(rename = "sequencesToAlign")]
    pub sequences_to_align: Vec<InputSequence>,
    #[serde(rename = "isPairwiseAlignment", default)]
    pub is_pairwise_alignment: Option<bool>,
    #[serde(rename = "isAlignToRefSeq", default)]
    pub is_align_to_ref_seq: Option<bool>,
    #[serde(rename = "alignmentMode", default)]
    pub alignment_mode: Option<String>,
    #[serde(default)]
    pub algorithm: Option<String>,
    #[serde(rename = "mafftStrategy", default)]
    pub mafft_strategy: Option<String>,
    #[serde(rename = "clustaloIterations", default)]
    pub clustalo_iterations: Option<u32>,
    #[serde(rename = "allowFallback", default)]
    pub allow_fallback: Option<bool>,
    #[serde(default)]
    pub parameters: Option<AlignmentParameters>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct AlignmentV2Response {
    #[serde(rename = "alignedSequences")]
    pub aligned_sequences: Option<Vec<AlignedTrack>>,
    #[serde(rename = "pairwiseAlignments")]
    pub pairwise_alignments: Option<Vec<Vec<AlignedTrack>>>,
    pub summary: Option<AlignmentSummary>,
    #[serde(rename = "engineUsed")]
    pub engine_used: String,
    #[serde(rename = "requestedEngine")]
    pub requested_engine: String,
    #[serde(rename = "usedFallback")]
    pub used_fallback: bool,
    #[serde(rename = "fallbackReason")]
    pub fallback_reason: Option<String>,
}

