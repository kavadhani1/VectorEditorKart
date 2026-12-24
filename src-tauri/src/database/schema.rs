use super::*;

pub(super) static DB_POOL: OnceLock<Mutex<HashMap<PathBuf, SqliteDb>>> = OnceLock::new();

pub fn with_db<T>(
    db_path: &Path,
    f: impl FnOnce(&SqliteDb) -> Result<T, String>,
) -> Result<T, String> {
    let pool = DB_POOL.get_or_init(|| Mutex::new(HashMap::new()));
    let mut guard = pool
        .lock()
        .map_err(|_| "Failed to acquire SQLite pool lock".to_string())?;
    let key = std::fs::canonicalize(db_path).unwrap_or_else(|_| db_path.to_path_buf());
    let needs_open = match guard.get(&key) {
        Some(_) => !db_path.is_file(),
        None => true,
    };
    if needs_open {
        guard.remove(&key);
        let db = open_and_init_db(db_path)?;
        let final_key = std::fs::canonicalize(db_path).unwrap_or(key.clone());
        guard.insert(final_key.clone(), db);
        let db = guard
            .get(&final_key)
            .ok_or_else(|| "SQLite handle missing from pool".to_string())?;
        return f(db);
    }
    let db = guard
        .get(&key)
        .ok_or_else(|| "SQLite handle missing from pool".to_string())?;
    f(db)
}

pub(super) const INDEXABLE_EXTENSIONS: &[&str] = &[
    "gb", "gbk", "gbff", "genbank", "ape", "fasta", "fa", "fna", "faa", "fastq", "fq", "gff3",
    "gff", "gtf", "bed", "embl", "emb", "json",
];

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct FolderRecord {
    pub path: String,
    pub added_at: i64,
    pub file_count: usize,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct LibraryStats {
    pub db_path: String,
    pub db_size_bytes: u64,
    pub sequence_count: usize,
    pub annotation_count: usize,
    pub primer_count: usize,
    pub total_bp: u64,
    pub folders: Vec<FolderRecord>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct IndexSummary {
    pub folder_path: String,
    pub scanned_files: usize,
    pub indexed_files: usize,
    pub skipped_unchanged: usize,
    pub failed_files: Vec<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct SearchQuery {
    #[serde(default)]
    pub text: String,
    #[serde(default = "default_mode")]
    pub mode: String, // "smart" | "fts" | "motif"
    #[serde(default)]
    pub topology: Option<String>, // None | "circular" | "linear"
    #[serde(default)]
    pub annotation_kind: Option<String>, // None | "feature" | "primer" | "part"
    #[serde(default)]
    pub search_rev_comp: bool,
    #[serde(default)]
    pub max_mismatches: usize,
    #[serde(default = "default_limit")]
    pub limit: usize,
}

pub(super) fn default_mode() -> String {
    "smart".to_string()
}

pub(super) fn default_limit() -> usize {
    50
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct MatchedAnnotation {
    pub kind: String,
    pub name: String,
    pub feat_type: String,
    pub start_1bp: usize,
    pub end_1bp: usize,
    pub strand: i32,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct MotifMatch {
    pub position_1bp: usize,
    pub strand: String,
    pub mismatches: usize,
    pub matched_seq: String,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct SearchHit {
    pub id: i64,
    pub name: String,
    pub file_path: Option<String>,
    pub file_name: String,
    pub format: String,
    pub source_kind: String,
    pub length_bp: usize,
    pub circular: bool,
    pub gc_percent: f64,
    pub description: String,
    pub feature_count: usize,
    pub primer_count: usize,
    pub matched_annotations: Vec<MatchedAnnotation>,
    pub motif_matches: Vec<MotifMatch>,
    pub score: f64,
}

pub(super) fn now_epoch_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

pub fn open_and_init_db(db_path: &Path) -> Result<SqliteDb, String> {
    if let Some(parent) = db_path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create database directory: {}", e))?;
    }
    let db = SqliteDb::open(db_path)?;

    db.execute_batch(
        "
        PRAGMA journal_mode = WAL;
        PRAGMA foreign_keys = ON;
        PRAGMA synchronous = NORMAL;

        CREATE TABLE IF NOT EXISTS indexed_folders (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            path        TEXT NOT NULL UNIQUE,
            added_at    INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sequences (
            id              INTEGER PRIMARY KEY AUTOINCREMENT,
            file_path       TEXT UNIQUE,
            file_name       TEXT NOT NULL,
            folder_path     TEXT,
            name            TEXT NOT NULL,
            format          TEXT NOT NULL,
            source_kind     TEXT NOT NULL DEFAULT 'disk',
            length_bp       INTEGER NOT NULL,
            circular        INTEGER NOT NULL DEFAULT 1,
            gc_percent      REAL NOT NULL DEFAULT 0.0,
            description     TEXT NOT NULL DEFAULT '',
            sequence_text   TEXT NOT NULL DEFAULT '',
            feature_count   INTEGER NOT NULL DEFAULT 0,
            primer_count    INTEGER NOT NULL DEFAULT 0,
            modified_ms     INTEGER NOT NULL DEFAULT 0,
            file_size       INTEGER NOT NULL DEFAULT 0,
            indexed_at      INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_sequences_name ON sequences(name);
        CREATE INDEX IF NOT EXISTS idx_sequences_folder ON sequences(folder_path);

        CREATE TABLE IF NOT EXISTS annotations (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            sequence_id INTEGER NOT NULL REFERENCES sequences(id) ON DELETE CASCADE,
            kind        TEXT NOT NULL,
            name        TEXT NOT NULL,
            feat_type   TEXT NOT NULL,
            start0      INTEGER NOT NULL,
            end0        INTEGER NOT NULL,
            strand      INTEGER NOT NULL DEFAULT 1,
            color       TEXT,
            notes       TEXT NOT NULL DEFAULT ''
        );

        CREATE INDEX IF NOT EXISTS idx_annotations_seq_id ON annotations(sequence_id);
        CREATE INDEX IF NOT EXISTS idx_annotations_name ON annotations(name);
        CREATE INDEX IF NOT EXISTS idx_annotations_type ON annotations(feat_type);

        CREATE VIRTUAL TABLE IF NOT EXISTS sequences_fts USING fts5(
            name,
            file_name,
            description,
            feature_names,
            primer_names,
            notes_blob,
            tokenize='unicode61'
        );

        CREATE TABLE IF NOT EXISTS checkpoints (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            doc_key TEXT NOT NULL,
            file_name TEXT NOT NULL DEFAULT '',
            label TEXT NOT NULL DEFAULT 'Checkpoint',
            reason TEXT NOT NULL DEFAULT 'manual',
            created_at_ms INTEGER NOT NULL,
            byte_size INTEGER NOT NULL,
            sequence_length INTEGER NOT NULL,
            feature_count INTEGER NOT NULL DEFAULT 0,
            payload_json TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_checkpoints_doc_time
            ON checkpoints (doc_key, created_at_ms DESC, id DESC);
        ",
    )?;

    Ok(db)
}

pub(super) fn collect_all_features(seq: &SequenceInput) -> Vec<(&'static str, &FeatureInput)> {
    let mut out = Vec::new();
    for f in &seq.features {
        out.push(("feature", f));
    }
    for p in &seq.primers {
        out.push(("primer", p));
    }
    for pt in &seq.parts {
        out.push(("part", pt));
    }
    out
}

