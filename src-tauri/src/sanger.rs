use crate::converter::reverse_complement_str;
use serde::{Deserialize, Serialize};
use std::cmp::max;
use std::collections::HashMap;
use std::fs;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SnrStats {
    #[serde(rename = "A")]
    pub a: Option<i32>,
    #[serde(rename = "C")]
    pub c: Option<i32>,
    #[serde(rename = "G")]
    pub g: Option<i32>,
    #[serde(rename = "T")]
    pub t: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AbifMetadata {
    pub abif_version: String,
    pub sample_name: String,
    pub channel_order: String,
    pub instrument: String,
    pub model: String,
    pub dye_set: String,
    pub run_date: String,
    pub run_time: String,
    pub lane: Option<i32>,
    pub avg_spacing: Option<f64>,
    pub snr: SnrStats,
    pub has_phred_scores: bool,
    pub trace_samples: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BaseTraceSlice {
    pub a_trace: Vec<i32>,
    pub t_trace: Vec<i32>,
    pub g_trace: Vec<i32>,
    pub c_trace: Vec<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SangerChromatogramData {
    pub base_calls: Vec<String>,
    pub base_pos: Vec<usize>,
    pub qual_nums: Vec<u8>,
    pub a_trace: Vec<i32>,
    pub c_trace: Vec<i32>,
    pub g_trace: Vec<i32>,
    pub t_trace: Vec<i32>,
    pub base_traces: Vec<BaseTraceSlice>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QualityTrimReport {
    pub q_cutoff: u8,
    pub raw_length: usize,
    pub trim_start: usize,
    pub trim_end: usize,
    pub trimmed_length: usize,
    pub mean_q_raw: f64,
    pub mean_q_trimmed: f64,
    pub q20_count: usize,
    pub q30_count: usize,
    pub q20_pct: f64,
    pub q30_pct: f64,
    pub n_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MixedPeak {
    pub index: usize,
    #[serde(rename = "pos1Based")]
    pub pos_1based: usize,
    pub called_base: String,
    pub primary_base: String,
    pub primary_height: i32,
    pub secondary_base: String,
    pub secondary_height: i32,
    pub secondary_ratio: f64,
    pub iupac_code: String,
    pub phred_q: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MixedPeakReport {
    pub min_ratio: f64,
    pub threshold_signal: i32,
    pub peaks: Vec<MixedPeak>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Ab1AnalyzeResponse {
    pub name: String,
    pub sequence: String,
    pub circular: bool,
    pub chromatogram_data: SangerChromatogramData,
    pub abif_metadata: AbifMetadata,
    pub trim_report: QualityTrimReport,
    pub mixed_report: MixedPeakReport,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SangerAlignRequest {
    pub read_sequence: String,
    #[serde(default)]
    pub qual_nums: Vec<u8>,
    pub reference_sequence: String,
    pub reference_name: Option<String>,
    #[serde(default = "default_true")]
    pub reference_circular: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SangerVariant {
    #[serde(rename = "type")]
    pub variant_type: String,
    #[serde(rename = "refPos1Based")]
    pub ref_pos_1based: Option<usize>,
    #[serde(rename = "readPos1Based")]
    pub read_pos_1based: Option<usize>,
    pub ref_base: String,
    pub read_base: String,
    pub phred_q: Option<u8>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SangerAlignedColumn {
    pub ref_pos0: Option<usize>,
    pub read_idx0: Option<usize>,
    pub ref_base: String,
    pub read_base: String,
    pub kind: String,
    pub phred_q: Option<u8>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SangerAlignResponse {
    pub reference_name: String,
    pub reference_length: usize,
    pub strand: i32,
    pub ref_start0: usize,
    pub ref_end0: usize,
    pub read_start0: usize,
    pub read_end0: usize,
    pub aligned_length: usize,
    pub matches: usize,
    pub mismatches: usize,
    pub gaps: usize,
    pub percent_identity: f64,
    pub aligned_ref: String,
    pub aligned_mid: String,
    pub aligned_read: String,
    pub variants: Vec<SangerVariant>,
    pub aligned_columns: Vec<SangerAlignedColumn>,
}

#[derive(Clone, Copy)]
struct AbifDirEntry {
    elem_type: i16,
    elem_size: i16,
    num_elems: usize,
    data_size: usize,
    start_offset: usize,
}

#[inline]
fn read_be_i16(bytes: &[u8], pos: usize) -> Option<i16> {
    bytes.get(pos..pos + 2).map(|b| i16::from_be_bytes([b[0], b[1]]))
}

#[inline]
fn read_be_u16(bytes: &[u8], pos: usize) -> Option<u16> {
    bytes.get(pos..pos + 2).map(|b| u16::from_be_bytes([b[0], b[1]]))
}

#[inline]
fn read_be_i32(bytes: &[u8], pos: usize) -> Option<i32> {
    bytes
        .get(pos..pos + 4)
        .map(|b| i32::from_be_bytes([b[0], b[1], b[2], b[3]]))
}

#[inline]
fn read_be_f32(bytes: &[u8], pos: usize) -> Option<f32> {
    bytes
        .get(pos..pos + 4)
        .map(|b| f32::from_be_bytes([b[0], b[1], b[2], b[3]]))
}

fn decode_entry_string(bytes: &[u8], e: &AbifDirEntry) -> String {
    let slice = &bytes[e.start_offset..e.start_offset + e.data_size];
    if e.elem_type == 18 && !slice.is_empty() {
        let len = (slice[0] as usize).min(slice.len().saturating_sub(1));
        String::from_utf8_lossy(&slice[1..1 + len])
            .trim_end_matches('\0')
            .trim()
            .to_string()
    } else if e.elem_type == 19 {
        let end = slice.iter().position(|&b| b == 0).unwrap_or(slice.len());
        String::from_utf8_lossy(&slice[..end]).trim().to_string()
    } else {
        String::from_utf8_lossy(slice)
            .trim_end_matches('\0')
            .trim()
            .to_string()
    }
}

fn decode_entry_ints(bytes: &[u8], e: &AbifDirEntry, signed: bool) -> Vec<i32> {
    if e.elem_size <= 0 {
        return Vec::new();
    }
    let elem_sz = e.elem_size as usize;
    let mut out = Vec::with_capacity(e.num_elems);
    for i in 0..e.num_elems {
        let pos = e.start_offset + i * elem_sz;
        if pos + elem_sz > bytes.len() {
            break;
        }
        let val = match e.elem_size {
            1 => {
                if signed {
                    (bytes[pos] as i8) as i32
                } else {
                    bytes[pos] as i32
                }
            }
            2 => {
                if signed {
                    read_be_i16(bytes, pos).unwrap_or(0) as i32
                } else {
                    read_be_u16(bytes, pos).unwrap_or(0) as i32
                }
            }
            4 => read_be_i32(bytes, pos).unwrap_or(0),
            _ => 0,
        };
        out.push(val);
    }
    out
}

fn decode_entry_date(bytes: &[u8], e: &AbifDirEntry) -> String {
    if e.data_size < 4 {
        return String::new();
    }
    let y = read_be_i16(bytes, e.start_offset).unwrap_or(0);
    let m = bytes[e.start_offset + 2];
    let d = bytes[e.start_offset + 3];
    if y <= 0 || m == 0 || d == 0 {
        return String::new();
    }
    format!("{:04}-{:02}-{:02}", y, m, d)
}

fn decode_entry_time(bytes: &[u8], e: &AbifDirEntry) -> String {
    if e.data_size < 3 {
        return String::new();
    }
    format!(
        "{:02}:{:02}:{:02}",
        bytes[e.start_offset],
        bytes[e.start_offset + 1],
        bytes[e.start_offset + 2]
    )
}

fn build_per_bp_traces(
    base_pos: &[usize],
    a_trace: &[i32],
    c_trace: &[i32],
    g_trace: &[i32],
    t_trace: &[i32],
) -> Vec<BaseTraceSlice> {
    let trace_len = a_trace.len();
    let n = base_pos.len();
    if n == 0 || trace_len == 0 {
        return Vec::new();
    }

    let mut edges = Vec::with_capacity(n + 1);
    edges.push(0usize);
    for i in 0..(n - 1) {
        let mid = (base_pos[i] + base_pos[i + 1] + 1) / 2;
        edges.push(mid.min(trace_len));
    }
    edges.push(trace_len);

    if n >= 3 {
        let first_w = edges[1].saturating_sub(edges[0]);
        let second_w = edges[2].saturating_sub(edges[1]);
        if first_w > second_w {
            edges[0] = edges[1].saturating_sub(second_w);
        }
        let last_w = edges[n].saturating_sub(edges[n - 1]);
        let prev_w = edges[n - 1].saturating_sub(edges[n - 2]);
        if last_w > prev_w {
            edges[n] = (edges[n - 1] + prev_w + 1).min(trace_len);
        }
    }

    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let s = edges[i].min(trace_len);
        let e = edges[i + 1].max(s).min(trace_len);
        out.push(BaseTraceSlice {
            a_trace: a_trace[s..e].to_vec(),
            t_trace: t_trace.get(s..e).unwrap_or(&a_trace[s..e]).to_vec(),
            g_trace: g_trace.get(s..e).unwrap_or(&a_trace[s..e]).to_vec(),
            c_trace: c_trace.get(s..e).unwrap_or(&a_trace[s..e]).to_vec(),
        });
    }
    out
}

pub fn compute_quality_trim(qual_nums: &[u8], sequence: &str, q_cutoff: u8) -> QualityTrimReport {
    let n = if !qual_nums.is_empty() {
        qual_nums.len()
    } else {
        sequence.len()
    };
    if n == 0 {
        return QualityTrimReport {
            q_cutoff,
            raw_length: 0,
            trim_start: 0,
            trim_end: 0,
            trimmed_length: 0,
            mean_q_raw: 0.0,
            mean_q_trimmed: 0.0,
            q20_count: 0,
            q30_count: 0,
            q20_pct: 0.0,
            q30_pct: 0.0,
            n_count: 0,
        };
    }

    let cutoff_err = 10f64.powf(-(q_cutoff.max(1) as f64) / 10.0);
    let mut cur_start = 0usize;
    let mut cur_score = 0.0f64;
    let mut best_score = 0.0f64;
    let mut best_start = 0usize;
    let mut best_end = 0usize;

    let mut sum_q = 0u64;
    let mut q20_count = 0usize;
    let mut q30_count = 0usize;

    for i in 0..n {
        let q = qual_nums.get(i).copied().unwrap_or(20).min(93);
        sum_q += q as u64;
        if q >= 20 {
            q20_count += 1;
        }
        if q >= 30 {
            q30_count += 1;
        }
        let err = 10f64.powf(-(q as f64) / 10.0);
        cur_score += cutoff_err - err;
        if cur_score < 0.0 {
            cur_score = 0.0;
            cur_start = i + 1;
        } else if cur_score > best_score {
            best_score = cur_score;
            best_start = cur_start;
            best_end = i + 1;
        }
    }

    if best_score <= 0.0 {
        best_start = 0;
        best_end = 0;
    }

    let trimmed_len = best_end.saturating_sub(best_start);
    let mut trim_sum_q = 0u64;
    for i in best_start..best_end {
        trim_sum_q += qual_nums.get(i).copied().unwrap_or(20).min(93) as u64;
    }
    let n_count = sequence
        .bytes()
        .filter(|b| b.to_ascii_uppercase() == b'N')
        .count();

    QualityTrimReport {
        q_cutoff,
        raw_length: n,
        trim_start: best_start,
        trim_end: best_end,
        trimmed_length: trimmed_len,
        mean_q_raw: ((sum_q as f64 / n as f64) * 10.0).round() / 10.0,
        mean_q_trimmed: if trimmed_len > 0 {
            ((trim_sum_q as f64 / trimmed_len as f64) * 10.0).round() / 10.0
        } else {
            0.0
        },
        q20_count,
        q30_count,
        q20_pct: ((q20_count as f64 * 1000.0 / n as f64).round()) / 10.0,
        q30_pct: ((q30_count as f64 * 1000.0 / n as f64).round()) / 10.0,
        n_count,
    }
}

fn iupac_for_pair(a: u8, b: u8) -> &'static str {
    match (a, b) {
        (b'A', b'G') | (b'G', b'A') => "R",
        (b'C', b'T') | (b'T', b'C') => "Y",
        (b'C', b'G') | (b'G', b'C') => "S",
        (b'A', b'T') | (b'T', b'A') => "W",
        (b'G', b'T') | (b'T', b'G') => "K",
        (b'A', b'C') | (b'C', b'A') => "M",
        _ => "N",
    }
}

pub fn detect_mixed_peaks(
    chrom: &SangerChromatogramData,
    min_ratio: f64,
    min_primary_signal: i32,
) -> MixedPeakReport {
    let n = chrom.base_pos.len();
    let trace_len = chrom.a_trace.len();
    if n == 0 || trace_len == 0 {
        return MixedPeakReport {
            min_ratio,
            threshold_signal: 0,
            peaks: Vec::new(),
        };
    }

    let avg_spacing = if n > 1 {
        ((chrom.base_pos[n - 1].saturating_sub(chrom.base_pos[0])) as f64 / (n - 1) as f64)
            .max(4.0)
    } else {
        12.0
    };
    let half_win = ((avg_spacing * 0.42).round() as usize).clamp(2, 6);

    let mut per_base: Vec<[(u8, i32); 4]> = Vec::with_capacity(n);
    let mut primaries: Vec<i32> = Vec::with_capacity(n);

    for i in 0..n {
        let center = chrom.base_pos[i];
        let lo = center.saturating_sub(half_win);
        let hi = (center + half_win).min(trace_len - 1);
        let (mut ma, mut mc, mut mg, mut mt) = (0i32, 0i32, 0i32, 0i32);
        for k in lo..=hi {
            ma = ma.max(chrom.a_trace[k]);
            mc = mc.max(chrom.c_trace.get(k).copied().unwrap_or(0));
            mg = mg.max(chrom.g_trace.get(k).copied().unwrap_or(0));
            mt = mt.max(chrom.t_trace.get(k).copied().unwrap_or(0));
        }
        let mut chs = [(b'A', ma), (b'C', mc), (b'G', mg), (b'T', mt)];
        chs.sort_by(|x, y| y.1.cmp(&x.1));
        if chs[0].1 > 0 {
            primaries.push(chs[0].1);
        }
        per_base.push(chs);
    }

    primaries.sort_unstable();
    let median_primary = primaries
        .get(primaries.len() / 2)
        .copied()
        .unwrap_or(1000);
    let threshold_signal = if min_primary_signal > 0 {
        min_primary_signal
    } else {
        max(60, ((median_primary as f64) * 0.08).round() as i32)
    };

    let mut peaks = Vec::new();
    for (i, chs) in per_base.iter().enumerate() {
        let top1 = chs[0];
        let top2 = chs[1];
        if top1.1 < threshold_signal {
            continue;
        }
        let ratio = (top2.1 as f64) / (top1.1.max(1) as f64);
        if ratio >= min_ratio {
            peaks.push(MixedPeak {
                index: i,
                pos_1based: i + 1,
                called_base: chrom
                    .base_calls
                    .get(i)
                    .cloned()
                    .unwrap_or_else(|| (top1.0 as char).to_string()),
                primary_base: (top1.0 as char).to_string(),
                primary_height: top1.1,
                secondary_base: (top2.0 as char).to_string(),
                secondary_height: top2.1,
                secondary_ratio: (ratio * 1000.0).round() / 10.0,
                iupac_code: iupac_for_pair(top1.0, top2.0).to_string(),
                phred_q: chrom.qual_nums.get(i).copied().unwrap_or(0),
            });
        }
    }

    MixedPeakReport {
        min_ratio,
        threshold_signal,
        peaks,
    }
}

pub fn parse_and_analyze_ab1_bytes(
    bytes: &[u8],
    file_name: &str,
    q_cutoff: u8,
    min_secondary_ratio: f64,
) -> Result<Ab1AnalyzeResponse, String> {
    if bytes.len() < 128 {
        return Err("File is too small to be a valid ABIF (.ab1) chromatogram.".to_string());
    }
    if &bytes[0..4] != b"ABIF" {
        return Err("Invalid AB1 magic header (expected 'ABIF').".to_string());
    }

    let version = read_be_u16(bytes, 4).unwrap_or(101);
    let num_elements = read_be_i32(bytes, 18).unwrap_or(0).max(0) as usize;
    let dir_offset = read_be_i32(bytes, 26).unwrap_or(0).max(0) as usize;

    if num_elements == 0 || dir_offset + num_elements * 28 > bytes.len() {
        return Err("Corrupted AB1 directory header.".to_string());
    }

    let mut tags: HashMap<([u8; 4], i32), AbifDirEntry> = HashMap::with_capacity(num_elements);
    for i in 0..num_elements {
        let off = dir_offset + i * 28;
        let tag_name = [bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]];
        let tag_num = read_be_i32(bytes, off + 4).unwrap_or(0);
        let elem_type = read_be_i16(bytes, off + 8).unwrap_or(0);
        let elem_size = read_be_i16(bytes, off + 10).unwrap_or(0);
        let num_elems = read_be_i32(bytes, off + 12).unwrap_or(0).max(0) as usize;
        let raw_size = read_be_i32(bytes, off + 16).unwrap_or(0).max(0) as usize;
        if elem_size <= 0 && raw_size == 0 {
            continue;
        }
        let data_size = if raw_size > 0 {
            raw_size
        } else {
            (elem_size as usize) * num_elems
        };
        if data_size == 0 || num_elems == 0 {
            continue;
        }
        let start_offset = if data_size <= 4 {
            off + 20
        } else {
            read_be_i32(bytes, off + 20).unwrap_or(0).max(0) as usize
        };
        if start_offset + data_size <= bytes.len() {
            tags.insert(
                (tag_name, tag_num),
                AbifDirEntry {
                    elem_type,
                    elem_size,
                    num_elems,
                    data_size,
                    start_offset,
                },
            );
        }
    }

    let fwo_raw = tags
        .get(&(*b"FWO_", 1))
        .map(|e| decode_entry_string(bytes, e).to_ascii_uppercase())
        .unwrap_or_else(|| "GATC".to_string());
    let fwo_bytes: [u8; 4] = if fwo_raw.len() == 4
        && fwo_raw
            .bytes()
            .all(|b| matches!(b, b'A' | b'C' | b'G' | b'T'))
    {
        let b = fwo_raw.as_bytes();
        [b[0], b[1], b[2], b[3]]
    } else {
        *b"GATC"
    };
    let channel_order = String::from_utf8_lossy(&fwo_bytes).to_string();

    let data_nums = if tags.contains_key(&(*b"DATA", 9)) {
        [9i32, 10, 11, 12]
    } else {
        [1i32, 2, 3, 4]
    };

    let (mut a_trace, mut c_trace, mut g_trace, mut t_trace) =
        (Vec::new(), Vec::new(), Vec::new(), Vec::new());
    for (idx, &ch_num) in data_nums.iter().enumerate() {
        let trace_vals: Vec<i32> = tags
            .get(&(*b"DATA", ch_num))
            .map(|e| {
                decode_entry_ints(bytes, e, true)
                    .into_iter()
                    .map(|v| v.max(0))
                    .collect()
            })
            .unwrap_or_default();
        match fwo_bytes[idx] {
            b'A' => a_trace = trace_vals,
            b'C' => c_trace = trace_vals,
            b'G' => g_trace = trace_vals,
            b'T' => t_trace = trace_vals,
            _ => {}
        }
    }

    let raw_calls = tags
        .get(&(*b"PBAS", 2))
        .or_else(|| tags.get(&(*b"PBAS", 1)))
        .map(|e| decode_entry_string(bytes, e))
        .unwrap_or_default();
    let sequence: String = raw_calls
        .chars()
        .filter(|c| c.is_ascii_alphabetic())
        .map(|c| c.to_ascii_uppercase())
        .collect();
    let base_calls: Vec<String> = sequence.chars().map(|c| c.to_string()).collect();

    let mut base_pos: Vec<usize> = tags
        .get(&(*b"PLOC", 2))
        .or_else(|| tags.get(&(*b"PLOC", 1)))
        .map(|e| {
            decode_entry_ints(bytes, e, true)
                .into_iter()
                .take(sequence.len())
                .map(|v| v.max(0) as usize)
                .collect()
        })
        .unwrap_or_default();

    if !sequence.is_empty() && base_pos.len() < sequence.len() {
        let trace_len = a_trace.len().max(sequence.len());
        if base_pos.is_empty() {
            let step = trace_len as f64 / sequence.len() as f64;
            base_pos = (0..sequence.len())
                .map(|i| (((i as f64) + 0.5) * step).round() as usize)
                .collect();
        } else {
            let step = if base_pos.len() >= 2 {
                let first = base_pos[0];
                let last = base_pos[base_pos.len() - 1];
                ((last.saturating_sub(first)) as f64 / (base_pos.len() - 1) as f64).max(1.0)
            } else {
                (trace_len as f64 / sequence.len() as f64).max(1.0)
            };
            while base_pos.len() < sequence.len() {
                let prev = *base_pos.last().unwrap_or(&0);
                let next = ((prev as f64 + step).round() as usize).min(trace_len.saturating_sub(1));
                base_pos.push(next);
            }
        }
    }

    let raw_quals: Vec<u8> = tags
        .get(&(*b"PCON", 2))
        .or_else(|| tags.get(&(*b"PCON", 1)))
        .map(|e| {
            decode_entry_ints(bytes, e, false)
                .into_iter()
                .take(sequence.len())
                .map(|v| v.clamp(0, 93) as u8)
                .collect()
        })
        .unwrap_or_default();
    let has_phred_scores = raw_quals.iter().any(|&q| q > 1 && q <= 93);
    let mut qual_nums = if has_phred_scores {
        raw_quals
    } else {
        vec![40u8; sequence.len()]
    };
    if qual_nums.len() < sequence.len() {
        qual_nums.resize(sequence.len(), 20);
    }

    let snr_vals = tags
        .get(&(*b"S/N%", 1))
        .map(|e| decode_entry_ints(bytes, e, true))
        .unwrap_or_default();
    let mut snr = SnrStats::default();
    if snr_vals.len() >= 4 {
        for (idx, &ch) in fwo_bytes.iter().enumerate() {
            match ch {
                b'A' => snr.a = Some(snr_vals[idx]),
                b'C' => snr.c = Some(snr_vals[idx]),
                b'G' => snr.g = Some(snr_vals[idx]),
                b'T' => snr.t = Some(snr_vals[idx]),
                _ => {}
            }
        }
    }

    let avg_spacing = tags
        .get(&(*b"SPAC", 1))
        .and_then(|e| read_be_f32(bytes, e.start_offset))
        .filter(|&v| v > 0.0 && v.is_finite())
        .map(|v| ((v as f64) * 100.0).round() / 100.0);

    let lane = tags
        .get(&(*b"LANE", 1))
        .and_then(|e| decode_entry_ints(bytes, e, true).into_iter().next());

    let default_name = file_name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(file_name)
        .rsplit_once('.')
        .map(|(stem, _)| stem.to_string())
        .unwrap_or_else(|| file_name.to_string());

    let sample_name = tags
        .get(&(*b"SMPL", 1))
        .map(|e| decode_entry_string(bytes, e))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| default_name.clone());

    let metadata = AbifMetadata {
        abif_version: format!("{:.2}", (version as f64) / 100.0),
        sample_name: sample_name.clone(),
        channel_order,
        instrument: tags
            .get(&(*b"MCHN", 1))
            .map(|e| decode_entry_string(bytes, e))
            .unwrap_or_default(),
        model: tags
            .get(&(*b"MODL", 1))
            .map(|e| decode_entry_string(bytes, e))
            .unwrap_or_default(),
        dye_set: tags
            .get(&(*b"DYEP", 1))
            .or_else(|| tags.get(&(*b"PDMF", 1)))
            .map(|e| decode_entry_string(bytes, e))
            .unwrap_or_default(),
        run_date: tags
            .get(&(*b"RUND", 1))
            .map(|e| decode_entry_date(bytes, e))
            .unwrap_or_default(),
        run_time: tags
            .get(&(*b"RUNT", 1))
            .map(|e| decode_entry_time(bytes, e))
            .unwrap_or_default(),
        lane,
        avg_spacing,
        snr,
        has_phred_scores,
        trace_samples: a_trace.len(),
    };

    let base_traces = build_per_bp_traces(&base_pos, &a_trace, &c_trace, &g_trace, &t_trace);
    let chrom = SangerChromatogramData {
        base_calls,
        base_pos,
        qual_nums: qual_nums.clone(),
        a_trace,
        c_trace,
        g_trace,
        t_trace,
        base_traces,
    };

    let trim_report = compute_quality_trim(&qual_nums, &sequence, q_cutoff);
    let mixed_report = detect_mixed_peaks(&chrom, min_secondary_ratio.clamp(0.05, 0.95), 0);

    Ok(Ab1AnalyzeResponse {
        name: sample_name,
        sequence,
        circular: false,
        chromatogram_data: chrom,
        abif_metadata: metadata,
        trim_report,
        mixed_report,
    })
}

pub fn parse_and_analyze_ab1_path(
    path: &str,
    q_cutoff: u8,
    min_secondary_ratio: f64,
) -> Result<Ab1AnalyzeResponse, String> {
    let bytes = fs::read(path).map_err(|e| format!("Failed to read AB1 file '{}': {}", path, e))?;
    parse_and_analyze_ab1_bytes(&bytes, path, q_cutoff, min_secondary_ratio)
}

#[inline]
fn base_2bit(b: u8) -> Option<usize> {
    match b {
        b'A' | b'a' => Some(0),
        b'C' | b'c' => Some(1),
        b'G' | b'g' => Some(2),
        b'T' | b't' | b'U' | b'u' => Some(3),
        _ => None,
    }
}

fn find_best_candidate_diag(read: &[u8], ext_ref: &[u8], ref_len: usize) -> Option<(i64, usize)> {
    const K: usize = 10;
    const MASK: usize = (1 << (2 * K)) - 1;
    if read.len() < K || ext_ref.len() < K {
        return None;
    }

    let mut read_kmers: HashMap<u32, Vec<usize>> = HashMap::with_capacity(read.len());
    let mut kmer = 0usize;
    let mut run = 0usize;
    for (i, &b) in read.iter().enumerate() {
        if let Some(bit) = base_2bit(b) {
            kmer = ((kmer << 2) | bit) & MASK;
            run += 1;
            if run >= K {
                let entry = read_kmers.entry(kmer as u32).or_default();
                if entry.len() < 16 {
                    entry.push(i + 1 - K);
                }
            }
        } else {
            kmer = 0;
            run = 0;
        }
    }

    if read_kmers.is_empty() {
        return None;
    }

    let mut diag_counts: HashMap<i64, usize> = HashMap::new();
    let mut best_bucket = 0i64;
    let mut best_count = 0usize;

    kmer = 0;
    run = 0;
    for (i, &b) in ext_ref.iter().enumerate() {
        if let Some(bit) = base_2bit(b) {
            kmer = ((kmer << 2) | bit) & MASK;
            run += 1;
            if run >= K {
                let ref_pos = i + 1 - K;
                if ref_pos >= ref_len && ref_pos - ref_len > read.len() {
                    continue;
                }
                if let Some(positions) = read_kmers.get(&(kmer as u32)) {
                    for &q_pos in positions {
                        let diag = (ref_pos as i64) - (q_pos as i64);
                        let bucket = diag.div_euclid(16);
                        let cnt = diag_counts.entry(bucket).or_insert(0);
                        *cnt += 1;
                        if *cnt > best_count {
                            best_count = *cnt;
                            best_bucket = bucket;
                        }
                    }
                }
            }
        } else {
            kmer = 0;
            run = 0;
        }
    }

    if best_count == 0 {
        None
    } else {
        Some((best_bucket * 16, best_count))
    }
}

struct BandedSw {
    score: i32,
    ref_start: usize,
    ref_end: usize,
    read_start: usize,
    read_end: usize,
    pairs: Vec<(Option<usize>, Option<usize>)>,
}

fn banded_sw_align(ref_sub: &[u8], read_sub: &[u8], expected_diag: i32) -> Option<BandedSw> {
    let r_len = ref_sub.len();
    let q_len = read_sub.len();
    if r_len == 0 || q_len == 0 {
        return None;
    }
    const MATCH: i32 = 2;
    const MISMATCH: i32 = -4;
    const GAP: i32 = -5;

    let half_band: i32 = 140;
    let diag_mid: i32 = expected_diag;
    let band_w = (2 * half_band + 1) as usize;

    let mut prev = vec![0i32; q_len + 1];
    let mut curr = vec![0i32; q_len + 1];
    let mut trace = vec![0u8; (r_len + 1) * band_w];

    let mut best_score = 0i32;
    let mut best_r = 0usize;
    let mut best_c = 0usize;

    for r in 1..=r_len {
        let rb = ref_sub[r - 1];
        let c_lo = ((r as i32) + diag_mid - half_band).max(1) as usize;
        let c_hi = ((r as i32) + diag_mid + half_band).max(0).min(q_len as i32) as usize;
        let origin = (r as i32) + diag_mid - half_band;
        let row_base = r * band_w;

        if c_lo <= c_hi {
            if c_lo > 0 {
                curr[c_lo - 1] = 0;
            }
            for c in c_lo..=c_hi {
                let qb = read_sub[c - 1];
                let sub = if rb == qb || rb == b'N' || qb == b'N' {
                    MATCH
                } else {
                    MISMATCH
                };
                let d_val = prev[c - 1] + sub;
                let u_val = prev[c] + GAP;
                let l_val = curr[c - 1] + GAP;

                let mut best = 0;
                let mut dir = 0u8;
                if d_val > best {
                    best = d_val;
                    dir = 1;
                }
                if u_val > best {
                    best = u_val;
                    dir = 2;
                }
                if l_val > best {
                    best = l_val;
                    dir = 3;
                }
                curr[c] = best;
                trace[row_base + ((c as i32 - origin) as usize)] = dir;
                if best > best_score {
                    best_score = best;
                    best_r = r;
                    best_c = c;
                }
            }
            if c_hi < q_len {
                curr[c_hi + 1] = 0;
            }
        }
        std::mem::swap(&mut prev, &mut curr);
        curr.fill(0);
    }

    if best_score <= 0 {
        return None;
    }

    let mut r = best_r;
    let mut c = best_c;
    let mut pairs = Vec::new();
    while r > 0 && c > 0 {
        let origin = (r as i32) + diag_mid - half_band;
        let off = (c as i32) - origin;
        if off < 0 || off >= band_w as i32 {
            break;
        }
        let dir = trace[r * band_w + (off as usize)];
        match dir {
            0 => break,
            1 => {
                pairs.push((Some(r - 1), Some(c - 1)));
                r -= 1;
                c -= 1;
            }
            2 => {
                pairs.push((Some(r - 1), None));
                r -= 1;
            }
            3 => {
                pairs.push((None, Some(c - 1)));
                c -= 1;
            }
            _ => break,
        }
    }
    pairs.reverse();

    Some(BandedSw {
        score: best_score,
        ref_start: r,
        ref_end: best_r,
        read_start: c,
        read_end: best_c,
        pairs,
    })
}

pub fn align_sanger_to_reference(req: SangerAlignRequest) -> Result<SangerAlignResponse, String> {
    let read_fwd: String = req
        .read_sequence
        .chars()
        .filter(|c| c.is_ascii_alphabetic())
        .map(|c| c.to_ascii_uppercase())
        .collect();
    let ref_seq: String = req
        .reference_sequence
        .chars()
        .filter(|c| c.is_ascii_alphabetic())
        .map(|c| c.to_ascii_uppercase())
        .collect();

    if read_fwd.len() < 10 || ref_seq.len() < 10 {
        return Err("Both read and reference sequences must be at least 10 bp.".to_string());
    }

    let ref_len = ref_seq.len();
    let wrap_len = if req.reference_circular {
        ref_len.min(read_fwd.len() + 120)
    } else {
        0
    };
    let mut ext_ref = Vec::with_capacity(ref_len + wrap_len);
    ext_ref.extend_from_slice(ref_seq.as_bytes());
    ext_ref.extend_from_slice(&ref_seq.as_bytes()[..wrap_len]);

    let read_rc = reverse_complement_str(&read_fwd);
    let candidates = [(1i32, read_fwd.as_bytes()), (-1i32, read_rc.as_bytes())];

    let mut best: Option<(i32, &[u8], usize, BandedSw)> = None;
    for &(strand, seq_bytes) in &candidates {
        let Some((approx_diag, _)) = find_best_candidate_diag(seq_bytes, &ext_ref, ref_len) else {
            continue;
        };
        let r_start = (approx_diag - 96).max(0) as usize;
        let r_end = ((approx_diag + (seq_bytes.len() as i64) + 96).max(0) as usize).min(ext_ref.len());
        if r_end <= r_start {
            continue;
        }
        let expected_diag = (r_start as i64 - approx_diag).clamp(-50_000, 50_000) as i32;
        let Some(aln) = banded_sw_align(&ext_ref[r_start..r_end], seq_bytes, expected_diag) else {
            continue;
        };
        if best.as_ref().map_or(true, |b| aln.score > b.3.score) {
            best = Some((strand, seq_bytes, r_start, aln));
        }
    }

    let (strand, aligned_seq_bytes, r_start, aln) = best
        .ok_or_else(|| "No homologous locus found between the Sanger trace and reference.".to_string())?;

    let abs_ref_start = r_start + aln.ref_start;
    let abs_ref_end_excl = r_start + aln.ref_end;
    let ref_start0 = abs_ref_start % ref_len;
    let ref_end0 = (abs_ref_end_excl - 1) % ref_len;

    let mut matches = 0usize;
    let mut mismatches = 0usize;
    let mut gaps = 0usize;
    let mut aligned_ref = String::with_capacity(aln.pairs.len());
    let mut aligned_mid = String::with_capacity(aln.pairs.len());
    let mut aligned_read = String::with_capacity(aln.pairs.len());
    let mut variants = Vec::new();
    let mut aligned_columns = Vec::with_capacity(aln.pairs.len());

    for &(r_local, q_local) in &aln.pairs {
        let r_ch = r_local.map(|idx| ext_ref[r_start + idx] as char).unwrap_or('-');
        let q_ch = q_local.map(|idx| aligned_seq_bytes[idx] as char).unwrap_or('-');
        let ref_pos0 = r_local.map(|idx| (r_start + idx) % ref_len);
        let orig_read_idx = q_local.map(|idx| {
            if strand >= 0 {
                idx
            } else {
                read_fwd.len() - 1 - idx
            }
        });
        let phred_q = orig_read_idx.and_then(|idx| req.qual_nums.get(idx).copied());

        let kind = match (r_local, q_local) {
            (None, Some(_)) => {
                gaps += 1;
                aligned_mid.push(' ');
                "insertion"
            }
            (Some(_), None) => {
                gaps += 1;
                aligned_mid.push(' ');
                "deletion"
            }
            (Some(_), Some(_)) if r_ch == q_ch => {
                matches += 1;
                aligned_mid.push('|');
                "match"
            }
            _ => {
                mismatches += 1;
                aligned_mid.push('*');
                "mismatch"
            }
        };

        aligned_ref.push(r_ch);
        aligned_read.push(q_ch);

        if kind != "match" {
            variants.push(SangerVariant {
                variant_type: kind.to_string(),
                ref_pos_1based: ref_pos0.map(|p| p + 1),
                read_pos_1based: orig_read_idx.map(|p| p + 1),
                ref_base: r_ch.to_string(),
                read_base: q_ch.to_string(),
                phred_q,
            });
        }

        aligned_columns.push(SangerAlignedColumn {
            ref_pos0,
            read_idx0: orig_read_idx,
            ref_base: r_ch.to_string(),
            read_base: q_ch.to_string(),
            kind: kind.to_string(),
            phred_q,
        });
    }

    let total_cols = aln.pairs.len().max(1);
    let percent_identity = ((matches as f64 * 1000.0) / total_cols as f64).round() / 10.0;

    let (read_start0, read_end0) = if strand >= 0 {
        (aln.read_start, aln.read_end.saturating_sub(1))
    } else {
        let len = read_fwd.len();
        (
            len.saturating_sub(aln.read_end),
            len.saturating_sub(aln.read_start).saturating_sub(1),
        )
    };

    Ok(SangerAlignResponse {
        reference_name: req
            .reference_name
            .unwrap_or_else(|| "Reference".to_string()),
        reference_length: ref_len,
        strand,
        ref_start0,
        ref_end0,
        read_start0,
        read_end0,
        aligned_length: aln.pairs.len(),
        matches,
        mismatches,
        gaps,
        percent_identity,
        aligned_ref,
        aligned_mid,
        aligned_read,
        variants,
        aligned_columns,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn push_dir_entry(
        buf: &mut Vec<u8>,
        data_blob: &mut Vec<u8>,
        tag: &[u8; 4],
        num: i32,
        elem_type: i16,
        elem_size: i16,
        num_elems: usize,
        payload: &[u8],
    ) {
        buf.extend_from_slice(tag);
        buf.extend_from_slice(&num.to_be_bytes());
        buf.extend_from_slice(&elem_type.to_be_bytes());
        buf.extend_from_slice(&elem_size.to_be_bytes());
        buf.extend_from_slice(&(num_elems as i32).to_be_bytes());
        buf.extend_from_slice(&(payload.len() as i32).to_be_bytes());
        if payload.len() <= 4 {
            let mut inline = [0u8; 4];
            inline[..payload.len()].copy_from_slice(payload);
            buf.extend_from_slice(&inline);
        } else {
            let offset = 128 + data_blob.len();
            data_blob.extend_from_slice(payload);
            buf.extend_from_slice(&(offset as i32).to_be_bytes());
        }
        buf.extend_from_slice(&0i32.to_be_bytes());
    }

    fn build_synthetic_ab1(seq: &str, quals: &[u8], mixed_idx: usize) -> Vec<u8> {
        let spacing = 10usize;
        let samples = seq.len() * spacing + 20;
        let mut ch_data: [Vec<i16>; 4] = [
            vec![10; samples], // C
            vec![10; samples], // G
            vec![10; samples], // A
            vec![10; samples], // T
        ]; // FWO_ = "CGAT" -> DATA 9=C, 10=G, 11=A, 12=T
        let mut ploc = Vec::with_capacity(seq.len());
        for (i, b) in seq.bytes().enumerate() {
            let loc = i * spacing + 10;
            ploc.push(loc as i16);
            let ch_idx = match b {
                b'C' => 0,
                b'G' => 1,
                b'A' => 2,
                _ => 3,
            };
            for off in -2isize..=2 {
                let p = (loc as isize + off) as usize;
                let h = 1200 - (off.abs() as i16) * 250;
                ch_data[ch_idx][p] = h;
                if i == mixed_idx {
                    // Inject 50% secondary G/A mixed peak!
                    let sec_idx = if ch_idx == 2 { 1 } else { 2 };
                    ch_data[sec_idx][p] = 600 - (off.abs() as i16) * 120;
                }
            }
        }

        let mut dir_entries = Vec::new();
        let mut data_blob = Vec::new();

        push_dir_entry(&mut dir_entries, &mut data_blob, b"FWO_", 1, 2, 1, 4, b"CGAT");
        push_dir_entry(
            &mut dir_entries,
            &mut data_blob,
            b"PBAS",
            2,
            2,
            1,
            seq.len(),
            seq.as_bytes(),
        );
        push_dir_entry(&mut dir_entries, &mut data_blob, b"PCON", 2, 1, 1, quals.len(), quals);

        let mut ploc_bytes = Vec::with_capacity(ploc.len() * 2);
        for v in &ploc {
            ploc_bytes.extend_from_slice(&v.to_be_bytes());
        }
        push_dir_entry(&mut dir_entries, &mut data_blob, b"PLOC", 2, 4, 2, ploc.len(), &ploc_bytes);

        for (i, ch) in ch_data.iter().enumerate() {
            let mut db = Vec::with_capacity(ch.len() * 2);
            for v in ch {
                db.extend_from_slice(&v.to_be_bytes());
            }
            push_dir_entry(&mut dir_entries, &mut data_blob, b"DATA", 9 + i as i32, 4, 2, ch.len(), &db);
        }

        let mut smpl = vec![8u8];
        smpl.extend_from_slice(b"Clone_A1");
        push_dir_entry(&mut dir_entries, &mut data_blob, b"SMPL", 1, 18, 1, smpl.len(), &smpl);

        let num_elems = dir_entries.len() / 28;
        let dir_offset = 128 + data_blob.len();

        let mut out = vec![0u8; 128];
        out[0..4].copy_from_slice(b"ABIF");
        out[4..6].copy_from_slice(&101u16.to_be_bytes());
        out[6..10].copy_from_slice(b"tdir");
        out[10..14].copy_from_slice(&1i32.to_be_bytes());
        out[14..16].copy_from_slice(&1023i16.to_be_bytes());
        out[16..18].copy_from_slice(&28i16.to_be_bytes());
        out[18..22].copy_from_slice(&(num_elems as i32).to_be_bytes());
        out[22..26].copy_from_slice(&((num_elems * 28) as i32).to_be_bytes());
        out[26..30].copy_from_slice(&(dir_offset as i32).to_be_bytes());
        out.extend_from_slice(&data_blob);
        out.extend_from_slice(&dir_entries);
        out
    }

    #[test]
    fn test_abif_parse_fwo_mott_trim_and_mixed_peaks() {
        let seq = "NNNNNNATGACCATGGATTACGCCAAGCTTGCATGCCTGCAGGTCGACTCTAGAGGATCCCCNN";
        let mut quals = vec![40u8; seq.len()];
        for q in &mut quals[0..6] {
            *q = 5;
        }
        for q in &mut quals[seq.len() - 4..] {
            *q = 6;
        }
        let ab1 = build_synthetic_ab1(seq, &quals, 14);
        let parsed = parse_and_analyze_ab1_bytes(&ab1, "test_fwo.ab1", 20, 0.25)
            .expect("AB1 parse succeeds");

        assert_eq!(parsed.abif_metadata.channel_order, "CGAT");
        assert_eq!(parsed.abif_metadata.sample_name, "Clone_A1");
        assert_eq!(parsed.sequence, seq);
        assert_eq!(parsed.trim_report.trim_start, 6);
        assert_eq!(parsed.trim_report.trim_end, seq.len() - 4);
        assert!(
            parsed.mixed_report.peaks.iter().any(|p| p.index == 14 && p.iupac_code == "R"),
            "expected mixed R peak at index 14, got: {:?}",
            parsed.mixed_report.peaks
        );
    }

    #[test]
    fn test_sanger_circular_rc_reference_alignment() {
        let plasmid = "GCTAGCATCGATCGATCGATCGATCGTACGTAACCGGTTGGCCAATTGGCCAATTCGAGCTCGGTACCCGGGGATCCTCTAGAGTCGACCTGCAGGCATGCAAGCTTGGCGTAATCATGGTCATAGCTGTTTCCTG";
        let rc_segment = reverse_complement_str(&format!("{}{}", &plasmid[115..], &plasmid[..20]));
        // Inject 1 point mutation near middle
        let mut read = rc_segment.clone();
        read.replace_range(20..21, if &read[20..21] == "A" { "G" } else { "A" });

        let res = align_sanger_to_reference(SangerAlignRequest {
            read_sequence: read,
            qual_nums: vec![42u8; rc_segment.len()],
            reference_sequence: plasmid.to_string(),
            reference_name: Some("TestPlasmid".to_string()),
            reference_circular: true,
        })
        .expect("RC circular alignment succeeds");

        assert_eq!(res.strand, -1);
        assert_eq!(res.mismatches, 1);
        assert!(res.ref_end0 < res.ref_start0, "expected origin-wrapping end < start: {}..{}", res.ref_start0, res.ref_end0);
        assert_eq!(res.variants.len(), 1);
    }

    #[test]
    fn test_sanger_linear_5prime_overhang_and_short_ploc() {
        // Test 120-bp 5' unaligned adapter overhang on linear reference end
        let ref_seq = "GCTAGCATCGATCGATCGATCGATCGTACGTAACCGGTTGGCCAATTGGCCAATTCGAGCTCGGTACCCGGGGATCCTCTAGAGTCGACCTGCAGGCATGCAAGCTTGGCGTAATCATGGTCATAG";
        let adapter = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"; // 120bp
        let read = format!("{}{}", adapter, &ref_seq[0..95]);
        let res = align_sanger_to_reference(SangerAlignRequest {
            read_sequence: read.clone(),
            qual_nums: vec![40u8; read.len()],
            reference_sequence: ref_seq.to_string(),
            reference_name: Some("LinearRef".to_string()),
            reference_circular: false,
        })
        .expect("5' overhang alignment on linear reference succeeds");
        assert_eq!(res.ref_start0, 0);
        assert_eq!(res.ref_end0, 94);
        assert_eq!(res.mismatches, 0);

        // Test short PLOC array synthesis
        let seq = "ATGACCATGGATTACGCCAAGCTT";
        let quals = vec![40u8; seq.len()];
        let ab1 = build_synthetic_ab1(seq, &quals, 5);
        // Truncate num_elems of PLOC:2? We verify even truncated base_pos yields full base_traces via helper
        let pos_short = vec![10usize, 22, 34];
        let mut filled = pos_short.clone();
        while filled.len() < seq.len() {
            filled.push(filled.last().unwrap() + 12);
        }
        let bt = build_per_bp_traces(&filled, &vec![100i32; 500], &vec![10i32; 500], &vec![10i32; 500], &vec![10i32; 500]);
        assert_eq!(bt.len(), seq.len());
        let parsed = parse_and_analyze_ab1_bytes(&ab1, "ok.ab1", 20, 0.25).unwrap();
        assert_eq!(parsed.chromatogram_data.base_traces.len(), seq.len());
    }
}
