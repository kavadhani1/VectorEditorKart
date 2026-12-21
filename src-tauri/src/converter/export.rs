use super::*;

pub fn to_gff3(seq: &SequenceInput, opts: &ConversionOptions) -> (String, usize) {
    let seqid = sanitize_seqid(opts.seqid.as_deref().unwrap_or(&seq.name));
    let source = sanitize_source(&opts.source);
    let seq_len = seq.sequence.len();
    let effective_len = if seq_len > 0 {
        seq_len
    } else {
        seq.features
            .iter()
            .chain(seq.primers.iter())
            .chain(seq.parts.iter())
            .map(|f| f.end + 1)
            .max()
            .unwrap_or(1)
    };

    let mut lines = Vec::new();
    lines.push("##gff-version 3".to_string());
    lines.push(format!("##sequence-region {} 1 {}", seqid, effective_len));

    if seq.circular {
        lines.push(format!(
            "{}\t{}\tregion\t1\t{}\t.\t+\t.\tID={}_region;Name={};Is_circular=true",
            seqid,
            source,
            effective_len,
            escape_gff3(&seqid),
            escape_gff3(if seq.name.is_empty() { &seqid } else { &seq.name })
        ));
    }

    let items = collect_annotations(seq, opts);
    let count = items.len();

    for (idx, item) in items.iter().enumerate() {
        let f = item.feat;
        let f_type = if opts.map_so_terms {
            map_to_so_type(&f.feature_type, item.kind)
        } else if f.feature_type.trim().is_empty() {
            "region".to_string()
        } else {
            sanitize_source(&f.feature_type)
        };

        let (s1, e1) = compute_1based_coords(f.start, f.end, seq_len, seq.circular);
        let strand = strand_symbol(f);
        let phase = if f_type == "CDS" { "0" } else { "." };

        let feat_id = f
            .id
            .as_deref()
            .filter(|id| !id.trim().is_empty())
            .map(escape_gff3)
            .unwrap_or_else(|| format!("{}_{}", item.kind, idx + 1));

        let name_val = if f.name.trim().is_empty() {
            format!("{}_{}", f_type, idx + 1)
        } else {
            f.name.trim().to_string()
        };

        let mut attrs = vec![
            format!("ID={}", feat_id),
            format!("Name={}", escape_gff3(&name_val)),
        ];
        if !f.feature_type.trim().is_empty() {
            attrs.push(format!("gbkey={}", escape_gff3(f.feature_type.trim())));
        }
        if item.kind != "feature" {
            attrs.push(format!("vek_kind={}", item.kind));
        }
        if let Some(color) = &f.color {
            if !color.trim().is_empty() {
                attrs.push(format!("color={}", escape_gff3(color.trim())));
            }
        }
        let notes_str = extract_notes_text(&f.notes);
        if !notes_str.is_empty() {
            attrs.push(format!("Note={}", escape_gff3(&notes_str)));
        }

        lines.push(format!(
            "{}\t{}\t{}\t{}\t{}\t.\t{}\t{}\t{}",
            seqid,
            source,
            f_type,
            s1,
            e1,
            strand,
            phase,
            attrs.join(";")
        ));
    }

    if opts.include_fasta_in_gff3 && !seq.sequence.is_empty() {
        lines.push("##FASTA".to_string());
        lines.push(format!(">{}", seqid));
        lines.extend(wrap_sequence(&seq.sequence.to_uppercase(), opts.line_width));
    }

    (lines.join("\n") + "\n", count)
}

pub fn to_gff2(seq: &SequenceInput, opts: &ConversionOptions) -> (String, usize) {
    let seqid = sanitize_seqid(opts.seqid.as_deref().unwrap_or(&seq.name));
    let source = sanitize_source(&opts.source);
    let seq_len = seq.sequence.len();

    let mut lines = Vec::new();
    lines.push("##gff-version 2".to_string());
    lines.push(format!("##source-version {} 1.0", source));
    lines.push(format!("##DNA {}", seqid));

    let items = collect_annotations(seq, opts);
    let count = items.len();

    for (idx, item) in items.iter().enumerate() {
        let f = item.feat;
        let f_type = if f.feature_type.trim().is_empty() {
            if item.kind == "primer" {
                "primer_bind".to_string()
            } else {
                "misc_feature".to_string()
            }
        } else {
            sanitize_source(&f.feature_type)
        };
        let (s1, e1) = compute_1based_coords(f.start, f.end, seq_len, seq.circular);
        let strand = strand_symbol(f);
        let frame = if f_type.eq_ignore_ascii_case("cds") { "0" } else { "." };
        let name_val = if f.name.trim().is_empty() {
            format!("{}_{}", f_type, idx + 1)
        } else {
            f.name.trim().to_string()
        };

        let mut attrs = vec![format!("Sequence \"{}\"", escape_quoted(&name_val))];
        attrs.push(format!("Kind \"{}\"", item.kind));
        let notes_str = extract_notes_text(&f.notes);
        if !notes_str.is_empty() {
            attrs.push(format!("Note \"{}\"", escape_quoted(&notes_str)));
        }

        lines.push(format!(
            "{}\t{}\t{}\t{}\t{}\t.\t{}\t{}\t{}",
            seqid,
            source,
            f_type,
            s1,
            e1,
            strand,
            frame,
            attrs.join(" ; ")
        ));
    }

    (lines.join("\n") + "\n", count)
}

pub fn to_gtf(seq: &SequenceInput, opts: &ConversionOptions) -> (String, usize) {
    let seqid = sanitize_seqid(opts.seqid.as_deref().unwrap_or(&seq.name));
    let source = sanitize_source(&opts.source);
    let seq_len = seq.sequence.len();

    let mut lines = Vec::new();
    lines.push(format!("# GTF2.2 Annotation exported by {}", source));
    lines.push(format!("# Sequence: {} ({} bp)", seqid, seq_len));

    let items = collect_annotations(seq, opts);
    let count = items.len();

    for (idx, item) in items.iter().enumerate() {
        let f = item.feat;
        let f_type = if f.feature_type.trim().is_empty() {
            if item.kind == "primer" {
                "primer_bind".to_string()
            } else {
                "exon".to_string()
            }
        } else {
            sanitize_source(&f.feature_type)
        };
        let (s1, e1) = compute_1based_coords(f.start, f.end, seq_len, seq.circular);
        let strand = strand_symbol(f);
        let frame = if f_type.eq_ignore_ascii_case("cds") { "0" } else { "." };
        let name_val = if f.name.trim().is_empty() {
            format!("gene_{}", idx + 1)
        } else {
            f.name.trim().to_string()
        };
        let gene_id = f
            .id
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(&name_val);

        let mut attrs = format!(
            "gene_id \"{}\"; transcript_id \"{}.1\"; gene_name \"{}\";",
            escape_quoted(gene_id),
            escape_quoted(gene_id),
            escape_quoted(&name_val)
        );
        let notes_str = extract_notes_text(&f.notes);
        if !notes_str.is_empty() {
            attrs.push_str(&format!(" note \"{}\";", escape_quoted(&notes_str)));
        }

        lines.push(format!(
            "{}\t{}\t{}\t{}\t{}\t.\t{}\t{}\t{}",
            seqid, source, f_type, s1, e1, strand, frame, attrs
        ));
    }

    (lines.join("\n") + "\n", count)
}

pub fn to_bed(seq: &SequenceInput, opts: &ConversionOptions) -> (String, usize) {
    let seqid = sanitize_seqid(opts.seqid.as_deref().unwrap_or(&seq.name));
    let seq_len = seq.sequence.len();

    let mut lines = Vec::new();
    if opts.include_bed_header {
        lines.push(format!(
            "track name=\"{}\" description=\"{} annotations\" itemRgb=\"On\"",
            escape_quoted(&seqid),
            escape_quoted(&seqid)
        ));
    }

    let items = collect_annotations(seq, opts);
    let mut record_count = 0;

    for (idx, item) in items.iter().enumerate() {
        let f = item.feat;
        let name = if f.name.trim().is_empty() {
            format!("{}_{}", item.kind, idx + 1)
        } else {
            f.name.trim().replace('\t', " ")
        };
        let strand = strand_symbol(f);
        let rgb = hex_to_rgb(f.color.as_deref());

        let (f_start, f_end) = clamp_feature_coords(f.start, f.end, seq_len);
        // BED uses 0-based half-open intervals [start, end)
        if seq.circular && f_end < f_start && seq_len > f_start {
            // Split origin-spanning feature into two compliant BED intervals
            lines.push(format!(
                "{}\t{}\t{}\t{}_part1\t0\t{}\t{}\t{}\t{}",
                seqid, f_start, seq_len, name, strand, f_start, seq_len, rgb
            ));
            let part2_end = (f_end + 1).min(seq_len);
            lines.push(format!(
                "{}\t0\t{}\t{}_part2\t0\t{}\t0\t{}\t{}",
                seqid, part2_end, name, strand, part2_end, rgb
            ));
            record_count += 2;
        } else {
            let bed_start = f_start;
            let raw_end = (f_end + 1).max(bed_start + 1);
            let bed_end = if seq_len > 0 {
                raw_end.min(seq_len).max(bed_start + 1)
            } else {
                raw_end
            };
            lines.push(format!(
                "{}\t{}\t{}\t{}\t0\t{}\t{}\t{}\t{}",
                seqid, bed_start, bed_end, name, strand, bed_start, bed_end, rgb
            ));
            record_count += 1;
        }
    }

    (lines.join("\n") + "\n", record_count)
}

pub(super) fn format_flatfile_location(start0: usize, end0: usize, seq_len: usize, circular: bool, strand: char) -> String {
    let (cs, ce) = clamp_feature_coords(start0, end0, seq_len);
    let s1 = cs + 1;
    let e1 = ce + 1;
    let base_loc = if circular && ce < cs && seq_len > 0 {
        format!("join({}..{},1..{})", s1, seq_len, e1)
    } else if !circular && ce < cs {
        format!("{}..{}", e1, s1)
    } else {
        format!("{}..{}", s1, e1.max(s1))
    };

    if strand == '-' {
        format!("complement({})", base_loc)
    } else {
        base_loc
    }
}

pub(super) fn current_genbank_date() -> String {
    const MONTHS: [&str; 12] = [
        "JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC",
    ];
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    // Howard Hinnant civil-from-days (UTC)
    let z = secs.div_euclid(86_400) + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + if m <= 2 { 1 } else { 0 };
    let mon = MONTHS.get((m - 1) as usize).copied().unwrap_or("JAN");
    format!("{:02}-{}-{:04}", d, mon, year)
}

pub fn to_embl(seq: &SequenceInput, opts: &ConversionOptions) -> (String, usize) {
    let seqid = sanitize_seqid(opts.seqid.as_deref().unwrap_or(&seq.name));
    let clean_seq = seq.sequence.to_lowercase();
    let seq_len = clean_seq.len();
    let topology = if seq.circular { "circular" } else { "linear" };

    let mut lines = Vec::new();
    lines.push(format!(
        "ID   {}; SV 1; {}; genomic DNA; STD; UNC; {} BP.",
        seqid, topology, seq_len
    ));
    lines.push("XX".to_string());
    lines.push(format!("AC   {};", seqid));
    lines.push("XX".to_string());
    lines.push(format!(
        "DE   {}",
        seq.description
            .as_deref()
            .filter(|d| !d.trim().is_empty())
            .unwrap_or(&seqid)
    ));
    lines.push("XX".to_string());
    lines.push("FH   Key             Location/Qualifiers".to_string());
    lines.push("FH".to_string());
    lines.push(format!("FT   source          1..{}", seq_len.max(1)));
    lines.push("FT                   /mol_type=\"genomic DNA\"".to_string());

    let items = collect_annotations(seq, opts);
    let count = items.len();

    for (idx, item) in items.iter().enumerate() {
        let f = item.feat;
        let mut key = if f.feature_type.trim().is_empty() {
            if item.kind == "primer" {
                "primer_bind".to_string()
            } else {
                "misc_feature".to_string()
            }
        } else {
            f.feature_type.trim().to_string()
        };
        truncate_chars(&mut key, 15);

        let loc = format_flatfile_location(f.start, f.end, seq_len, seq.circular, strand_symbol(f));
        lines.push(format!("FT   {:<15} {}", key, loc));

        let label = if f.name.trim().is_empty() {
            format!("{}_{}", key, idx + 1)
        } else {
            f.name.trim().to_string()
        };
        lines.push(format!("FT                   /label=\"{}\"", escape_quoted(&label)));
        let notes_str = extract_notes_text(&f.notes);
        if !notes_str.is_empty() {
            lines.push(format!("FT                   /note=\"{}\"", escape_quoted(&notes_str)));
        }
    }

    lines.push("XX".to_string());

    let a_cnt = clean_seq.matches('a').count();
    let c_cnt = clean_seq.matches('c').count();
    let g_cnt = clean_seq.matches('g').count();
    let t_cnt = clean_seq.matches('t').count();
    let other_cnt = seq_len.saturating_sub(a_cnt + c_cnt + g_cnt + t_cnt);

    lines.push(format!(
        "SQ   Sequence {} BP; {} A; {} C; {} G; {} T; {} other;",
        seq_len, a_cnt, c_cnt, g_cnt, t_cnt, other_cnt
    ));

    let bytes = clean_seq.as_bytes();
    for (line_idx, line_chunk) in bytes.chunks(60).enumerate() {
        let mut groups = Vec::new();
        for g in line_chunk.chunks(10) {
            groups.push(String::from_utf8_lossy(g).to_string());
        }
        let body = groups.join(" ");
        let pos = line_idx * 60 + line_chunk.len();
        lines.push(format!("     {:<65}{:>10}", body, pos));
    }

    lines.push("//".to_string());
    (lines.join("\n") + "\n", count)
}

pub fn to_genbank(seq: &SequenceInput, opts: &ConversionOptions) -> (String, usize) {
    let seqid = sanitize_seqid(opts.seqid.as_deref().unwrap_or(&seq.name));
    let clean_seq = seq.sequence.to_lowercase();
    let seq_len = clean_seq.len();
    let topology = if seq.circular { "circular" } else { "linear" };

    let mut lines = Vec::new();
    let locus_name = if seqid.chars().count() <= 16 {
        format!("{:<16}", seqid)
    } else {
        seqid.clone()
    };
    lines.push(format!(
        "LOCUS       {} {:>7} bp    DNA     {:<8} SYN {}",
        locus_name,
        seq_len,
        topology,
        current_genbank_date()
    ));
    lines.push(format!(
        "DEFINITION  {}.",
        seq.description
            .as_deref()
            .filter(|d| !d.trim().is_empty())
            .unwrap_or(&seqid)
    ));
    lines.push(format!("ACCESSION   {}", seqid));
    lines.push(format!("KEYWORDS    {}.", opts.source));
    lines.push("FEATURES             Location/Qualifiers".to_string());
    lines.push(format!("     source          1..{}", seq_len.max(1)));
    lines.push("                     /mol_type=\"other DNA\"".to_string());

    let items = collect_annotations(seq, opts);
    let count = items.len();

    for (idx, item) in items.iter().enumerate() {
        let f = item.feat;
        let mut key = if f.feature_type.trim().is_empty() {
            if item.kind == "primer" {
                "primer_bind".to_string()
            } else {
                "misc_feature".to_string()
            }
        } else {
            f.feature_type.trim().to_string()
        };
        truncate_chars(&mut key, 15);

        let loc = format_flatfile_location(f.start, f.end, seq_len, seq.circular, strand_symbol(f));
        lines.push(format!("     {:<15} {}", key, loc));

        let label = if f.name.trim().is_empty() {
            format!("{}_{}", key, idx + 1)
        } else {
            f.name.trim().to_string()
        };
        lines.push(format!("                     /label=\"{}\"", escape_quoted(&label)));
        if let Some(color) = &f.color {
            if !color.trim().is_empty() {
                lines.push(format!(
                    "                     /ApEinfo_fwdcolor=\"{}\"",
                    escape_quoted(color.trim())
                ));
            }
        }
        let notes_str = extract_notes_text(&f.notes);
        if !notes_str.is_empty() {
            lines.push(format!("                     /note=\"{}\"", escape_quoted(&notes_str)));
        }
    }

    lines.push("ORIGIN".to_string());
    let bytes = clean_seq.as_bytes();
    for (line_idx, line_chunk) in bytes.chunks(60).enumerate() {
        let mut groups = Vec::new();
        for g in line_chunk.chunks(10) {
            groups.push(String::from_utf8_lossy(g).to_string());
        }
        let pos = line_idx * 60 + 1;
        lines.push(format!("{:>9} {}", pos, groups.join(" ")));
    }
    lines.push("//".to_string());

    (lines.join("\n") + "\n", count)
}

pub fn to_fasta(seq: &SequenceInput, opts: &ConversionOptions) -> (String, usize) {
    let seqid = sanitize_seqid(opts.seqid.as_deref().unwrap_or(&seq.name));
    let topology = if seq.circular { "circular" } else { "linear" };
    let header = format!(
        ">{} {} bp {}",
        seqid,
        seq.sequence.len(),
        topology
    );
    let mut lines = vec![header];
    if !seq.sequence.is_empty() {
        lines.extend(wrap_sequence(&seq.sequence.to_uppercase(), opts.line_width));
    }
    (lines.join("\n") + "\n", 1)
}

pub fn to_fastq(seq: &SequenceInput, opts: &ConversionOptions) -> (String, usize) {
    let seqid = sanitize_seqid(opts.seqid.as_deref().unwrap_or(&seq.name));
    let clean_seq: String = seq
        .sequence
        .chars()
        .filter(|c| !c.is_whitespace())
        .map(|c| c.to_ascii_uppercase())
        .collect();
    let seq_len = clean_seq.len();

    let mut qual_str = String::with_capacity(seq_len);
    for idx in 0..seq_len {
        let phred = seq
            .qualities
            .as_ref()
            .and_then(|q| q.get(idx))
            .copied()
            .unwrap_or(40)
            .min(93);
        qual_str.push((phred + 33) as char);
    }

    let header = if let Some(desc) = seq.description.as_deref().filter(|d| !d.trim().is_empty()) {
        format!("@{} {}", seqid, desc.trim())
    } else {
        format!("@{}", seqid)
    };

    let out = format!("{}\n{}\n+\n{}\n", header, clean_seq, qual_str);
    (out, 1)
}

pub fn to_table(seq: &SequenceInput, opts: &ConversionOptions, delimiter: char) -> (String, usize) {
    let seqid = sanitize_seqid(opts.seqid.as_deref().unwrap_or(&seq.name));
    let seq_len = seq.sequence.len();
    let sep = delimiter.to_string();

    let headers = [
        "Sequence",
        "Category",
        "Name",
        "Type",
        "Start_1bp",
        "End_1bp",
        "Length_bp",
        "Strand",
        "Color",
        "Subsequence",
        "Notes",
    ];
    let mut lines = vec![headers.join(&sep)];

    let items = collect_annotations(seq, opts);
    let count = items.len();

    for (idx, item) in items.iter().enumerate() {
        let f = item.feat;
        let strand = strand_symbol(f);
        let (s1, e1) = compute_1based_coords(f.start, f.end, seq_len, seq.circular);
        let len_bp = e1.saturating_sub(s1) + 1;
        let name = if f.name.trim().is_empty() {
            format!("{}_{}", item.kind, idx + 1)
        } else {
            f.name.trim().to_string()
        };
        let f_type = if f.feature_type.trim().is_empty() {
            if item.kind == "primer" {
                "primer_bind".to_string()
            } else {
                "misc_feature".to_string()
            }
        } else {
            f.feature_type.trim().to_string()
        };
        let subseq = extract_feature_subsequence(&seq.sequence, f.start, f.end, strand, seq.circular);
        let notes = extract_notes_text(&f.notes);
        let color = f.color.clone().unwrap_or_default();

        let cells = [
            seqid.clone(),
            item.kind.to_string(),
            name,
            f_type,
            s1.to_string(),
            e1.to_string(),
            len_bp.to_string(),
            strand.to_string(),
            color,
            subseq,
            notes,
        ];

        if delimiter == ',' {
            lines.push(
                cells
                    .iter()
                    .map(|c| escape_csv_cell(c))
                    .collect::<Vec<_>>()
                    .join(","),
            );
        } else {
            lines.push(
                cells
                    .iter()
                    .map(|c| c.replace(['\t', '\n', '\r'], " "))
                    .collect::<Vec<_>>()
                    .join("\t"),
            );
        }
    }

    (lines.join("\n") + "\n", count)
}

pub fn to_json_pretty(seq: &SequenceInput) -> (String, usize) {
    let text = serde_json::to_string_pretty(seq).unwrap_or_else(|_| "{}".to_string());
    let count = seq.features.len() + seq.primers.len() + seq.parts.len();
    (text + "\n", count)
}

