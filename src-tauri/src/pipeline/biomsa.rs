use super::*;

pub(super) fn sanitize_raw_sequence_bytes(seq: &str) -> Vec<u8> {
    seq.bytes()
        .filter(|b| !b.is_ascii_whitespace() && *b != b'-' && *b != b'.')
        .map(|b| b.to_ascii_uppercase())
        .collect()
}

pub(super) fn protein_blosum62(a: u8, b: u8) -> i32 {
    const ORDER: &[u8] = b"ARNDCQEGHILKMFPSTWYVBZX*";
    #[rustfmt::skip]
    const MATRIX: [[i32; 24]; 24] = [
        //A   R   N   D   C   Q   E   G   H   I   L   K   M   F   P   S   T   W   Y   V   B   Z   X   *
        [ 4, -1, -2, -2,  0, -1, -1,  0, -2, -1, -1, -1, -1, -2, -1,  1,  0, -3, -2,  0, -2, -1,  0, -4], // A
        [-1,  5,  0, -2, -3,  1,  0, -2,  0, -3, -2,  2, -1, -3, -2, -1, -1, -3, -2, -3, -1,  0, -1, -4], // R
        [-2,  0,  6,  1, -3,  0,  0,  0,  1, -3, -3,  0, -2, -3, -2,  1,  0, -4, -2, -3,  3,  0, -1, -4], // N
        [-2, -2,  1,  6, -3,  0,  2, -1, -1, -3, -4, -1, -3, -3, -1,  0, -1, -4, -3, -3,  4,  1, -1, -4], // D
        [ 0, -3, -3, -3,  9, -3, -4, -3, -3, -1, -1, -3, -1, -2, -3, -1, -1, -2, -2, -1, -3, -3, -2, -4], // C
        [-1,  1,  0,  0, -3,  5,  2, -2,  0, -3, -2,  1,  0, -3, -1,  0, -1, -2, -1, -2,  0,  3, -1, -4], // Q
        [-1,  0,  0,  2, -4,  2,  5, -2,  0, -3, -3,  1, -2, -3, -1,  0, -1, -3, -2, -2,  1,  4, -1, -4], // E
        [ 0, -2,  0, -1, -3, -2, -2,  6, -2, -4, -4, -2, -3, -3, -2,  0, -2, -2, -3, -3, -1, -2, -1, -4], // G
        [-2,  0,  1, -1, -3,  0,  0, -2,  8, -3, -3, -1, -2, -1, -2, -1, -2, -2,  2, -3,  0,  0, -1, -4], // H
        [-1, -3, -3, -3, -1, -3, -3, -4, -3,  4,  2, -3,  1,  0, -3, -2, -1, -3, -1,  3, -3, -3, -1, -4], // I
        [-1, -2, -3, -4, -1, -2, -3, -4, -3,  2,  4, -2,  2,  0, -3, -2, -1, -2, -1,  1, -4, -3, -1, -4], // L
        [-1,  2,  0, -1, -3,  1,  1, -2, -1, -3, -2,  5, -1, -3, -1,  0, -1, -3, -2, -2,  0,  1, -1, -4], // K
        [-1, -1, -2, -3, -1,  0, -2, -3, -2,  1,  2, -1,  5,  0, -2, -1, -1, -1, -1,  1, -3, -1, -1, -4], // M
        [-2, -3, -3, -3, -2, -3, -3, -3, -1,  0,  0, -3,  0,  6, -4, -2, -2,  1,  3, -1, -3, -3, -1, -4], // F
        [-1, -2, -2, -1, -3, -1, -1, -2, -2, -3, -3, -1, -2, -4,  7, -1, -1, -4, -3, -2, -2, -1, -2, -4], // P
        [ 1, -1,  1,  0, -1,  0,  0,  0, -1, -2, -2,  0, -1, -2, -1,  4,  1, -3, -2, -2,  0,  0,  0, -4], // S
        [ 0, -1,  0, -1, -1, -1, -1, -2, -2, -1, -1, -1, -1, -2, -1,  1,  5, -2, -2,  0, -1, -1,  0, -4], // T
        [-3, -3, -4, -4, -2, -2, -3, -2, -2, -3, -2, -3, -1,  1, -4, -3, -2, 11,  2, -3, -4, -3, -2, -4], // W
        [-2, -2, -2, -3, -2, -1, -2, -3,  2, -1, -1, -2, -1,  3, -3, -2, -2,  2,  7, -1, -3, -2, -1, -4], // Y
        [ 0, -3, -3, -3, -1, -2, -2, -3, -3,  3,  1, -2,  1, -1, -2, -2,  0, -3, -1,  4, -3, -2, -1, -4], // V
        [-2, -1,  3,  4, -3,  0,  1, -1,  0, -3, -4,  0, -3, -3, -2,  0, -1, -4, -3, -3,  4,  1, -1, -4], // B
        [-1,  0,  0,  1, -3,  3,  4, -2,  0, -3, -3,  1, -1, -3, -1,  0, -1, -3, -2, -2,  1,  4, -1, -4], // Z
        [ 0, -1, -1, -1, -2, -1, -1, -1, -1, -1, -1, -1, -1, -1, -2,  0,  0, -2, -1, -1, -1, -1, -1, -4], // X
        [-4, -4, -4, -4, -4, -4, -4, -4, -4, -4, -4, -4, -4, -4, -4, -4, -4, -4, -4, -4, -4, -4, -4,  1], // *
    ];
    let idx = |ch: u8| -> usize {
        ORDER.iter().position(|&c| c == ch.to_ascii_uppercase()).unwrap_or(22)
    };
    MATRIX[idx(a)][idx(b)]
}

pub(super) fn residue_subst_score(a: u8, b: u8, is_protein: bool, match_score: i32, mismatch_penalty: i32) -> i32 {
    if is_protein {
        return protein_blosum62(a, b);
    }
    let ua = match a.to_ascii_uppercase() {
        b'U' => b'T',
        other => other,
    };
    let ub = match b.to_ascii_uppercase() {
        b'U' => b'T',
        other => other,
    };
    if ua == b'N' || ub == b'N' {
        return if ua == ub { 0 } else { 0 };
    }
    if ua == ub {
        match_score
    } else {
        mismatch_penalty
    }
}

pub(super) fn align_pair_semiglobal(
    x: &[u8],
    y: &[u8],
    is_protein: bool,
    params: &AlignmentParameters,
) -> (String, String, i32) {
    let n = x.len();
    let m = y.len();
    if n == 0 {
        return ("-".repeat(m), String::from_utf8_lossy(y).to_string(), 0);
    }
    if m == 0 {
        return (String::from_utf8_lossy(x).to_string(), "-".repeat(n), 0);
    }
    if n.saturating_mul(m) > 16_000_000 {
        return align_pair_with_options(x, y, is_protein, false, params);
    }

    let raw_go = params.gap_open.unwrap_or(if is_protein { -10 } else { -5 });
    let raw_ge = params.gap_extend.unwrap_or(-1);
    let gap_open = if raw_go > 0 { -raw_go } else { raw_go };
    let gap_extend = if raw_ge > 0 { -raw_ge } else { raw_ge };
    let match_score = params.match_score.unwrap_or(2);
    let mismatch_penalty = params.mismatch_penalty.unwrap_or(-1);

    let cols = m + 1;
    let total = (n + 1) * cols;
    const NEG_INF: i32 = i32::MIN / 4;
    let mut m_dp = vec![NEG_INF; total];
    let mut ix_dp = vec![NEG_INF; total];
    let mut iy_dp = vec![NEG_INF; total];

    m_dp[0] = 0;
    for j in 1..=m {
        iy_dp[j] = 0; // Free leading gap in X
    }
    for i in 1..=n {
        ix_dp[i * cols] = 0; // Free leading gap in Y
    }

    for i in 1..=n {
        let row = i * cols;
        let prev_row = (i - 1) * cols;
        let xi = x[i - 1];
        for j in 1..=m {
            let sub = residue_subst_score(xi, y[j - 1], is_protein, match_score, mismatch_penalty);
            let diag = m_dp[prev_row + j - 1]
                .max(ix_dp[prev_row + j - 1])
                .max(iy_dp[prev_row + j - 1]);
            m_dp[row + j] = diag.saturating_add(sub);

            let from_up = m_dp[prev_row + j]
                .max(iy_dp[prev_row + j])
                .saturating_add(gap_open)
                .saturating_add(gap_extend);
            ix_dp[row + j] = from_up.max(ix_dp[prev_row + j].saturating_add(gap_extend));

            let from_left = m_dp[row + j - 1]
                .max(ix_dp[row + j - 1])
                .saturating_add(gap_open)
                .saturating_add(gap_extend);
            iy_dp[row + j] = from_left.max(iy_dp[row + j - 1].saturating_add(gap_extend));
        }
    }

    // Find best end state along last row (trailing gaps in X) or last col (trailing gaps in Y)
    let mut best_score = i32::MIN;
    let mut end_i = n;
    let mut end_j = m;
    let mut state = 0u8; // 0=M, 1=Ix, 2=Iy

    for j in 0..=m {
        let idx = n * cols + j;
        for (st, val) in [(0u8, m_dp[idx]), (1u8, ix_dp[idx]), (2u8, iy_dp[idx])] {
            if val > best_score {
                best_score = val;
                end_i = n;
                end_j = j;
                state = st;
            }
        }
    }
    for i in 0..=n {
        let idx = i * cols + m;
        for (st, val) in [(0u8, m_dp[idx]), (1u8, ix_dp[idx]), (2u8, iy_dp[idx])] {
            if val > best_score {
                best_score = val;
                end_i = i;
                end_j = m;
                state = st;
            }
        }
    }

    let mut aln_x: Vec<u8> = Vec::with_capacity(n + m);
    let mut aln_y: Vec<u8> = Vec::with_capacity(n + m);

    // Trailing unaligned suffix (free end gaps)
    if end_j < m {
        for k in (end_j..m).rev() {
            aln_x.push(b'-');
            aln_y.push(y[k]);
        }
    }
    if end_i < n {
        for k in (end_i..n).rev() {
            aln_x.push(x[k]);
            aln_y.push(b'-');
        }
    }

    let mut i = end_i;
    let mut j = end_j;
    while i > 0 && j > 0 {
        let row = i * cols;
        let prev_row = (i - 1) * cols;
        if state == 0 {
            let sub = residue_subst_score(
                x[i - 1],
                y[j - 1],
                is_protein,
                match_score,
                mismatch_penalty,
            );
            let target = m_dp[row + j].saturating_sub(sub);
            aln_x.push(x[i - 1]);
            aln_y.push(y[j - 1]);
            if m_dp[prev_row + j - 1] == target {
                state = 0;
            } else if ix_dp[prev_row + j - 1] == target {
                state = 1;
            } else {
                state = 2;
            }
            i -= 1;
            j -= 1;
        } else if state == 1 {
            let cur = ix_dp[row + j];
            aln_x.push(x[i - 1]);
            aln_y.push(b'-');
            if cur == ix_dp[prev_row + j].saturating_add(gap_extend) {
                state = 1;
            } else if cur == m_dp[prev_row + j].saturating_add(gap_open).saturating_add(gap_extend) {
                state = 0;
            } else {
                state = 2;
            }
            i -= 1;
        } else {
            let cur = iy_dp[row + j];
            aln_x.push(b'-');
            aln_y.push(y[j - 1]);
            if cur == iy_dp[row + j - 1].saturating_add(gap_extend) {
                state = 2;
            } else if cur == m_dp[row + j - 1].saturating_add(gap_open).saturating_add(gap_extend) {
                state = 0;
            } else {
                state = 1;
            }
            j -= 1;
        }
    }

    while i > 0 {
        aln_x.push(x[i - 1]);
        aln_y.push(b'-');
        i -= 1;
    }
    while j > 0 {
        aln_x.push(b'-');
        aln_y.push(y[j - 1]);
        j -= 1;
    }

    aln_x.reverse();
    aln_y.reverse();

    (
        String::from_utf8_lossy(&aln_x).to_string(),
        String::from_utf8_lossy(&aln_y).to_string(),
        best_score,
    )
}

#[derive(Clone)]
pub(super) struct ProfileColumn {
    pub(super) counts: [u16; 27], // 0..25 = A..Z, 26 = gap
    pub(super) total_rows: u16,
}

impl ProfileColumn {
    fn from_profile_col(rows: &[Vec<u8>], col: usize) -> Self {
        let mut counts = [0u16; 27];
        for row in rows {
            let b = *row.get(col).unwrap_or(&b'-');
            if b == b'-' || b == b'.' {
                counts[26] = counts[26].saturating_add(1);
            } else {
                let u = b.to_ascii_uppercase();
                let idx = if (b'A'..=b'Z').contains(&u) {
                    (u - b'A') as usize
                } else {
                    23 // 'X'
                };
                counts[idx] = counts[idx].saturating_add(1);
            }
        }
        Self {
            counts,
            total_rows: rows.len().max(1) as u16,
        }
    }

    fn non_gap_fraction(&self) -> f64 {
        let gaps = self.counts[26] as f64;
        let tot = self.total_rows as f64;
        ((tot - gaps) / tot).clamp(0.0, 1.0)
    }
}

pub(super) fn score_profile_columns(
    c1: &ProfileColumn,
    c2: &ProfileColumn,
    is_protein: bool,
    match_score: i32,
    mismatch_penalty: i32,
) -> i32 {
    let n1 = (c1.total_rows - c1.counts[26]) as f64;
    let n2 = (c2.total_rows - c2.counts[26]) as f64;
    if n1 <= 0.0 || n2 <= 0.0 {
        return -50;
    }
    let mut sum = 0.0f64;
    for i in 0..26 {
        if c1.counts[i] == 0 {
            continue;
        }
        let f1 = (c1.counts[i] as f64) / (c1.total_rows as f64);
        let b1 = b'A' + (i as u8);
        for j in 0..26 {
            if c2.counts[j] == 0 {
                continue;
            }
            let f2 = (c2.counts[j] as f64) / (c2.total_rows as f64);
            let sub = residue_subst_score(b1, b'A' + (j as u8), is_protein, match_score, mismatch_penalty);
            sum += f1 * f2 * (sub as f64);
        }
    }
    (sum * 100.0).round() as i32
}

#[derive(Clone, Copy)]
pub(super) enum MergeOp {
    Both(usize, usize),
    GapLeft(usize),
    GapRight(usize),
}

pub(super) fn align_two_profiles(
    p1: &[Vec<u8>],
    p2: &[Vec<u8>],
    is_protein: bool,
    params: &AlignmentParameters,
) -> Vec<Vec<u8>> {
    let l1 = p1.first().map(|r| r.len()).unwrap_or(0);
    let l2 = p2.first().map(|r| r.len()).unwrap_or(0);
    if l1 == 0 {
        let mut out: Vec<Vec<u8>> = p1.iter().map(|_| vec![b'-'; l2]).collect();
        out.extend(p2.iter().cloned());
        return out;
    }
    if l2 == 0 {
        let mut out = p1.to_vec();
        out.extend(p2.iter().map(|_| vec![b'-'; l1]));
        return out;
    }

    // Safety guard for huge chromosome-scale alignments
    if l1.saturating_mul(l2) > 9_000_000 {
        let max_len = l1.max(l2);
        let mut out = Vec::with_capacity(p1.len() + p2.len());
        for r in p1 {
            let mut row = r.clone();
            row.resize(max_len, b'-');
            out.push(row);
        }
        for r in p2 {
            let mut row = r.clone();
            row.resize(max_len, b'-');
            out.push(row);
        }
        return out;
    }

    let cols1: Vec<ProfileColumn> = (0..l1).map(|c| ProfileColumn::from_profile_col(p1, c)).collect();
    let cols2: Vec<ProfileColumn> = (0..l2).map(|c| ProfileColumn::from_profile_col(p2, c)).collect();

    let raw_go = params.gap_open.unwrap_or(if is_protein { -10 } else { -5 });
    let raw_ge = params.gap_extend.unwrap_or(-1);
    let gap_open_raw = if raw_go > 0 { -raw_go } else { raw_go };
    let gap_extend_raw = if raw_ge > 0 { -raw_ge } else { raw_ge };
    let match_score = params.match_score.unwrap_or(2);
    let mismatch_penalty = params.mismatch_penalty.unwrap_or(-1);

    let go_base = gap_open_raw * 100;
    let ge_base = gap_extend_raw * 100;

    let stride = l2 + 1;
    let total = (l1 + 1) * stride;
    const NEG_INF: i32 = i32::MIN / 4;
    let mut m_dp = vec![NEG_INF; total];
    let mut ix_dp = vec![NEG_INF; total];
    let mut iy_dp = vec![NEG_INF; total];

    m_dp[0] = 0;
    for j in 1..=l2 {
        let w = (cols2[j - 1].non_gap_fraction() * 100.0).round() as i32;
        let ge_j = (gap_extend_raw * w).min(-10);
        iy_dp[j] = if j == 1 {
            (gap_open_raw * w) + ge_j
        } else {
            iy_dp[j - 1] + ge_j
        };
    }
    for i in 1..=l1 {
        let w = (cols1[i - 1].non_gap_fraction() * 100.0).round() as i32;
        let ge_i = (gap_extend_raw * w).min(-10);
        ix_dp[i * stride] = if i == 1 {
            (gap_open_raw * w) + ge_i
        } else {
            ix_dp[(i - 1) * stride] + ge_i
        };
    }

    for i in 1..=l1 {
        let row = i * stride;
        let prev = (i - 1) * stride;
        let go_i = ((go_base as f64) * cols1[i - 1].non_gap_fraction()).round() as i32;
        let ge_i = ((ge_base as f64) * cols1[i - 1].non_gap_fraction()).round() as i32;
        for j in 1..=l2 {
            let sub = score_profile_columns(&cols1[i - 1], &cols2[j - 1], is_protein, match_score, mismatch_penalty);
            let diag = m_dp[prev + j - 1].max(ix_dp[prev + j - 1]).max(iy_dp[prev + j - 1]);
            m_dp[row + j] = diag.saturating_add(sub);

            let open_i = m_dp[prev + j].max(iy_dp[prev + j]).saturating_add(go_i).saturating_add(ge_i);
            ix_dp[row + j] = open_i.max(ix_dp[prev + j].saturating_add(ge_i));

            let go_j = ((go_base as f64) * cols2[j - 1].non_gap_fraction()).round() as i32;
            let ge_j = ((ge_base as f64) * cols2[j - 1].non_gap_fraction()).round() as i32;
            let open_j = m_dp[row + j - 1].max(ix_dp[row + j - 1]).saturating_add(go_j).saturating_add(ge_j);
            iy_dp[row + j] = open_j.max(iy_dp[row + j - 1].saturating_add(ge_j));
        }
    }

    let last = l1 * stride + l2;
    let mut state = if m_dp[last] >= ix_dp[last] && m_dp[last] >= iy_dp[last] {
        0u8
    } else if ix_dp[last] >= iy_dp[last] {
        1u8
    } else {
        2u8
    };

    let mut ops: Vec<MergeOp> = Vec::with_capacity(l1 + l2);
    let mut i = l1;
    let mut j = l2;
    while i > 0 || j > 0 {
        if i > 0 && j > 0 && state == 0 {
            let row = i * stride;
            let prev = (i - 1) * stride;
            let sub = score_profile_columns(&cols1[i - 1], &cols2[j - 1], is_protein, match_score, mismatch_penalty);
            let target = m_dp[row + j].saturating_sub(sub);
            ops.push(MergeOp::Both(i - 1, j - 1));
            state = if m_dp[prev + j - 1] == target {
                0
            } else if ix_dp[prev + j - 1] == target {
                1
            } else {
                2
            };
            i -= 1;
            j -= 1;
        } else if i > 0 && (j == 0 || state == 1) {
            let row = i * stride;
            let prev = (i - 1) * stride;
            let go_i = ((go_base as f64) * cols1[i - 1].non_gap_fraction()).round() as i32;
            let ge_i = ((ge_base as f64) * cols1[i - 1].non_gap_fraction()).round() as i32;
            let cur = ix_dp[row + j];
            ops.push(MergeOp::GapRight(i - 1));
            state = if cur == ix_dp[prev + j].saturating_add(ge_i) {
                1
            } else if cur == m_dp[prev + j].saturating_add(go_i).saturating_add(ge_i) {
                0
            } else {
                2
            };
            i -= 1;
        } else {
            let row = i * stride;
            let go_j = ((go_base as f64) * cols2[j - 1].non_gap_fraction()).round() as i32;
            let ge_j = ((ge_base as f64) * cols2[j - 1].non_gap_fraction()).round() as i32;
            let cur = iy_dp[row + j];
            ops.push(MergeOp::GapLeft(j - 1));
            state = if cur == iy_dp[row + j - 1].saturating_add(ge_j) {
                2
            } else if cur == m_dp[row + j - 1].saturating_add(go_j).saturating_add(ge_j) {
                0
            } else {
                1
            };
            j -= 1;
        }
    }

    ops.reverse();
    let aligned_len = ops.len();
    let mut out = Vec::with_capacity(p1.len() + p2.len());

    for row in p1 {
        let mut built = Vec::with_capacity(aligned_len);
        for op in &ops {
            match *op {
                MergeOp::Both(c1, _) | MergeOp::GapRight(c1) => built.push(*row.get(c1).unwrap_or(&b'-')),
                MergeOp::GapLeft(_) => built.push(b'-'),
            }
        }
        out.push(built);
    }
    for row in p2 {
        let mut built = Vec::with_capacity(aligned_len);
        for op in &ops {
            match *op {
                MergeOp::Both(_, c2) | MergeOp::GapLeft(c2) => built.push(*row.get(c2).unwrap_or(&b'-')),
                MergeOp::GapRight(_) => built.push(b'-'),
            }
        }
        out.push(built);
    }
    out
}

pub(super) fn kmer_distance(a: &[u8], b: &[u8], k: usize) -> f64 {
    if a.len() < k || b.len() < k {
        let common = a.iter().zip(b.iter()).filter(|(x, y)| x == y).count() as f64;
        let max_l = a.len().max(b.len()).max(1) as f64;
        return 1.0 - (common / max_l);
    }
    let ka: std::collections::HashSet<&[u8]> = a.windows(k).collect();
    let kb: std::collections::HashSet<&[u8]> = b.windows(k).collect();
    let inter = ka.intersection(&kb).count() as f64;
    let uni = ka.union(&kb).count().max(1) as f64;
    1.0 - (inter / uni)
}

/// Progressive UPGMA guide-tree Needleman-Wunsch profile alignment ("BioMSA")
pub fn run_biomsa_progressive(input: &AlignmentInput) -> AlignmentResponse {
    let seqs = &input.sequences_to_align;
    let params = input.parameters.clone().unwrap_or_default();
    if seqs.is_empty() {
        return AlignmentResponse {
            aligned_sequences: Some(Vec::new()),
            pairwise_alignments: None,
            summary: None,
        };
    }

    let cleaned: Vec<Vec<u8>> = seqs
        .iter()
        .map(|s| sanitize_raw_sequence_bytes(&s.sequence))
        .collect();

    let combined: String = cleaned
        .iter()
        .flat_map(|v| v.iter().map(|&b| b as char))
        .take(4096)
        .collect();
    let is_protein = detect_sequence_type(&combined) == "PROTEIN";

    let is_pairwise = input.is_pairwise_alignment.unwrap_or(false);
    if is_pairwise || seqs.len() == 2 {
        let mode = input.alignment_mode.as_deref().unwrap_or("pairwise_global");
        if is_pairwise && seqs.len() >= 2 {
            let mut pairs = Vec::new();
            let template_bytes = &cleaned[0];
            for other in seqs.iter().enumerate().skip(1) {
                let query_bytes = &cleaned[other.0];
                let (ax, ay, sc) = if mode == "pairwise_semiglobal" {
                    align_pair_semiglobal(template_bytes, query_bytes, is_protein, &params)
                } else {
                    let is_local = mode == "pairwise_local";
                    align_pair_with_options(template_bytes, query_bytes, is_protein, is_local, &params)
                };
                pairs.push(vec![
                    AlignedTrack {
                        name: seqs[0].name.clone(),
                        sequence: ax,
                        score: Some(sc),
                    },
                    AlignedTrack {
                        name: other.1.name.clone(),
                        sequence: ay,
                        score: Some(sc),
                    },
                ]);
            }
            return AlignmentResponse {
                aligned_sequences: None,
                pairwise_alignments: Some(pairs),
                summary: None,
            };
        }
    }

    if seqs.len() == 1 {
        let tracks = vec![AlignedTrack {
            name: seqs[0].name.clone(),
            sequence: String::from_utf8_lossy(&cleaned[0]).to_string(),
            score: Some(0),
        }];
        let summary = compute_alignment_statistics(&tracks);
        return AlignmentResponse {
            aligned_sequences: Some(tracks),
            pairwise_alignments: None,
            summary,
        };
    }

    let n = cleaned.len();
    let k_size = if is_protein { 2 } else { 4 };
    let mut dist = vec![vec![0.0f64; n]; n];
    for i in 0..n {
        for j in (i + 1)..n {
            let d = if cleaned[i].len().max(cleaned[j].len()) <= 64 {
                let (ax, ay, _) = align_pair_with_options(&cleaned[i], &cleaned[j], is_protein, false, &params);
                let len = ax.len().max(1) as f64;
                let matches = ax.bytes().zip(ay.bytes()).filter(|(a, b)| a == b && *a != b'-').count() as f64;
                1.0 - (matches / len)
            } else {
                kmer_distance(&cleaned[i], &cleaned[j], k_size)
            };
            dist[i][j] = d;
            dist[j][i] = d;
        }
    }

    struct Cluster {
        indices: Vec<usize>,
        profile: Vec<Vec<u8>>,
        weight: usize,
    }

    let mut active: Vec<Option<Cluster>> = (0..n)
        .map(|i| {
            Some(Cluster {
                indices: vec![i],
                profile: vec![cleaned[i].clone()],
                weight: 1,
            })
        })
        .collect();

    let mut active_count = n;
    while active_count > 1 {
        let mut best_i = 0;
        let mut best_j = 1;
        let mut best_d = f64::MAX;

        for i in 0..active.len() {
            if active[i].is_none() {
                continue;
            }
            for j in (i + 1)..active.len() {
                if active[j].is_none() {
                    continue;
                }
                if dist[i][j] < best_d {
                    best_d = dist[i][j];
                    best_i = i;
                    best_j = j;
                }
            }
        }

        let c_i = active[best_i].take().unwrap();
        let c_j = active[best_j].take().unwrap();
        let w_i = c_i.weight as f64;
        let w_j = c_j.weight as f64;

        let merged_profile = align_two_profiles(&c_i.profile, &c_j.profile, is_protein, &params);
        let mut merged_indices = c_i.indices;
        merged_indices.extend(c_j.indices);
        let merged_weight = c_i.weight + c_j.weight;

        active[best_i] = Some(Cluster {
            indices: merged_indices,
            profile: merged_profile,
            weight: merged_weight,
        });
        active_count -= 1;

        for k in 0..active.len() {
            if k == best_i || active[k].is_none() {
                continue;
            }
            let d_new = (dist[best_i][k] * w_i + dist[best_j][k] * w_j) / (w_i + w_j);
            dist[best_i][k] = d_new;
            dist[k][best_i] = d_new;
        }
    }

    let root = active.into_iter().flatten().next().unwrap();
    let mut ordered_seqs = vec![String::new(); n];
    for (pos, orig_idx) in root.indices.into_iter().enumerate() {
        ordered_seqs[orig_idx] = String::from_utf8_lossy(&root.profile[pos]).to_string();
    }

    let tracks: Vec<AlignedTrack> = seqs
        .iter()
        .enumerate()
        .map(|(idx, s)| AlignedTrack {
            name: s.name.clone(),
            sequence: ordered_seqs[idx].clone(),
            score: Some(0),
        })
        .collect();

    let summary = compute_alignment_statistics(&tracks);
    AlignmentResponse {
        aligned_sequences: Some(tracks),
        pairwise_alignments: None,
        summary,
    }
}

pub(super) fn parse_indexed_fasta_output(
    fasta_text: &str,
    seqs: &[InputSequence],
    is_pairwise: bool,
) -> AlignmentResponse {
    let mut aligned_map: std::collections::HashMap<usize, AlignedTrack> =
        std::collections::HashMap::new();
    let mut current_idx: Option<usize> = None;
    let mut current_name = String::new();
    let mut current_seq = String::new();

    for raw_line in fasta_text.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        if let Some(header) = line.strip_prefix('>') {
            if let Some(idx) = current_idx {
                aligned_map.insert(
                    idx,
                    AlignedTrack {
                        name: current_name.clone(),
                        sequence: current_seq.clone(),
                        score: Some(0),
                    },
                );
            }
            let h = header.trim();
            if let Some((idx_str, rest)) = h.split_once('_') {
                current_idx = idx_str.parse::<usize>().ok();
                current_name = current_idx
                    .and_then(|i| seqs.get(i).map(|s| s.name.clone()))
                    .unwrap_or_else(|| rest.to_string());
            } else {
                current_idx = None;
                current_name = h.to_string();
            }
            current_seq.clear();
        } else {
            current_seq.push_str(line);
        }
    }
    if let Some(idx) = current_idx {
        aligned_map.insert(
            idx,
            AlignedTrack {
                name: current_name,
                sequence: current_seq,
                score: Some(0),
            },
        );
    }

    let aligned_tracks: Vec<AlignedTrack> = seqs
        .iter()
        .enumerate()
        .map(|(i, s)| {
            aligned_map.remove(&i).unwrap_or_else(|| AlignedTrack {
                name: s.name.clone(),
                sequence: s.sequence.clone(),
                score: Some(0),
            })
        })
        .collect();

    if is_pairwise {
        let mut pairwise_results = Vec::new();
        if let Some(tmpl) = aligned_tracks.first() {
            for other in aligned_tracks.iter().skip(1) {
                pairwise_results.push(vec![tmpl.clone(), other.clone()]);
            }
        }
        return AlignmentResponse {
            aligned_sequences: None,
            pairwise_alignments: Some(pairwise_results),
            summary: None,
        };
    }

    let summary = compute_alignment_statistics(&aligned_tracks);
    AlignmentResponse {
        aligned_sequences: Some(aligned_tracks),
        pairwise_alignments: None,
        summary,
    }
}

pub(super) fn make_temp_align_dir(prefix: &str) -> Result<PathBuf, String> {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!("{}_{}_{}", prefix, std::process::id(), nanos));
    std::fs::create_dir_all(&dir).map_err(|e| format!("Failed to create temp dir: {}", e))?;
    Ok(dir)
}

pub(super) fn write_indexed_fasta(path: &std::path::Path, seqs: &[InputSequence]) -> Result<(), String> {
    let mut fasta = String::new();
    for (i, s) in seqs.iter().enumerate() {
        let clean_name: String = s
            .name
            .chars()
            .map(|c| if c.is_alphanumeric() || c == '_' || c == '-' { c } else { '_' })
            .collect();
        let clean_seq: String = s
            .sequence
            .chars()
            .filter(|c| !c.is_whitespace() && *c != '-')
            .collect();
        fasta.push_str(&format!(">{}_{}\n{}\n", i, clean_name, clean_seq));
    }
    std::fs::write(path, fasta).map_err(|e| format!("Failed to write alignment input FASTA: {}", e))
}

pub(super) fn spawn_quiet_command(bin: &std::path::Path) -> std::process::Command {
    let mut cmd = std::process::Command::new(bin);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    cmd
}

