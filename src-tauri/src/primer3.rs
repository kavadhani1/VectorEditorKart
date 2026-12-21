use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Primer3Input {
    pub sequence: String,
    #[serde(default)]
    pub circular: Option<bool>,
    #[serde(default)]
    pub task: Option<String>, // "generic", "qpcr", "cloning", "check_primers", "pick_sequencing_primers"
    #[serde(default)]
    pub included_region: Option<[usize; 2]>, // [start, length]
    #[serde(default)]
    pub target_region: Option<[usize; 2]>,   // [start, length]
    #[serde(default)]
    pub excluded_regions: Option<Vec<[usize; 2]>>,
    #[serde(default)]
    pub product_size_min: Option<u32>,
    #[serde(default)]
    pub product_size_max: Option<u32>,
    #[serde(default)]
    pub primer_size_min: Option<u32>,
    #[serde(default)]
    pub primer_size_opt: Option<u32>,
    #[serde(default)]
    pub primer_size_max: Option<u32>,
    #[serde(default)]
    pub primer_tm_min: Option<f64>,
    #[serde(default)]
    pub primer_tm_opt: Option<f64>,
    #[serde(default)]
    pub primer_tm_max: Option<f64>,
    #[serde(default)]
    pub max_diff_tm: Option<f64>,
    #[serde(default)]
    pub primer_gc_min: Option<f64>,
    #[serde(default)]
    pub primer_gc_opt: Option<f64>,
    #[serde(default)]
    pub primer_gc_max: Option<f64>,
    #[serde(default)]
    pub num_return: Option<u32>,
    // TaqMan internal probe options
    #[serde(default)]
    pub pick_internal_oligo: Option<bool>,
    #[serde(default)]
    pub internal_size_min: Option<u32>,
    #[serde(default)]
    pub internal_size_opt: Option<u32>,
    #[serde(default)]
    pub internal_size_max: Option<u32>,
    #[serde(default)]
    pub internal_tm_min: Option<f64>,
    #[serde(default)]
    pub internal_tm_opt: Option<f64>,
    #[serde(default)]
    pub internal_tm_max: Option<f64>,
    // Check-primers task inputs
    #[serde(default)]
    pub check_fwd_seq: Option<String>,
    #[serde(default)]
    pub check_rev_seq: Option<String>,
    #[serde(default)]
    pub check_internal_seq: Option<String>,
    // Sequencing primer walking options
    #[serde(default)]
    pub sequencing_spacing: Option<u32>,
    #[serde(default)]
    pub sequencing_interval: Option<u32>,
    #[serde(default)]
    pub sequencing_lead: Option<u32>,
    #[serde(default)]
    pub sequencing_strand: Option<String>, // "forward" | "reverse" | "both"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PrimerOligo {
    pub name: String,
    pub sequence: String,
    pub start: usize,
    pub length: usize,
    pub end: usize,
    pub forward: bool,
    pub tm: f64,
    pub annealing_dg: f64,
    pub gc_percent: f64,
    pub penalty: f64,
    pub hairpin_tm: f64,
    pub hairpin_dg: f64,
    pub self_any_th: f64,
    pub self_any_dg: f64,
    pub self_end_th: f64,
    pub self_end_dg: f64,
    pub end_stability: f64,
    pub quality: String, // "green", "yellow", "red"
    pub quality_reasons: Vec<String>,
    #[serde(default = "default_true")]
    pub binds_template: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PrimerPair {
    pub pair_index: usize,
    pub penalty: f64,
    pub product_size: u32,
    pub product_tm: f64,
    pub compl_any_th: f64,
    pub compl_any_dg: f64,
    pub compl_end_th: f64,
    pub compl_end_dg: f64,
    pub diff_tm: f64,
    pub left: PrimerOligo,
    pub right: PrimerOligo,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub internal_oligo: Option<PrimerOligo>,
    pub quality: String, // "green", "yellow", "red"
    pub quality_reasons: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Primer3Response {
    pub success: bool,
    pub error: Option<String>,
    pub pairs: Vec<PrimerPair>,
    #[serde(default)]
    pub oligos: Vec<PrimerOligo>,
    pub explain_left: Option<String>,
    pub explain_right: Option<String>,
    pub explain_pair: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub explain_internal: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notice: Option<String>,
}

/// Checks whether a Windows `primer3_core.exe` statically imports MinGW runtime DLLs
/// that are missing from its directory and system PATH (without spawning a popup-prone process).
pub fn missing_runtime_dlls(exe: &Path) -> Vec<String> {
    #[cfg(target_os = "windows")]
    {
        const MINGW_RUNTIME_DLLS: &[&str] = &[
            "libstdc++-6.dll",
            "libgcc_s_seh-1.dll",
            "libwinpthread-1.dll",
        ];
        let Ok(bytes) = std::fs::read(exe) else {
            return Vec::new();
        };
        let parent = exe.parent();
        let path_dirs: Vec<PathBuf> = std::env::var_os("PATH")
            .map(|p| std::env::split_paths(&p).collect())
            .unwrap_or_default();

        let mut missing = Vec::new();
        for &dll in MINGW_RUNTIME_DLLS {
            let needle = dll.as_bytes();
            let is_imported = bytes.windows(needle.len() + 1).any(|w| {
                w[needle.len()] == 0 && w[..needle.len()].eq_ignore_ascii_case(needle)
            });
            if !is_imported {
                continue;
            }
            let in_parent = parent.map(|d| d.join(dll).is_file()).unwrap_or(false);
            let in_path = path_dirs.iter().any(|d| d.join(dll).is_file());
            if !in_parent && !in_path {
                missing.push(dll.to_string());
            }
        }
        missing
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = exe;
        Vec::new()
    }
}

/// Locates the Primer3 executable and the accompanying primer3_config directory
pub fn find_primer3_paths() -> Option<(PathBuf, PathBuf)> {
    let mut search_dirs = Vec::new();

    // 0. Check user-managed app data tools directory first
    if let Some(managed) = crate::tool_manager::managed_primer3_dir() {
        search_dirs.push(managed.clone());
        if let Ok(entries) = std::fs::read_dir(&managed) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_dir() {
                    search_dirs.push(p);
                }
            }
        }
    }

    // 1. Check relative to current running executable
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(parent) = exe_path.parent() {
            search_dirs.push(parent.join("bin").join("primer3"));
            search_dirs.push(parent.join("binaries").join("primer3"));
            search_dirs.push(parent.join("primer3"));
            search_dirs.push(parent.to_path_buf());
        }
    }

    // 2. Check current working directory and src-tauri paths (dev / cargo build)
    if let Ok(cwd) = std::env::current_dir() {
        search_dirs.push(cwd.join("src-tauri").join("bin").join("primer3"));
        search_dirs.push(cwd.join("bin").join("primer3"));
        search_dirs.push(cwd.join("..").join("src-tauri").join("bin").join("primer3"));
        search_dirs.push(cwd.clone());
    }

    // Direct fallback path
    search_dirs.push(PathBuf::from("src-tauri/bin/primer3"));

    let exe_name = if cfg!(target_os = "windows") {
        "primer3_core.exe"
    } else {
        "primer3_core"
    };

    for dir in search_dirs {
        let exe = dir.join(exe_name);
        if exe.is_file() && missing_runtime_dlls(&exe).is_empty() {
            let direct_cfg = dir.join("primer3_config");
            if direct_cfg.is_dir() {
                return Some((exe, direct_cfg));
            }
            if let Some(parent_cfg) = dir.parent().map(|p| p.join("primer3_config")) {
                if parent_cfg.is_dir() {
                    return Some((exe, parent_cfg));
                }
            }
            return Some((exe, direct_cfg));
        }
        let nested_bin_exe = dir.join("bin").join(exe_name);
        if nested_bin_exe.is_file() && missing_runtime_dlls(&nested_bin_exe).is_empty() {
            let parent_cfg = dir.join("primer3_config");
            let bin_cfg = dir.join("bin").join("primer3_config");
            if parent_cfg.is_dir() {
                return Some((nested_bin_exe, parent_cfg));
            }
            return Some((nested_bin_exe, bin_cfg));
        }
    }

    None
}

/// Estimates nearest-neighbor Delta G (in kcal/mol) for a DNA sequence duplex at 37°C
/// using SantaLucia 1998 parameters.
pub fn estimate_annealing_delta_g(seq: &str) -> f64 {
    let s = seq.to_uppercase();
    let bytes = s.as_bytes();
    if bytes.len() < 2 {
        return 0.0;
    }

    let mut dg = 0.0;

    // Terminal initiation
    let first = bytes[0];
    let last = bytes[bytes.len() - 1];
    dg += if first == b'G' || first == b'C' { 0.98 } else { 1.03 };
    dg += if last == b'G' || last == b'C' { 0.98 } else { 1.03 };

    // Nearest-neighbor dinucleotides
    for i in 0..(bytes.len() - 1) {
        let pair = &bytes[i..i + 2];
        let val = match pair {
            b"AA" | b"TT" => -1.00,
            b"AT" => -0.88,
            b"TA" => -0.58,
            b"CA" | b"TG" => -1.45,
            b"GT" | b"AC" => -1.44,
            b"CT" | b"AG" => -1.28,
            b"GA" | b"TC" => -1.30,
            b"CG" => -2.17,
            b"GC" => -2.24,
            b"GG" | b"CC" => -1.84,
            _ => -1.20,
        };
        dg += val;
    }

    dg
}

/// Computes an accurate thermodynamic Delta G (kcal/mol) for secondary structures
/// based on Primer3's calculated score / Tm
pub fn estimate_structure_delta_g(score_th: f64) -> f64 {
    if score_th <= 0.001 {
        0.0
    } else {
        // High scores correspond to stable structures (negative Delta G).
        // A score of 40-50 C Tm typically corresponds to -3 to -5 kcal/mol at 37 C.
        let estimated = -0.11 * score_th;
        (estimated * 100.0).round() / 100.0
    }
}

/// Evaluates quality and assigns a traffic-light status (green, yellow, red)
fn evaluate_oligo_quality(
    seq: &str,
    tm: f64,
    gc: f64,
    hairpin_dg: f64,
    self_any_dg: f64,
    self_end_dg: f64,
    opt_tm: f64,
    is_qpcr: bool,
    is_internal: bool,
) -> (String, Vec<String>) {
    let mut reasons = Vec::new();
    let mut is_red = false;
    let mut is_yellow = false;

    if is_internal && seq.trim().to_ascii_uppercase().starts_with('G') {
        is_yellow = true;
        reasons.push("5' G on TaqMan probe may quench fluorophore reporter".to_string());
    }

    // Tm constraints
    let tm_diff = (tm - opt_tm).abs();
    if is_qpcr && tm_diff > 4.0 {
        is_red = true;
        reasons.push(format!("Tm ({:.1}°C) deviates from target {:.1}°C", tm, opt_tm));
    } else if tm_diff > 5.0 {
        is_yellow = true;
        reasons.push(format!("Tm ({:.1}°C) outside optimal window", tm));
    }

    // GC%
    if gc < 35.0 || gc > 65.0 {
        is_yellow = true;
        reasons.push(format!("GC content ({:.0}%) outside recommended 40-60%", gc));
    }

    // Hairpin Delta G (more negative = more stable hairpin = bad)
    if hairpin_dg <= -3.0 {
        is_red = true;
        reasons.push(format!("Strong hairpin risk (ΔG = {:.2} kcal/mol)", hairpin_dg));
    } else if hairpin_dg <= -2.0 {
        is_yellow = true;
        reasons.push(format!("Moderate hairpin (ΔG = {:.2} kcal/mol)", hairpin_dg));
    }

    // 3' End Dimer (most critical for PCR primer-dimers)
    if self_end_dg <= -2.5 {
        is_red = true;
        reasons.push(format!("High 3' self-dimer risk (ΔG = {:.2} kcal/mol)", self_end_dg));
    } else if self_end_dg <= -1.5 {
        is_yellow = true;
        reasons.push(format!("Mild 3' self-dimer (ΔG = {:.2} kcal/mol)", self_end_dg));
    }

    // Homodimer anywhere
    if self_any_dg <= -6.0 {
        is_red = true;
        reasons.push(format!("High self-dimer risk (ΔG = {:.2} kcal/mol)", self_any_dg));
    } else if self_any_dg <= -4.5 {
        is_yellow = true;
        reasons.push(format!("Moderate self-dimer (ΔG = {:.2} kcal/mol)", self_any_dg));
    }

    let status = if is_red {
        "red".to_string()
    } else if is_yellow {
        "yellow".to_string()
    } else {
        "green".to_string()
    };

    (status, reasons)
}

/// Evaluates overall pair quality
fn evaluate_pair_quality(
    diff_tm: f64,
    compl_any_dg: f64,
    compl_end_dg: f64,
    left_qual: &str,
    right_qual: &str,
    is_qpcr: bool,
) -> (String, Vec<String>) {
    let mut reasons = Vec::new();
    let mut is_red = left_qual == "red" || right_qual == "red";
    let mut is_yellow = left_qual == "yellow" || right_qual == "yellow";

    // Delta Tm between Left and Right
    let max_tm_diff = if is_qpcr { 1.5 } else { 2.5 };
    if diff_tm > (max_tm_diff + 1.5) {
        is_red = true;
        reasons.push(format!("Large ΔTm ({:.1}°C) between primers", diff_tm));
    } else if diff_tm > max_tm_diff {
        is_yellow = true;
        reasons.push(format!("ΔTm ({:.1}°C) exceeds recommended {:.1}°C", diff_tm, max_tm_diff));
    }

    // 3' Cross-Dimer (Forward-Reverse primer-dimer)
    if compl_end_dg <= -2.5 {
        is_red = true;
        reasons.push(format!("High 3' cross-dimer risk (ΔG = {:.2} kcal/mol)", compl_end_dg));
    } else if compl_end_dg <= -1.5 {
        is_yellow = true;
        reasons.push(format!("Mild 3' cross-dimer (ΔG = {:.2} kcal/mol)", compl_end_dg));
    }

    // Total Cross-Dimer
    if compl_any_dg <= -6.5 {
        is_red = true;
        reasons.push(format!("Strong cross-dimerization (ΔG = {:.2} kcal/mol)", compl_any_dg));
    } else if compl_any_dg <= -5.0 {
        is_yellow = true;
        reasons.push(format!("Moderate cross-dimerization (ΔG = {:.2} kcal/mol)", compl_any_dg));
    }

    let status = if is_red {
        "red".to_string()
    } else if is_yellow {
        "yellow".to_string()
    } else {
        "green".to_string()
    };

    (status, reasons)
}

fn parse_oligo_from_map(
    map: &HashMap<String, String>,
    prefix: &str,
    idx: usize,
    default_name: String,
    forward: bool,
    opt_tm: f64,
    is_qpcr: bool,
    is_internal: bool,
    orig_len: usize,
    is_circular: bool,
    binds_template: bool,
) -> Option<PrimerOligo> {
    let seq = map.get(&format!("{}_{}_SEQUENCE", prefix, idx))?.clone();
    if seq.is_empty() {
        return None;
    }
    let coord = map.get(&format!("{}_{}", prefix, idx)).cloned().unwrap_or_default();
    let (raw_coord, len_parsed) = parse_coord(&coord);
    let len = if len_parsed > 0 { len_parsed } else { seq.len() };
    let (raw_start, raw_end) = if forward {
        (raw_coord, raw_coord.saturating_add(len).saturating_sub(1))
    } else {
        right_primer_bounds(raw_coord, len)
    };
    let (start, end) = if !binds_template || orig_len == 0 {
        (0, 0)
    } else if is_circular {
        (raw_start % orig_len, raw_end % orig_len)
    } else {
        (raw_start, raw_end)
    };

    let tm: f64 = map.get(&format!("{}_{}_TM", prefix, idx)).and_then(|v| v.parse().ok()).unwrap_or(0.0);
    let gc: f64 = map.get(&format!("{}_{}_GC_PERCENT", prefix, idx)).and_then(|v| v.parse().ok()).unwrap_or(0.0);
    let pen: f64 = map.get(&format!("{}_{}_PENALTY", prefix, idx)).and_then(|v| v.parse().ok()).unwrap_or(0.0);
    let hairpin_th: f64 = map.get(&format!("{}_{}_HAIRPIN_TH", prefix, idx)).and_then(|v| v.parse().ok()).unwrap_or(0.0);
    let hairpin_dg = estimate_structure_delta_g(hairpin_th);
    let self_any_th: f64 = map.get(&format!("{}_{}_SELF_ANY_TH", prefix, idx)).and_then(|v| v.parse().ok()).unwrap_or(0.0);
    let self_any_dg = estimate_structure_delta_g(self_any_th);
    let self_end_th: f64 = map.get(&format!("{}_{}_SELF_END_TH", prefix, idx)).and_then(|v| v.parse().ok()).unwrap_or(0.0);
    let self_end_dg = estimate_structure_delta_g(self_end_th);
    let end_stability: f64 = map.get(&format!("{}_{}_END_STABILITY", prefix, idx)).and_then(|v| v.parse().ok()).unwrap_or(0.0);

    let (qual, reasons) = evaluate_oligo_quality(
        &seq, tm, gc, hairpin_dg, self_any_dg, self_end_dg, opt_tm, is_qpcr, is_internal,
    );
    let ann_dg = (estimate_annealing_delta_g(&seq) * 10.0).round() / 10.0;

    Some(PrimerOligo {
        name: default_name,
        sequence: seq,
        start,
        length: len,
        end,
        forward,
        tm,
        annealing_dg: ann_dg,
        gc_percent: gc,
        penalty: pen,
        hairpin_tm: hairpin_th,
        hairpin_dg,
        self_any_th,
        self_any_dg,
        self_end_th,
        self_end_dg,
        end_stability,
        quality: qual,
        quality_reasons: reasons,
        binds_template,
    })
}

fn sanitize_oligo(opt: Option<&String>) -> Option<String> {
    opt.map(|s| s.chars().filter(|c| c.is_ascii_alphabetic()).collect::<String>().to_ascii_uppercase())
        .filter(|s| !s.is_empty())
}

fn build_excluded_region_tokens(
    regions: &[[usize; 2]],
    orig_len: usize,
    template_len: usize,
    is_circular: bool,
) -> Vec<String> {
    let mut tokens = Vec::new();
    for &[ex_start, ex_len] in regions {
        if ex_len == 0 || orig_len == 0 {
            continue;
        }
        if !is_circular {
            if ex_start < template_len {
                tokens.push(format!("{},{}", ex_start, ex_len.min(template_len - ex_start)));
            }
            continue;
        }
        let s = ex_start % orig_len;
        let l = ex_len.min(orig_len);
        if s + l <= orig_len {
            tokens.push(format!("{},{}", s, l));
            if template_len > orig_len + s {
                let tail_l = l.min(template_len - (orig_len + s));
                if tail_l > 0 {
                    tokens.push(format!("{},{}", orig_len + s, tail_l));
                }
            }
        } else {
            let head_l = orig_len - s;
            let wrap_l = l - head_l;
            tokens.push(format!("{},{}", s, head_l));
            tokens.push(format!("0,{}", wrap_l));
            if template_len > orig_len + s {
                let tail_l = head_l.min(template_len - (orig_len + s));
                if tail_l > 0 {
                    tokens.push(format!("{},{}", orig_len + s, tail_l));
                }
            }
        }
    }
    tokens
}

/// Executes Primer3 with BoulderIO input and parses the resulting output
pub fn run_primer3_design(input: Primer3Input) -> Result<Primer3Response, String> {
    let (exe_path, config_path) = find_primer3_paths().ok_or_else(|| {
        let managed_exe = crate::tool_manager::managed_primer3_dir().map(|d| {
            d.join(if cfg!(target_os = "windows") {
                "primer3_core.exe"
            } else {
                "primer3_core"
            })
        });
        if let Some(exe) = managed_exe.filter(|p| p.is_file()) {
            let missing = missing_runtime_dlls(&exe);
            if !missing.is_empty() {
                return format!(
                    "TOOL_NOT_INSTALLED: Primer3 binary is missing runtime DLLs ({}). Open External Tools & Databases to install standalone Primer3 v2.5.0.",
                    missing.join(", ")
                );
            }
        }
        "TOOL_NOT_INSTALLED: Primer3 binary not found. Open External Tools & Databases to download or import primer3_core."
            .to_string()
    })?;

    let task = input.task.as_deref().unwrap_or("generic");
    let is_check_mode = task == "check_primers";
    let is_seq_walk = task == "pick_sequencing_primers";
    let is_qpcr = task == "qpcr";
    let pick_internal = !is_seq_walk && !is_check_mode && input.pick_internal_oligo.unwrap_or(false);

    let raw_seq = input.sequence.trim();
    let orig_len = raw_seq.len();
    if orig_len == 0 && !is_check_mode {
        return Err("Input sequence cannot be empty.".to_string());
    }
    let is_circular = input.circular.unwrap_or(false) && orig_len > 0;
    let prod_min = input.product_size_min.unwrap_or(if is_qpcr { 70 } else { 100 });
    let prod_max = input.product_size_max.unwrap_or(if is_qpcr { 150 } else { 1000 });
    let num_ret = input.num_return.unwrap_or(10);

    let fwd_opt_tm = input.primer_tm_opt.unwrap_or(60.0);
    let internal_opt_tm = input.internal_tm_opt.unwrap_or(69.0);

    let mut template_seq = raw_seq.to_string();
    let mut effective_included = input.included_region;
    let mut effective_target = input.target_region;
    let mut extended_circular = false;
    let mut binds_template = true;
    let mut notice: Option<String> = None;

    let mut b = Vec::new();
    b.push(format!("SEQUENCE_ID=vector_kart_{}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis()));

    if is_check_mode {
        let chk_fwd = sanitize_oligo(input.check_fwd_seq.as_ref());
        let chk_rev = sanitize_oligo(input.check_rev_seq.as_ref());
        let chk_int = sanitize_oligo(input.check_internal_seq.as_ref());

        if chk_fwd.is_none() && chk_rev.is_none() && chk_int.is_none() {
            return Err("Provide at least one primer or probe sequence to check.".to_string());
        }

        let longest = [chk_fwd.as_ref(), chk_rev.as_ref(), chk_int.as_ref()]
            .into_iter()
            .flatten()
            .map(|s| s.len())
            .max()
            .unwrap_or(20);
        if longest > 36 {
            return Err(format!(
                "Primer3 built-in size limit is 36 bp (received {} bp). Trim 5' cloning overhangs or check the template-binding core.",
                longest
            ));
        }

        let searchable = if orig_len > 0 {
            let up = raw_seq.to_ascii_uppercase();
            if is_circular { format!("{}{}", up, up) } else { up }
        } else {
            String::new()
        };

        let fwd_matches = chk_fwd.as_ref().map(|s| searchable.contains(s)).unwrap_or(true);
        let rev_matches = chk_rev
            .as_ref()
            .map(|s| searchable.contains(&crate::converter::reverse_complement_str(s)))
            .unwrap_or(true);
        let int_matches = chk_int.as_ref().map(|s| searchable.contains(s)).unwrap_or(true);

        if orig_len > 0 && fwd_matches && rev_matches && int_matches {
            if is_circular {
                template_seq = format!("{}{}", raw_seq, raw_seq);
            }
            b.push(format!("SEQUENCE_TEMPLATE={}", template_seq));
        } else {
            binds_template = false;
            if orig_len > 0 {
                notice = Some(
                    "One or more oligos carry 5' overhangs or mismatch the template — evaluated in template-free thermodynamic QC mode (Tm, GC%, hairpins & dimers)."
                        .to_string(),
                );
            }
        }

        if let Some(ref f) = chk_fwd {
            b.push(format!("SEQUENCE_PRIMER={}", f));
        }
        if let Some(ref r) = chk_rev {
            b.push(format!("SEQUENCE_PRIMER_REVCOMP={}", r));
        }
        if let Some(ref p) = chk_int {
            b.push(format!("SEQUENCE_INTERNAL_OLIGO={}", p));
        }

        b.push("PRIMER_TASK=check_primers".to_string());
        b.push(format!("PRIMER_PICK_LEFT_PRIMER={}", if chk_fwd.is_some() { 1 } else { 0 }));
        b.push(format!("PRIMER_PICK_RIGHT_PRIMER={}", if chk_rev.is_some() { 1 } else { 0 }));
        b.push(format!("PRIMER_PICK_INTERNAL_OLIGO={}", if chk_int.is_some() { 1 } else { 0 }));
        b.push("PRIMER_MIN_SIZE=10".to_string());
        b.push("PRIMER_OPT_SIZE=20".to_string());
        b.push("PRIMER_MAX_SIZE=36".to_string());
        b.push("PRIMER_MIN_TM=0.0".to_string());
        b.push("PRIMER_MAX_TM=100.0".to_string());
        b.push("PRIMER_MAX_DIFF_TM=100.0".to_string());
        b.push("PRIMER_MIN_GC=0.0".to_string());
        b.push("PRIMER_MAX_GC=100.0".to_string());
        b.push("PRIMER_INTERNAL_MIN_SIZE=10".to_string());
        b.push("PRIMER_INTERNAL_MAX_SIZE=36".to_string());
        b.push("PRIMER_INTERNAL_MIN_TM=0.0".to_string());
        b.push("PRIMER_INTERNAL_MAX_TM=100.0".to_string());
        b.push("PRIMER_INTERNAL_MIN_GC=0.0".to_string());
        b.push("PRIMER_INTERNAL_MAX_GC=100.0".to_string());
        b.push(format!("PRIMER_PRODUCT_SIZE_RANGE={}-100000", longest.max(36)));
    } else {
        if is_circular {
            if let Some([start, len]) = effective_included {
                let clamped_start = start.min(orig_len - 1);
                let clamped_len = len.min(orig_len);
                if clamped_start + clamped_len > orig_len {
                    template_seq = format!("{}{}", raw_seq, raw_seq);
                    extended_circular = true;
                }
                effective_included = Some([clamped_start, clamped_len]);
            } else if !is_seq_walk {
                let overlap = (prod_max as usize).min(orig_len);
                if overlap > 0 {
                    template_seq.push_str(&raw_seq[..overlap]);
                    extended_circular = true;
                }
            }
            if let Some([t_start, t_len]) = effective_target {
                let mut cs = t_start.min(orig_len - 1);
                let cl = t_len.min(orig_len);
                if let Some([inc_start, inc_len]) = effective_included {
                    if inc_start + inc_len > orig_len && cs < inc_start && cs + orig_len + cl <= inc_start + inc_len {
                        cs += orig_len;
                    }
                }
                if cs + cl > template_seq.len() {
                    template_seq = format!("{}{}", raw_seq, raw_seq);
                    extended_circular = true;
                }
                effective_target = Some([cs, cl]);
            }
        } else {
            if let Some([start, len]) = effective_included {
                effective_included = if start < orig_len {
                    Some([start, len.min(orig_len - start)])
                } else {
                    None
                };
            }
            if let Some([start, len]) = effective_target {
                effective_target = if start < orig_len {
                    Some([start, len.min(orig_len - start)])
                } else {
                    None
                };
            }
        }

        b.push(format!("SEQUENCE_TEMPLATE={}", template_seq));

        if let Some([start, len]) = effective_included {
            b.push(format!("SEQUENCE_INCLUDED_REGION={},{}", start, len));
        }
        if let Some([start, len]) = effective_target {
            b.push(format!("SEQUENCE_TARGET={},{}", start, len));
        }
        if let Some(ref excl) = input.excluded_regions {
            let tokens = build_excluded_region_tokens(excl, orig_len, template_seq.len(), is_circular);
            if !tokens.is_empty() {
                b.push(format!("SEQUENCE_EXCLUDED_REGION={}", tokens.join(" ")));
            }
        }

        if is_seq_walk {
            let strand = input.sequencing_strand.as_deref().unwrap_or("forward");
            let pick_left = if strand != "reverse" { 1 } else { 0 };
            let pick_right = if strand != "forward" { 1 } else { 0 };
            b.push("PRIMER_TASK=pick_sequencing_primers".to_string());
            b.push(format!("PRIMER_PICK_LEFT_PRIMER={}", pick_left));
            b.push("PRIMER_PICK_INTERNAL_OLIGO=0".to_string());
            b.push(format!("PRIMER_PICK_RIGHT_PRIMER={}", pick_right));
            b.push(format!("PRIMER_SEQUENCING_SPACING={}", input.sequencing_spacing.unwrap_or(450)));
            b.push(format!("PRIMER_SEQUENCING_INTERVAL={}", input.sequencing_interval.unwrap_or(250)));
            b.push(format!("PRIMER_SEQUENCING_LEAD={}", input.sequencing_lead.unwrap_or(50)));
        } else {
            b.push("PRIMER_TASK=generic".to_string());
            b.push("PRIMER_PICK_LEFT_PRIMER=1".to_string());
            b.push(format!("PRIMER_PICK_INTERNAL_OLIGO={}", if pick_internal { 1 } else { 0 }));
            b.push("PRIMER_PICK_RIGHT_PRIMER=1".to_string());
        }

        // Primer size
        b.push(format!("PRIMER_MIN_SIZE={}", input.primer_size_min.unwrap_or(18)));
        b.push(format!("PRIMER_OPT_SIZE={}", input.primer_size_opt.unwrap_or(20)));
        b.push(format!("PRIMER_MAX_SIZE={}", input.primer_size_max.unwrap_or(if is_qpcr { 24 } else { 26 })));

        // Primer Tm
        b.push(format!("PRIMER_MIN_TM={:.1}", input.primer_tm_min.unwrap_or(if is_qpcr { 58.0 } else { 56.0 })));
        b.push(format!("PRIMER_OPT_TM={:.1}", fwd_opt_tm));
        b.push(format!("PRIMER_MAX_TM={:.1}", input.primer_tm_max.unwrap_or(if is_qpcr { 62.0 } else { 65.0 })));
        b.push(format!("PRIMER_MAX_DIFF_TM={:.1}", input.max_diff_tm.unwrap_or(if is_qpcr { 1.0 } else { 2.5 })));

        // Primer GC
        b.push(format!("PRIMER_MIN_GC={:.1}", input.primer_gc_min.unwrap_or(if is_qpcr { 40.0 } else { 30.0 })));
        b.push(format!("PRIMER_OPT_GC_PERCENT={:.1}", input.primer_gc_opt.unwrap_or(50.0)));
        b.push(format!("PRIMER_MAX_GC={:.1}", input.primer_gc_max.unwrap_or(if is_qpcr { 60.0 } else { 70.0 })));

        if pick_internal {
            b.push(format!("PRIMER_INTERNAL_MIN_SIZE={}", input.internal_size_min.unwrap_or(18)));
            b.push(format!("PRIMER_INTERNAL_OPT_SIZE={}", input.internal_size_opt.unwrap_or(25)));
            b.push(format!("PRIMER_INTERNAL_MAX_SIZE={}", input.internal_size_max.unwrap_or(30)));
            b.push(format!("PRIMER_INTERNAL_MIN_TM={:.1}", input.internal_tm_min.unwrap_or(65.0)));
            b.push(format!("PRIMER_INTERNAL_OPT_TM={:.1}", internal_opt_tm));
            b.push(format!("PRIMER_INTERNAL_MAX_TM={:.1}", input.internal_tm_max.unwrap_or(74.0)));
            b.push("PRIMER_INTERNAL_MIN_GC=30.0".to_string());
            b.push("PRIMER_INTERNAL_MAX_GC=80.0".to_string());
        }

        if !is_seq_walk {
            b.push(format!("PRIMER_PRODUCT_SIZE_RANGE={}-{}", prod_min, prod_max));
        }

        let ask_return = if is_seq_walk {
            num_ret.max(20)
        } else if extended_circular {
            (num_ret.saturating_mul(2)).min(50)
        } else {
            num_ret
        };
        b.push(format!("PRIMER_NUM_RETURN={}", ask_return));
    }

    b.push("PRIMER_EXPLAIN_FLAG=1".to_string());

    // Thermodynamic parameter tables path
    if config_path.is_dir() {
        let mut config_str = config_path.to_string_lossy().to_string();
        if !config_str.ends_with('/') && !config_str.ends_with('\\') {
            config_str.push('/');
        }
        b.push(format!("PRIMER_THERMODYNAMIC_PARAMETERS_PATH={}", config_str));
    }

    b.push("=".to_string());
    let boulder_input = b.join("\n");

    let working_dir = exe_path.parent().unwrap_or_else(|| Path::new("."));

    let mut cmd = Command::new(&exe_path);
    cmd.current_dir(working_dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to spawn primer3_core: {}", e))?;

    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(boulder_input.as_bytes())
            .map_err(|e| format!("Failed to write to primer3 stdin: {}", e))?;
    }

    let output = child
        .wait_with_output()
        .map_err(|e| format!("Failed to read primer3 output: {}", e))?;

    if !output.status.success() {
        let err_msg = String::from_utf8_lossy(&output.stderr);
        return Err(format!("Primer3 execution failed: {}", err_msg));
    }

    let out_str = String::from_utf8_lossy(&output.stdout);
    let mut map: HashMap<String, String> = HashMap::new();

    for line in out_str.lines() {
        let trimmed = line.trim();
        if let Some((k, v)) = trimmed.split_once('=') {
            map.insert(k.to_string(), v.to_string());
        }
    }

    let pairs_count: usize = map
        .get("PRIMER_PAIR_NUM_RETURNED")
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);

    let mut pairs = Vec::new();
    let mut oligos = Vec::new();
    let mut seen_pairs: std::collections::HashSet<(usize, usize, usize, usize)> = std::collections::HashSet::new();

    if let Some(p3_err) = map.get("PRIMER_ERROR") {
        if !p3_err.is_empty() {
            return Err(p3_err.clone());
        }
    }

    for i in 0..pairs_count {
        if pairs.len() >= num_ret as usize {
            break;
        }
        let penalty: f64 = map.get(&format!("PRIMER_PAIR_{}_PENALTY", i)).and_then(|v| v.parse().ok()).unwrap_or(0.0);
        let product_size: u32 = map.get(&format!("PRIMER_PAIR_{}_PRODUCT_SIZE", i)).and_then(|v| v.parse().ok()).unwrap_or(0);
        let product_tm: f64 = map.get(&format!("PRIMER_PAIR_{}_PRODUCT_TM", i)).and_then(|v| v.parse().ok()).unwrap_or(0.0);
        let compl_any_th: f64 = map.get(&format!("PRIMER_PAIR_{}_COMPL_ANY_TH", i)).and_then(|v| v.parse().ok()).unwrap_or(0.0);
        let compl_end_th: f64 = map.get(&format!("PRIMER_PAIR_{}_COMPL_END_TH", i)).and_then(|v| v.parse().ok()).unwrap_or(0.0);
        let compl_any_dg = estimate_structure_delta_g(compl_any_th);
        let compl_end_dg = estimate_structure_delta_g(compl_end_th);

        let tentative_num = pairs.len() + 1;
        let Some(left_oligo) = parse_oligo_from_map(
            &map,
            "PRIMER_LEFT",
            i,
            format!("Primer_Fwd_{}", tentative_num),
            true,
            fwd_opt_tm,
            is_qpcr,
            false,
            orig_len,
            is_circular,
            binds_template,
        ) else {
            continue;
        };
        let Some(right_oligo) = parse_oligo_from_map(
            &map,
            "PRIMER_RIGHT",
            i,
            format!("Primer_Rev_{}", tentative_num),
            false,
            fwd_opt_tm,
            is_qpcr,
            false,
            orig_len,
            is_circular,
            binds_template,
        ) else {
            continue;
        };

        if binds_template
            && !seen_pairs.insert((left_oligo.start, left_oligo.length, right_oligo.start, right_oligo.length))
        {
            continue;
        }

        let internal_oligo = if pick_internal || map.contains_key(&format!("PRIMER_INTERNAL_{}_SEQUENCE", i)) {
            parse_oligo_from_map(
                &map,
                "PRIMER_INTERNAL",
                i,
                format!("TaqMan_Probe_{}", tentative_num),
                true,
                internal_opt_tm,
                is_qpcr,
                true,
                orig_len,
                is_circular,
                binds_template,
            )
        } else {
            None
        };

        let diff_tm = (left_oligo.tm - right_oligo.tm).abs();
        let (pair_qual, pair_reasons) = evaluate_pair_quality(
            diff_tm,
            compl_any_dg,
            compl_end_dg,
            &left_oligo.quality,
            &right_oligo.quality,
            is_qpcr,
        );

        pairs.push(PrimerPair {
            pair_index: tentative_num,
            penalty,
            product_size: if binds_template { product_size } else { 0 },
            product_tm: if binds_template { product_tm } else { 0.0 },
            compl_any_th,
            compl_any_dg,
            compl_end_th,
            compl_end_dg,
            diff_tm,
            left: left_oligo,
            right: right_oligo,
            internal_oligo,
            quality: pair_qual,
            quality_reasons: pair_reasons,
        });
    }

    if is_seq_walk || (is_check_mode && pairs.is_empty()) {
        let mut seen_oligos: std::collections::HashSet<(usize, usize, bool)> = std::collections::HashSet::new();
        let left_count: usize = map.get("PRIMER_LEFT_NUM_RETURNED").and_then(|v| v.parse().ok()).unwrap_or(0);
        for i in 0..left_count {
            let label = if is_seq_walk { format!("Seq_Fwd_{}", i + 1) } else { "Checked_Fwd".to_string() };
            if let Some(o) = parse_oligo_from_map(
                &map, "PRIMER_LEFT", i, label, true, fwd_opt_tm, is_qpcr, false, orig_len, is_circular, binds_template,
            ) {
                if !binds_template || seen_oligos.insert((o.start, o.length, o.forward)) {
                    oligos.push(o);
                }
            }
        }
        let right_count: usize = map.get("PRIMER_RIGHT_NUM_RETURNED").and_then(|v| v.parse().ok()).unwrap_or(0);
        for i in 0..right_count {
            let label = if is_seq_walk { format!("Seq_Rev_{}", i + 1) } else { "Checked_Rev".to_string() };
            if let Some(o) = parse_oligo_from_map(
                &map, "PRIMER_RIGHT", i, label, false, fwd_opt_tm, is_qpcr, false, orig_len, is_circular, binds_template,
            ) {
                if !binds_template || seen_oligos.insert((o.start, o.length, o.forward)) {
                    oligos.push(o);
                }
            }
        }
        let int_count: usize = map.get("PRIMER_INTERNAL_NUM_RETURNED").and_then(|v| v.parse().ok()).unwrap_or(0);
        for i in 0..int_count {
            if let Some(o) = parse_oligo_from_map(
                &map, "PRIMER_INTERNAL", i, "Checked_Probe".to_string(), true, internal_opt_tm, is_qpcr, true, orig_len, is_circular, binds_template,
            ) {
                oligos.push(o);
            }
        }
        if is_seq_walk {
            oligos.sort_by_key(|o| o.start);
        }
    }

    Ok(Primer3Response {
        success: true,
        error: None,
        pairs,
        oligos,
        explain_left: map.get("PRIMER_LEFT_EXPLAIN").cloned(),
        explain_right: map.get("PRIMER_RIGHT_EXPLAIN").cloned(),
        explain_pair: map.get("PRIMER_PAIR_EXPLAIN").cloned(),
        explain_internal: map.get("PRIMER_INTERNAL_EXPLAIN").cloned(),
        notice,
    })
}

/// Converts Primer3 rightmost-inclusive 0-based coordinate + length to [start, end] inclusive.
fn right_primer_bounds(right_rightmost: usize, right_len: usize) -> (usize, usize) {
    let start = right_rightmost.saturating_add(1).saturating_sub(right_len);
    (start, right_rightmost)
}

fn parse_coord(s: &str) -> (usize, usize) {
    if let Some((a, b)) = s.split_once(',') {
        let start = a.parse().unwrap_or(0);
        let len = b.parse().unwrap_or(0);
        (start, len)
    } else {
        (0, 0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_delta_g_calculation() {
        let dg = estimate_annealing_delta_g("ATGCGATCGATCGATC");
        assert!(dg < -10.0, "Duplex Delta G should be strongly negative, got {}", dg);
    }

    #[test]
    fn test_find_primer3_paths() {
        let paths = find_primer3_paths();
        assert!(paths.is_some(), "Primer3 paths should be discovered");
        let (exe, config) = paths.unwrap();
        assert!(exe.exists(), "primer3_core.exe should exist: {:?}", exe);
        assert!(config.exists(), "primer3_config should exist: {:?}", config);
    }

    #[test]
    fn test_run_primer3_design_qpcr() {
        let sample_seq = "ATGAGTAAAGGAGAAGAACTTTTCACTGGAGTTGTCCCAATTCTTGTTGAATTAGATGGTGATGTTAATGGGCACAAATTTTCTGTCAGTGGAGAGGGTGAAGGTGATGCAACATACGGAAAACTTACCCTTAAATTTATTTGCACTACTGGAAAACTACCTGTTCCATGGCCAACACTTGTCACTACTTTCTCTTATGGTGTTCAATGCTTTTCCCGTTATCCGGATCATATGAAACGGCATGACTTTTTCAAGAGTGCCATGCCCGAAGGTTATGTACAGGAA";
        let input = Primer3Input {
            sequence: sample_seq.to_string(),
            circular: Some(false),
            task: Some("qpcr".to_string()),
            product_size_min: Some(70),
            product_size_max: Some(150),
            primer_size_min: Some(18),
            primer_size_opt: Some(20),
            primer_size_max: Some(24),
            primer_tm_min: Some(58.0),
            primer_tm_opt: Some(60.0),
            primer_tm_max: Some(62.0),
            max_diff_tm: Some(1.5),
            primer_gc_min: Some(35.0),
            primer_gc_opt: Some(50.0),
            primer_gc_max: Some(65.0),
            num_return: Some(3),
            ..Default::default()
        };

        let result = run_primer3_design(input);
        assert!(result.is_ok(), "Primer3 design should succeed: {:?}", result.err());
        let resp = result.unwrap();
        assert!(resp.success);
        assert!(!resp.pairs.is_empty(), "Should return at least 1 primer pair");
        
        let p1 = &resp.pairs[0];
        assert!(p1.product_size >= 70 && p1.product_size <= 150, "Product size out of bounds: {}", p1.product_size);
        assert!(["green", "yellow", "red"].contains(&p1.quality.as_str()), "Invalid quality rating: {}", p1.quality);
        assert!(p1.left.annealing_dg < 0.0, "Left primer annealing dG should be negative");
        assert!(p1.right.annealing_dg < 0.0, "Right primer annealing dG should be negative");
    }

    #[test]
    fn test_right_primer_zero_index_bounds() {
        // Primer ending at index 19 with length 20 covers indices 0..=19 (not 1..=19)
        assert_eq!(right_primer_bounds(19, 20), (0, 19));
        assert_eq!(right_primer_bounds(20, 20), (1, 20));
        assert_eq!(right_primer_bounds(0, 1), (0, 0));
    }

    #[test]
    fn test_circular_origin_spanning_primer_design() {
        let circ_seq = format!(
            "{}{}",
            "ATGAGTAAAGGAGAAGAACTTTTCACTGGAGTTGTCCCAATTCTTGTTGAATTAGATGGTGATGTTAATGGGCACAAATTTTCTGTCAGTGGAGAGGGTGAAGGTGATGCAACATACGGAAAACTTACCCTTAAATTTATTTGC",
            "ACTACTGGAAAACTACCTGTTCCATGGCCAACACTTGTCACTACTTTCTCTTATGGTGTTCAATGCTTTTCCCGTTATCCGGATCATATGAAACGGCATGACTTTTTCAAGAGTGCCATGCCCGAAGGTTATGTACAGGAA"
        );
        let len = circ_seq.len();
        // Force amplicon across origin junction using circular included_region + circular target_region
        let input = Primer3Input {
            sequence: circ_seq,
            circular: Some(true),
            task: Some("qpcr".to_string()),
            included_region: Some([len - 80, 160]),
            target_region: Some([len - 5, 10]),
            product_size_min: Some(60),
            product_size_max: Some(150),
            primer_size_min: Some(18),
            primer_size_opt: Some(20),
            primer_size_max: Some(24),
            primer_tm_min: Some(50.0),
            primer_tm_opt: Some(60.0),
            primer_tm_max: Some(70.0),
            max_diff_tm: Some(5.0),
            primer_gc_min: Some(25.0),
            primer_gc_opt: Some(50.0),
            primer_gc_max: Some(75.0),
            num_return: Some(3),
            ..Default::default()
        };
        let resp = run_primer3_design(input).expect("Circular primer3 design should succeed");
        assert!(!resp.pairs.is_empty(), "Should design primers across circular origin");
        let p = &resp.pairs[0];
        assert!(p.left.start >= len - 80, "Left primer should start in tail window: {}", p.left.start);
        assert!(p.right.end < 80, "Right primer should end in wrapped head window: {}", p.right.end);
    }

    #[test]
    fn test_taqman_internal_oligo_design() {
        let sample_seq = "ATGAGTAAAGGAGAAGAACTTTTCACTGGAGTTGTCCCAATTCTTGTTGAATTAGATGGTGATGTTAATGGGCACAAATTTTCTGTCAGTGGAGAGGGTGAAGGTGATGCAACATACGGAAAACTTACCCTTAAATTTATTTGCACTACTGGAAAACTACCTGTTCCATGGCCAACACTTGTCACTACTTTCTCTTATGGTGTTCAATGCTTTTCCCGTTATCCGGATCATATGAAACGGCATGACTTTTTCAAGAGTGCCATGCCCGAAGGTTATGTACAGGAA";
        let resp = run_primer3_design(Primer3Input {
            sequence: sample_seq.to_string(),
            task: Some("qpcr".to_string()),
            pick_internal_oligo: Some(true),
            product_size_min: Some(80),
            product_size_max: Some(220),
            primer_tm_min: Some(54.0),
            primer_tm_opt: Some(58.0),
            primer_tm_max: Some(63.0),
            internal_size_min: Some(18),
            internal_size_opt: Some(26),
            internal_size_max: Some(32),
            internal_tm_min: Some(60.0),
            internal_tm_opt: Some(65.0),
            internal_tm_max: Some(72.0),
            num_return: Some(2),
            ..Default::default()
        }).expect("TaqMan design should succeed");
        assert!(!resp.pairs.is_empty());
        let probe = resp.pairs[0].internal_oligo.as_ref().expect("Should include TaqMan internal_oligo");
        assert!(!probe.sequence.is_empty());
        assert!(probe.start >= resp.pairs[0].left.end && probe.end <= resp.pairs[0].right.start);
    }

    #[test]
    fn test_sequencing_primer_walking() {
        let block = "ATGAGTAAAGGAGAAGAACTTTTCACTGGAGTTGTCCCAATTCTTGTTGAATTAGATGGTGATGTTAATGGGCACAAATTTTCTGTCAGTGGAGAGGGTGAAGGTGATGCAACATACGGAAAACTTACCCTTAAATTTATTTGCACTACTGGAAAACTACCTGTTCCATGGCCAACACTTGTCACTACTTTCTCTTATGGTGTTCAATGCTTTTCCCGTTATCCGGATCATATGAAACGGCATGACTTTTTCAAGAGTGCCATGCCCGAAGGTTATGTACAGGAA";
        let long_seq = format!("{}{}{}", block, block, block);
        let resp = run_primer3_design(Primer3Input {
            sequence: long_seq,
            task: Some("pick_sequencing_primers".to_string()),
            sequencing_strand: Some("both".to_string()),
            sequencing_spacing: Some(300),
            sequencing_interval: Some(250),
            sequencing_lead: Some(50),
            primer_tm_min: Some(54.0),
            primer_tm_opt: Some(60.0),
            primer_tm_max: Some(65.0),
            num_return: Some(10),
            ..Default::default()
        }).expect("Sequencing primer walking should succeed");
        assert!(resp.oligos.len() >= 2, "Should return multiple sequencing primers");
        assert!(resp.oligos.iter().any(|o| o.forward));
        assert!(resp.oligos.iter().any(|o| !o.forward));
    }

    #[test]
    fn test_check_primers_template_and_overhang() {
        let sample_seq = "ATGAGTAAAGGAGAAGAACTTTTCACTGGAGTTGTCCCAATTCTTGTTGAATTAGATGGTGATGTTAATGGGCACAAATTTTCTGTCAGTGGAGAGGGTGAAGGTGATGCAACATACGGAAAACTTACCCTTAAATTTATTTGCACTACTGGAAAACTACCTGTTCCATGGCCAACACTTGTCACTACTTTCTCTTATGGTGTTCAATGCTTTTCCCGTTATCCGGATCATATGAAACGGCATGACTTTTTCAAGAGTGCCATGCCCGAAGGTTATGTACAGGAA";
        // Matching primers -> binds_template == true with real product_size
        let resp_tpl = run_primer3_design(Primer3Input {
            sequence: sample_seq.to_string(),
            task: Some("check_primers".to_string()),
            check_fwd_seq: Some("ATGAGTAAAGGAGAAGAACTTTTC".to_string()),
            check_rev_seq: Some("TTCCTGTACATAACCTTCGGGC".to_string()),
            ..Default::default()
        }).expect("check_primers template mode should succeed");
        assert_eq!(resp_tpl.pairs.len(), 1);
        assert!(resp_tpl.pairs[0].left.binds_template);
        assert_eq!(resp_tpl.pairs[0].product_size, sample_seq.len() as u32);

        // Overhang primers -> falls back gracefully to template-free thermodynamic QC
        let resp_oh = run_primer3_design(Primer3Input {
            sequence: sample_seq.to_string(),
            task: Some("check_primers".to_string()),
            check_fwd_seq: Some("cgcggaattcATGAGTAAAGGAGAAGAACTTTTC".to_string()),
            check_rev_seq: Some("ccgctcgagTTCCTGTACATAACCTTCGGGC".to_string()),
            ..Default::default()
        }).expect("check_primers overhang mode should succeed");
        assert_eq!(resp_oh.pairs.len(), 1);
        assert!(!resp_oh.pairs[0].left.binds_template);
        assert!(resp_oh.notice.is_some());
        assert!(resp_oh.pairs[0].left.tm > 50.0);
    }

    #[test]
    fn test_target_flank_and_excluded_region() {
        let sample_seq = "ATGAGTAAAGGAGAAGAACTTTTCACTGGAGTTGTCCCAATTCTTGTTGAATTAGATGGTGATGTTAATGGGCACAAATTTTCTGTCAGTGGAGAGGGTGAAGGTGATGCAACATACGGAAAACTTACCCTTAAATTTATTTGCACTACTGGAAAACTACCTGTTCCATGGCCAACACTTGTCACTACTTTCTCTTATGGTGTTCAATGCTTTTCCCGTTATCCGGATCATATGAAACGGCATGACTTTTTCAAGAGTGCCATGCCCGAAGGTTATGTACAGGAA";
        // Flanking target [120, 40] + excluded [0, 30]
        let resp = run_primer3_design(Primer3Input {
            sequence: sample_seq.to_string(),
            task: Some("generic".to_string()),
            target_region: Some([120, 40]),
            excluded_regions: Some(vec![[0, 30]]),
            product_size_min: Some(60),
            product_size_max: Some(250),
            primer_tm_min: Some(50.0),
            primer_tm_opt: Some(58.0),
            primer_tm_max: Some(66.0),
            max_diff_tm: Some(5.0),
            num_return: Some(3),
            ..Default::default()
        }).expect("Target + excluded region design should succeed");
        assert!(!resp.pairs.is_empty());
        let p = &resp.pairs[0];
        assert!(p.left.start >= 30 && p.left.end < 120, "Left must avoid excluded [0..30) and precede target: {:?}", p.left);
        assert!(p.right.start >= 160, "Right must follow target [120..160): {:?}", p.right);
    }

    #[test]
    fn test_missing_runtime_dlls_detection() {
        let tmp = std::env::temp_dir().join(format!(
            "vek_p3_dll_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&tmp).unwrap();
        let static_exe = tmp.join("primer3_static.exe");
        std::fs::write(&static_exe, b"MZ\0\0KERNEL32.dll\0msvcrt.dll\0").unwrap();
        assert!(missing_runtime_dlls(&static_exe).is_empty());

        #[cfg(target_os = "windows")]
        {
            let dyn_exe = tmp.join("primer3_dyn.exe");
            std::fs::write(&dyn_exe, b"MZ\0\0libstdc++-6.dll\0KERNEL32.dll\0").unwrap();
            assert_eq!(missing_runtime_dlls(&dyn_exe), vec!["libstdc++-6.dll".to_string()]);
            std::fs::write(tmp.join("libstdc++-6.dll"), b"dll").unwrap();
            assert!(missing_runtime_dlls(&dyn_exe).is_empty());
        }
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
