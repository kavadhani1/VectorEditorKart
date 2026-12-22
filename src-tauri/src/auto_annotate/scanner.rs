use super::*;

pub(super) fn emit_dna_kmers(seq: &[u8], k: usize, mut cb: impl FnMut(usize, usize)) {
    if seq.len() < k {
        return;
    }
    let mask = (1usize << (2 * k)) - 1;
    let mut kmer = 0usize;
    let mut run = 0usize;
    for (i, &b) in seq.iter().enumerate() {
        if let Some(bit) = base_to_2bit(b) {
            kmer = ((kmer << 2) | bit) & mask;
            run += 1;
            if run >= k {
                cb(i + 1 - k, kmer);
            }
        } else {
            kmer = 0;
            run = 0;
        }
    }
}

#[inline]
pub(super) fn encode_prot_kmer(aas: &[u8]) -> Option<usize> {
    let mut code = 0usize;
    for &aa in aas {
        if aa >= PROT_ALPHA as u8 {
            return None;
        }
        code = code * PROT_ALPHA + (aa as usize);
    }
    Some(code)
}

pub(super) fn normalize_dna_input(seq: &str) -> Vec<u8> {
    seq.bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .map(|b| match b.to_ascii_uppercase() {
            b'U' => b'T',
            other => other,
        })
        .collect()
}

/// Banded local Smith-Waterman alignment over `(q_sub, f_sub)` around diagonal center `diag_mid_local`.
pub(super) fn banded_local_align<F>(
    q_sub: &[u8],
    f_sub: &[u8],
    diag_mid_local: i32,
    half_band: i32,
    gap_penalty: i32,
    score_fn: F,
    ws: &mut DpWorkspace,
) -> Option<AlignedLocal>
where
    F: Fn(u8, u8) -> (i32, bool),
{
    let q_len = q_sub.len();
    let f_len = f_sub.len();
    if q_len == 0 || f_len == 0 {
        return None;
    }

    let band_width = (2 * half_band + 1) as usize;
    let trace_len = (f_len + 1) * band_width;
    ws.trace.clear();
    ws.trace.resize(trace_len, 0);
    ws.prev_row.clear();
    ws.prev_row.resize(q_len + 1, 0);
    ws.curr_row.clear();
    ws.curr_row.resize(q_len + 1, 0);

    let mut best_score = 0i32;
    let mut best_r = 0usize;
    let mut best_c = 0usize;

    let mut prev_c_lo = 1usize;
    let mut prev_c_hi = q_len;

    for r in 1..=f_len {
        let c_start_bound = ((r as i32) + diag_mid_local - half_band).max(1) as usize;
        let c_end_bound = ((r as i32) + diag_mid_local + half_band).max(0).min(q_len as i32) as usize;

        if c_start_bound > c_end_bound {
            ws.curr_row.fill(0);
            std::mem::swap(&mut ws.prev_row, &mut ws.curr_row);
            prev_c_lo = 1;
            prev_c_hi = 0;
            continue;
        }

        // Clear left boundary outside previous band so left neighbor starts at 0 if outside band.
        if c_start_bound > 0 {
            ws.curr_row[c_start_bound - 1] = 0;
        }
        let fb = f_sub[r - 1];
        let band_origin = (r as i32) + diag_mid_local - half_band;
        let row_trace_base = r * band_width;

        for c in c_start_bound..=c_end_bound {
            let qb = q_sub[c - 1];
            let (sub_score, _) = score_fn(qb, fb);

            let diag_prev = if (c - 1) >= prev_c_lo.saturating_sub(1) && (c - 1) <= prev_c_hi {
                ws.prev_row[c - 1]
            } else {
                0
            };
            let up_prev = if c >= prev_c_lo && c <= prev_c_hi {
                ws.prev_row[c]
            } else {
                0
            };
            let left_curr = ws.curr_row[c - 1];

            let diag_val = diag_prev + sub_score;
            let up_val = up_prev + gap_penalty;
            let left_val = left_curr + gap_penalty;

            let mut best = 0;
            let mut dir = 0u8;
            if diag_val > best {
                best = diag_val;
                dir = 1;
            }
            if up_val > best {
                best = up_val;
                dir = 2;
            }
            if left_val > best {
                best = left_val;
                dir = 3;
            }

            ws.curr_row[c] = best;
            let offset = (c as i32 - band_origin) as usize;
            ws.trace[row_trace_base + offset] = dir;

            if best > best_score {
                best_score = best;
                best_r = r;
                best_c = c;
            }
        }

        // Clean any active cells from prev_row after band end so next row doesn't read stale scores.
        if c_end_bound < q_len {
            ws.curr_row[c_end_bound + 1] = 0;
        }
        prev_c_lo = c_start_bound;
        prev_c_hi = c_end_bound;
        std::mem::swap(&mut ws.prev_row, &mut ws.curr_row);
    }

    if best_score <= 0 || best_r == 0 || best_c == 0 {
        return None;
    }

    // Traceback
    let mut r = best_r;
    let mut c = best_c;
    let mut matches = 0usize;
    let mut aln_cols = 0usize;

    while r > 0 && c > 0 {
        let band_origin = (r as i32) + diag_mid_local - half_band;
        let offset = (c as i32) - band_origin;
        if offset < 0 || offset >= band_width as i32 {
            break;
        }
        let dir = ws.trace[r * band_width + (offset as usize)];
        match dir {
            0 => break,
            1 => {
                let (_, is_exact) = score_fn(q_sub[c - 1], f_sub[r - 1]);
                if is_exact {
                    matches += 1;
                }
                aln_cols += 1;
                r -= 1;
                c -= 1;
            }
            2 => {
                aln_cols += 1;
                r -= 1;
            }
            3 => {
                aln_cols += 1;
                c -= 1;
            }
            _ => break,
        }
    }

    if aln_cols == 0 {
        return None;
    }

    Some(AlignedLocal {
        q_start: c,
        q_end: best_c,
        f_start: r,
        f_end: best_r,
        matches,
        aln_cols,
    })
}

pub(super) fn dna_sub_score(q: u8, f: u8) -> (i32, bool) {
    if dna_bases_match(q, f) {
        (DNA_MATCH_SCORE, true)
    } else {
        (DNA_MISMATCH_PENALTY, false)
    }
}

pub(super) fn prot_sub_score(q: u8, f: u8) -> (i32, bool) {
    let s = blosum62_score(q, f);
    let exact = q < 20 && q == f;
    (s, exact)
}

pub(super) fn compute_hit_score(
    percent_identity: f64,
    percent_coverage: f64,
    match_length: usize,
    priority: i32,
    is_protein: bool,
) -> f64 {
    let pi_permatch = (percent_identity * percent_coverage) / 100.0;
    let exact_bonus = if percent_identity >= 99.9 && percent_coverage >= 99.9 {
        25.0
    } else if percent_coverage >= 95.0 && percent_identity >= 95.0 {
        10.0
    } else {
        0.0
    };
    let len_bonus = (match_length as f64).min(5000.0) * 0.015;
    let kind_bonus = if is_protein { 0.0 } else { 1.0 };
    let prio_bonus = (priority as f64) * 0.25;
    pi_permatch + exact_bonus + len_bonus + kind_bonus + prio_bonus
}

pub(super) fn evaluate_dna_cluster(
    lib: &FeatureLibrary,
    feat_idx: usize,
    strand: i32,
    ext_seq: &[u8],
    seq_len: usize,
    q_min: usize,
    q_max: usize,
    f_min: usize,
    f_max: usize,
    diag_min: i32,
    diag_max: i32,
    ws: &mut DpWorkspace,
    min_identity: f64,
    min_coverage: f64,
    effective_min_len: usize,
    include_fragments: bool,
) -> Option<RawHit> {
    let feat_seq = &lib.dna_seqs[feat_idx];
    let feat_len = feat_seq.len();
    let feat_meta = &lib.dna_features[feat_idx];

    // Fast-path for short <= 28 bp motifs AND full-length high-identity ungapped matches (>= 95% over 100% of feature).
    let diag_mid_exact = (diag_min + diag_max) / 2;
    if diag_mid_exact >= 0 {
        let est_q = diag_mid_exact as usize;
        if feat_len <= 28 {
            let q_lo = est_q.saturating_sub(4);
            let q_hi = (est_q + feat_len + 4).min(ext_seq.len());
            if q_hi >= q_lo + feat_len {
                let mut best_pos = 0usize;
                let mut best_matches = 0usize;
                for qs in q_lo..=(q_hi - feat_len) {
                    let mut m = 0usize;
                    for offset in 0..feat_len {
                        if dna_bases_match(ext_seq[qs + offset], feat_seq[offset]) {
                            m += 1;
                        }
                    }
                    if m > best_matches {
                        best_matches = m;
                        best_pos = qs;
                    }
                }
                let pct_id = (best_matches as f64) * 100.0 / (feat_len as f64);
                let required_id = if feat_len < 15 { 100.0 } else { min_identity.max(85.0) };
                if feat_len >= effective_min_len && pct_id >= required_id {
                    let (raw_start, raw_end) = map_strand_coords(best_pos, best_pos + feat_len, ext_seq.len(), strand);
                    if raw_start < seq_len {
                        let score = compute_hit_score(pct_id, 100.0, feat_len, feat_meta.priority, false);
                        return Some(RawHit {
                            is_protein: false,
                            feat_idx,
                            strand,
                            raw_start,
                            raw_end: raw_end.min(raw_start + seq_len),
                            total_feat_units: feat_len,
                            percent_identity: pct_id,
                            percent_coverage: 100.0,
                            score,
                            fragment: false,
                        });
                    }
                    return None;
                }
                if pct_id < (min_identity - 25.0) {
                    return None;
                }
            }
        } else if (diag_max - diag_min) <= 2 && est_q + feat_len <= ext_seq.len() {
            let mut m = 0usize;
            for offset in 0..feat_len {
                if dna_bases_match(ext_seq[est_q + offset], feat_seq[offset]) {
                    m += 1;
                }
            }
            let pct_id = (m as f64) * 100.0 / (feat_len as f64);
            if pct_id >= min_identity.max(95.0) {
                let (raw_start, raw_end) = map_strand_coords(est_q, est_q + feat_len, ext_seq.len(), strand);
                if raw_start < seq_len {
                    let score = compute_hit_score(pct_id, 100.0, feat_len, feat_meta.priority, false);
                    return Some(RawHit {
                        is_protein: false,
                        feat_idx,
                        strand,
                        raw_start,
                        raw_end: raw_end.min(raw_start + seq_len),
                        total_feat_units: feat_len,
                        percent_identity: pct_id,
                        percent_coverage: 100.0,
                        score,
                        fragment: false,
                    });
                }
                return None;
            }
        }
    }

    // Pad around the seed cluster up to 120 bp (bounded by sequence/feature ends) to capture diverged tails cleanly.
    let f_max_clamped = f_max.min(feat_len);
    let q_max_clamped = q_max.min(ext_seq.len());
    let left_ext = f_min.min(q_min + 32).min(120);
    let right_ext = (feat_len.saturating_sub(f_max_clamped))
        .min(ext_seq.len().saturating_sub(q_max_clamped) + 32)
        .min(120);
    let f_sub_start = f_min.saturating_sub(left_ext);
    let f_sub_end = feat_len.min(f_max_clamped + right_ext);
    let q_sub_start = q_min.saturating_sub(left_ext + 16);
    let q_sub_end = ext_seq.len().min(q_max_clamped + right_ext + 16);

    let q_sub = &ext_seq[q_sub_start..q_sub_end];
    let f_sub = &feat_seq[f_sub_start..f_sub_end];
    let diag_mid = ((diag_min + diag_max) / 2) + (f_sub_start as i32) - (q_sub_start as i32);
    let half_band = (((diag_max - diag_min) / 2) + 28).clamp(24, 96);

    let aln = banded_local_align(q_sub, f_sub, diag_mid, half_band, DNA_GAP_PENALTY, dna_sub_score, ws)?;
    let match_len_on_q = aln.q_end - aln.q_start;
    let matched_f = aln.f_end - aln.f_start;
    let pct_id = (aln.matches as f64) * 100.0 / (aln.aln_cols as f64);
    let pct_cov = (matched_f as f64) * 100.0 / (feat_len as f64);

    if pct_id < min_identity {
        return None;
    }
    let min_req_len = effective_min_len.min(feat_len);
    if feat_len < effective_min_len || match_len_on_q < min_req_len {
        return None;
    }
    if feat_len < 15 && pct_id < 99.9 {
        return None;
    }

    let is_fragment = pct_cov < 95.0;
    let passes_cov = pct_cov >= min_coverage;
    let passes_frag = include_fragments && match_len_on_q >= 45 && pct_id >= min_identity.max(90.0);
    if !passes_cov && !passes_frag {
        return None;
    }

    let abs_q_start = q_sub_start + aln.q_start;
    let abs_q_end = q_sub_start + aln.q_end;
    let (raw_start, raw_end) = map_strand_coords(abs_q_start, abs_q_end, ext_seq.len(), strand);
    if raw_start >= seq_len {
        return None;
    }

    let clamped_end = raw_end.min(raw_start + seq_len);
    let final_match_len = clamped_end - raw_start;
    let score = compute_hit_score(pct_id, pct_cov, final_match_len, feat_meta.priority, false);

    Some(RawHit {
        is_protein: false,
        feat_idx,
        strand,
        raw_start,
        raw_end: clamped_end,
        total_feat_units: feat_len,
        percent_identity: pct_id,
        percent_coverage: pct_cov,
        score,
        fragment: is_fragment,
    })
}

#[inline]
pub(super) fn map_strand_coords(q_start: usize, q_end: usize, ext_len: usize, strand: i32) -> (usize, usize) {
    if strand >= 0 {
        (q_start, q_end)
    } else {
        (ext_len - q_end, ext_len - q_start)
    }
}

pub(super) fn scan_dna_strand(
    lib: &FeatureLibrary,
    ext_seq: &[u8],
    seq_len: usize,
    strand: i32,
    effective_min_len: usize,
    min_identity: f64,
    min_coverage: f64,
    include_fragments: bool,
    ws: &mut DpWorkspace,
    out: &mut Vec<RawHit>,
) {
    let mut seeds: Vec<SeedHit> = Vec::with_capacity(4096);

    // 1. Collect K=10 seeds across main DNA feature library
    emit_dna_kmers(ext_seq, DNA_K, |q_pos, kmer| {
        let hits = lib.dna_k10_index.get(kmer);
        if hits.len() > 256 {
            // Ultra-repetitive homopolymer / simple repeat k-mer: skip noisy fan-out unless small
            return;
        }
        for &p in hits {
            seeds.push(SeedHit {
                feat_idx: p.feat_idx,
                diag: (q_pos as i32) - (p.pos as i32),
                q_pos: q_pos as u32,
                f_pos: p.pos,
            });
        }
    });

    // 2. Collect K=6 seeds for short DNA features (10..23 bp and 6..9 bp)
    if effective_min_len < 24 {
        emit_dna_kmers(ext_seq, SHORT_K, |q_pos, kmer| {
            let hits = lib.short_k6_index.get(kmer);
            if hits.len() > 96 {
                return;
            }
            for &p in hits {
                seeds.push(SeedHit {
                    feat_idx: p.feat_idx,
                    diag: (q_pos as i32) - (p.pos as i32),
                    q_pos: q_pos as u32,
                    f_pos: p.pos,
                });
            }
        });
    }

    // Group seeds by (feat_idx, diagonal band, query cluster)
    seeds.sort_unstable_by_key(|s| (s.feat_idx, s.diag, s.q_pos));

    let mut idx = 0usize;

    while idx < seeds.len() {
        let feat_idx = seeds[idx].feat_idx as usize;
        let feat_len = lib.dna_seqs[feat_idx].len();
        let mut q_min = seeds[idx].q_pos as usize;
        let mut q_max = q_min + 10;
        let mut f_min = seeds[idx].f_pos as usize;
        let mut f_max = f_min + 10;
        let mut diag_min = seeds[idx].diag;
        let mut diag_max = seeds[idx].diag;
        let mut seed_count = 1usize;

        let mut j = idx + 1;
        while j < seeds.len() && seeds[j].feat_idx as usize == feat_idx {
            let d = seeds[j].diag;
            let qp = seeds[j].q_pos as usize;
            let fp = seeds[j].f_pos as usize;

            if (d - diag_max).abs() <= 32 && qp <= q_max + 250 {
                q_min = q_min.min(qp);
                q_max = q_max.max(qp + 10);
                f_min = f_min.min(fp);
                f_max = f_max.max(fp + 10);
                diag_min = diag_min.min(d);
                diag_max = diag_max.max(d);
                seed_count += 1;
                j += 1;
            } else {
                break;
            }
        }
        idx = j;

        if feat_len < effective_min_len {
            continue;
        }
        // Discard redundant circular-wrap copies strictly past seq_len before invoking alignment.
        if strand >= 0 && (diag_min - 32) >= (seq_len as i32) {
            continue;
        }
        // Require >= 2 seeds for longer features and adequate seed density across span to reject random collisions.
        let span = q_max.saturating_sub(q_min);
        if feat_len >= 36 && (seed_count < 2 || (span > 100 && seed_count * 50 < span)) {
            continue;
        }

        if let Some(hit) = evaluate_dna_cluster(
            lib,
            feat_idx,
            strand,
            ext_seq,
            seq_len,
            q_min,
            q_max,
            f_min,
            f_max,
            diag_min,
            diag_max,
            ws,
            min_identity,
            min_coverage,
            effective_min_len,
            include_fragments,
        ) {
            out.push(hit);
        }
    }

    // 3. Direct IUPAC check for short < 10bp or degenerate-base DNA features
    scan_special_dna_features(
        lib,
        ext_seq,
        seq_len,
        strand,
        effective_min_len,
        min_identity,
        out,
    );
}

pub(super) fn scan_special_dna_features(
    lib: &FeatureLibrary,
    ext_seq: &[u8],
    seq_len: usize,
    strand: i32,
    effective_min_len: usize,
    min_identity: f64,
    out: &mut Vec<RawHit>,
) {
    for &feat_idx in &lib.special_dna_indices {
        let feat_seq = &lib.dna_seqs[feat_idx];
        let feat_len = feat_seq.len();
        if feat_len < effective_min_len || ext_seq.len() < feat_len {
            continue;
        }
        let feat_meta = &lib.dna_features[feat_idx];
        let req_id = if feat_len < 15 { 100.0 } else { min_identity.max(85.0) };
        let max_mismatch = (((100.0 - req_id) / 100.0) * (feat_len as f64)).floor() as usize;

        for qs in 0..=(ext_seq.len() - feat_len) {
            let mut mismatches = 0usize;
            for k in 0..feat_len {
                if !dna_bases_match(ext_seq[qs + k], feat_seq[k]) {
                    mismatches += 1;
                    if mismatches > max_mismatch {
                        break;
                    }
                }
            }
            if mismatches <= max_mismatch {
                let (raw_start, raw_end) = map_strand_coords(qs, qs + feat_len, ext_seq.len(), strand);
                if raw_start < seq_len {
                    let pct_id = ((feat_len - mismatches) as f64) * 100.0 / (feat_len as f64);
                    let score = compute_hit_score(pct_id, 100.0, feat_len, feat_meta.priority, false);
                    out.push(RawHit {
                        is_protein: false,
                        feat_idx,
                        strand,
                        raw_start,
                        raw_end: raw_end.min(raw_start + seq_len),
                        total_feat_units: feat_len,
                        percent_identity: pct_id,
                        percent_coverage: 100.0,
                        score,
                        fragment: false,
                    });
                }
            }
        }
    }
}

pub(super) fn translate_frame(seq: &[u8], frame: usize) -> Vec<u8> {
    if seq.len() < frame + 3 {
        return Vec::new();
    }
    let codon_count = (seq.len() - frame) / 3;
    let mut aas = Vec::with_capacity(codon_count);
    for c in 0..codon_count {
        let base_idx = frame + c * 3;
        aas.push(translate_codon(seq[base_idx], seq[base_idx + 1], seq[base_idx + 2]));
    }
    aas
}

pub(super) fn scan_protein_frame(
    lib: &FeatureLibrary,
    ext_len: usize,
    seq_len: usize,
    frame_seq: &[u8],
    frame_offset: usize,
    strand: i32,
    min_identity: f64,
    min_coverage: f64,
    include_fragments: bool,
    ws: &mut DpWorkspace,
    out: &mut Vec<RawHit>,
) {
    let aas = translate_frame(frame_seq, frame_offset);
    if aas.len() < PROT_K {
        return;
    }

    let mut seeds: Vec<SeedHit> = Vec::with_capacity(1024);
    for q_pos in 0..=(aas.len() - PROT_K) {
        if let Some(bucket) = encode_prot_kmer(&aas[q_pos..q_pos + PROT_K]) {
            let hits = lib.prot_k4_index.get(bucket);
            if hits.len() > 256 {
                continue;
            }
            for &p in hits {
                seeds.push(SeedHit {
                    feat_idx: p.feat_idx,
                    diag: (q_pos as i32) - (p.pos as i32),
                    q_pos: q_pos as u32,
                    f_pos: p.pos,
                });
            }
        }
    }

    seeds.sort_unstable_by_key(|s| (s.feat_idx, s.diag, s.q_pos));
    let mut idx = 0usize;
    let mut seen_boxes: HashSet<(usize, usize)> = HashSet::new();

    while idx < seeds.len() {
        let feat_idx = seeds[idx].feat_idx as usize;
        let feat_aa = &lib.protein_aas[feat_idx];
        let feat_aa_len = feat_aa.len();
        let mut q_min = seeds[idx].q_pos as usize;
        let mut q_max = q_min + PROT_K;
        let mut f_min = seeds[idx].f_pos as usize;
        let mut f_max = f_min + PROT_K;
        let mut diag_min = seeds[idx].diag;
        let mut diag_max = seeds[idx].diag;
        let mut seed_count = 1usize;

        let mut j = idx + 1;
        while j < seeds.len() && seeds[j].feat_idx as usize == feat_idx {
            let d = seeds[j].diag;
            let qp = seeds[j].q_pos as usize;
            let fp = seeds[j].f_pos as usize;
            if (d - diag_max).abs() <= 16 && qp <= q_max + 60 {
                q_min = q_min.min(qp);
                q_max = q_max.max(qp + PROT_K);
                f_min = f_min.min(fp);
                f_max = f_max.max(fp + PROT_K);
                diag_min = diag_min.min(d);
                diag_max = diag_max.max(d);
                seed_count += 1;
                j += 1;
            } else {
                break;
            }
        }
        idx = j;

        if seed_count < 2 {
            continue;
        }
        let aa_span = q_max.saturating_sub(q_min);
        if aa_span > 50 && seed_count * 25 < aa_span {
            continue;
        }
        if !seen_boxes.insert((feat_idx, ((q_min + q_max) / 2) / 12)) {
            continue;
        }

        let f_max_clamped = f_max.min(feat_aa_len);
        let q_max_clamped = q_max.min(aas.len());
        let left_ext = f_min.min(q_min + 12).min(45);
        let right_ext = (feat_aa_len.saturating_sub(f_max_clamped))
            .min(aas.len().saturating_sub(q_max_clamped) + 12)
            .min(45);
        let f_sub_start = f_min.saturating_sub(left_ext);
        let f_sub_end = feat_aa_len.min(f_max_clamped + right_ext);
        let q_sub_start = q_min.saturating_sub(left_ext + 8);
        let q_sub_end = aas.len().min(q_max_clamped + right_ext + 8);

        let diag_mid = ((diag_min + diag_max) / 2) + (f_sub_start as i32) - (q_sub_start as i32);
        let half_band = (((diag_max - diag_min) / 2) + 12).clamp(10, 40);

        let aln = match banded_local_align(
            &aas[q_sub_start..q_sub_end],
            &feat_aa[f_sub_start..f_sub_end],
            diag_mid,
            half_band,
            PROT_GAP_PENALTY,
            prot_sub_score,
            ws,
        ) {
            Some(v) => v,
            None => continue,
        };

        let matched_f_aa = aln.f_end - aln.f_start;
        let pct_id = (aln.matches as f64) * 100.0 / (aln.aln_cols as f64);
        let pct_cov = (matched_f_aa as f64) * 100.0 / (feat_aa_len as f64);

        let aa_min_id = min_identity.min(90.0).max(70.0);
        if pct_id < aa_min_id {
            continue;
        }
        let is_fragment = pct_cov < 95.0;
        let passes_cov = pct_cov >= min_coverage;
        let passes_frag = include_fragments && matched_f_aa >= 40 && pct_id >= 85.0;
        if !passes_cov && !passes_frag {
            continue;
        }

        let dna_s = frame_offset + (q_sub_start + aln.q_start) * 3;
        let dna_e = frame_offset + (q_sub_start + aln.q_end) * 3;
        let (raw_start, raw_end) = map_strand_coords(dna_s, dna_e, ext_len, strand);
        if raw_start >= seq_len {
            continue;
        }

        let clamped_end = raw_end.min(raw_start + seq_len);
        let dna_match_len = clamped_end - raw_start;
        let prot_meta = &lib.protein_features[feat_idx];
        let score = compute_hit_score(pct_id, pct_cov, dna_match_len, prot_meta.priority, true);

        out.push(RawHit {
            is_protein: true,
            feat_idx,
            strand,
            raw_start,
            raw_end: clamped_end,
            total_feat_units: feat_aa_len * 3,
            percent_identity: pct_id,
            percent_coverage: pct_cov,
            score,
            fragment: is_fragment,
        });
    }
}

pub(super) fn to_linear_intervals(start: usize, end: usize, seq_len: usize) -> [(usize, usize); 2] {
    if start <= end {
        [(start, end + 1), (0, 0)]
    } else {
        [(start, seq_len), (0, end + 1)]
    }
}

pub(super) fn circular_overlap_bp(s1: usize, e1: usize, s2: usize, e2: usize, seq_len: usize) -> usize {
    let a = to_linear_intervals(s1, e1, seq_len);
    let b = to_linear_intervals(s2, e2, seq_len);
    let mut ov = 0usize;
    for &(as_, ae) in &a {
        if as_ >= ae {
            continue;
        }
        for &(bs, be) in &b {
            if bs >= be {
                continue;
            }
            let lo = max(as_, bs);
            let hi = min(ae, be);
            if hi > lo {
                ov += hi - lo;
            }
        }
    }
    ov
}

pub(super) fn extract_oriented_dna_slice(
    norm: &[u8],
    start: usize,
    end: usize,
    strand: i32,
) -> String {
    let seq_len = norm.len();
    if seq_len == 0 || start >= seq_len || end >= seq_len {
        return String::new();
    }
    let raw = if start <= end {
        String::from_utf8_lossy(&norm[start..=end]).into_owned()
    } else {
        let mut s = String::with_capacity((seq_len - start) + end + 1);
        s.push_str(&String::from_utf8_lossy(&norm[start..]));
        s.push_str(&String::from_utf8_lossy(&norm[..=end]));
        s
    };
    if strand < 0 {
        reverse_complement_str(&raw)
    } else {
        raw
    }
}

pub(super) fn select_hits(
    lib: &FeatureLibrary,
    norm: &[u8],
    mut raw_hits: Vec<RawHit>,
    seq_len: usize,
    resolve_overlaps: bool,
) -> Vec<AutoAnnotateHit> {
    raw_hits.sort_by(|a, b| {
        b.score
            .partial_cmp(&a.score)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| (b.raw_end - b.raw_start).cmp(&(a.raw_end - a.raw_start)))
    });

    let mut deduped: Vec<AutoAnnotateHit> = Vec::new();
    let mut seen_exact: HashSet<(String, usize, usize, i32)> = HashSet::new();

    for r in raw_hits {
        let start = r.raw_start % seq_len;
        let end = (r.raw_end - 1) % seq_len;
        let match_length = (r.raw_end - r.raw_start).min(seq_len);

        let (id, name, feature_type, source, color, blurb, aliases) = if r.is_protein {
            let p = &lib.protein_features[r.feat_idx];
            (
                p.id.clone(),
                p.name.clone(),
                p.feature_type.clone(),
                p.source.clone(),
                p.color.clone(),
                p.blurb.clone(),
                Vec::new(),
            )
        } else {
            let d = &lib.dna_features[r.feat_idx];
            (
                d.id.clone(),
                d.name.clone(),
                d.feature_type.clone(),
                d.source.clone(),
                d.color.clone(),
                d.blurb.clone(),
                d.aliases.clone(),
            )
        };

        if !seen_exact.insert((id.clone(), start, end, r.strand)) {
            continue;
        }

        if resolve_overlaps {
            let mut blocked = false;
            for existing in &deduped {
                let ov = circular_overlap_bp(start, end, existing.start, existing.end, seq_len);
                let shorter = match_length.min(existing.match_length).max(1);
                if (ov as f64) > OVERLAP_WIGGLE * (match_length as f64)
                    || (ov as f64) > 0.65 * (shorter as f64)
                {
                    blocked = true;
                    break;
                }
            }
            if blocked {
                continue;
            }
        } else {
            // Even when keeping overlapping features, collapse identical-locus variants from same name & strand.
            let same_locus_same_name = deduped.iter().any(|existing| {
                existing.strand == r.strand
                    && existing.name.eq_ignore_ascii_case(&name)
                    && circular_overlap_bp(start, end, existing.start, existing.end, seq_len)
                        * 10
                        >= match_length.min(existing.match_length) * 8
            });
            if same_locus_same_name {
                continue;
            }
        }

        let match_kind = if r.is_protein {
            "Protein (6-frame)".to_string()
        } else {
            "DNA".to_string()
        };

        let sequence = extract_oriented_dna_slice(norm, start, end, r.strand);

        deduped.push(AutoAnnotateHit {
            id,
            name,
            feature_type,
            start,
            end,
            strand: r.strand,
            match_length,
            feature_length: r.total_feat_units,
            percent_identity: (r.percent_identity * 10.0).round() / 10.0,
            percent_coverage: (r.percent_coverage * 10.0).round() / 10.0,
            score: (r.score * 10.0).round() / 10.0,
            fragment: r.fragment,
            match_kind,
            source,
            color,
            blurb,
            aliases,
            sequence,
        });
    }

    deduped.sort_by_key(|h| (h.start, std::cmp::Reverse(h.match_length)));
    deduped
}

pub fn get_stats() -> Result<FeatureDbStats, String> {
    let lib = get_library()?;
    Ok(FeatureDbStats {
        dna_count: lib.dna_features.len(),
        protein_count: lib.protein_features.len(),
        snapgene_version: lib.metadata.snapgene_version.clone(),
        fpbase_version: lib.metadata.fpbase_version.clone(),
        sources: lib.metadata.sources.clone(),
    })
}

pub fn annotate_sequence(req: AutoAnnotateRequest) -> Result<AutoAnnotateResponse, String> {
    let started = Instant::now();
    let lib = get_library()?;
    let norm = normalize_dna_input(&req.sequence);
    let seq_len = norm.len();

    if seq_len == 0 {
        return Ok(AutoAnnotateResponse {
            hits: Vec::new(),
            sequence_length: 0,
            circular: req.circular,
            dna_features_searched: lib.dna_features.len(),
            protein_features_searched: lib.protein_features.len(),
            elapsed_ms: 0,
        });
    }

    let min_identity = req.min_identity.unwrap_or(85.0).clamp(60.0, 100.0);
    let min_coverage = req.min_coverage.unwrap_or(50.0).clamp(10.0, 100.0);
    let include_short_motifs = req.include_short_motifs.unwrap_or(false);
    let mut effective_min_len = req.min_length.unwrap_or(15).clamp(6, 500);
    if include_short_motifs && effective_min_len > 6 {
        effective_min_len = 6;
    }
    let include_proteins = req.include_proteins.unwrap_or(true);
    let include_fragments = req.include_fragments.unwrap_or(true);
    let resolve_overlaps = req.resolve_overlaps.unwrap_or(true);

    let wrap_len = if req.circular {
        seq_len.min(MAX_CIRCULAR_EXT)
    } else {
        0
    };

    let mut ext_fwd = Vec::with_capacity(seq_len + wrap_len);
    ext_fwd.extend_from_slice(&norm);
    ext_fwd.extend_from_slice(&norm[..wrap_len]);

    let fwd_str = std::str::from_utf8(&ext_fwd).map_err(|e| format!("Invalid UTF-8 DNA: {}", e))?;
    let ext_rc_str = reverse_complement_str(fwd_str);
    let ext_rc = ext_rc_str.as_bytes();

    let mut ws = DpWorkspace::new();
    let mut raw_hits: Vec<RawHit> = Vec::new();

    scan_dna_strand(
        &lib,
        &ext_fwd,
        seq_len,
        1,
        effective_min_len,
        min_identity,
        min_coverage,
        include_fragments,
        &mut ws,
        &mut raw_hits,
    );
    scan_dna_strand(
        &lib,
        ext_rc,
        seq_len,
        -1,
        effective_min_len,
        min_identity,
        min_coverage,
        include_fragments,
        &mut ws,
        &mut raw_hits,
    );

    if include_proteins && seq_len >= 60 {
        for frame in 0..3 {
            scan_protein_frame(
                &lib,
                ext_fwd.len(),
                seq_len,
                &ext_fwd,
                frame,
                1,
                min_identity,
                min_coverage,
                include_fragments,
                &mut ws,
                &mut raw_hits,
            );
            scan_protein_frame(
                &lib,
                ext_rc.len(),
                seq_len,
                ext_rc,
                frame,
                -1,
                min_identity,
                min_coverage,
                include_fragments,
                &mut ws,
                &mut raw_hits,
            );
        }
    }

    let hits = select_hits(&lib, &norm, raw_hits, seq_len, resolve_overlaps);
    let elapsed_ms = started.elapsed().as_millis() as u64;

    Ok(AutoAnnotateResponse {
        hits,
        sequence_length: seq_len,
        circular: req.circular,
        dna_features_searched: lib.dna_features.len(),
        protein_features_searched: if include_proteins { lib.protein_features.len() } else { 0 },
        elapsed_ms,
    })
}

