use super::*;

pub fn candidate_json_paths() -> Vec<PathBuf> {
    let mut paths = Vec::new();
    // 1. User-managed app data directory (preferred for AGPLv3 non-bundled workflow)
    if let Some(managed) = crate::tool_manager::managed_feature_db_path() {
        paths.push(managed);
    }
    // 2. Relative to executable (optional local placement)
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            paths.push(dir.join("data").join("auto_annotate_features.json"));
            paths.push(dir.join("auto_annotate_features.json"));
            if let Some(parent) = dir.parent() {
                paths.push(parent.join("Resources").join("data").join("auto_annotate_features.json"));
            }
        }
    }
    // 3. Development working directory paths
    if let Ok(cwd) = std::env::current_dir() {
        paths.push(cwd.join("data").join("auto_annotate_features.json"));
        paths.push(cwd.join("src-tauri").join("data").join("auto_annotate_features.json"));
        paths.push(cwd.join("..").join("src-tauri").join("data").join("auto_annotate_features.json"));
    }
    paths
}

pub fn find_installed_feature_db_path() -> Option<PathBuf> {
    candidate_json_paths().into_iter().find(|p| p.is_file())
}

pub fn validate_feature_db_json(text: &str) -> Result<(), String> {
    let db = serde_json::from_str::<FeatureDbFile>(text)
        .map_err(|e| format!("Invalid auto-annotate database JSON: {}", e))?;
    if db.dna_features.is_empty() && db.protein_features.is_empty() {
        return Err("Feature database contains no DNA or protein features.".to_string());
    }
    Ok(())
}

fn looks_like_protein_seq(seq: &str, ext: &str) -> bool {
    if ext == "faa" {
        return true;
    }
    let clean: Vec<u8> = seq
        .bytes()
        .filter(|b| b.is_ascii_alphabetic())
        .map(|b| b.to_ascii_uppercase())
        .collect();
    if clean.is_empty() {
        return false;
    }
    let prot_only = clean
        .iter()
        .filter(|&&b| matches!(b, b'E' | b'F' | b'I' | b'L' | b'P' | b'Q' | b'Z' | b'J'))
        .count();
    prot_only > 0
}

fn parse_delimited_rows(text: &str, delim: char) -> Vec<Vec<String>> {
    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut row: Vec<String> = Vec::new();
    let mut cur = String::new();
    let mut in_quotes = false;
    let mut chars = text.chars().peekable();

    let is_comment_or_empty = |r: &[String]| -> bool {
        if r.is_empty() {
            return true;
        }
        if r.len() == 1 {
            let trimmed = r[0].trim();
            return trimmed.is_empty() || trimmed.starts_with('#');
        }
        r.iter().all(|c| c.trim().is_empty())
    };

    while let Some(c) = chars.next() {
        if in_quotes {
            if c == '"' {
                if chars.peek() == Some(&'"') {
                    cur.push('"');
                    chars.next();
                } else {
                    in_quotes = false;
                }
            } else {
                cur.push(c);
            }
        } else if c == '"' && cur.trim().is_empty() {
            cur.clear();
            in_quotes = true;
        } else if c == delim {
            row.push(cur.trim().to_string());
            cur.clear();
        } else if c == '\r' || c == '\n' {
            if c == '\r' && chars.peek() == Some(&'\n') {
                chars.next();
            }
            row.push(cur.trim().to_string());
            cur.clear();
            if !is_comment_or_empty(&row) {
                rows.push(std::mem::take(&mut row));
            } else {
                row.clear();
            }
        } else {
            cur.push(c);
        }
    }

    if !cur.is_empty() || !row.is_empty() {
        row.push(cur.trim().to_string());
        if !is_comment_or_empty(&row) {
            rows.push(row);
        }
    }
    rows
}

fn parse_csv_or_tsv_features(text: &str, delim: char, source_label: &str) -> Result<FeatureDbFile, String> {
    let rows = parse_delimited_rows(text, delim);
    if rows.len() < 2 {
        return Err("CSV/TSV annotation file must have a header row and at least one feature row.".to_string());
    }

    let headers: Vec<String> = rows[0]
        .iter()
        .map(|h| h.to_ascii_lowercase().replace([' ', '-'], "_"))
        .collect();

    let find_col = |names: &[&str]| -> Option<usize> {
        headers.iter().position(|h| names.contains(&h.as_str()))
    };

    let name_col = find_col(&["name", "feature", "feature_name", "label", "gene", "id"]);
    let seq_col = find_col(&["seq", "sequence", "dna", "protein", "aa", "bases"]);
    let Some(seq_idx) = seq_col else {
        return Err(
            "CSV/TSV annotation file requires a 'sequence' (or 'seq') column containing bases or amino acids."
                .to_string(),
        );
    };
    let name_idx = name_col.unwrap_or(0);
    let type_col = find_col(&["feature_type", "type", "category"]);
    let color_col = find_col(&["color", "colour"]);
    let source_col = find_col(&["source", "origin", "database"]);
    let blurb_col = find_col(&["blurb", "notes", "note", "description", "desc"]);
    let aliases_col = find_col(&["aliases", "alias"]);
    let priority_col = find_col(&["priority"]);
    let kind_col = find_col(&["kind", "mol_type", "molecule", "seq_type"]);

    let mut dna_features = Vec::new();
    let mut protein_features = Vec::new();

    for (row_num, cols) in rows.iter().skip(1).enumerate() {
        let raw_seq: String = cols
            .get(seq_idx)
            .map(|s| s.chars().filter(|c| !c.is_whitespace()).collect())
            .unwrap_or_default();
        if raw_seq.is_empty() {
            continue;
        }
        let name = cols
            .get(name_idx)
            .filter(|s| !s.is_empty())
            .cloned()
            .unwrap_or_else(|| format!("Feature_{}", row_num + 1));
        let ftype = type_col
            .and_then(|i| cols.get(i))
            .filter(|s| !s.is_empty())
            .cloned()
            .unwrap_or_else(|| "misc_feature".to_string());
        let src = source_col
            .and_then(|i| cols.get(i))
            .filter(|s| !s.is_empty())
            .cloned()
            .unwrap_or_else(|| source_label.to_string());
        let blurb = blurb_col
            .and_then(|i| cols.get(i))
            .cloned()
            .unwrap_or_default();
        let priority = priority_col
            .and_then(|i| cols.get(i))
            .and_then(|s| s.parse::<i32>().ok())
            .unwrap_or(1);
        let kind_hint = kind_col
            .and_then(|i| cols.get(i))
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        let is_protein = kind_hint.contains("prot")
            || kind_hint == "aa"
            || (kind_hint.is_empty() && looks_like_protein_seq(&raw_seq, ""));

        if is_protein {
            let color = color_col
                .and_then(|i| cols.get(i))
                .filter(|s| !s.is_empty())
                .cloned()
                .unwrap_or_else(|| "#22c55e".to_string());
            protein_features.push(ProteinFeature {
                id: format!("csv_prot:{}", row_num + 1),
                name,
                feature_type: if ftype == "misc_feature" { "CDS".to_string() } else { ftype },
                seq: raw_seq.to_ascii_uppercase(),
                blurb,
                color,
                source: src,
                priority,
            });
        } else {
            let color = color_col
                .and_then(|i| cols.get(i))
                .filter(|s| !s.is_empty())
                .cloned()
                .unwrap_or_else(|| "#38bdf8".to_string());
            let aliases = aliases_col
                .and_then(|i| cols.get(i))
                .map(|s| {
                    s.split([',', ';', '|'])
                        .map(|a| a.trim().to_string())
                        .filter(|a| !a.is_empty())
                        .collect()
                })
                .unwrap_or_default();
            dna_features.push(DnaFeature {
                id: format!("csv_dna:{}", row_num + 1),
                name,
                feature_type: ftype,
                seq: raw_seq.to_ascii_uppercase(),
                blurb,
                color,
                source: src,
                priority,
                aliases,
            });
        }
    }

    if dna_features.is_empty() && protein_features.is_empty() {
        return Err("No valid feature sequences were found in the CSV/TSV file.".to_string());
    }

    Ok(FeatureDbFile {
        metadata: RawMetadata {
            sources: vec![source_label.to_string()],
            snapgene_version: "custom".to_string(),
            fpbase_version: "custom".to_string(),
            dna_count: dna_features.len(),
            protein_count: protein_features.len(),
        },
        dna_features,
        protein_features,
    })
}

fn parse_fasta_features(text: &str, ext: &str, source_label: &str) -> Result<FeatureDbFile, String> {
    let mut dna_features = Vec::new();
    let mut protein_features = Vec::new();

    let mut cur_header = String::new();
    let mut cur_seq = String::new();

    let flush_record = |header: &str,
                        seq: &str,
                        dna_out: &mut Vec<DnaFeature>,
                        prot_out: &mut Vec<ProteinFeature>| {
        if seq.is_empty() {
            return;
        }
        let h = header.trim().trim_start_matches('>');
        let mut parts = h.split('|').map(|p| p.trim());
        let first = parts.next().unwrap_or("");
        let (name, rest_desc) = match first.split_once(char::is_whitespace) {
            Some((n, r)) => (n.trim().to_string(), r.trim().to_string()),
            None => (first.to_string(), String::new()),
        };
        let second = parts.next().unwrap_or("").to_string();
        let third = parts.next().unwrap_or("").to_string();
        let feat_name = if name.is_empty() {
            format!("Feature_{}", dna_out.len() + prot_out.len() + 1)
        } else {
            name
        };
        let feat_type = if !second.is_empty() {
            second
        } else {
            "misc_feature".to_string()
        };
        let blurb = if !third.is_empty() { third } else { rest_desc };

        if looks_like_protein_seq(seq, ext) {
            prot_out.push(ProteinFeature {
                id: format!("fasta_prot:{}", prot_out.len() + 1),
                name: feat_name,
                feature_type: if feat_type == "misc_feature" { "CDS".to_string() } else { feat_type },
                seq: seq.to_ascii_uppercase(),
                blurb,
                color: "#22c55e".to_string(),
                source: source_label.to_string(),
                priority: 1,
            });
        } else {
            dna_out.push(DnaFeature {
                id: format!("fasta_dna:{}", dna_out.len() + 1),
                name: feat_name,
                feature_type: feat_type,
                seq: seq.to_ascii_uppercase(),
                blurb,
                color: "#38bdf8".to_string(),
                source: source_label.to_string(),
                priority: 1,
                aliases: vec![],
            });
        }
    };

    for raw_line in text.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        if line.starts_with('>') {
            flush_record(&cur_header, &cur_seq, &mut dna_features, &mut protein_features);
            cur_header = line.to_string();
            cur_seq.clear();
        } else {
            cur_seq.extend(line.chars().filter(|c| !c.is_whitespace()));
        }
    }
    flush_record(&cur_header, &cur_seq, &mut dna_features, &mut protein_features);

    if dna_features.is_empty() && protein_features.is_empty() {
        return Err("No FASTA feature records found in uploaded file.".to_string());
    }

    Ok(FeatureDbFile {
        metadata: RawMetadata {
            sources: vec![source_label.to_string()],
            snapgene_version: "custom".to_string(),
            fpbase_version: "custom".to_string(),
            dna_count: dna_features.len(),
            protein_count: protein_features.len(),
        },
        dna_features,
        protein_features,
    })
}

fn parse_annotated_seq_features(file_name: &str, text: &str) -> Result<FeatureDbFile, String> {
    let seq_in = crate::converter::parse_sequence_text_rust(file_name, text)?;
    let bases: Vec<char> = seq_in.sequence.chars().collect();
    let seq_len = bases.len();
    if seq_len == 0 {
        return Err("Annotated sequence file has no bases to extract feature sequences from.".to_string());
    }

    let mut dna_features = Vec::new();
    for (idx, feat) in seq_in.features.iter().chain(seq_in.parts.iter()).enumerate() {
        if feat.start >= seq_len || feat.end >= seq_len {
            continue;
        }
        let raw_sub: String = if feat.start <= feat.end {
            bases[feat.start..=feat.end].iter().collect()
        } else if seq_in.circular {
            bases[feat.start..]
                .iter()
                .chain(bases[..=feat.end].iter())
                .collect()
        } else {
            continue;
        };
        if raw_sub.is_empty() {
            continue;
        }
        let oriented = if feat.strand < 0 || feat.forward == Some(false) {
            reverse_complement_str(&raw_sub)
        } else {
            raw_sub
        };
        dna_features.push(DnaFeature {
            id: feat
                .id
                .clone()
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| format!("seqfeat:{}", idx + 1)),
            name: if feat.name.trim().is_empty() {
                format!("Feature_{}", idx + 1)
            } else {
                feat.name.trim().to_string()
            },
            feature_type: if feat.feature_type.trim().is_empty() {
                "misc_feature".to_string()
            } else {
                feat.feature_type.trim().to_string()
            },
            seq: oriented.to_ascii_uppercase(),
            blurb: crate::converter::extract_notes_text(&feat.notes),
            color: feat
                .color
                .clone()
                .filter(|c| !c.trim().is_empty())
                .unwrap_or_else(|| "#38bdf8".to_string()),
            source: format!("Uploaded ({})", file_name),
            priority: 1,
            aliases: vec![],
        });
    }

    if dna_features.is_empty() {
        return Err(format!(
            "No annotated features with valid sequence coordinates found in '{}'.",
            file_name
        ));
    }

    Ok(FeatureDbFile {
        metadata: RawMetadata {
            sources: vec![format!("Uploaded ({})", file_name)],
            snapgene_version: "custom".to_string(),
            fpbase_version: "custom".to_string(),
            dna_count: dna_features.len(),
            protein_count: 0,
        },
        dna_features,
        protein_features: vec![],
    })
}

pub fn parse_feature_db_any_format(file_name: &str, raw_text: &str) -> Result<String, String> {
    let normalized = crate::seq_core::normalize_line_endings_and_bom(raw_text);
    let text = normalized.as_ref();
    let trimmed = text.trim_start();
    let ext = PathBuf::from(file_name)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    if ext == "json" || trimmed.starts_with('{') {
        validate_feature_db_json(text)?;
        return Ok(text.to_string());
    }

    let db = match ext.as_str() {
        "csv" => parse_csv_or_tsv_features(text, ',', &format!("CSV ({})", file_name))?,
        "tsv" => parse_csv_or_tsv_features(text, '\t', &format!("TSV ({})", file_name))?,
        "fasta" | "fa" | "fna" | "faa" => {
            parse_fasta_features(text, &ext, &format!("FASTA ({})", file_name))?
        }
        "gb" | "gbk" | "genbank" | "ape" | "embl" | "emb" | "gff" | "gff3" | "gtf" | "bed" => {
            parse_annotated_seq_features(file_name, text)?
        }
        _ => {
            if trimmed.starts_with('>') {
                parse_fasta_features(text, &ext, &format!("FASTA ({})", file_name))?
            } else if text.lines().next().map(|l| l.contains('\t')).unwrap_or(false) {
                parse_csv_or_tsv_features(text, '\t', &format!("TSV ({})", file_name))?
            } else if text.lines().next().map(|l| l.contains(',')).unwrap_or(false) {
                parse_csv_or_tsv_features(text, ',', &format!("CSV ({})", file_name))?
            } else {
                return Err(format!(
                    "Unsupported annotation format '{}'. Supported formats: .json, .csv, .tsv, .fasta/.fa/.faa, .gb/.gbk/.ape, .embl, .gff3/.gff/.gtf, .bed.",
                    file_name
                ));
            }
        }
    };

    serde_json::to_string(&db)
        .map_err(|e| format!("Failed to serialize parsed annotation database: {}", e))
}

pub fn merge_feature_db_json(existing_text: &str, incoming_text: &str) -> Result<(String, usize, usize), String> {
    let mut base = serde_json::from_str::<FeatureDbFile>(existing_text)
        .map_err(|e| format!("Existing feature database is invalid JSON: {}", e))?;
    let incoming = serde_json::from_str::<FeatureDbFile>(incoming_text)
        .map_err(|e| format!("Uploaded feature database is invalid JSON: {}", e))?;
    if incoming.dna_features.is_empty() && incoming.protein_features.is_empty() {
        return Err("Uploaded feature database contains no DNA or protein features.".to_string());
    }

    let mut seen_dna: HashSet<(String, String)> = base
        .dna_features
        .iter()
        .map(|f| (f.name.trim().to_ascii_lowercase(), f.seq.trim().to_ascii_uppercase()))
        .collect();
    let mut added_dna = 0usize;
    for feat in incoming.dna_features {
        let key = (feat.name.trim().to_ascii_lowercase(), feat.seq.trim().to_ascii_uppercase());
        if seen_dna.insert(key) {
            base.dna_features.push(feat);
            added_dna += 1;
        }
    }

    let mut seen_prot: HashSet<(String, String)> = base
        .protein_features
        .iter()
        .map(|f| (f.name.trim().to_ascii_lowercase(), f.seq.trim().to_ascii_uppercase()))
        .collect();
    let mut added_prot = 0usize;
    for feat in incoming.protein_features {
        let key = (feat.name.trim().to_ascii_lowercase(), feat.seq.trim().to_ascii_uppercase());
        if seen_prot.insert(key) {
            base.protein_features.push(feat);
            added_prot += 1;
        }
    }

    for src in incoming.metadata.sources {
        if !base.metadata.sources.contains(&src) {
            base.metadata.sources.push(src);
        }
    }
    base.metadata.dna_count = base.dna_features.len();
    base.metadata.protein_count = base.protein_features.len();

    let merged = serde_json::to_string(&base)
        .map_err(|e| format!("Failed to serialize merged feature database: {}", e))?;
    Ok((merged, added_dna, added_prot))
}

pub fn reload_feature_library() {
    if let Ok(mut slot) = FEATURE_LIBRARY.write() {
        *slot = None;
    }
}

pub(super) fn load_feature_library() -> Result<FeatureLibrary, String> {
    let mut parsed: Option<FeatureDbFile> = None;
    for path in candidate_json_paths() {
        if path.is_file() {
            if let Ok(text) = fs::read_to_string(&path) {
                if let Ok(db) = serde_json::from_str::<FeatureDbFile>(&text) {
                    parsed = Some(db);
                    break;
                }
            }
        }
    }
    let db = parsed.ok_or_else(|| {
        "DATABASE_NOT_INSTALLED: Auto-Annotate feature database (auto_annotate_features.json) is not installed. Import a local JSON database via External Tools & Databases."
            .to_string()
    })?;
    compile_feature_library(db)
}

pub(super) fn compile_feature_library(mut db: FeatureDbFile) -> Result<FeatureLibrary, String> {
    // Move sequences into compact byte/AA vectors and drop duplicate Strings from feature metadata
    let dna_seqs: Vec<Vec<u8>> = db
        .dna_features
        .iter_mut()
        .map(|f| {
            let s = std::mem::take(&mut f.seq);
            let mut bytes = s.into_bytes();
            bytes.make_ascii_uppercase();
            bytes
        })
        .collect();

    let protein_aas: Vec<Vec<u8>> = db
        .protein_features
        .iter_mut()
        .map(|f| {
            let s = std::mem::take(&mut f.seq);
            s.bytes().map(aa_to_idx).collect()
        })
        .collect();

    let mut special_dna_indices = Vec::new();
    let mut k10_items = Vec::with_capacity(1_200_000);
    let mut short_k6_items = Vec::new();

    for (idx, seq) in dna_seqs.iter().enumerate() {
        let feat_idx = idx as u32;
        let concrete_count = seq.iter().filter(|&&b| base_to_2bit(b).is_some()).count();
        // Skip generic wildcard patterns like "NNNNNNNN..." ("clonal barcode") or "TAN22TGC" ("shRNA")
        if concrete_count < 6 || (concrete_count * 4) < (seq.len() * 3) {
            continue;
        }
        let has_ambiguity = concrete_count < seq.len();
        if !has_ambiguity && seq.len() < DNA_K {
            special_dna_indices.push(idx);
        }

        if seq.len() < 24 && seq.len() >= SHORT_K && !has_ambiguity {
            emit_dna_kmers(seq, SHORT_K, |pos, kmer| {
                short_k6_items.push((kmer, Posting { feat_idx, pos: pos as u32 }));
            });
        }

        if seq.len() >= DNA_K {
            let mask = DNA_BUCKETS - 1;
            let mut kmer = 0usize;
            let mut run = 0usize;
            for (i, &b) in seq.iter().enumerate() {
                if let Some(bit) = base_to_2bit(b) {
                    kmer = ((kmer << 2) | bit) & mask;
                    run += 1;
                    if run >= DNA_K {
                        let start_pos = i + 1 - DNA_K;
                        k10_items.push((kmer, Posting { feat_idx, pos: start_pos as u32 }));
                    }
                } else {
                    kmer = 0;
                    run = 0;
                }
            }
        }
    }

    let dna_k10_index = CsrIndex::from_slice(DNA_BUCKETS, &k10_items);
    drop(k10_items);
    let short_k6_index = CsrIndex::from_slice(SHORT_BUCKETS, &short_k6_items);
    drop(short_k6_items);

    let mut prot_items = Vec::with_capacity(240_000);
    for (idx, aas) in protein_aas.iter().enumerate() {
        if aas.len() < PROT_K {
            continue;
        }
        let feat_idx = idx as u32;
        for i in 0..=(aas.len() - PROT_K) {
            if let Some(bucket) = encode_prot_kmer(&aas[i..i + PROT_K]) {
                prot_items.push((bucket, Posting { feat_idx, pos: i as u32 }));
            }
        }
    }
    let prot_k4_index = CsrIndex::from_slice(PROT_BUCKETS, &prot_items);
    drop(prot_items);

    Ok(FeatureLibrary {
        metadata: db.metadata,
        dna_features: db.dna_features,
        dna_seqs,
        protein_features: db.protein_features,
        protein_aas,
        dna_k10_index,
        short_k6_index,
        special_dna_indices,
        prot_k4_index,
    })
}

pub(super) fn get_library() -> Result<std::sync::Arc<FeatureLibrary>, String> {
    if let Ok(guard) = FEATURE_LIBRARY.read() {
        if let Some(Ok(arc)) = guard.as_ref() {
            return Ok(std::sync::Arc::clone(arc));
        }
    }
    let mut guard = FEATURE_LIBRARY
        .write()
        .map_err(|_| "Feature library lock poisoned.".to_string())?;
    if let Some(Ok(arc)) = guard.as_ref() {
        return Ok(std::sync::Arc::clone(arc));
    }
    let loaded = load_feature_library().map(std::sync::Arc::new)?;
    *guard = Some(Ok(std::sync::Arc::clone(&loaded)));
    Ok(loaded)
}

