use super::*;

#[allow(clippy::too_many_arguments)]
pub fn record_checkpoint(
    db_path: &Path,
    doc_key: &str,
    file_name: &str,
    label: &str,
    reason: &str,
    sequence_length: usize,
    feature_count: usize,
    payload_json: &str,
) -> Result<CheckpointSummary, String> {
    record_checkpoint_with_limits(
        db_path,
        doc_key,
        file_name,
        label,
        reason,
        sequence_length,
        feature_count,
        payload_json,
        MAX_CHECKPOINTS_PER_DOC,
        MAX_CHECKPOINT_BYTES_PER_DOC,
    )
}

pub fn list_checkpoints(
    db_path: &Path,
    doc_key: &str,
    limit: Option<usize>,
) -> Result<Vec<CheckpointSummary>, String> {
    let key = doc_key.trim();
    if key.is_empty() {
        return Ok(Vec::new());
    }
    let eff_limit = limit.unwrap_or(MAX_CHECKPOINTS_PER_DOC).clamp(1, 200) as i64;
    with_db(db_path, |db| {
    db.query_map(
        "SELECT id, doc_key, file_name, label, reason, created_at_ms, byte_size, sequence_length, feature_count
         FROM checkpoints
         WHERE doc_key = ?1
         ORDER BY created_at_ms DESC, id DESC
         LIMIT ?2",
        &[SqlParam::from(key), SqlParam::from(eff_limit)],
        |r| CheckpointSummary {
            id: r.get_i64(0),
            doc_key: r.get_string(1),
            file_name: r.get_string(2),
            label: r.get_string(3),
            reason: r.get_string(4),
            created_at_ms: r.get_i64(5),
            byte_size: r.get_i64(6),
            sequence_length: r.get_i64(7).max(0) as usize,
            feature_count: r.get_i64(8).max(0) as usize,
        },
    )
    })
}

pub fn get_checkpoint(db_path: &Path, checkpoint_id: i64) -> Result<CheckpointRecord, String> {
    with_db(db_path, |db| {
    db.query_row(
        "SELECT id, doc_key, file_name, label, reason, created_at_ms, byte_size, sequence_length, feature_count, payload_json
         FROM checkpoints
         WHERE id = ?1",
        &[SqlParam::from(checkpoint_id)],
        |r| CheckpointRecord {
            id: r.get_i64(0),
            doc_key: r.get_string(1),
            file_name: r.get_string(2),
            label: r.get_string(3),
            reason: r.get_string(4),
            created_at_ms: r.get_i64(5),
            byte_size: r.get_i64(6),
            sequence_length: r.get_i64(7).max(0) as usize,
            feature_count: r.get_i64(8).max(0) as usize,
            payload_json: r.get_string(9),
        },
    )?
    .ok_or_else(|| format!("Checkpoint id {} not found", checkpoint_id))
    })
}

pub fn migrate_checkpoint_doc_key(db_path: &Path, old_doc_key: &str, new_doc_key: &str) -> Result<usize, String> {
    let old_k = old_doc_key.trim();
    let new_k = new_doc_key.trim();
    if old_k.is_empty() || new_k.is_empty() || old_k == new_k {
        return Ok(0);
    }
    with_db(db_path, |db| {
    db.with_transaction(|tx| {
        let count = tx
            .query_row(
                "SELECT COUNT(*) FROM checkpoints WHERE doc_key = ?1",
                &[SqlParam::from(old_k)],
                |r| r.get_i64(0).max(0) as usize,
            )?
            .unwrap_or(0);
        if count > 0 {
            tx.execute(
                "UPDATE checkpoints SET doc_key = ?1 WHERE doc_key = ?2",
                &[SqlParam::from(new_k), SqlParam::from(old_k)],
            )?;
        }
        Ok(count)
    })
    })
}

