use super::*;

pub(super) fn align_pair(x: &[u8], y: &[u8], is_protein: bool) -> (String, String, i32) {
    align_pair_with_options(x, y, is_protein, false, &AlignmentParameters::default())
}

pub(super) fn align_pair_with_options(
    x: &[u8],
    y: &[u8],
    is_protein: bool,
    is_local: bool,
    params: &AlignmentParameters,
) -> (String, String, i32) {
    let gap_open = params
        .gap_open
        .unwrap_or(if is_protein { -10 } else { -5 })
        .min(0);
    let gap_extend = params.gap_extend.unwrap_or(-1).min(0);

    let alignment = if is_protein {
        let mut aligner = Aligner::with_capacity(x.len(), y.len(), gap_open, gap_extend, blosum62);
        if is_local {
            aligner.local(x, y)
        } else {
            aligner.global(x, y)
        }
    } else {
        let match_sc = params.match_score.unwrap_or(2);
        let mismatch_sc = params.mismatch_penalty.unwrap_or(-3);
        let score = |a: u8, b: u8| if a.to_ascii_uppercase() == b.to_ascii_uppercase() { match_sc } else { mismatch_sc };
        let mut aligner = Aligner::with_capacity(x.len(), y.len(), gap_open, gap_extend, &score);
        if is_local {
            aligner.local(x, y)
        } else {
            aligner.global(x, y)
        }
    };
    let (alg_x, alg_y) = generate_alignment_strings(x, y, &alignment.operations);
    (alg_x, alg_y, alignment.score)
}

pub(super) fn generate_alignment_strings(x: &[u8], y: &[u8], operations: &[bio::alignment::AlignmentOperation]) -> (String, String) {
    let mut alg_x = String::new();
    let mut alg_y = String::new();
    let mut x_i = 0;
    let mut y_i = 0;

    for op in operations {
        match op {
            bio::alignment::AlignmentOperation::Match | bio::alignment::AlignmentOperation::Subst => {
                alg_x.push(x[x_i] as char);
                alg_y.push(y[y_i] as char);
                x_i += 1;
                y_i += 1;
            },
            bio::alignment::AlignmentOperation::Ins => {
                // Insertion in x relative to y (gap in y)
                alg_x.push(x[x_i] as char);
                alg_y.push('-');
                x_i += 1;
            },
            bio::alignment::AlignmentOperation::Del => {
                // Deletion in x relative to y (gap in x)
                alg_x.push('-');
                alg_y.push(y[y_i] as char);
                y_i += 1;
            },
            bio::alignment::AlignmentOperation::Xclip(len) => {
                for _ in 0..*len {
                    alg_x.push(x[x_i] as char);
                    alg_y.push('-');
                    x_i += 1;
                }
            },
            bio::alignment::AlignmentOperation::Yclip(len) => {
                for _ in 0..*len {
                    alg_x.push('-');
                    alg_y.push(y[y_i] as char);
                    y_i += 1;
                }
            }
        }
    }
    (alg_x, alg_y)
}

pub(super) fn generate_match_string(alg_x: &str, alg_y: &str) -> String {
    alg_x.chars().zip(alg_y.chars()).map(|(a, b)| {
        if a == b && a != '-' { '|' } else { ' ' }
    }).collect()
}

/// Internal Star Multiple Sequence Alignment algorithm (fallback)
pub fn run_star_msa(input: &AlignmentInput) -> AlignmentResponse {
    let seqs = &input.sequences_to_align;
    if seqs.is_empty() {
        return AlignmentResponse {
            aligned_sequences: Some(vec![]),
            pairwise_alignments: None,
            summary: None,
        };
    }

    if seqs.len() == 1 {
        let single = AlignedTrack {
            name: format!("0_{}", seqs[0].name),
            sequence: seqs[0].sequence.clone(),
            score: Some(0),
        };
        return AlignmentResponse {
            aligned_sequences: Some(vec![single]),
            pairwise_alignments: None,
            summary: None,
        };
    }

    let is_pairwise = input.is_pairwise_alignment.unwrap_or(false);
    let is_local = input.alignment_mode.as_deref() == Some("pairwise_local");
    let params = input.parameters.clone().unwrap_or_default();
    let is_protein = detect_sequence_type(&seqs[0].sequence) == "PROTEIN";

    let template = &seqs[0];
    let template_bytes = template.sequence.as_bytes();

    let mut pairwise_results: Vec<Vec<AlignedTrack>> = Vec::new();
    let mut pairwise_algs: Vec<(String, String, i32)> = Vec::new();

    for (i, seq) in seqs.iter().enumerate().skip(1) {
        let (alg_temp, alg_seq, score) =
            align_pair_with_options(template_bytes, seq.sequence.as_bytes(), is_protein, is_local, &params);
        pairwise_algs.push((alg_temp.clone(), alg_seq.clone(), score));

        pairwise_results.push(vec![
            AlignedTrack {
                name: format!("0_{}", template.name),
                sequence: alg_temp,
                score: Some(score),
            },
            AlignedTrack {
                name: format!("{}_{}", i, seq.name),
                sequence: alg_seq,
                score: Some(score),
            },
        ]);
    }

    if is_pairwise {
        return AlignmentResponse {
            aligned_sequences: None,
            pairwise_alignments: Some(pairwise_results),
            summary: None,
        };
    }

    let temp_len = template_bytes.len();
    let mut insertions_per_seq: Vec<Vec<Vec<char>>> = vec![vec![Vec::new(); temp_len + 1]; seqs.len() - 1];
    let mut matched_char_per_seq: Vec<Vec<char>> = vec![vec!['-'; temp_len]; seqs.len() - 1];

    for (seq_idx, (alg_temp, alg_seq, _)) in pairwise_algs.iter().enumerate() {
        let mut cur_temp_p = 0;
        let t_chars: Vec<char> = alg_temp.chars().collect();
        let s_chars: Vec<char> = alg_seq.chars().collect();

        for (&tc, &sc) in t_chars.iter().zip(s_chars.iter()) {
            if tc == '-' {
                if cur_temp_p <= temp_len {
                    insertions_per_seq[seq_idx][cur_temp_p].push(sc);
                }
            } else {
                if cur_temp_p < temp_len {
                    matched_char_per_seq[seq_idx][cur_temp_p] = sc;
                }
                cur_temp_p += 1;
            }
        }
    }

    let mut max_insertions: Vec<usize> = vec![0; temp_len + 1];
    for p in 0..=temp_len {
        for seq_idx in 0..(seqs.len() - 1) {
            max_insertions[p] = max_insertions[p].max(insertions_per_seq[seq_idx][p].len());
        }
    }

    let mut msa_sequences: Vec<String> = vec![String::new(); seqs.len()];

    for p in 0..=temp_len {
        let max_ins = max_insertions[p];

        if max_ins > 0 {
            msa_sequences[0].extend(std::iter::repeat('-').take(max_ins));

            for seq_idx in 0..(seqs.len() - 1) {
                let actual_ins = &insertions_per_seq[seq_idx][p];
                for &c in actual_ins {
                    msa_sequences[seq_idx + 1].push(c);
                }
                let padding = max_ins - actual_ins.len();
                msa_sequences[seq_idx + 1].extend(std::iter::repeat('-').take(padding));
            }
        }

        if p < temp_len {
            msa_sequences[0].push(template_bytes[p] as char);
            for seq_idx in 0..(seqs.len() - 1) {
                msa_sequences[seq_idx + 1].push(matched_char_per_seq[seq_idx][p]);
            }
        }
    }

    let aligned_tracks: Vec<AlignedTrack> = seqs
        .iter()
        .enumerate()
        .map(|(i, seq)| AlignedTrack {
            name: format!("{}_{}", i, seq.name),
            sequence: msa_sequences[i].clone(),
            score: Some(0),
        })
        .collect();

    let summary = compute_alignment_statistics(&aligned_tracks);

    AlignmentResponse {
        aligned_sequences: Some(aligned_tracks),
        pairwise_alignments: None,
        summary,
    }
}

/// Primary entrypoint: uses pairwise aligner directly for pairwise_local or custom parameters,
/// otherwise runs MUSCLE MSA with automatic fallback to Star MSA.
pub fn run_msa_pipeline(input: AlignmentInput) -> AlignmentResponse {
    let mode = input.alignment_mode.as_deref().unwrap_or("");
    if mode == "biomsa" {
        return run_biomsa_progressive(&input);
    }
    if mode == "pairwise_semiglobal" {
        let mut pw = input;
        pw.is_pairwise_alignment = Some(true);
        return run_biomsa_progressive(&pw);
    }
    if mode.starts_with("mafft") {
        let strat = mode.split_once(':').map(|(_, s)| s);
        if let Ok(res) = run_mafft_msa(&input.sequences_to_align, strat, input.is_pairwise_alignment.unwrap_or(false)) {
            return res;
        }
        return run_biomsa_progressive(&input);
    }
    if mode.starts_with("clustalo") {
        let iters = mode.split_once(':').and_then(|(_, s)| s.parse::<u32>().ok());
        if let Ok(res) = run_clustalo_msa(&input.sequences_to_align, iters, input.is_pairwise_alignment.unwrap_or(false)) {
            return res;
        }
        return run_biomsa_progressive(&input);
    }
    let is_pairwise = input.is_pairwise_alignment.unwrap_or(false);
    let use_custom_pairwise = is_pairwise
        && (mode == "pairwise_local" || input.parameters.is_some());
    if use_custom_pairwise {
        return run_star_msa(&input);
    }
    match run_muscle_msa(&input) {
        Ok(res) => res,
        Err(err) => {
            eprintln!("[pipeline] MUSCLE alignment notice: {}. Falling back to internal BioMSA progressive aligner.", err);
            run_biomsa_progressive(&input)
        }
    }
}

pub fn run_simplified_alignment(mut sequences: Vec<Sequence>) -> Vec<AlignmentResult> {
    if sequences.len() < 2 {
        return vec![];
    }

    let mut results = Vec::new();
    let seq1 = sequences.remove(0);

    for seq2 in sequences {
        let is_protein = seq1.seq_type == "PROTEIN" || seq2.seq_type == "PROTEIN";
        let (alg_x, alg_y, score) = align_pair(seq1.seq.as_bytes(), seq2.seq.as_bytes(), is_protein);
        let matches = generate_match_string(&alg_x, &alg_y);

        results.push(AlignmentResult {
            score,
            seq1_id: seq1.id.clone(),
            seq2_id: seq2.id.clone(),
            aligned_seq1: alg_x,
            aligned_seq2: alg_y,
            matches,
        });
    }

    results
}

