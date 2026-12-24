use super::*;

// ── Alignment Format Serializers ────────────────────────────────────────────

pub(super) fn consensus_symbol_at_col(seqs: &[&[u8]], col: usize) -> char {
    let mut chars = Vec::with_capacity(seqs.len());
    for s in seqs {
        let ch = (*s.get(col).unwrap_or(&b'-') as char).to_ascii_uppercase();
        if ch == '-' || ch == '.' {
            return ' ';
        }
        chars.push(ch);
    }
    if chars.is_empty() {
        return ' ';
    }
    if chars.iter().all(|&c| c == chars[0]) {
        return '*';
    }
    let all_purines = chars.iter().all(|&c| c == 'A' || c == 'G');
    let all_pyrimidines = chars.iter().all(|&c| c == 'C' || c == 'T' || c == 'U');
    if all_purines || all_pyrimidines {
        ':'
    } else {
        '.'
    }
}

pub fn alignment_to_clustal(tracks: &[AlignmentTrackInput]) -> (String, usize) {
    if tracks.is_empty() {
        return ("CLUSTAL W (VectorEditorKart) multiple sequence alignment\n\n".to_string(), 0);
    }
    let max_len = tracks.iter().map(|t| t.sequence.len()).max().unwrap_or(0);
    let clean_names: Vec<String> = tracks
        .iter()
        .enumerate()
        .map(|(i, t)| {
            let n = sanitize_seqid(&t.name);
            let final_n = if n.is_empty() { format!("Seq_{}", i + 1) } else { n };
            format!("{:<20}", &final_n[..final_n.len().min(18)])
        })
        .collect();
    let seq_bytes: Vec<&[u8]> = tracks.iter().map(|t| t.sequence.as_bytes()).collect();

    let mut lines = Vec::new();
    lines.push("CLUSTAL W (VectorEditorKart) multiple sequence alignment".to_string());
    lines.push(String::new());

    let block_size = 60;
    let mut offset = 0;
    while offset < max_len {
        let end = (offset + block_size).min(max_len);
        for (idx, t) in tracks.iter().enumerate() {
            let slice = if offset < t.sequence.len() {
                &t.sequence[offset..end.min(t.sequence.len())]
            } else {
                ""
            };
            lines.push(format!("{}{}", clean_names[idx], slice));
        }
        let mut cons = String::with_capacity(end - offset);
        for c in offset..end {
            cons.push(consensus_symbol_at_col(&seq_bytes, c));
        }
        lines.push(format!("{:<20}{}", "", cons));
        lines.push(String::new());
        offset = end;
    }

    (lines.join("\n"), tracks.len())
}

pub fn alignment_to_phylip(tracks: &[AlignmentTrackInput]) -> (String, usize) {
    if tracks.is_empty() {
        return ("0 0\n".to_string(), 0);
    }
    let aln_len = tracks.iter().map(|t| t.sequence.len()).max().unwrap_or(0);
    let mut lines = Vec::new();
    lines.push(format!(" {} {}", tracks.len(), aln_len));

    for (idx, t) in tracks.iter().enumerate() {
        let raw_name = sanitize_seqid(&t.name);
        let name = if raw_name.is_empty() {
            format!("Seq_{}", idx + 1)
        } else {
            raw_name
        };
        let mut seq_str = t.sequence.clone();
        while seq_str.len() < aln_len {
            seq_str.push('-');
        }
        // Strict PHYLIP pads 10-char names; relaxed keeps full names separated by two spaces
        lines.push(format!("{:<12}  {}", &name[..name.len().min(10)], seq_str));
    }

    (lines.join("\n") + "\n", tracks.len())
}

pub fn alignment_to_stockholm(tracks: &[AlignmentTrackInput]) -> (String, usize) {
    let mut lines = Vec::new();
    lines.push("# STOCKHOLM 1.0".to_string());
    lines.push("#=GF ID VectorEditorKart_Alignment".to_string());

    for (idx, t) in tracks.iter().enumerate() {
        let name = sanitize_seqid(&t.name);
        let final_name = if name.is_empty() { format!("Seq_{}", idx + 1) } else { name };
        lines.push(format!("{:<22} {}", final_name, t.sequence));
    }
    lines.push("//".to_string());
    (lines.join("\n") + "\n", tracks.len())
}

pub fn alignment_to_fasta(tracks: &[AlignmentTrackInput], line_width: usize) -> (String, usize) {
    let mut lines = Vec::new();
    for (idx, t) in tracks.iter().enumerate() {
        let name = if t.name.trim().is_empty() {
            format!("Seq_{}", idx + 1)
        } else {
            t.name.trim().to_string()
        };
        lines.push(format!(">{}", name));
        lines.extend(wrap_sequence(&t.sequence, line_width));
    }
    (lines.join("\n") + "\n", tracks.len())
}

// ── Dispatcher ──────────────────────────────────────────────────────────────

pub fn convert_request(req: &ConversionRequest) -> Result<ConversionResult, String> {
    let fmt = req.format.trim().to_ascii_lowercase();
    let opts = req.options.clone().unwrap_or_default();

    if let Some(tracks) = &req.alignment_tracks {
        if !tracks.is_empty() && matches!(fmt.as_str(), "clustal" | "aln" | "phylip" | "phy" | "stockholm" | "sto" | "fasta" | "fa" | "json") {
            let (content, record_count, extension) = match fmt.as_str() {
                "clustal" | "aln" => {
                    let (c, n) = alignment_to_clustal(tracks);
                    (c, n, "aln")
                }
                "phylip" | "phy" => {
                    let (c, n) = alignment_to_phylip(tracks);
                    (c, n, "phy")
                }
                "stockholm" | "sto" => {
                    let (c, n) = alignment_to_stockholm(tracks);
                    (c, n, "sto")
                }
                "fasta" | "fa" | "afa" => {
                    let (c, n) = alignment_to_fasta(tracks, opts.line_width);
                    (c, n, "fasta")
                }
                "json" => {
                    let c = serde_json::to_string_pretty(tracks).unwrap_or_else(|_| "[]".into()) + "\n";
                    (c, tracks.len(), "json")
                }
                _ => unreachable!(),
            };
            return Ok(ConversionResult {
                format: fmt,
                extension: extension.to_string(),
                line_count: content.lines().count(),
                byte_size: content.len(),
                record_count,
                content,
            });
        }
    }

    let seq = req
        .sequence_data
        .as_ref()
        .ok_or_else(|| "Missing sequence_data or alignment_tracks for conversion.".to_string())?;

    let (content, record_count, extension) = match fmt.as_str() {
        "gff3" => {
            let (c, n) = to_gff3(seq, &opts);
            (c, n, "gff3")
        }
        "gff" | "gff2" => {
            let (c, n) = to_gff2(seq, &opts);
            (c, n, "gff")
        }
        "gtf" => {
            let (c, n) = to_gtf(seq, &opts);
            (c, n, "gtf")
        }
        "bed" => {
            let (c, n) = to_bed(seq, &opts);
            (c, n, "bed")
        }
        "embl" | "emb" => {
            let (c, n) = to_embl(seq, &opts);
            (c, n, "embl")
        }
        "gb" | "gbk" | "gbff" | "genbank" => {
            let (c, n) = to_genbank(seq, &opts);
            (c, n, "gb")
        }
        "fasta" | "fa" | "fna" | "faa" => {
            let (c, n) = to_fasta(seq, &opts);
            (c, n, "fasta")
        }
        "fastq" | "fq" => {
            let (c, n) = to_fastq(seq, &opts);
            (c, n, "fastq")
        }
        "tsv" => {
            let (c, n) = to_table(seq, &opts, '\t');
            (c, n, "tsv")
        }
        "csv" => {
            let (c, n) = to_table(seq, &opts, ',');
            (c, n, "csv")
        }
        "json" => {
            let (c, n) = to_json_pretty(seq);
            (c, n, "json")
        }
        other => {
            return Err(format!("Unsupported target conversion format: '{}'", other));
        }
    };

    Ok(ConversionResult {
        format: fmt,
        extension: extension.to_string(),
        line_count: content.lines().count(),
        byte_size: content.len(),
        record_count,
        content,
    })
}

