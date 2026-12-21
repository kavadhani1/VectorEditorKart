use super::*;

pub fn get_library_stats(db_path: &Path) -> Result<LibraryStats, String> {
    with_db(db_path, |db| {
    let db_size_bytes = std::fs::metadata(db_path).map(|m| m.len()).unwrap_or(0);

    let (sequence_count, annotation_count, primer_count, total_bp) = db
        .query_row(
            "SELECT COUNT(*), COALESCE(SUM(feature_count), 0), COALESCE(SUM(primer_count), 0), COALESCE(SUM(length_bp), 0) FROM sequences",
            &[],
            |r| (r.get_i64(0), r.get_i64(1), r.get_i64(2), r.get_i64(3)),
        )?
        .unwrap_or((0, 0, 0, 0));

    let folders = db.query_map(
        "SELECT f.path, f.added_at, COUNT(s.id)
         FROM indexed_folders f
         LEFT JOIN sequences s ON s.folder_path = f.path
         GROUP BY f.path
         ORDER BY f.added_at DESC",
        &[],
        |r| FolderRecord {
            path: r.get_string(0),
            added_at: r.get_i64(1),
            file_count: r.get_i64(2) as usize,
        },
    )?;

    Ok(LibraryStats {
        db_path: db_path.to_string_lossy().to_string(),
        db_size_bytes,
        sequence_count: sequence_count as usize,
        annotation_count: annotation_count as usize,
        primer_count: primer_count as usize,
        total_bp: total_bp as u64,
        folders,
    })
    })
}

pub(super) fn build_fts_query(raw: &str) -> String {
    let tokens: Vec<String> = raw
        .split(|c: char| !c.is_alphanumeric() && c != '_' && c != '-')
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| format!("\"{}\"*", s.replace('"', "")))
        .collect();
    tokens.join(" AND ")
}

pub(super) fn escape_sql_like(raw: &str) -> String {
    raw.replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_")
}

pub(super) fn iupac_matches(base: u8, pat: u8) -> bool {
    let b = base.to_ascii_uppercase();
    match pat.to_ascii_uppercase() {
        b'A' => b == b'A',
        b'C' => b == b'C',
        b'G' => b == b'G',
        b'T' | b'U' => b == b'T' || b == b'U',
        b'R' => b == b'A' || b == b'G',
        b'Y' => b == b'C' || b == b'T' || b == b'U',
        b'S' => b == b'G' || b == b'C',
        b'W' => b == b'A' || b == b'T' || b == b'U',
        b'K' => b == b'G' || b == b'T' || b == b'U',
        b'M' => b == b'A' || b == b'C',
        b'B' => matches!(b, b'C' | b'G' | b'T' | b'U'),
        b'D' => matches!(b, b'A' | b'G' | b'T' | b'U'),
        b'H' => matches!(b, b'A' | b'C' | b'T' | b'U'),
        b'V' => matches!(b, b'A' | b'C' | b'G'),
        b'N' => matches!(b, b'A' | b'C' | b'G' | b'T' | b'U' | b'N'),
        other => b == other,
    }
}

pub(super) fn find_motif_positions(
    haystack: &str,
    needle: &str,
    circular: bool,
    max_mismatches: usize,
    max_hits: usize,
) -> Vec<(usize, usize, String)> {
    let mut out = Vec::new();
    let h_bytes = haystack.as_bytes();
    let n_bytes = needle.as_bytes();
    let seq_len = h_bytes.len();
    let n_len = n_bytes.len();
    if n_len == 0 || seq_len < n_len {
        return out;
    }
    let allowed = max_mismatches.min(3);
    let limit = if circular { seq_len - 1 } else { seq_len - n_len };

    for i in 0..=limit {
        let mut mm = 0usize;
        let mut matched = String::with_capacity(n_len);
        for j in 0..n_len {
            let hb = h_bytes[(i + j) % seq_len];
            matched.push(hb as char);
            if !iupac_matches(hb, n_bytes[j]) {
                mm += 1;
                if mm > allowed {
                    break;
                }
            }
        }
        if mm <= allowed {
            out.push((i + 1, mm, matched));
            if out.len() >= max_hits {
                break;
            }
        }
    }
    out
}

pub(super) fn is_pure_dna_motif(q: &str) -> bool {
    let trimmed = q.trim();
    trimmed.len() >= 4
        && trimmed.chars().all(|c| {
            matches!(
                c.to_ascii_uppercase(),
                'A' | 'C' | 'G' | 'T' | 'U' | 'R' | 'Y' | 'S' | 'W' | 'K' | 'M' | 'B' | 'D' | 'H' | 'V' | 'N'
            )
        })
}

pub(super) fn row_to_search_hit(r: &crate::sqlite_ffi::SqliteRow<'_>, score: f64) -> SearchHit {
    SearchHit {
        id: r.get_i64(0),
        name: r.get_string(1),
        file_path: r.get_opt_string(2),
        file_name: r.get_string(3),
        format: r.get_string(4),
        source_kind: r.get_string(5),
        length_bp: r.get_i64(6) as usize,
        circular: r.get_i64(7) != 0,
        gc_percent: r.get_f64(8),
        description: r.get_string(9),
        feature_count: r.get_i64(10) as usize,
        primer_count: r.get_i64(11) as usize,
        matched_annotations: vec![],
        motif_matches: vec![],
        score,
    }
}

pub fn search_library(db_path: &Path, query: &SearchQuery) -> Result<Vec<SearchHit>, String> {
    with_db(db_path, |db| {
    let raw_text = query.text.trim();
    let limit = if query.limit == 0 { 50 } else { query.limit.min(200) };
    let use_motif = query.mode == "motif" || (query.mode == "smart" && is_pure_dna_motif(raw_text));

    let topo_clause = match query.topology.as_deref() {
        Some("circular") => " AND s.circular = 1",
        Some("linear") => " AND s.circular = 0",
        _ => "",
    };

    let mut hits: Vec<SearchHit> = Vec::new();
    let mut seen_ids = HashSet::new();

    if raw_text.is_empty() {
        let sql = format!(
            "SELECT s.id, s.name, s.file_path, s.file_name, s.format, s.source_kind,
                    s.length_bp, s.circular, s.gc_percent, s.description, s.feature_count, s.primer_count
             FROM sequences s
             WHERE 1=1 {}
             ORDER BY s.indexed_at DESC, s.id DESC
             LIMIT ?1",
            topo_clause
        );
        let hits = db.query_map(&sql, &[SqlParam::from(limit)], |r| row_to_search_hit(r, 1.0))?;
        return attach_top_annotations(&db, hits, None, query.annotation_kind.as_deref());
    }

    if query.mode != "motif" {
        let fts_expr = build_fts_query(raw_text);
        if !fts_expr.is_empty() {
            let sql = format!(
                "SELECT s.id, s.name, s.file_path, s.file_name, s.format, s.source_kind,
                        s.length_bp, s.circular, s.gc_percent, s.description, s.feature_count, s.primer_count,
                        -bm25(sequences_fts) AS rank_score
                 FROM sequences_fts f
                 JOIN sequences s ON s.id = f.rowid
                 WHERE sequences_fts MATCH ?1 {}
                 ORDER BY bm25(sequences_fts) ASC
                 LIMIT ?2",
                topo_clause
            );
            if let Ok(fts_hits) = db.query_map(
                &sql,
                &[SqlParam::from(fts_expr.as_str()), SqlParam::from(limit)],
                |r| row_to_search_hit(r, r.get_f64(12).max(0.1)),
            ) {
                for h in fts_hits {
                    seen_ids.insert(h.id);
                    hits.push(h);
                }
            }
        }

        if hits.len() < limit {
            let like_pat = format!("%{}%", escape_sql_like(&raw_text.to_lowercase()));
            let sql = format!(
                "SELECT DISTINCT s.id, s.name, s.file_path, s.file_name, s.format, s.source_kind,
                        s.length_bp, s.circular, s.gc_percent, s.description, s.feature_count, s.primer_count
                 FROM sequences s
                 LEFT JOIN annotations a ON a.sequence_id = s.id
                 WHERE (LOWER(s.name) LIKE ?1 ESCAPE '\\' OR LOWER(s.file_name) LIKE ?1 ESCAPE '\\'
                        OR LOWER(s.description) LIKE ?1 ESCAPE '\\'
                        OR LOWER(a.name) LIKE ?1 ESCAPE '\\' OR LOWER(a.feat_type) LIKE ?1 ESCAPE '\\'
                        OR LOWER(a.notes) LIKE ?1 ESCAPE '\\')
                       {}
                 LIMIT ?2",
                topo_clause
            );
            if let Ok(like_hits) = db.query_map(
                &sql,
                &[SqlParam::from(like_pat.as_str()), SqlParam::from(limit)],
                |r| row_to_search_hit(r, 0.5),
            ) {
                for h in like_hits {
                    if !seen_ids.contains(&h.id) && hits.len() < limit {
                        seen_ids.insert(h.id);
                        hits.push(h);
                    }
                }
            }
        }
    }

    if use_motif && raw_text.len() >= 3 {
        let motif_fwd = raw_text.to_uppercase();
        let motif_rc = if query.search_rev_comp {
            Some(reverse_complement_str(&motif_fwd))
        } else {
            None
        };

        let sql = format!(
            "SELECT s.id, s.name, s.file_path, s.file_name, s.format, s.source_kind,
                    s.length_bp, s.circular, s.gc_percent, s.description, s.feature_count, s.primer_count,
                    s.sequence_text
             FROM sequences s
             WHERE 1=1 {}",
            topo_clause
        );
        let rows = db.query_map(&sql, &[], |r| (row_to_search_hit(r, 2.0), r.get_string(12)))?;
        let allowed_mm = query.max_mismatches.min(3);
        for (mut hit, seq_text) in rows {
            let mut m_list = Vec::new();
            for (p, mm, matched_seq) in find_motif_positions(&seq_text, &motif_fwd, hit.circular, allowed_mm, 12) {
                m_list.push(MotifMatch {
                    position_1bp: p,
                    strand: "+".to_string(),
                    mismatches: mm,
                    matched_seq,
                });
            }
            if let Some(rc) = &motif_rc {
                if rc != &motif_fwd || allowed_mm > 0 {
                    for (p, mm, matched_seq) in find_motif_positions(&seq_text, rc, hit.circular, allowed_mm, 12) {
                        m_list.push(MotifMatch {
                            position_1bp: p,
                            strand: "-".to_string(),
                            mismatches: mm,
                            matched_seq,
                        });
                    }
                }
            }
            m_list.sort_by_key(|m| (m.mismatches, m.position_1bp));
            if !m_list.is_empty() {
                if let Some(existing) = hits.iter_mut().find(|h| h.id == hit.id) {
                    existing.motif_matches = m_list;
                    existing.score += 2.0;
                } else {
                    hit.motif_matches = m_list;
                    seen_ids.insert(hit.id);
                    hits.push(hit);
                }
            }
        }
        hits.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal));
        if hits.len() > limit {
            hits.truncate(limit);
        }
    }

    attach_top_annotations(
        &db,
        hits,
        if raw_text.is_empty() { None } else { Some(raw_text) },
        query.annotation_kind.as_deref(),
    )
    })
}

pub(super) fn attach_top_annotations(
    db: &SqliteDb,
    mut hits: Vec<SearchHit>,
    query_filter: Option<&str>,
    kind_filter: Option<&str>,
) -> Result<Vec<SearchHit>, String> {
    let mut filtered = Vec::new();
    for mut hit in hits.drain(..) {
        let anns = db.query_map(
            "SELECT kind, name, feat_type, start0, end0, strand
             FROM annotations
             WHERE sequence_id = ?1
             ORDER BY start0 ASC",
            &[SqlParam::from(hit.id)],
            |r| MatchedAnnotation {
                kind: r.get_string(0),
                name: r.get_string(1),
                feat_type: r.get_string(2),
                start_1bp: (r.get_i64(3).max(0) as usize) + 1,
                end_1bp: (r.get_i64(4).max(0) as usize) + 1,
                strand: r.get_i64(5) as i32,
            },
        )?;

        if let Some(kf) = kind_filter {
            if !kf.is_empty() && kf != "all" {
                let has_kind = anns.iter().any(|a| a.kind == kf);
                if !has_kind {
                    continue;
                }
            }
        }

        if let Some(q) = query_filter {
            let ql = q.to_lowercase();
            let mut matching: Vec<MatchedAnnotation> = anns
                .iter()
                .filter(|a| {
                    a.name.to_lowercase().contains(&ql) || a.feat_type.to_lowercase().contains(&ql)
                })
                .take(8)
                .cloned()
                .collect();
            if matching.is_empty() {
                matching = anns.into_iter().take(5).collect();
            }
            hit.matched_annotations = matching;
        } else {
            hit.matched_annotations = anns.into_iter().take(5).collect();
        }

        filtered.push(hit);
    }

    Ok(filtered)
}

pub fn get_sequence_by_id(db_path: &Path, id: i64) -> Result<SequenceInput, String> {
    with_db(db_path, |db| {
    let (name, sequence, circular, description) = db
        .query_row(
            "SELECT name, sequence_text, circular, description FROM sequences WHERE id = ?1",
            &[SqlParam::from(id)],
            |r| (r.get_string(0), r.get_string(1), r.get_i64(2), r.get_string(3)),
        )?
        .ok_or_else(|| format!("Sequence id {} not found in SQLite library", id))?;

    let mut features = Vec::new();
    let mut primers = Vec::new();
    let mut parts = Vec::new();

    let rows = db.query_map(
        "SELECT kind, name, feat_type, start0, end0, strand, color, notes
         FROM annotations WHERE sequence_id = ?1 ORDER BY start0 ASC",
        &[SqlParam::from(id)],
        |r| {
            (
                r.get_string(0),
                r.get_string(1),
                r.get_string(2),
                r.get_i64(3),
                r.get_i64(4),
                r.get_i64(5) as i32,
                r.get_opt_string(6),
                r.get_string(7),
            )
        },
    )?;

    for (idx, (kind, fname, ftype, start0, end0, strand, color, notes_txt)) in rows.into_iter().enumerate() {
        let feat = FeatureInput {
            id: Some(format!("db_{}_{}", id, idx + 1)),
            name: fname,
            feature_type: ftype,
            start: start0.max(0) as usize,
            end: end0.max(0) as usize,
            strand,
            color,
            notes: if notes_txt.is_empty() {
                None
            } else {
                Some(serde_json::json!({ "note": [notes_txt] }))
            },
            forward: Some(strand >= 0),
        };
        match kind.as_str() {
            "primer" => primers.push(feat),
            "part" => parts.push(feat),
            _ => features.push(feat),
        }
    }

    Ok(SequenceInput {
        name,
        sequence,
        circular: circular != 0,
        features,
        primers,
        parts,
        description: if description.is_empty() {
            None
        } else {
            Some(description)
        },
        qualities: None,
    })
    })
}

pub(super) const MAX_CHECKPOINTS_PER_DOC: usize = 50;
pub(super) const MAX_CHECKPOINT_BYTES_PER_DOC: i64 = 256 * 1024 * 1024;

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct CheckpointSummary {
    pub id: i64,
    #[serde(rename = "docKey")]
    pub doc_key: String,
    #[serde(rename = "fileName")]
    pub file_name: String,
    pub label: String,
    pub reason: String,
    #[serde(rename = "createdAtMs")]
    pub created_at_ms: i64,
    #[serde(rename = "byteSize")]
    pub byte_size: i64,
    #[serde(rename = "sequenceLength")]
    pub sequence_length: usize,
    #[serde(rename = "featureCount")]
    pub feature_count: usize,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct CheckpointRecord {
    pub id: i64,
    #[serde(rename = "docKey")]
    pub doc_key: String,
    #[serde(rename = "fileName")]
    pub file_name: String,
    pub label: String,
    pub reason: String,
    #[serde(rename = "createdAtMs")]
    pub created_at_ms: i64,
    #[serde(rename = "byteSize")]
    pub byte_size: i64,
    #[serde(rename = "sequenceLength")]
    pub sequence_length: usize,
    #[serde(rename = "featureCount")]
    pub feature_count: usize,
    #[serde(rename = "payloadJson")]
    pub payload_json: String,
}

pub(super) fn now_epoch_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[allow(clippy::too_many_arguments)]
pub(super) fn record_checkpoint_with_limits(
    db_path: &Path,
    doc_key: &str,
    file_name: &str,
    label: &str,
    reason: &str,
    sequence_length: usize,
    feature_count: usize,
    payload_json: &str,
    max_count: usize,
    max_bytes: i64,
) -> Result<CheckpointSummary, String> {
    let key = doc_key.trim();
    if key.is_empty() {
        return Err("Checkpoint docKey must not be empty".to_string());
    }
    let clean_label = if label.trim().is_empty() {
        "Checkpoint"
    } else {
        label.trim()
    };
    let clean_reason = if reason.trim().is_empty() {
        "manual"
    } else {
        reason.trim()
    };
    let created_at_ms = now_epoch_ms();
    let byte_size = payload_json.len() as i64;

    with_db(db_path, |db| {
    db.with_transaction(|tx| {
        tx.execute(
            "INSERT INTO checkpoints (
                doc_key, file_name, label, reason, created_at_ms,
                byte_size, sequence_length, feature_count, payload_json
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            &[
                SqlParam::from(key),
                SqlParam::from(file_name),
                SqlParam::from(clean_label),
                SqlParam::from(clean_reason),
                SqlParam::from(created_at_ms),
                SqlParam::from(byte_size),
                SqlParam::from(sequence_length),
                SqlParam::from(feature_count),
                SqlParam::from(payload_json),
            ],
        )?;
        let new_id = tx.last_insert_rowid();

        let existing = tx.query_map(
            "SELECT id, byte_size
             FROM checkpoints
             WHERE doc_key = ?1
             ORDER BY created_at_ms DESC, id DESC",
            &[SqlParam::from(key)],
            |r| (r.get_i64(0), r.get_i64(1)),
        )?;

        let mut cumulative_bytes: i64 = 0;
        let mut to_delete = Vec::new();
        for idx in 0..existing.len() {
            let (_row_id, row_bytes) = existing[idx];
            // Always preserve the newest checkpoint (idx == 0) even if a single large payload exceeds max_bytes.
            if idx == 0 {
                cumulative_bytes = cumulative_bytes.saturating_add(row_bytes.max(0));
                continue;
            }
            let next_total = cumulative_bytes.saturating_add(row_bytes.max(0));
            if idx < max_count && next_total <= max_bytes {
                cumulative_bytes = next_total;
            } else {
                // Stop chronologically: prune this item AND every older item so older small items never leapfrog newer pruned ones.
                for &(older_id, _) in &existing[idx..] {
                    to_delete.push(older_id);
                }
                break;
            }
        }

        for del_id in to_delete {
            tx.execute("DELETE FROM checkpoints WHERE id = ?1", &[SqlParam::from(del_id)])?;
        }

        Ok(CheckpointSummary {
            id: new_id,
            doc_key: key.to_string(),
            file_name: file_name.to_string(),
            label: clean_label.to_string(),
            reason: clean_reason.to_string(),
            created_at_ms,
            byte_size,
            sequence_length,
            feature_count,
        })
    })
    })
}
