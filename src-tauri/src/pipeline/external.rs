use super::*;

pub fn run_mafft_msa(
    seqs: &[InputSequence],
    strategy: Option<&str>,
    is_pairwise: bool,
) -> Result<AlignmentResponse, String> {
    if seqs.len() < 2 {
        return Ok(run_biomsa_progressive(&AlignmentInput {
            sequences_to_align: seqs.to_vec(),
            is_pairwise_alignment: Some(is_pairwise),
            is_align_to_ref_seq: Some(false),
            alignment_mode: None,
            parameters: None,
        }));
    }
    let bin = find_aligner_binary("mafft")
        .ok_or_else(|| "MAFFT binary was not found on system PATH or bundled aligners".to_string())?;
    let temp_dir = make_temp_align_dir("vek_mafft")?;
    let in_path = temp_dir.join("input.fa");
    write_indexed_fasta(&in_path, seqs)?;

    let mut cmd = spawn_quiet_command(&bin);
    match strategy.unwrap_or("auto") {
        "fftns2" => {
            cmd.arg("--retree").arg("2").arg("--maxiterate").arg("0");
        }
        "fftnsi" => {
            cmd.arg("--retree").arg("2").arg("--maxiterate").arg("2");
        }
        "linsi" => {
            cmd.arg("--localpair").arg("--maxiterate").arg("1000");
        }
        "ginsi" => {
            cmd.arg("--globalpair").arg("--maxiterate").arg("1000");
        }
        "einsi" => {
            cmd.arg("--genafpair").arg("--maxiterate").arg("1000");
        }
        _ => {
            cmd.arg("--auto");
        }
    }
    cmd.arg("--quiet").arg(&in_path);

    let out = cmd.output();
    let _ = std::fs::remove_dir_all(&temp_dir);

    let output = out.map_err(|e| format!("Failed to launch MAFFT: {}", e))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("MAFFT failed ({}): {}", output.status, stderr.trim()));
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    if stdout.trim().is_empty() {
        return Err("MAFFT produced empty output".to_string());
    }
    Ok(parse_indexed_fasta_output(&stdout, seqs, is_pairwise))
}

pub fn run_clustalo_msa(
    seqs: &[InputSequence],
    iterations: Option<u32>,
    is_pairwise: bool,
) -> Result<AlignmentResponse, String> {
    if seqs.len() < 2 {
        return Ok(run_biomsa_progressive(&AlignmentInput {
            sequences_to_align: seqs.to_vec(),
            is_pairwise_alignment: Some(is_pairwise),
            is_align_to_ref_seq: Some(false),
            alignment_mode: None,
            parameters: None,
        }));
    }
    let bin = find_aligner_binary("clustalo")
        .ok_or_else(|| "Clustal Omega binary was not found on system PATH or bundled aligners".to_string())?;
    let temp_dir = make_temp_align_dir("vek_clustalo")?;
    let in_path = temp_dir.join("input.fa");
    let out_path = temp_dir.join("output.fa");
    write_indexed_fasta(&in_path, seqs)?;

    let iters = iterations.unwrap_or(0).min(5);
    let mut cmd = spawn_quiet_command(&bin);
    cmd.arg("-i")
        .arg(&in_path)
        .arg("-o")
        .arg(&out_path)
        .arg("--outfmt=fasta")
        .arg(format!("--iterations={}", iters))
        .arg("--force");

    let out = cmd.output();
    let result_text = if out_path.is_file() {
        std::fs::read_to_string(&out_path).ok()
    } else {
        None
    };
    let _ = std::fs::remove_dir_all(&temp_dir);

    let output = out.map_err(|e| format!("Failed to launch Clustal Omega: {}", e))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("Clustal Omega failed ({}): {}", output.status, stderr.trim()));
    }
    let text = result_text.ok_or_else(|| "Clustal Omega did not emit an output FASTA".to_string())?;
    Ok(parse_indexed_fasta_output(&text, seqs, is_pairwise))
}

pub fn run_msa_pipeline_v2(input: AlignmentV2Input) -> Result<AlignmentV2Response, String> {
    let legacy = AlignmentInput {
        sequences_to_align: input.sequences_to_align.clone(),
        is_pairwise_alignment: input.is_pairwise_alignment,
        is_align_to_ref_seq: input.is_align_to_ref_seq,
        alignment_mode: input.alignment_mode.clone(),
        parameters: input.parameters.clone(),
    };

    let mode_raw = input
        .algorithm
        .as_deref()
        .or(input.alignment_mode.as_deref())
        .unwrap_or("muscle")
        .to_ascii_lowercase();

    let is_pairwise = input.is_pairwise_alignment.unwrap_or(false)
        || mode_raw.starts_with("pairwise_");
    let allow_fallback = input.allow_fallback.unwrap_or(true);

    if is_pairwise {
        let eff_mode = match mode_raw.as_str() {
            "pairwise_local" => "pairwise_local",
            "pairwise_semiglobal" => "pairwise_semiglobal",
            _ => "pairwise_global",
        };
        let mut pw_input = legacy;
        pw_input.is_pairwise_alignment = Some(true);
        pw_input.alignment_mode = Some(eff_mode.to_string());
        let res = run_biomsa_progressive(&pw_input);
        return Ok(AlignmentV2Response {
            aligned_sequences: res.aligned_sequences,
            pairwise_alignments: res.pairwise_alignments,
            summary: res.summary,
            engine_used: eff_mode.to_string(),
            requested_engine: mode_raw,
            used_fallback: false,
            fallback_reason: None,
        });
    }

    match mode_raw.as_str() {
        "biomsa" => {
            let res = run_biomsa_progressive(&legacy);
            Ok(AlignmentV2Response {
                aligned_sequences: res.aligned_sequences,
                pairwise_alignments: res.pairwise_alignments,
                summary: res.summary,
                engine_used: "biomsa".to_string(),
                requested_engine: "biomsa".to_string(),
                used_fallback: false,
                fallback_reason: None,
            })
        }
        "mafft" => match run_mafft_msa(&input.sequences_to_align, input.mafft_strategy.as_deref(), false) {
            Ok(res) => Ok(AlignmentV2Response {
                aligned_sequences: res.aligned_sequences,
                pairwise_alignments: res.pairwise_alignments,
                summary: res.summary,
                engine_used: "mafft".to_string(),
                requested_engine: "mafft".to_string(),
                used_fallback: false,
                fallback_reason: None,
            }),
            Err(err) if allow_fallback => {
                let res = run_biomsa_progressive(&legacy);
                Ok(AlignmentV2Response {
                    aligned_sequences: res.aligned_sequences,
                    pairwise_alignments: res.pairwise_alignments,
                    summary: res.summary,
                    engine_used: "biomsa".to_string(),
                    requested_engine: "mafft".to_string(),
                    used_fallback: true,
                    fallback_reason: Some(format!("{} — ran built-in BioMSA progressive aligner instead.", err)),
                })
            }
            Err(err) => Err(err),
        },
        "clustalo" => match run_clustalo_msa(&input.sequences_to_align, input.clustalo_iterations, false) {
            Ok(res) => Ok(AlignmentV2Response {
                aligned_sequences: res.aligned_sequences,
                pairwise_alignments: res.pairwise_alignments,
                summary: res.summary,
                engine_used: "clustalo".to_string(),
                requested_engine: "clustalo".to_string(),
                used_fallback: false,
                fallback_reason: None,
            }),
            Err(err) if allow_fallback => {
                let res = run_biomsa_progressive(&legacy);
                Ok(AlignmentV2Response {
                    aligned_sequences: res.aligned_sequences,
                    pairwise_alignments: res.pairwise_alignments,
                    summary: res.summary,
                    engine_used: "biomsa".to_string(),
                    requested_engine: "clustalo".to_string(),
                    used_fallback: true,
                    fallback_reason: Some(format!("{} — ran built-in BioMSA progressive aligner instead.", err)),
                })
            }
            Err(err) => Err(err),
        },
        _ => match run_muscle_msa(&legacy) {
            Ok(res) => Ok(AlignmentV2Response {
                aligned_sequences: res.aligned_sequences,
                pairwise_alignments: res.pairwise_alignments,
                summary: res.summary,
                engine_used: "muscle".to_string(),
                requested_engine: mode_raw,
                used_fallback: false,
                fallback_reason: None,
            }),
            Err(err) if allow_fallback => {
                let res = run_biomsa_progressive(&legacy);
                Ok(AlignmentV2Response {
                    aligned_sequences: res.aligned_sequences,
                    pairwise_alignments: res.pairwise_alignments,
                    summary: res.summary,
                    engine_used: "biomsa".to_string(),
                    requested_engine: "muscle".to_string(),
                    used_fallback: true,
                    fallback_reason: Some(format!("{} — ran built-in BioMSA progressive aligner instead.", err)),
                })
            }
            Err(err) => Err(err),
        },
    }
}

/// Computes summary statistics across multiple sequence alignment tracks
pub fn compute_alignment_statistics(tracks: &[AlignedTrack]) -> Option<AlignmentSummary> {
    if tracks.is_empty() {
        return None;
    }
    
    let num_sequences = tracks.len();
    if num_sequences == 0 {
        return None;
    }
    
    let alignment_length = tracks[0].sequence.len();
    if alignment_length == 0 {
        return None;
    }
    
    let mut identical_sites = 0;
    let mut mismatch_sites = 0;
    let mut total_gaps = 0;
    let mut pairwise_comparisons = 0;
    let mut pairwise_matches = 0;
    
    // Convert strings to byte slices for fast column indexing
    let seq_bytes: Vec<&[u8]> = tracks.iter().map(|t| t.sequence.as_bytes()).collect();

    for col in 0..alignment_length {
        let mut first_char = None;
        let mut all_identical = true;
        let mut has_non_gap = false;
        let mut has_mismatch = false;
        for seq in &seq_bytes {
            let c = *seq.get(col).unwrap_or(&b'-');
            if c == b'-' {
                total_gaps += 1;
                all_identical = false;
            } else {
                has_non_gap = true;
                match first_char {
                    None => first_char = Some(c),
                    Some(fc) => {
                        if c != fc {
                            all_identical = false;
                            has_mismatch = true;
                        }
                    }
                }
            }
        }

        if has_non_gap {
            if all_identical {
                identical_sites += 1;
            } else if has_mismatch {
                mismatch_sites += 1;
            }
        }
    }

    // Rough overall pairwise identity: comparing all possible pairs of sequences
    // To optimize, we just approximate it as matches / total aligned positions for each pair
    for i in 0..num_sequences {
        for j in (i + 1)..num_sequences {
            let seq_i = seq_bytes[i];
            let seq_j = seq_bytes[j];
            for col in 0..alignment_length {
                let ci = *seq_i.get(col).unwrap_or(&b'-');
                let cj = *seq_j.get(col).unwrap_or(&b'-');
                if ci != b'-' && cj != b'-' {
                    pairwise_comparisons += 1;
                    if ci == cj {
                        pairwise_matches += 1;
                    }
                }
            }
        }
    }

    let overall_identity_score = if pairwise_comparisons > 0 {
        (pairwise_matches as f64 / pairwise_comparisons as f64) * 100.0
    } else {
        0.0
    };

    let total_matrix_size = num_sequences * alignment_length;
    let gap_percentage = if total_matrix_size > 0 {
        (total_gaps as f64 / total_matrix_size as f64) * 100.0
    } else {
        0.0
    };

    Some(AlignmentSummary {
        alignment_length,
        num_sequences,
        identical_sites,
        mismatch_sites,
        total_gaps,
        gap_percentage,
        overall_identity_score,
    })
}

/// Runs Multiple Sequence Alignment using bundled MUSCLE v5
pub fn run_muscle_msa(input: &AlignmentInput) -> Result<AlignmentResponse, String> {
    let muscle_path = find_muscle_binary().ok_or_else(|| "MUSCLE binary not found".to_string())?;
    let seqs = &input.sequences_to_align;

    if seqs.is_empty() {
        return Ok(AlignmentResponse {
            aligned_sequences: Some(vec![]),
            pairwise_alignments: None,
            summary: None,
        });
    }

    if seqs.len() == 1 {
        let single = AlignedTrack {
            name: format!("0_{}", seqs[0].name),
            sequence: seqs[0].sequence.clone(),
            score: Some(0),
        };
        return Ok(AlignmentResponse {
            aligned_sequences: Some(vec![single]),
            pairwise_alignments: None,
            summary: None,
        });
    }

    let temp_dir = std::env::temp_dir();
    let unique_id = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();

    let in_file = temp_dir.join(format!("muscle_in_{}.fa", unique_id));
    let out_file = temp_dir.join(format!("muscle_out_{}.fa", unique_id));

    // Format sequences into FASTA with index-tagged headers
    let mut fasta_content = String::new();
    for (i, seq) in seqs.iter().enumerate() {
        let clean_name = seq.name.replace(['\n', '\r', '>'], "_");
        fasta_content.push_str(&format!(">{}_{}\n{}\n", i, clean_name, seq.sequence.trim()));
    }

    std::fs::write(&in_file, &fasta_content)
        .map_err(|e| format!("Failed to write MUSCLE input FASTA: {}", e))?;

    // Execute MUSCLE v5
    let mut cmd = std::process::Command::new(&muscle_path);
    cmd.arg("-align")
        .arg(&in_file)
        .arg("-output")
        .arg(&out_file);

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let output = cmd.output().map_err(|e| {
        let _ = std::fs::remove_file(&in_file);
        format!("Failed to execute MUSCLE process: {}", e)
    })?;

    let _ = std::fs::remove_file(&in_file);

    if !output.status.success() {
        let _ = std::fs::remove_file(&out_file);
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("MUSCLE error:\nstdout: {}\nstderr: {}", stdout, stderr));
    }

    let out_content = std::fs::read_to_string(&out_file).map_err(|e| {
        let _ = std::fs::remove_file(&out_file);
        format!("Failed to read MUSCLE output FASTA: {}", e)
    })?;

    let _ = std::fs::remove_file(&out_file);

    // Parse FASTA output
    let mut aligned_map: std::collections::HashMap<usize, AlignedTrack> = std::collections::HashMap::new();
    let mut current_idx: Option<usize> = None;
    let mut current_name = String::new();
    let mut current_seq = String::new();

    for line in out_content.lines() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        if let Some(header) = line.strip_prefix('>') {
            if let Some(idx) = current_idx {
                aligned_map.insert(idx, AlignedTrack {
                    name: current_name.clone(),
                    sequence: current_seq.clone(),
                    score: Some(0),
                });
            }
            let header = header.trim();
            current_name = header.to_string();
            if let Some((idx_str, _)) = header.split_once('_') {
                current_idx = idx_str.parse::<usize>().ok();
            } else {
                current_idx = None;
            }
            current_seq.clear();
        } else {
            current_seq.push_str(line);
        }
    }

    if let Some(idx) = current_idx {
        aligned_map.insert(idx, AlignedTrack {
            name: current_name,
            sequence: current_seq,
            score: Some(0),
        });
    }

    // Preserve the original ordering of the input sequences
    let mut aligned_tracks = Vec::new();
    for (i, seq) in seqs.iter().enumerate() {
        if let Some(track) = aligned_map.remove(&i) {
            aligned_tracks.push(track);
        } else {
            aligned_tracks.push(AlignedTrack {
                name: format!("{}_{}", i, seq.name),
                sequence: seq.sequence.clone(),
                score: Some(0),
            });
        }
    }

    let is_pairwise = input.is_pairwise_alignment.unwrap_or(false);
    if is_pairwise {
        let mut pairwise_results: Vec<Vec<AlignedTrack>> = Vec::new();
        if !aligned_tracks.is_empty() {
            let template_track = &aligned_tracks[0];
            for other_track in aligned_tracks.iter().skip(1) {
                pairwise_results.push(vec![template_track.clone(), other_track.clone()]);
            }
        }
        return Ok(AlignmentResponse {
            aligned_sequences: None,
            pairwise_alignments: Some(pairwise_results),
            summary: None,
        });
    }

    let summary = compute_alignment_statistics(&aligned_tracks);

    Ok(AlignmentResponse {
        aligned_sequences: Some(aligned_tracks),
        pairwise_alignments: None,
        summary,
    })
}
