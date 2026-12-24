use super::*;

// ── File Readers / Parsers for Batch Conversion ─────────────────────────────

pub fn parse_sequence_text_rust(file_name: &str, raw_text: &str) -> Result<SequenceInput, String> {
    let lower = file_name.to_ascii_lowercase();
    let normalized = normalize_line_endings_and_bom(raw_text);
    let text = normalized.as_ref();
    let trimmed = text.trim_start();

    if lower.ends_with(".json") || trimmed.starts_with('{') {
        return parse_json_sequence(file_name, trimmed);
    }
    if lower.ends_with(".gff3")
        || lower.ends_with(".gff")
        || lower.ends_with(".gtf")
        || trimmed.starts_with("##gff-version")
    {
        return parse_gff_family(file_name, text);
    }
    if lower.ends_with(".bed") {
        return parse_bed_text(file_name, text);
    }
    if lower.ends_with(".embl") || lower.ends_with(".emb") || trimmed.starts_with("ID   ") {
        return parse_embl_text(file_name, text);
    }
    if lower.ends_with(".gb")
        || lower.ends_with(".gbk")
        || lower.ends_with(".gbff")
        || lower.ends_with(".genbank")
        || lower.ends_with(".ape")
        || trimmed.starts_with("LOCUS")
    {
        return parse_genbank_text(file_name, text);
    }
    if lower.ends_with(".fastq") || lower.ends_with(".fq") || trimmed.starts_with('@') {
        return parse_fastq_text(file_name, text);
    }
    if lower.ends_with(".fasta")
        || lower.ends_with(".fa")
        || lower.ends_with(".fna")
        || lower.ends_with(".faa")
        || trimmed.starts_with('>')
    {
        return parse_fasta_text(file_name, text);
    }

    // Fallback: treat raw text as sequence if mostly letters
    let clean: String = text.chars().filter(|c| c.is_ascii_alphabetic()).collect();
    if !clean.is_empty() {
        let base = Path::new(file_name)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Sequence")
            .to_string();
        return Ok(SequenceInput {
            name: base,
            sequence: clean,
            circular: false,
            features: vec![],
            primers: vec![],
            parts: vec![],
            description: None,
            qualities: None,
        });
    }

    Err(format!("Unable to recognize sequence format for '{}'", file_name))
}

pub(super) fn parse_json_sequence(file_name: &str, text: &str) -> Result<SequenceInput, String> {
    let val: serde_json::Value =
        serde_json::from_str(text).map_err(|e| format!("Invalid JSON: {}", e))?;
    let name = val
        .get("name")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| {
            Path::new(file_name)
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("Sequence")
                .to_string()
        });
    let sequence = val
        .get("sequence")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let circular = val.get("circular").and_then(|v| v.as_bool()).unwrap_or(true);

    let parse_list = |key: &str| -> Vec<FeatureInput> {
        let mut out = Vec::new();
        if let Some(v) = val.get(key) {
            match v {
                serde_json::Value::Array(arr) => {
                    for item in arr {
                        if let Ok(f) = serde_json::from_value::<FeatureInput>(item.clone()) {
                            out.push(f);
                        }
                    }
                }
                serde_json::Value::Object(map) => {
                    for (_, item) in map {
                        if let Ok(f) = serde_json::from_value::<FeatureInput>(item.clone()) {
                            out.push(f);
                        }
                    }
                }
                _ => {}
            }
        }
        out
    };

    Ok(SequenceInput {
        name,
        sequence,
        circular,
        features: parse_list("features"),
        primers: parse_list("primers"),
        parts: parse_list("parts"),
        description: val
            .get("description")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        qualities: val
            .get("qualities")
            .and_then(|v| serde_json::from_value::<Vec<u8>>(v.clone()).ok()),
    })
}

pub fn parse_fastq_text(file_name: &str, text: &str) -> Result<SequenceInput, String> {
    let normalized = normalize_line_endings_and_bom(text);
    let mut name = String::new();
    let mut description: Option<String> = None;
    let mut seq = String::new();
    let mut qual_raw = String::new();

    #[derive(PartialEq)]
    enum FastqState {
        SeekHeader,
        ReadSeq,
        ReadQual,
    }

    let mut state = FastqState::SeekHeader;
    for raw_line in normalized.lines() {
        let t = raw_line.trim();
        if t.is_empty() {
            continue;
        }
        match state {
            FastqState::SeekHeader => {
                if let Some(hdr) = t.strip_prefix('@') {
                    let hdr = hdr.trim();
                    let mut parts = hdr.splitn(2, char::is_whitespace);
                    name = parts
                        .next()
                        .filter(|s| !s.is_empty())
                        .unwrap_or("Sequence")
                        .to_string();
                    description = parts
                        .next()
                        .map(|d| d.trim().to_string())
                        .filter(|d| !d.is_empty());
                    state = FastqState::ReadSeq;
                } else {
                    return Err(format!("Invalid FASTQ header in '{}'", file_name));
                }
            }
            FastqState::ReadSeq => {
                if t.starts_with('+') {
                    if seq.is_empty() {
                        return Err(format!("Empty FASTQ sequence in '{}'", file_name));
                    }
                    state = FastqState::ReadQual;
                } else {
                    seq.extend(t.chars().filter(|c| !c.is_whitespace()).map(|c| c.to_ascii_uppercase()));
                }
            }
            FastqState::ReadQual => {
                // Stop if we reached the next FASTQ record after reading qualities for the first record
                if !qual_raw.is_empty() && qual_raw.len() >= seq.len() {
                    break;
                }
                qual_raw.extend(t.chars().filter(|c| !c.is_whitespace()));
                if qual_raw.len() >= seq.len() {
                    break;
                }
            }
        }
    }

    if state != FastqState::ReadQual || seq.is_empty() {
        return Err(format!("Invalid FASTQ format in '{}'", file_name));
    }

    let mut qualities: Vec<u8> = qual_raw
        .bytes()
        .take(seq.len())
        .map(|b| b.saturating_sub(33))
        .collect();
    if !qualities.is_empty() && qualities.len() < seq.len() {
        qualities.resize(seq.len(), 40);
    }

    Ok(SequenceInput {
        name,
        sequence: seq,
        circular: false,
        features: vec![],
        primers: vec![],
        parts: vec![],
        description,
        qualities: if qualities.is_empty() { None } else { Some(qualities) },
    })
}

pub fn parse_fasta_text(file_name: &str, text: &str) -> Result<SequenceInput, String> {
    let normalized = normalize_line_endings_and_bom(text);
    let mut name = String::new();
    let mut seq = String::new();
    let mut in_first = false;

    for line in normalized.lines() {
        let t = line.trim();
        if t.is_empty() {
            continue;
        }
        if let Some(rest) = t.strip_prefix('>') {
            if in_first {
                break;
            }
            in_first = true;
            name = rest.split_whitespace().next().unwrap_or("Sequence").to_string();
        } else {
            seq.push_str(&t.chars().filter(|c| !c.is_whitespace()).collect::<String>());
        }
    }

    if name.is_empty() {
        name = Path::new(file_name)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Sequence")
            .to_string();
    }

    Ok(SequenceInput {
        name,
        sequence: seq,
        circular: false,
        features: vec![],
        primers: vec![],
        parts: vec![],
        description: None,
        qualities: None,
    })
}

pub fn parse_gff_family(file_name: &str, text: &str) -> Result<SequenceInput, String> {
    let mut seqid = String::new();
    let mut circular = false;
    let mut features = Vec::new();
    let mut primers = Vec::new();
    let mut fasta_mode = false;
    let mut fasta_seq = String::new();
    let mut max_end = 0usize;
    let mut region_end = 0usize;

    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if trimmed == "##FASTA" {
            fasta_mode = true;
            continue;
        }
        if fasta_mode {
            if let Some(rest) = trimmed.strip_prefix('>') {
                if seqid.is_empty() {
                    seqid = rest.split_whitespace().next().unwrap_or("").to_string();
                }
            } else {
                fasta_seq.push_str(&trimmed.chars().filter(|c| !c.is_whitespace()).collect::<String>());
            }
            continue;
        }
        if let Some(region) = trimmed.strip_prefix("##sequence-region") {
            let parts: Vec<&str> = region.split_whitespace().collect();
            if parts.len() >= 3 {
                if seqid.is_empty() {
                    seqid = parts[0].to_string();
                }
                if let Ok(r_end) = parts[2].parse::<usize>() {
                    region_end = region_end.max(r_end);
                    max_end = max_end.max(r_end);
                }
            }
            continue;
        }
        if trimmed.starts_with('#') {
            continue;
        }

        let cols: Vec<&str> = trimmed.split('\t').collect();
        if cols.len() < 8 {
            continue;
        }
        if seqid.is_empty() {
            seqid = cols[0].to_string();
        }
        let f_type = cols[2].trim().to_string();
        let start1: usize = cols[3].trim().parse().unwrap_or(1).max(1);
        let end1: usize = cols[4].trim().parse().unwrap_or(start1).max(start1);
        max_end = max_end.max(end1);

        let strand = match cols[6].trim() {
            "-" => -1,
            _ => 1,
        };
        let attrs_raw = cols.get(8).copied().unwrap_or("");
        if attrs_raw.to_ascii_lowercase().contains("is_circular=true") {
            let f_type_lower = f_type.to_ascii_lowercase();
            if matches!(f_type_lower.as_str(), "region" | "chromosome" | "contig" | "plasmid" | "landmark" | "source") {
                circular = true;
                if f_type_lower == "region" {
                    region_end = region_end.max(end1);
                    continue;
                }
            }
        }

        let (feat_id, feat_name, color, note, gbkey, kind) = parse_gff_attributes(attrs_raw);
        let final_type = if !gbkey.is_empty() { gbkey } else { f_type.clone() };
        let final_name = if !feat_name.is_empty() {
            feat_name
        } else if !feat_id.is_empty() {
            feat_id.clone()
        } else {
            f_type.clone()
        };

        let mut start0 = start1 - 1;
        let mut end0 = end1 - 1;
        let seq_len = fasta_seq.len();
        if seq_len > 0 && end0 >= seq_len && circular {
            end0 %= seq_len;
            start0 %= seq_len;
        }

        let notes_json = if note.is_empty() {
            None
        } else {
            Some(serde_json::json!({ "note": [note] }))
        };

        let item = FeatureInput {
            id: if feat_id.is_empty() { None } else { Some(feat_id) },
            name: final_name,
            feature_type: final_type.clone(),
            start: start0,
            end: end0,
            strand,
            color: if color.is_empty() { None } else { Some(color) },
            notes: notes_json,
            forward: Some(strand >= 0),
        };

        if kind == "primer" || final_type.eq_ignore_ascii_case("primer_bind") {
            primers.push(item);
        } else {
            features.push(item);
        }
    }

    // Wrap/clamp coordinates cleanly using true FASTA length or ##sequence-region for circular GFF
    let effective_len = if !fasta_seq.is_empty() {
        fasta_seq.len()
    } else if circular && region_end > 0 {
        region_end
    } else {
        max_end
    };

    if fasta_seq.is_empty() && effective_len > 0 {
        // Annotation-only GFF: synthesize N-padded placeholder backbone so lengths remain valid
        fasta_seq = "N".repeat(effective_len);
    }

    if effective_len > 0 {
        for f in features.iter_mut().chain(primers.iter_mut()) {
            if circular {
                if f.start >= effective_len {
                    f.start %= effective_len;
                }
                if f.end >= effective_len {
                    f.end %= effective_len;
                }
            } else {
                f.start = f.start.min(effective_len - 1);
                f.end = f.end.min(effective_len - 1);
            }
        }
    }

    if seqid.is_empty() {
        seqid = Path::new(file_name)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Sequence")
            .to_string();
    }

    Ok(SequenceInput {
        name: seqid,
        sequence: fasta_seq,
        circular,
        features,
        primers,
        parts: vec![],
        description: None,
        qualities: None,
    })
}

pub(super) fn parse_gff_attributes(raw: &str) -> (String, String, String, String, String, String) {
    let mut id = String::new();
    let mut name = String::new();
    let mut color = String::new();
    let mut note = String::new();
    let mut gbkey = String::new();
    let mut kind = String::new();

    for part in raw.split(';') {
        let p = part.trim();
        if p.is_empty() {
            continue;
        }
        if let Some((k, v)) = p.split_once('=') {
            let val = unescape_gff3(v.trim());
            match k.trim().to_ascii_lowercase().as_str() {
                "id" => id = val,
                "name" | "gene" | "locus_tag" => {
                    if name.is_empty() || k.trim().eq_ignore_ascii_case("name") {
                        name = val;
                    }
                }
                "color" => color = val,
                "note" | "product" => {
                    if note.is_empty() {
                        note = val;
                    }
                }
                "gbkey" => gbkey = val,
                "vek_kind" => kind = val,
                _ => {}
            }
        } else if let Some((k, v)) = p.split_once(' ') {
            // GFF2 / GTF key "value"
            let val = v.trim().trim_matches('"').to_string();
            match k.trim().to_ascii_lowercase().as_str() {
                "gene_id" => {
                    if id.is_empty() {
                        id = val.clone();
                    }
                    if name.is_empty() {
                        name = val;
                    }
                }
                "gene_name" | "sequence" | "name" => name = val,
                "note" => note = val,
                "kind" => kind = val,
                _ => {}
            }
        }
    }

    (id, name, color, note, gbkey, kind)
}

pub fn parse_bed_text(file_name: &str, text: &str) -> Result<SequenceInput, String> {
    let mut seqid = String::new();
    let mut features = Vec::new();
    let mut max_end = 0usize;

    for (idx, line) in text.lines().enumerate() {
        let t = line.trim();
        if t.is_empty() || t.starts_with('#') || t.starts_with("track ") || t.starts_with("browser ") {
            continue;
        }
        let cols: Vec<&str> = t.split('\t').collect();
        if cols.len() < 3 {
            continue;
        }
        if seqid.is_empty() {
            seqid = cols[0].trim().to_string();
        }
        let start0: usize = cols[1].trim().parse().unwrap_or(0);
        let end_half_open: usize = cols[2].trim().parse().unwrap_or(start0 + 1);
        max_end = max_end.max(end_half_open);
        let end0 = end_half_open.saturating_sub(1).max(start0);

        let name = cols
            .get(3)
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty() && s != ".")
            .unwrap_or_else(|| format!("region_{}", idx + 1));
        let strand = match cols.get(5).map(|s| s.trim()) {
            Some("-") => -1,
            _ => 1,
        };
        let color = cols.get(8).and_then(|rgb| rgb_str_to_hex(rgb.trim()));

        features.push(FeatureInput {
            id: Some(format!("bed_{}", idx + 1)),
            name,
            feature_type: "misc_feature".to_string(),
            start: start0,
            end: end0,
            strand,
            color,
            notes: None,
            forward: Some(strand >= 0),
        });
    }

    if seqid.is_empty() {
        seqid = Path::new(file_name)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Sequence")
            .to_string();
    }

    Ok(SequenceInput {
        name: seqid,
        sequence: "N".repeat(max_end),
        circular: false,
        features,
        primers: vec![],
        parts: vec![],
        description: None,
        qualities: None,
    })
}

pub(super) fn rgb_str_to_hex(rgb: &str) -> Option<String> {
    let parts: Vec<&str> = rgb.split(',').collect();
    if parts.len() != 3 {
        return None;
    }
    let r: u8 = parts[0].trim().parse().ok()?;
    let g: u8 = parts[1].trim().parse().ok()?;
    let b: u8 = parts[2].trim().parse().ok()?;
    Some(format!("#{:02x}{:02x}{:02x}", r, g, b))
}

pub fn parse_embl_text(file_name: &str, text: &str) -> Result<SequenceInput, String> {
    let mut name = String::new();
    let mut circular = false;
    let mut seq = String::new();
    let mut description = String::new();
    let mut features = Vec::new();
    let mut in_seq = false;

    let mut cur_type: Option<String> = None;
    let mut cur_loc = String::new();
    let mut cur_quals: HashMap<String, String> = HashMap::new();

    let flush_feature = |cur_type: &mut Option<String>,
                         cur_loc: &mut String,
                         cur_quals: &mut HashMap<String, String>,
                         features: &mut Vec<FeatureInput>| {
        if let Some(ftype) = cur_type.take() {
            if ftype != "source" {
                if let Some((start0, end0, strand)) = parse_flatfile_location(cur_loc) {
                    let fname = cur_quals
                        .get("label")
                        .or_else(|| cur_quals.get("gene"))
                        .or_else(|| cur_quals.get("product"))
                        .cloned()
                        .unwrap_or_else(|| ftype.clone());
                    let note = cur_quals.get("note").cloned();
                    features.push(FeatureInput {
                        id: None,
                        name: fname,
                        feature_type: ftype,
                        start: start0,
                        end: end0,
                        strand,
                        color: None,
                        notes: note.map(|n| serde_json::json!({ "note": [n] })),
                        forward: Some(strand >= 0),
                    });
                }
            }
        }
        cur_loc.clear();
        cur_quals.clear();
    };

    for line in text.lines() {
        if line.starts_with("//") {
            flush_feature(&mut cur_type, &mut cur_loc, &mut cur_quals, &mut features);
            break;
        }
        if in_seq {
            seq.push_str(&line.chars().filter(|c| c.is_ascii_alphabetic()).collect::<String>());
            continue;
        }
        if line.starts_with("ID   ") {
            let body = line[5..].trim();
            name = body
                .split(';')
                .next()
                .unwrap_or("")
                .trim()
                .to_string();
            circular = body.to_ascii_lowercase().contains("circular");
        } else if line.starts_with("DE   ") {
            if !description.is_empty() {
                description.push(' ');
            }
            description.push_str(line[5..].trim());
        } else if line.starts_with("SQ   ") {
            flush_feature(&mut cur_type, &mut cur_loc, &mut cur_quals, &mut features);
            in_seq = true;
        } else if line.starts_with("FT   ") {
            let rest = &line[5..];
            let (col_key, col_loc) = split_at_char_limit(rest, 15);
            if !col_loc.is_empty() && !col_key.trim().is_empty() {
                flush_feature(&mut cur_type, &mut cur_loc, &mut cur_quals, &mut features);
                cur_type = Some(col_key.trim().to_string());
                cur_loc.push_str(col_loc.trim());
            } else {
                let q = rest.trim();
                if let Some(stripped) = q.strip_prefix('/') {
                    if let Some((k, v)) = stripped.split_once('=') {
                        cur_quals.insert(k.trim().to_string(), v.trim().trim_matches('"').to_string());
                    }
                } else if !cur_quals.is_empty() {
                    // ignore wrapped qualifier text for brevity
                } else {
                    cur_loc.push_str(q);
                }
            }
        }
    }

    if name.is_empty() {
        name = Path::new(file_name)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Sequence")
            .to_string();
    }

    Ok(SequenceInput {
        name,
        sequence: seq.to_uppercase(),
        circular,
        features,
        primers: vec![],
        parts: vec![],
        description: if description.is_empty() { None } else { Some(description) },
        qualities: None,
    })
}

pub fn parse_genbank_text(file_name: &str, text: &str) -> Result<SequenceInput, String> {
    let mut name = String::new();
    let mut circular = false;
    let mut seq = String::new();
    let mut description = String::new();
    let mut features = Vec::new();
    let mut primers = Vec::new();
    let mut in_features = false;
    let mut in_origin = false;

    let mut cur_type: Option<String> = None;
    let mut cur_loc = String::new();
    let mut cur_quals: HashMap<String, String> = HashMap::new();

    let flush_feature = |cur_type: &mut Option<String>,
                         cur_loc: &mut String,
                         cur_quals: &mut HashMap<String, String>,
                         features: &mut Vec<FeatureInput>,
                         primers: &mut Vec<FeatureInput>| {
        if let Some(ftype) = cur_type.take() {
            if ftype != "source" {
                if let Some((start0, end0, strand)) = parse_flatfile_location(cur_loc) {
                    let fname = cur_quals
                        .get("label")
                        .or_else(|| cur_quals.get("gene"))
                        .or_else(|| cur_quals.get("product"))
                        .cloned()
                        .unwrap_or_else(|| ftype.clone());
                    let color = cur_quals.get("ApEinfo_fwdcolor").cloned();
                    let note = cur_quals.get("note").cloned();
                    let feat = FeatureInput {
                        id: None,
                        name: fname,
                        feature_type: ftype.clone(),
                        start: start0,
                        end: end0,
                        strand,
                        color,
                        notes: note.map(|n| serde_json::json!({ "note": [n] })),
                        forward: Some(strand >= 0),
                    };
                    if ftype.eq_ignore_ascii_case("primer_bind") {
                        primers.push(feat);
                    } else {
                        features.push(feat);
                    }
                }
            }
        }
        cur_loc.clear();
        cur_quals.clear();
    };

    for line in text.lines() {
        if line.starts_with("//") {
            flush_feature(&mut cur_type, &mut cur_loc, &mut cur_quals, &mut features, &mut primers);
            break;
        }
        if in_origin {
            seq.push_str(&line.chars().filter(|c| c.is_ascii_alphabetic()).collect::<String>());
            continue;
        }
        if line.starts_with("LOCUS") {
            let parts: Vec<&str> = line.split_whitespace().collect();
            if parts.len() >= 2 {
                name = parts[1].to_string();
            }
            circular = line.to_ascii_lowercase().contains("circular");
        } else if line.starts_with("DEFINITION") {
            description = line[10..].trim().trim_end_matches('.').to_string();
        } else if line.starts_with("FEATURES") {
            in_features = true;
        } else if line.starts_with("ORIGIN") {
            flush_feature(&mut cur_type, &mut cur_loc, &mut cur_quals, &mut features, &mut primers);
            in_features = false;
            in_origin = true;
        } else if in_features && line.starts_with("     ") {
            let rest = &line[5..];
            let (col_key, col_loc) = split_at_char_limit(rest, 16);
            if !col_loc.is_empty() && !col_key.trim().is_empty() {
                flush_feature(&mut cur_type, &mut cur_loc, &mut cur_quals, &mut features, &mut primers);
                cur_type = Some(col_key.trim().to_string());
                cur_loc.push_str(col_loc.trim());
            } else {
                let q = rest.trim();
                if let Some(stripped) = q.strip_prefix('/') {
                    if let Some((k, v)) = stripped.split_once('=') {
                        cur_quals.insert(k.trim().to_string(), v.trim().trim_matches('"').to_string());
                    }
                } else if cur_quals.is_empty() && !q.is_empty() {
                    cur_loc.push_str(q);
                }
            }
        } else if in_features && !line.trim().is_empty() && !line.starts_with(' ') {
            flush_feature(&mut cur_type, &mut cur_loc, &mut cur_quals, &mut features, &mut primers);
            in_features = false;
        }
    }

    if name.is_empty() {
        name = Path::new(file_name)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Sequence")
            .to_string();
    }

    Ok(SequenceInput {
        name,
        sequence: seq.to_uppercase(),
        circular,
        features,
        primers,
        parts: vec![],
        description: if description.is_empty() { None } else { Some(description) },
        qualities: None,
    })
}

pub(super) fn parse_flatfile_location(loc: &str) -> Option<(usize, usize, i32)> {
    let mut s = loc.trim();
    let strand = if s.contains("complement(") { -1 } else { 1 };

    // Strip outer wrappers when present
    loop {
        let next = if let Some(inner) = s.strip_prefix("complement(").and_then(|v| v.strip_suffix(')')) {
            inner.trim()
        } else if let Some(inner) = s.strip_prefix("join(").and_then(|v| v.strip_suffix(')')) {
            inner.trim()
        } else if let Some(inner) = s.strip_prefix("order(").and_then(|v| v.strip_suffix(')')) {
            inner.trim()
        } else {
            break;
        };
        s = next;
    }

    // Extract numeric coordinates segment-by-segment, ignoring remote accession prefixes (e.g., NC_000913.3:10..20)
    let mut nums = Vec::new();
    for seg in s.split(',') {
        let coord_part = seg.rsplit(':').next().unwrap_or(seg);
        let mut cur = String::new();
        for ch in coord_part.chars() {
            if ch.is_ascii_digit() {
                cur.push(ch);
            } else if !cur.is_empty() {
                if let Ok(v) = cur.parse::<usize>() {
                    nums.push(v);
                }
                cur.clear();
            }
        }
        if !cur.is_empty() {
            if let Ok(v) = cur.parse::<usize>() {
                nums.push(v);
            }
        }
    }

    if nums.is_empty() {
        return None;
    }
    let start1 = nums[0].max(1);
    let end1 = (*nums.last().unwrap_or(&start1)).max(1);
    Some((start1 - 1, end1 - 1, strand))
}

