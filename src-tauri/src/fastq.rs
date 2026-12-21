use crate::converter::reverse_complement_str;
use flate2::read::MultiGzDecoder;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader, Cursor, Read};
use std::time::Instant;

const FINE_POS_LIMIT: usize = 2000;
const TAIL_BINS: usize = 64;
const TAIL_BUCKET_BP: usize = 1000; // Covers up to 66,000 bp reads in coarse tail bins
const TOTAL_INTERNAL_BINS: usize = FINE_POS_LIMIT + TAIL_BINS;
const MAX_PHRED: usize = 46;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BaseCounts {
    pub a: u64,
    pub c: u64,
    pub g: u64,
    pub t: u64,
    pub n: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PerBaseBin {
    pub bin_index: usize,
    pub pos_start: usize,
    pub pos_end: usize,
    pub label: String,
    pub base_count: u64,
    pub mean_q: f64,
    pub p10: usize,
    pub q25: usize,
    pub median: usize,
    pub q75: usize,
    pub p90: usize,
    pub pct_a: f64,
    pub pct_c: f64,
    pub pct_g: f64,
    pub pct_t: f64,
    pub pct_n: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GcHistBin {
    pub range_label: String,
    pub mid_pct: f64,
    pub count: u64,
    pub pct: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LengthHistBin {
    pub min_len: usize,
    pub max_len: usize,
    pub label: String,
    pub count: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OverrepresentedSeq {
    pub sequence: String,
    pub count: u64,
    pub pct_of_reads: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FastqReadEntry {
    pub index: usize,
    pub id: String,
    pub description: String,
    pub length: usize,
    pub mean_q: f64,
    pub q20_pct: f64,
    pub gc_pct: f64,
    pub seq_preview: String,
    pub sequence: String,
    pub qual_nums: Vec<u8>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FastqInspectResponse {
    pub file_name: String,
    pub total_reads: usize,
    pub total_bases: u64,
    pub min_length: usize,
    pub max_length: usize,
    pub mean_length: f64,
    pub median_length: usize,
    pub n50: usize,
    pub mean_q: f64,
    pub q20_pct: f64,
    pub q30_pct: f64,
    pub gc_pct: f64,
    pub n_pct: f64,
    pub base_counts: BaseCounts,
    pub per_base_bins: Vec<PerBaseBin>,
    pub gc_histogram: Vec<GcHistBin>,
    pub length_histogram: Vec<LengthHistBin>,
    pub overrepresented: Vec<OverrepresentedSeq>,
    pub sample_reads: Vec<FastqReadEntry>,
    pub elapsed_ms: u64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FastqQueryRequest {
    pub path: Option<String>,
    pub raw_bytes: Option<Vec<u8>>,
    pub search: Option<String>,
    pub min_len: Option<usize>,
    pub max_len: Option<usize>,
    pub min_mean_q: Option<f64>,
    pub offset: Option<usize>,
    pub limit: Option<usize>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FastqQueryResponse {
    pub matched_total: usize,
    pub offset: usize,
    pub limit: usize,
    pub items: Vec<FastqReadEntry>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FastqMapRequest {
    pub path: Option<String>,
    pub raw_bytes: Option<Vec<u8>>,
    pub reference_sequence: String,
    pub reference_name: Option<String>,
    pub max_reads: Option<usize>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverageBin {
    pub bin_index: usize,
    pub pos_start: usize,
    pub pos_end: usize,
    pub reads_covering: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MappedReadSummary {
    pub id: String,
    pub length: usize,
    pub strand: i32,
    #[serde(rename = "refStart1Based")]
    pub ref_start_1based: usize,
    #[serde(rename = "refEnd1Based")]
    pub ref_end_1based: usize,
    pub seed_hits: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FastqMapResponse {
    pub reference_name: String,
    pub reference_length: usize,
    pub sampled_reads: usize,
    pub mapped_reads: usize,
    pub unmapped_reads: usize,
    pub mapped_pct: f64,
    pub fwd_count: usize,
    pub rev_count: usize,
    pub coverage_bins: Vec<CoverageBin>,
    pub sample_mapped_reads: Vec<MappedReadSummary>,
    pub elapsed_ms: u64,
}

#[derive(Clone)]
struct PosAcc {
    q_hist: [u64; MAX_PHRED],
    q_sum: u64,
    total_bases: u64,
    a: u64,
    c: u64,
    g: u64,
    t: u64,
    n: u64,
}

impl Default for PosAcc {
    fn default() -> Self {
        Self {
            q_hist: [0; MAX_PHRED],
            q_sum: 0,
            total_bases: 0,
            a: 0,
            c: 0,
            g: 0,
            t: 0,
            n: 0,
        }
    }
}

impl PosAcc {
    fn merge_from(&mut self, other: &PosAcc) {
        if other.total_bases == 0 {
            return;
        }
        for q in 0..MAX_PHRED {
            self.q_hist[q] += other.q_hist[q];
        }
        self.q_sum += other.q_sum;
        self.total_bases += other.total_bases;
        self.a += other.a;
        self.c += other.c;
        self.g += other.g;
        self.t += other.t;
        self.n += other.n;
    }
}

struct ChunkStats {
    reads: usize,
    bases: u64,
    min_len: usize,
    max_len: usize,
    a: u64,
    c: u64,
    g: u64,
    t: u64,
    n: u64,
    q_sum: u64,
    q20: u64,
    q30: u64,
    gc_hist: [u64; 20],
    lengths: Vec<usize>,
    pos_bins: Vec<PosAcc>,
    k20_counts: HashMap<String, u64>,
}

impl ChunkStats {
    fn new() -> Self {
        Self {
            reads: 0,
            bases: 0,
            min_len: usize::MAX,
            max_len: 0,
            a: 0,
            c: 0,
            g: 0,
            t: 0,
            n: 0,
            q_sum: 0,
            q20: 0,
            q30: 0,
            gc_hist: [0; 20],
            lengths: Vec::new(),
            pos_bins: vec![PosAcc::default(); TOTAL_INTERNAL_BINS],
            k20_counts: HashMap::new(),
        }
    }

    fn merge_from(&mut self, other: ChunkStats) {
        if other.reads == 0 {
            return;
        }
        self.reads += other.reads;
        self.bases += other.bases;
        self.min_len = self.min_len.min(other.min_len);
        self.max_len = self.max_len.max(other.max_len);
        self.a += other.a;
        self.c += other.c;
        self.g += other.g;
        self.t += other.t;
        self.n += other.n;
        self.q_sum += other.q_sum;
        self.q20 += other.q20;
        self.q30 += other.q30;
        for i in 0..20 {
            self.gc_hist[i] += other.gc_hist[i];
        }
        self.lengths.extend(other.lengths);
        for (dst, src) in self.pos_bins.iter_mut().zip(other.pos_bins.iter()) {
            dst.merge_from(src);
        }
        for (k, v) in other.k20_counts {
            *self.k20_counts.entry(k).or_insert(0) += v;
        }
    }
}

struct RawRecord {
    id: String,
    description: String,
    seq: String,
    qual: String,
}

fn open_fastq_reader_from_path(path: &str) -> Result<Box<dyn BufRead>, String> {
    let mut file = File::open(path).map_err(|e| format!("Failed to open '{}': {}", path, e))?;
    let mut magic = [0u8; 2];
    let n = file.read(&mut magic).unwrap_or(0);
    drop(file);

    let file = File::open(path).map_err(|e| format!("Failed to reopen '{}': {}", path, e))?;
    if n >= 2 && magic[0] == 0x1f && magic[1] == 0x8b {
        Ok(Box::new(BufReader::with_capacity(
            256 * 1024,
            MultiGzDecoder::new(file),
        )))
    } else {
        Ok(Box::new(BufReader::with_capacity(256 * 1024, file)))
    }
}

fn open_fastq_reader_from_bytes<'a>(bytes: &'a [u8]) -> Box<dyn BufRead + 'a> {
    if bytes.len() >= 2 && bytes[0] == 0x1f && bytes[1] == 0x8b {
        Box::new(BufReader::with_capacity(
            256 * 1024,
            MultiGzDecoder::new(Cursor::new(bytes)),
        ))
    } else {
        Box::new(BufReader::with_capacity(256 * 1024, Cursor::new(bytes)))
    }
}

fn stream_fastq_chunks<F>(
    mut reader: impl BufRead,
    batch_size: usize,
    mut on_batch: F,
) -> Result<(), String>
where
    F: FnMut(Vec<RawRecord>) -> bool,
{
    #[derive(PartialEq)]
    enum State {
        SeekHeader,
        ReadSeq,
        ReadQual,
    }

    let mut state = State::SeekHeader;
    let mut header = String::new();
    let mut seq = String::new();
    let mut qual = String::new();
    let mut batch = Vec::with_capacity(batch_size);
    let mut line_buf: Vec<u8> = Vec::with_capacity(512);

    let flush_record = |header: &str, seq: &mut String, qual: &mut String, batch: &mut Vec<RawRecord>| {
        if header.is_empty() || seq.is_empty() {
            return;
        }
        let hdr = header.strip_prefix('@').unwrap_or(header).trim();
        let mut parts = hdr.splitn(2, char::is_whitespace);
        let id = parts
            .next()
            .filter(|s| !s.is_empty())
            .unwrap_or("Read")
            .to_string();
        let description = parts
            .next()
            .map(|d| d.trim().to_string())
            .filter(|d| !d.is_empty())
            .unwrap_or_default();
        let seq_clean = std::mem::take(seq);
        let mut qual_clean = std::mem::take(qual);
        if qual_clean.len() > seq_clean.len() {
            qual_clean.truncate(seq_clean.len());
        }
        batch.push(RawRecord {
            id,
            description,
            seq: seq_clean,
            qual: qual_clean,
        });
    };

    loop {
        line_buf.clear();
        let read_bytes = reader
            .read_until(b'\n', &mut line_buf)
            .map_err(|e| format!("FASTQ read error: {}", e))?;
        if read_bytes == 0 {
            break;
        }
        let mut s_idx = 0usize;
        let mut e_idx = line_buf.len();
        while s_idx < e_idx && line_buf[s_idx].is_ascii_whitespace() {
            s_idx += 1;
        }
        while e_idx > s_idx && line_buf[e_idx - 1].is_ascii_whitespace() {
            e_idx -= 1;
        }
        if s_idx >= e_idx {
            continue;
        }
        let t = &line_buf[s_idx..e_idx];

        match state {
            State::SeekHeader => {
                if t[0] == b'@' {
                    header.clear();
                    header.push_str(&String::from_utf8_lossy(t));
                    seq.clear();
                    qual.clear();
                    state = State::ReadSeq;
                }
            }
            State::ReadSeq => {
                if t[0] == b'+' {
                    if seq.is_empty() {
                        state = State::SeekHeader;
                    } else {
                        state = State::ReadQual;
                    }
                } else {
                    seq.extend(t.iter().copied().filter(|b| !b.is_ascii_whitespace()).map(|b| {
                        if b.is_ascii_alphabetic() {
                            b.to_ascii_uppercase() as char
                        } else {
                            'N'
                        }
                    }));
                }
            }
            State::ReadQual => {
                qual.extend(t.iter().copied().filter(|b| !b.is_ascii_whitespace()).map(|b| {
                    if b.is_ascii() {
                        b as char
                    } else {
                        'I'
                    }
                }));
                if qual.len() >= seq.len() {
                    flush_record(&header, &mut seq, &mut qual, &mut batch);
                    state = State::SeekHeader;
                    if batch.len() >= batch_size {
                        let full = std::mem::replace(&mut batch, Vec::with_capacity(batch_size));
                        if !on_batch(full) {
                            return Ok(());
                        }
                    }
                }
            }
        }
    }

    if state == State::ReadQual && !seq.is_empty() {
        flush_record(&header, &mut seq, &mut qual, &mut batch);
    }
    if !batch.is_empty() {
        on_batch(batch);
    }
    Ok(())
}

#[inline]
fn internal_bin_for_pos(pos: usize) -> usize {
    if pos < FINE_POS_LIMIT {
        pos
    } else {
        let tail_idx = (pos - FINE_POS_LIMIT) / TAIL_BUCKET_BP;
        (FINE_POS_LIMIT + tail_idx).min(TOTAL_INTERNAL_BINS - 1)
    }
}

fn process_batch_parallel(batch: &[RawRecord], collect_kmers: bool) -> ChunkStats {
    batch
        .par_iter()
        .fold(ChunkStats::new, |mut acc, rec| {
            let s_bytes = rec.seq.as_bytes();
            let q_bytes = rec.qual.as_bytes();
            let len = s_bytes.len();
            if len == 0 {
                return acc;
            }

            acc.reads += 1;
            acc.bases += len as u64;
            acc.min_len = acc.min_len.min(len);
            acc.max_len = acc.max_len.max(len);
            acc.lengths.push(len);

            let mut gc = 0usize;
            for (i, &b) in s_bytes.iter().enumerate() {
                let q = q_bytes
                    .get(i)
                    .map(|&qb| qb.saturating_sub(33).min((MAX_PHRED - 1) as u8))
                    .unwrap_or(40) as usize;
                acc.q_sum += q as u64;
                if q >= 20 {
                    acc.q20 += 1;
                }
                if q >= 30 {
                    acc.q30 += 1;
                }

                let bin_idx = internal_bin_for_pos(i);
                let bin = &mut acc.pos_bins[bin_idx];
                bin.total_bases += 1;
                bin.q_sum += q as u64;
                bin.q_hist[q] += 1;

                match b {
                    b'A' => {
                        acc.a += 1;
                        bin.a += 1;
                    }
                    b'C' => {
                        acc.c += 1;
                        gc += 1;
                        bin.c += 1;
                    }
                    b'G' => {
                        acc.g += 1;
                        gc += 1;
                        bin.g += 1;
                    }
                    b'T' | b'U' => {
                        acc.t += 1;
                        bin.t += 1;
                    }
                    _ => {
                        acc.n += 1;
                        bin.n += 1;
                    }
                }
            }

            let gc_pct = (gc as f64 * 100.0) / (len as f64);
            let gc_bin = ((gc_pct / 5.0).floor() as usize).min(19);
            acc.gc_hist[gc_bin] += 1;

            if collect_kmers && len >= 20 {
                if let Some(prefix) = rec.seq.get(..20) {
                    if !prefix.contains('N') {
                        *acc.k20_counts.entry(prefix.to_string()).or_insert(0) += 1;
                    }
                }
            }

            acc
        })
        .reduce(ChunkStats::new, |mut a, b| {
            a.merge_from(b);
            a
        })
}

fn percentile_from_hist(hist: &[u64; MAX_PHRED], total: u64, frac: f64) -> usize {
    if total == 0 {
        return 0;
    }
    let target = ((total as f64) * frac).ceil().max(1.0) as u64;
    let mut cum = 0u64;
    for (q, &cnt) in hist.iter().enumerate() {
        cum += cnt;
        if cum >= target {
            return q;
        }
    }
    MAX_PHRED - 1
}

fn collapse_display_bins(pos_bins: &[PosAcc], max_len: usize) -> Vec<PerBaseBin> {
    if max_len == 0 {
        return Vec::new();
    }
    let fine_max = max_len.min(FINE_POS_LIMIT);
    let target_fine_bins = fine_max.min(80);
    let span = (fine_max as f64 / target_fine_bins.max(1) as f64).ceil().max(1.0) as usize;
    let mut out = Vec::new();

    let mut pos = 0usize;
    while pos < fine_max {
        let end = (pos + span).min(fine_max);
        let mut acc = PosAcc::default();
        for i in pos..end {
            acc.merge_from(&pos_bins[i]);
        }
        if acc.total_bases > 0 {
            let p_start = pos + 1;
            let p_end = end;
            let tot = acc.total_bases.max(1);
            out.push(PerBaseBin {
                bin_index: out.len(),
                pos_start: p_start,
                pos_end: p_end,
                label: if p_start == p_end {
                    p_start.to_string()
                } else {
                    format!("{}-{}", p_start, p_end)
                },
                base_count: acc.total_bases,
                mean_q: ((acc.q_sum as f64 / tot as f64) * 10.0).round() / 10.0,
                p10: percentile_from_hist(&acc.q_hist, acc.total_bases, 0.10),
                q25: percentile_from_hist(&acc.q_hist, acc.total_bases, 0.25),
                median: percentile_from_hist(&acc.q_hist, acc.total_bases, 0.50),
                q75: percentile_from_hist(&acc.q_hist, acc.total_bases, 0.75),
                p90: percentile_from_hist(&acc.q_hist, acc.total_bases, 0.90),
                pct_a: ((acc.a as f64 * 1000.0 / tot as f64).round()) / 10.0,
                pct_c: ((acc.c as f64 * 1000.0 / tot as f64).round()) / 10.0,
                pct_g: ((acc.g as f64 * 1000.0 / tot as f64).round()) / 10.0,
                pct_t: ((acc.t as f64 * 1000.0 / tot as f64).round()) / 10.0,
                pct_n: ((acc.n as f64 * 1000.0 / tot as f64).round()) / 10.0,
            });
        }
        pos = end;
    }

    // Append long-read tail bins if reads exceed FINE_POS_LIMIT
    if max_len > FINE_POS_LIMIT {
        for t in 0..TAIL_BINS {
            let acc = &pos_bins[FINE_POS_LIMIT + t];
            if acc.total_bases == 0 {
                continue;
            }
            let p_start = FINE_POS_LIMIT + t * TAIL_BUCKET_BP + 1;
            let p_end = if t + 1 == TAIL_BINS {
                max_len.max(p_start)
            } else {
                (p_start + TAIL_BUCKET_BP - 1).min(max_len.max(p_start))
            };
            let tot = acc.total_bases.max(1);
            out.push(PerBaseBin {
                bin_index: out.len(),
                pos_start: p_start,
                pos_end: p_end,
                label: format!("{}-{}", p_start, p_end),
                base_count: acc.total_bases,
                mean_q: ((acc.q_sum as f64 / tot as f64) * 10.0).round() / 10.0,
                p10: percentile_from_hist(&acc.q_hist, acc.total_bases, 0.10),
                q25: percentile_from_hist(&acc.q_hist, acc.total_bases, 0.25),
                median: percentile_from_hist(&acc.q_hist, acc.total_bases, 0.50),
                q75: percentile_from_hist(&acc.q_hist, acc.total_bases, 0.75),
                p90: percentile_from_hist(&acc.q_hist, acc.total_bases, 0.90),
                pct_a: ((acc.a as f64 * 1000.0 / tot as f64).round()) / 10.0,
                pct_c: ((acc.c as f64 * 1000.0 / tot as f64).round()) / 10.0,
                pct_g: ((acc.g as f64 * 1000.0 / tot as f64).round()) / 10.0,
                pct_t: ((acc.t as f64 * 1000.0 / tot as f64).round()) / 10.0,
                pct_n: ((acc.n as f64 * 1000.0 / tot as f64).round()) / 10.0,
            });
        }
    }

    out
}

fn to_read_entry(idx: usize, rec: &RawRecord) -> FastqReadEntry {
    let s_bytes = rec.seq.as_bytes();
    let q_bytes = rec.qual.as_bytes();
    let len = s_bytes.len();
    let mut gc = 0usize;
    let mut q_sum = 0u64;
    let mut q20 = 0usize;
    let mut qual_nums = Vec::with_capacity(len);

    for (i, &b) in s_bytes.iter().enumerate() {
        if b == b'C' || b == b'G' {
            gc += 1;
        }
        let q = q_bytes
            .get(i)
            .map(|&qb| qb.saturating_sub(33).min(60))
            .unwrap_or(40);
        qual_nums.push(q);
        q_sum += q as u64;
        if q >= 20 {
            q20 += 1;
        }
    }

    let seq_preview = match rec.seq.get(..120) {
        Some(head) if len > 120 => format!("{}…", head),
        _ => rec.seq.clone(),
    };

    FastqReadEntry {
        index: idx,
        id: rec.id.clone(),
        description: rec.description.clone(),
        length: len,
        mean_q: ((q_sum as f64 / len.max(1) as f64) * 10.0).round() / 10.0,
        q20_pct: ((q20 as f64 * 1000.0 / len.max(1) as f64).round()) / 10.0,
        gc_pct: ((gc as f64 * 1000.0 / len.max(1) as f64).round()) / 10.0,
        seq_preview,
        sequence: rec.seq.clone(),
        qual_nums,
    }
}

fn inspect_reader(reader: impl BufRead, file_name: &str) -> Result<FastqInspectResponse, String> {
    let started = Instant::now();
    let mut global = ChunkStats::new();
    let mut sample_reads = Vec::new();
    let mut total_seen = 0usize;

    stream_fastq_chunks(reader, 4096, |batch| {
        for rec in &batch {
            if sample_reads.len() < 25 {
                sample_reads.push(to_read_entry(total_seen, rec));
            }
            total_seen += 1;
        }
        let collect_kmers = global.reads < 60_000;
        let part = process_batch_parallel(&batch, collect_kmers);
        global.merge_from(part);
        true
    })?;

    if global.reads == 0 {
        return Err(format!("No valid FASTQ records found in '{}'.", file_name));
    }

    global.lengths.sort_unstable();
    let median_length = global
        .lengths
        .get(global.lengths.len() / 2)
        .copied()
        .unwrap_or(0);
    let mut n50 = 0usize;
    let mut cum_bp = 0u64;
    let half_bp = (global.bases + 1) / 2;
    for &l in global.lengths.iter().rev() {
        cum_bp += l as u64;
        if cum_bp >= half_bp {
            n50 = l;
            break;
        }
    }

    let mut length_histogram = Vec::new();
    if global.max_len == global.min_len {
        length_histogram.push(LengthHistBin {
            min_len: global.min_len,
            max_len: global.max_len,
            label: format!("{} bp", global.min_len),
            count: global.reads as u64,
        });
    } else {
        let l_bins = (global.max_len - global.min_len + 1).clamp(1, 18);
        let l_step = ((global.max_len - global.min_len + 1) as f64 / l_bins as f64)
            .ceil()
            .max(1.0) as usize;
        let mut counts = vec![0u64; l_bins];
        for &l in &global.lengths {
            let idx = ((l - global.min_len) / l_step).min(l_bins - 1);
            counts[idx] += 1;
        }
        for (i, &cnt) in counts.iter().enumerate() {
            let lo = global.min_len + i * l_step;
            let hi = (lo + l_step - 1).min(global.max_len);
            length_histogram.push(LengthHistBin {
                min_len: lo,
                max_len: hi,
                label: if lo == hi {
                    lo.to_string()
                } else {
                    format!("{}-{}", lo, hi)
                },
                count: cnt,
            });
        }
    }

    let gc_histogram: Vec<GcHistBin> = global
        .gc_hist
        .iter()
        .enumerate()
        .map(|(i, &cnt)| GcHistBin {
            range_label: format!("{}-{}%", i * 5, i * 5 + 5),
            mid_pct: (i * 5) as f64 + 2.5,
            count: cnt,
            pct: ((cnt as f64 * 1000.0 / global.reads as f64).round()) / 10.0,
        })
        .collect();

    let denom_kmers = global.reads.min(60_000).max(1) as f64;
    let mut kmers: Vec<(String, u64)> = global
        .k20_counts
        .into_iter()
        .filter(|(_, cnt)| *cnt >= 2)
        .collect();
    kmers.sort_by(|a, b| b.1.cmp(&a.1));
    kmers.truncate(10);
    let overrepresented = kmers
        .into_iter()
        .map(|(sequence, count)| OverrepresentedSeq {
            sequence,
            count,
            pct_of_reads: ((count as f64 * 10000.0 / denom_kmers).round()) / 100.0,
        })
        .collect();

    let tot_bases = global.bases.max(1) as f64;
    let per_base_bins = collapse_display_bins(&global.pos_bins, global.max_len);

    Ok(FastqInspectResponse {
        file_name: file_name
            .rsplit(['/', '\\'])
            .next()
            .unwrap_or(file_name)
            .to_string(),
        total_reads: global.reads,
        total_bases: global.bases,
        min_length: global.min_len,
        max_length: global.max_len,
        mean_length: ((global.bases as f64 * 10.0 / global.reads as f64).round()) / 10.0,
        median_length,
        n50,
        mean_q: ((global.q_sum as f64 * 10.0 / tot_bases).round()) / 10.0,
        q20_pct: ((global.q20 as f64 * 1000.0 / tot_bases).round()) / 10.0,
        q30_pct: ((global.q30 as f64 * 1000.0 / tot_bases).round()) / 10.0,
        gc_pct: (((global.g + global.c) as f64 * 1000.0 / tot_bases).round()) / 10.0,
        n_pct: ((global.n as f64 * 10000.0 / tot_bases).round()) / 100.0,
        base_counts: BaseCounts {
            a: global.a,
            c: global.c,
            g: global.g,
            t: global.t,
            n: global.n,
        },
        per_base_bins,
        gc_histogram,
        length_histogram,
        overrepresented,
        sample_reads,
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

pub fn inspect_fastq_path(path: &str) -> Result<FastqInspectResponse, String> {
    let reader = open_fastq_reader_from_path(path)?;
    inspect_reader(reader, path)
}

/// Quickly checks (at most 2 records) whether a FASTQ file contains multiple reads.
pub fn is_fastq_multiread_path(path: &str) -> Result<bool, String> {
    let reader = open_fastq_reader_from_path(path)?;
    let mut seen = 0usize;
    stream_fastq_chunks(reader, 2, |batch| {
        seen += batch.len();
        false
    })?;
    Ok(seen >= 2)
}

pub fn inspect_fastq_bytes(bytes: &[u8], file_name: &str) -> Result<FastqInspectResponse, String> {
    let reader = open_fastq_reader_from_bytes(bytes);
    inspect_reader(reader, file_name)
}

pub fn query_fastq_reads(req: FastqQueryRequest) -> Result<FastqQueryResponse, String> {
    let reader: Box<dyn BufRead> = if let Some(ref p) = req.path {
        open_fastq_reader_from_path(p)?
    } else if let Some(ref b) = req.raw_bytes {
        open_fastq_reader_from_bytes(b)
    } else {
        return Err("Provide either path or rawBytes to query FASTQ reads.".to_string());
    };

    let search = req
        .search
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .unwrap_or_default();
    let min_len = req.min_len.unwrap_or(0);
    let max_len = req.max_len.unwrap_or(0);
    let min_mean_q = req.min_mean_q.unwrap_or(0.0);
    let offset = req.offset.unwrap_or(0);
    let limit = req.limit.unwrap_or(25).clamp(1, 200);

    let mut matched_total = 0usize;
    let mut items = Vec::with_capacity(limit);
    let mut global_idx = 0usize;

    stream_fastq_chunks(reader, 2048, |batch| {
        for rec in &batch {
            let idx = global_idx;
            global_idx += 1;
            let len = rec.seq.len();
            if min_len > 0 && len < min_len {
                continue;
            }
            if max_len > 0 && len > max_len {
                continue;
            }
            if !search.is_empty()
                && !rec.id.to_ascii_lowercase().contains(&search)
                && !rec.description.to_ascii_lowercase().contains(&search)
                && !rec.seq.to_ascii_lowercase().contains(&search)
            {
                continue;
            }
            let entry = to_read_entry(idx, rec);
            if min_mean_q > 0.0 && entry.mean_q < min_mean_q {
                continue;
            }
            if matched_total >= offset && items.len() < limit {
                items.push(entry);
            }
            matched_total += 1;
        }
        true
    })?;

    Ok(FastqQueryResponse {
        matched_total,
        offset,
        limit,
        items,
    })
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

pub fn map_fastq_to_reference(req: FastqMapRequest) -> Result<FastqMapResponse, String> {
    let started = Instant::now();
    let ref_upper: String = req
        .reference_sequence
        .chars()
        .filter(|c| c.is_ascii_alphabetic())
        .map(|c| c.to_ascii_uppercase())
        .collect();
    let ref_len = ref_upper.len();
    if ref_len < 20 {
        return Err("Reference sequence must be at least 20 bp.".to_string());
    }

    let reader: Box<dyn BufRead> = if let Some(ref p) = req.path {
        open_fastq_reader_from_path(p)?
    } else if let Some(ref b) = req.raw_bytes {
        open_fastq_reader_from_bytes(b)
    } else {
        return Err("Provide either path or rawBytes for FASTQ reference mapping.".to_string());
    };

    let max_reads = req.max_reads.unwrap_or(2000).clamp(50, 10_000);
    let mut reads: Vec<RawRecord> = Vec::with_capacity(max_reads.min(2000));
    stream_fastq_chunks(reader, 1024, |batch| {
        for rec in batch {
            reads.push(rec);
            if reads.len() >= max_reads {
                return false;
            }
        }
        true
    })?;

    const K: usize = 11;
    const MASK: usize = (1 << (2 * K)) - 1;

    // Index sampled reads in parallel chunks, then fold into HashMap<u32, Vec<(u32, i32, i8)>>
    let mut kmer_index: HashMap<u32, Vec<(u32, i32, i8)>> = HashMap::with_capacity(reads.len() * 12);
    for (r_idx, rec) in reads.iter().enumerate() {
        let rc = reverse_complement_str(&rec.seq);
        for (strand, seq_bytes) in [(1i8, rec.seq.as_bytes()), (-1i8, rc.as_bytes())] {
            if seq_bytes.len() < K {
                continue;
            }
            let step = ((seq_bytes.len() - K) / 10).max(1);
            let mut pos = 0usize;
            while pos <= seq_bytes.len() - K {
                let mut kmer = 0usize;
                let mut ok = true;
                for d in 0..K {
                    if let Some(bit) = base_2bit(seq_bytes[pos + d]) {
                        kmer = ((kmer << 2) | bit) & MASK;
                    } else {
                        ok = false;
                        break;
                    }
                }
                if ok {
                    let list = kmer_index.entry(kmer as u32).or_default();
                    if list.len() < 24 {
                        list.push((r_idx as u32, pos as i32, strand));
                    }
                }
                pos += step;
            }
        }
    }

    // Parallel scan across overlapping reference chunks if large
    let ref_bytes = ref_upper.as_bytes();
    let num_chunks = if ref_len > 200_000 { 4 } else { 1 };
    let chunk_size = (ref_len + num_chunks - 1) / num_chunks;

    let chunk_votes: Vec<HashMap<(u32, i8, i32), usize>> = (0..num_chunks)
        .into_par_iter()
        .map(|c_idx| {
            let start = c_idx * chunk_size;
            let end = ((c_idx + 1) * chunk_size + K - 1).min(ref_len);
            let mut local_votes: HashMap<(u32, i8, i32), usize> = HashMap::new();
            let mut kmer = 0usize;
            let mut run = 0usize;
            for i in start..end {
                if let Some(bit) = base_2bit(ref_bytes[i]) {
                    kmer = ((kmer << 2) | bit) & MASK;
                    run += 1;
                    if run >= K {
                        let ref_pos = i + 1 - K;
                        if ref_pos >= (c_idx + 1) * chunk_size {
                            continue;
                        }
                        if let Some(hits) = kmer_index.get(&(kmer as u32)) {
                            for &(r_idx, r_pos, strand) in hits {
                                let diag_bucket = ((ref_pos as i32) - r_pos).div_euclid(32);
                                *local_votes.entry((r_idx, strand, diag_bucket)).or_insert(0) += 1;
                            }
                        }
                    }
                } else {
                    kmer = 0;
                    run = 0;
                }
            }
            local_votes
        })
        .collect();

    let mut merged_votes: HashMap<(u32, i8, i32), usize> = HashMap::new();
    for map in chunk_votes {
        for (k, v) in map {
            *merged_votes.entry(k).or_insert(0) += v;
        }
    }

    let mut best_per_read: Vec<Option<(i32, usize, usize)>> = vec![None; reads.len()];
    for ((r_idx, strand, diag_bucket), votes) in merged_votes {
        if votes < 2 {
            continue;
        }
        let ref_start = (diag_bucket * 32).max(0).min((ref_len - 1) as i32) as usize;
        let idx = r_idx as usize;
        if best_per_read[idx].map_or(true, |b| votes > b.2) {
            best_per_read[idx] = Some((strand as i32, ref_start, votes));
        }
    }

    const COV_BINS: usize = 80;
    let mut cov = vec![0usize; COV_BINS];
    let mut mapped_reads = 0usize;
    let mut fwd_count = 0usize;
    let mut rev_count = 0usize;
    let mut sample_mapped_reads = Vec::new();

    for (i, slot) in best_per_read.into_iter().enumerate() {
        let Some((strand, ref_start, seed_hits)) = slot else {
            continue;
        };
        mapped_reads += 1;
        if strand >= 0 {
            fwd_count += 1;
        } else {
            rev_count += 1;
        }
        let r_len = reads[i].seq.len();
        let ref_end = (ref_start + r_len - 1).min(ref_len - 1);
        let b0 = (ref_start * COV_BINS) / ref_len;
        let b1 = (ref_end * COV_BINS) / ref_len;
        for b in b0..=b1.min(COV_BINS - 1) {
            cov[b] += 1;
        }
        if sample_mapped_reads.len() < 40 {
            sample_mapped_reads.push(MappedReadSummary {
                id: reads[i].id.clone(),
                length: r_len,
                strand,
                ref_start_1based: ref_start + 1,
                ref_end_1based: ref_end + 1,
                seed_hits,
            });
        }
    }

    let coverage_bins = cov
        .into_iter()
        .enumerate()
        .map(|(idx, reads_covering)| CoverageBin {
            bin_index: idx,
            pos_start: (idx * ref_len) / COV_BINS + 1,
            pos_end: ((idx + 1) * ref_len) / COV_BINS,
            reads_covering,
        })
        .collect();

    Ok(FastqMapResponse {
        reference_name: req.reference_name.unwrap_or_else(|| "Reference".to_string()),
        reference_length: ref_len,
        sampled_reads: reads.len(),
        mapped_reads,
        unmapped_reads: reads.len() - mapped_reads,
        mapped_pct: if !reads.is_empty() {
            ((mapped_reads as f64 * 1000.0 / reads.len() as f64).round()) / 10.0
        } else {
            0.0
        },
        fwd_count,
        rev_count,
        coverage_bins,
        sample_mapped_reads,
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::write::GzEncoder;
    use flate2::Compression;
    use std::io::Write;

    #[test]
    fn test_fastq_gz_streaming_inspect_query_and_ref_map() {
        let reference = "ATGCGTACCTGAAGCTAGTCGATCGATCGTAGCATCGATCGATCGATCGTACGTAGCATCGATCGATAGCTAGCATCGATCGTACGATCATGCATGCTAGCTAG";
        let read1 = &reference[10..70];
        let read2 = reverse_complement_str(&reference[30..90]);
        let qual_hi = "I".repeat(60); // Q40

        let raw_fq = format!(
            "@read_fwd sample=1\n{}\n+\n{}\n@read_rev sample=2\n{}\n+\n{}\n@read_unmapped\n{}\n+\n{}\n",
            read1,
            qual_hi,
            read2,
            "5".repeat(60), // Q20
            "CCCCCCCCCCCCCCCCCCCCGGGGGGGGGGGGGGGGGGGG",
            "5".repeat(40),
        );

        let mut gz = GzEncoder::new(Vec::new(), Compression::default());
        gz.write_all(raw_fq.as_bytes()).unwrap();
        let gz_bytes = gz.finish().unwrap();

        let stats = inspect_fastq_bytes(&gz_bytes, "test_reads.fastq.gz").expect("inspect gz succeeds");
        assert_eq!(stats.total_reads, 3);
        assert_eq!(stats.min_length, 40);
        assert_eq!(stats.max_length, 60);
        assert_eq!(stats.n50, 60);
        assert!(stats.q20_pct >= 99.0);

        let q_res = query_fastq_reads(FastqQueryRequest {
            path: None,
            raw_bytes: Some(gz_bytes.clone()),
            search: Some("rev".to_string()),
            min_len: None,
            max_len: None,
            min_mean_q: None,
            offset: Some(0),
            limit: Some(10),
        })
        .expect("query succeeds");
        assert_eq!(q_res.matched_total, 1);
        assert_eq!(q_res.items[0].id, "read_rev");

        let map_res = map_fastq_to_reference(FastqMapRequest {
            path: None,
            raw_bytes: Some(gz_bytes),
            reference_sequence: reference.to_string(),
            reference_name: Some("Ref".to_string()),
            max_reads: Some(100),
        })
        .expect("ref map succeeds");
        assert_eq!(map_res.sampled_reads, 3);
        assert_eq!(map_res.mapped_reads, 2);
        assert_eq!(map_res.fwd_count, 1);
        assert_eq!(map_res.rev_count, 1);
    }

    #[test]
    fn test_fastq_non_ascii_and_empty_seq_no_panic() {
        let mut raw = Vec::new();
        raw.extend_from_slice(b"@empty_seq\n\n+\n\n");
        raw.extend_from_slice(b"@non_ascii\nATGC");
        raw.extend_from_slice(&[0xC3, 0xA9, 0xFF, b'G', b'C']);
        raw.extend_from_slice(b"ATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCGATCG\n+\n");
        raw.extend_from_slice(&vec![b'I'; 128]);
        raw.extend_from_slice(b"\n");

        let stats = inspect_fastq_bytes(&raw, "edge.fastq").expect("handles non-ascii & empty record");
        assert_eq!(stats.total_reads, 1);
        assert!(stats.sample_reads[0].id == "non_ascii");
    }
}
