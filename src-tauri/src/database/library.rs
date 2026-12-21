use super::*;

pub fn upsert_sequence_tx(
    db: &SqliteDb,
    seq: &SequenceInput,
    file_path: Option<&str>,
    file_name: &str,
    folder_path: Option<&str>,
    format: &str,
    source_kind: &str,
    modified_ms: i64,
    file_size: i64,
) -> Result<i64, String> {
    let clean_seq = seq.sequence.trim().to_uppercase();
    let length_bp = clean_seq.len() as i64;
    let gc = compute_gc_percent(&clean_seq);
    let desc = seq.description.clone().unwrap_or_default();
    let feat_cnt = seq.features.len() as i64;
    let primer_cnt = seq.primers.len() as i64;
    let now = now_epoch_secs();

    let existing_id: Option<i64> = if let Some(fp) = file_path {
        db.query_row(
            "SELECT id FROM sequences WHERE file_path = ?1",
            &[SqlParam::from(fp)],
            |r| r.get_i64(0),
        )?
    } else {
        db.query_row(
            "SELECT id FROM sequences WHERE file_path IS NULL AND name = ?1 AND source_kind = ?2",
            &[SqlParam::from(seq.name.as_str()), SqlParam::from(source_kind)],
            |r| r.get_i64(0),
        )?
    };

    let seq_id = if let Some(id) = existing_id {
        db.execute(
            "UPDATE sequences SET
                file_name = ?1, folder_path = ?2, name = ?3, format = ?4, source_kind = ?5,
                length_bp = ?6, circular = ?7, gc_percent = ?8, description = ?9,
                sequence_text = ?10, feature_count = ?11, primer_count = ?12,
                modified_ms = ?13, file_size = ?14, indexed_at = ?15
             WHERE id = ?16",
            &[
                SqlParam::from(file_name),
                SqlParam::from(folder_path),
                SqlParam::from(seq.name.as_str()),
                SqlParam::from(format),
                SqlParam::from(source_kind),
                SqlParam::from(length_bp),
                SqlParam::from(if seq.circular { 1i64 } else { 0i64 }),
                SqlParam::from(gc),
                SqlParam::from(desc.as_str()),
                SqlParam::from(clean_seq.as_str()),
                SqlParam::from(feat_cnt),
                SqlParam::from(primer_cnt),
                SqlParam::from(modified_ms),
                SqlParam::from(file_size),
                SqlParam::from(now),
                SqlParam::from(id),
            ],
        )?;

        db.execute("DELETE FROM annotations WHERE sequence_id = ?1", &[SqlParam::from(id)])?;
        db.execute("DELETE FROM sequences_fts WHERE rowid = ?1", &[SqlParam::from(id)])?;
        id
    } else {
        db.execute(
            "INSERT INTO sequences (
                file_path, file_name, folder_path, name, format, source_kind,
                length_bp, circular, gc_percent, description, sequence_text,
                feature_count, primer_count, modified_ms, file_size, indexed_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
            &[
                SqlParam::from(file_path),
                SqlParam::from(file_name),
                SqlParam::from(folder_path),
                SqlParam::from(seq.name.as_str()),
                SqlParam::from(format),
                SqlParam::from(source_kind),
                SqlParam::from(length_bp),
                SqlParam::from(if seq.circular { 1i64 } else { 0i64 }),
                SqlParam::from(gc),
                SqlParam::from(desc.as_str()),
                SqlParam::from(clean_seq.as_str()),
                SqlParam::from(feat_cnt),
                SqlParam::from(primer_cnt),
                SqlParam::from(modified_ms),
                SqlParam::from(file_size),
                SqlParam::from(now),
            ],
        )?;
        db.last_insert_rowid()
    };

    let mut feature_names = Vec::new();
    let mut primer_names = Vec::new();
    let mut notes_chunks = Vec::new();

    for (kind, f) in collect_all_features(seq) {
        let note_str = extract_notes_text(&f.notes);
        let strand = if let Some(fwd) = f.forward {
            if fwd { 1i32 } else { -1i32 }
        } else {
            f.strand
        };
        db.execute(
            "INSERT INTO annotations (sequence_id, kind, name, feat_type, start0, end0, strand, color, notes)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            &[
                SqlParam::from(seq_id),
                SqlParam::from(kind),
                SqlParam::from(f.name.as_str()),
                SqlParam::from(f.feature_type.as_str()),
                SqlParam::from(f.start as i64),
                SqlParam::from(f.end as i64),
                SqlParam::from(strand),
                SqlParam::from(f.color.as_deref()),
                SqlParam::from(note_str.as_str()),
            ],
        )?;

        if kind == "primer" {
            primer_names.push(f.name.clone());
        } else {
            feature_names.push(format!("{} {}", f.name, f.feature_type));
        }
        if !note_str.is_empty() {
            notes_chunks.push(note_str);
        }
    }

    db.execute(
        "INSERT INTO sequences_fts (rowid, name, file_name, description, feature_names, primer_names, notes_blob)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        &[
            SqlParam::from(seq_id),
            SqlParam::from(seq.name.as_str()),
            SqlParam::from(file_name),
            SqlParam::from(desc.as_str()),
            SqlParam::from(feature_names.join(" ")),
            SqlParam::from(primer_names.join(" ")),
            SqlParam::from(notes_chunks.join(" ")),
        ],
    )?;

    Ok(seq_id)
}

pub fn upsert_single_sequence(
    db_path: &Path,
    seq: &SequenceInput,
    file_path: Option<&str>,
    file_name: &str,
    format: &str,
    source_kind: &str,
) -> Result<i64, String> {
    with_db(db_path, |db| {
    db.with_transaction(|tx| {
        upsert_sequence_tx(
            tx,
            seq,
            file_path,
            file_name,
            None,
            format,
            source_kind,
            0,
            seq.sequence.len() as i64,
        )
    })
    })
}

pub(super) fn collect_files_recursive(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            if let Some(name) = path.file_name().and_then(|s| s.to_str()) {
                if name.starts_with('.') || name == "node_modules" || name == "target" {
                    continue;
                }
            }
            collect_files_recursive(&path, out);
        } else if let Some(ext) = path.extension().and_then(|s| s.to_str()) {
            let lower = ext.to_ascii_lowercase();
            if INDEXABLE_EXTENSIONS.contains(&lower.as_str()) {
                out.push(path);
            }
        }
    }
}

pub fn index_folder(db_path: &Path, folder_path: &str) -> Result<IndexSummary, String> {
    let root = Path::new(folder_path);
    if !root.is_dir() {
        return Err(format!("Folder does not exist: '{}'", folder_path));
    }

    let mut candidates = Vec::new();
    collect_files_recursive(root, &mut candidates);

    let existing_meta: std::collections::HashMap<String, (i64, i64)> = with_db(db_path, |db| {
        let rows = db.query_map(
            "SELECT file_path, modified_ms, file_size FROM sequences WHERE folder_path = ?1",
            &[SqlParam::from(folder_path)],
            |r| (r.get_opt_string(0), r.get_i64(1), r.get_i64(2)),
        )?;
        let mut map = std::collections::HashMap::new();
        for (fp_opt, mtime, fsize) in rows {
            if let Some(fp) = fp_opt {
                map.insert(fp, (mtime, fsize));
            }
        }
        Ok(map)
    })?;

    struct ParsedFile {
        path_str: String,
        file_name: String,
        ext: String,
        mtime_ms: i64,
        file_size: i64,
        seq_data: SequenceInput,
    }

    let mut parsed_files = Vec::new();
    let mut skipped_unchanged = 0usize;
    let mut failed_files = Vec::new();
    let mut seen_paths = HashSet::new();

    for path in &candidates {
        let path_str = path.to_string_lossy().to_string();
        seen_paths.insert(path_str.clone());

        let meta = match std::fs::metadata(path) {
            Ok(m) => m,
            Err(e) => {
                failed_files.push(format!("{}: {}", path_str, e));
                continue;
            }
        };

        let mtime_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        let file_size = meta.len() as i64;

        if let Some(&(prev_m, prev_s)) = existing_meta.get(&path_str) {
            if prev_m == mtime_ms && prev_s == file_size {
                skipped_unchanged += 1;
                continue;
            }
        }

        let file_name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("sequence")
            .to_string();
        let ext = path
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("txt")
            .to_ascii_lowercase();

        let text = match std::fs::read_to_string(path) {
            Ok(t) => t,
            Err(e) => {
                failed_files.push(format!("{}: {}", file_name, e));
                continue;
            }
        };

        match parse_sequence_text_rust(&file_name, &text) {
            Ok(seq_data) => {
                parsed_files.push(ParsedFile {
                    path_str,
                    file_name,
                    ext,
                    mtime_ms,
                    file_size,
                    seq_data,
                });
            }
            Err(e) => {
                failed_files.push(format!("{}: {}", file_name, e));
            }
        }
    }

    with_db(db_path, |db| {
        db.with_transaction(|tx| {
            tx.execute(
                "INSERT OR IGNORE INTO indexed_folders (path, added_at) VALUES (?1, ?2)",
                &[SqlParam::from(folder_path), SqlParam::from(now_epoch_secs())],
            )?;

            let mut indexed_files = 0usize;
            for pf in &parsed_files {
                upsert_sequence_tx(
                    tx,
                    &pf.seq_data,
                    Some(&pf.path_str),
                    &pf.file_name,
                    Some(folder_path),
                    &pf.ext,
                    "disk",
                    pf.mtime_ms,
                    pf.file_size,
                )?;
                indexed_files += 1;
            }

            // Remove stale entries for files deleted on disk inside this folder
            let existing_rows = tx.query_map(
                "SELECT id, file_path FROM sequences WHERE folder_path = ?1",
                &[SqlParam::from(folder_path)],
                |r| (r.get_i64(0), r.get_opt_string(1)),
            )?;
            for (id, fp_opt) in existing_rows {
                if let Some(fp) = fp_opt {
                    if !seen_paths.contains(&fp) {
                        tx.execute("DELETE FROM sequences_fts WHERE rowid = ?1", &[SqlParam::from(id)])?;
                        tx.execute("DELETE FROM sequences WHERE id = ?1", &[SqlParam::from(id)])?;
                    }
                }
            }

            Ok(IndexSummary {
                folder_path: folder_path.to_string(),
                scanned_files: candidates.len(),
                indexed_files,
                skipped_unchanged,
                failed_files,
            })
        })
    })
}

pub fn remove_folder(db_path: &Path, folder_path: &str) -> Result<(), String> {
    with_db(db_path, |db| {
    db.with_transaction(|tx| {
        let ids = tx.query_map(
            "SELECT id FROM sequences WHERE folder_path = ?1",
            &[SqlParam::from(folder_path)],
            |r| r.get_i64(0),
        )?;
        for id in ids {
            tx.execute("DELETE FROM sequences_fts WHERE rowid = ?1", &[SqlParam::from(id)])?;
            tx.execute("DELETE FROM sequences WHERE id = ?1", &[SqlParam::from(id)])?;
        }
        tx.execute(
            "DELETE FROM indexed_folders WHERE path = ?1",
            &[SqlParam::from(folder_path)],
        )?;
        Ok(())
    })
    })
}

pub fn clear_library(db_path: &Path) -> Result<(), String> {
    with_db(db_path, |db| {
    db.execute_batch(
        "DELETE FROM annotations; DELETE FROM sequences; DELETE FROM sequences_fts; DELETE FROM indexed_folders;",
    )
    })
}

