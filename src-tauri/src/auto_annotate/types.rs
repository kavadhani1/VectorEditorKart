use super::*;


pub(super) const DNA_K: usize = 10;
pub(super) const DNA_BUCKETS: usize = 1 << (2 * DNA_K); // 1,048,576
pub(super) const SHORT_K: usize = 6;
pub(super) const SHORT_BUCKETS: usize = 1 << (2 * SHORT_K); // 4,096
pub(super) const PROT_K: usize = 4;
pub(super) const PROT_ALPHA: usize = 20;
pub(super) const PROT_BUCKETS: usize = 20 * 20 * 20 * 20; // 160,000

pub(super) const MAX_CIRCULAR_EXT: usize = 32_000;
pub(super) const OVERLAP_WIGGLE: f64 = 0.15;
pub(super) const DNA_MATCH_SCORE: i32 = 2;
pub(super) const DNA_MISMATCH_PENALTY: i32 = -4;
pub(super) const DNA_GAP_PENALTY: i32 = -6;
pub(super) const PROT_GAP_PENALTY: i32 = -6;

pub(super) static FEATURE_LIBRARY: RwLock<Option<Result<std::sync::Arc<FeatureLibrary>, String>>> =
    RwLock::new(None);

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RawMetadata {
    pub sources: Vec<String>,
    pub snapgene_version: String,
    pub fpbase_version: String,
    #[allow(dead_code)]
    pub dna_count: usize,
    #[allow(dead_code)]
    pub protein_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DnaFeature {
    pub id: String,
    pub name: String,
    pub feature_type: String,
    pub seq: String,
    pub blurb: String,
    pub color: String,
    pub source: String,
    pub priority: i32,
    #[serde(default)]
    pub aliases: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProteinFeature {
    pub id: String,
    pub name: String,
    pub feature_type: String,
    pub seq: String,
    pub blurb: String,
    pub color: String,
    pub source: String,
    pub priority: i32,
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct FeatureDbFile {
    pub(super) metadata: RawMetadata,
    pub(super) dna_features: Vec<DnaFeature>,
    pub(super) protein_features: Vec<ProteinFeature>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FeatureDbStats {
    pub dna_count: usize,
    pub protein_count: usize,
    pub snapgene_version: String,
    pub fpbase_version: String,
    pub sources: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoAnnotateRequest {
    pub sequence: String,
    #[serde(default)]
    pub circular: bool,
    pub min_identity: Option<f64>,
    pub min_coverage: Option<f64>,
    pub min_length: Option<usize>,
    pub include_short_motifs: Option<bool>,
    pub include_proteins: Option<bool>,
    pub include_fragments: Option<bool>,
    pub resolve_overlaps: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoAnnotateHit {
    pub id: String,
    pub name: String,
    pub feature_type: String,
    pub start: usize,
    pub end: usize,
    pub strand: i32,
    pub match_length: usize,
    pub feature_length: usize,
    pub percent_identity: f64,
    pub percent_coverage: f64,
    pub score: f64,
    pub fragment: bool,
    pub match_kind: String,
    pub source: String,
    pub color: String,
    pub blurb: String,
    pub aliases: Vec<String>,
    pub sequence: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoAnnotateResponse {
    pub hits: Vec<AutoAnnotateHit>,
    pub sequence_length: usize,
    pub circular: bool,
    pub dna_features_searched: usize,
    pub protein_features_searched: usize,
    pub elapsed_ms: u64,
}

#[derive(Clone, Copy)]
pub(super) struct Posting {
    pub(super) feat_idx: u32,
    pub(super) pos: u32,
}

pub(super) struct CsrIndex {
    pub(super) offsets: Vec<u32>,
    pub(super) postings: Vec<Posting>,
}

pub(super) struct FeatureLibrary {
    pub(super) metadata: RawMetadata,
    pub(super) dna_features: Vec<DnaFeature>,
    pub(super) dna_seqs: Vec<Vec<u8>>,
    pub(super) protein_features: Vec<ProteinFeature>,
    pub(super) protein_aas: Vec<Vec<u8>>,
    pub(super) dna_k10_index: CsrIndex,
    pub(super) short_k6_index: CsrIndex,
    pub(super) special_dna_indices: Vec<usize>,
    pub(super) prot_k4_index: CsrIndex,
}

#[derive(Clone, Copy)]
pub(super) struct SeedHit {
    pub(super) feat_idx: u32,
    pub(super) diag: i32,
    pub(super) q_pos: u32,
    pub(super) f_pos: u32,
}

pub(super) struct RawHit {
    pub(super) is_protein: bool,
    pub(super) feat_idx: usize,
    pub(super) strand: i32,
    pub(super) raw_start: usize,
    pub(super) raw_end: usize,
    pub(super) total_feat_units: usize,
    pub(super) percent_identity: f64,
    pub(super) percent_coverage: f64,
    pub(super) score: f64,
    pub(super) fragment: bool,
}

pub(super) struct DpWorkspace {
    pub(super) prev_row: Vec<i32>,
    pub(super) curr_row: Vec<i32>,
    pub(super) trace: Vec<u8>,
}

impl DpWorkspace {
    pub(super) fn new() -> Self {
        Self {
            prev_row: Vec::with_capacity(512),
            curr_row: Vec::with_capacity(512),
            trace: Vec::with_capacity(64 * 1024),
        }
    }
}

pub(super) struct AlignedLocal {
    pub(super) q_start: usize,
    pub(super) q_end: usize,
    pub(super) f_start: usize,
    pub(super) f_end: usize,
    pub(super) matches: usize,
    pub(super) aln_cols: usize,
}

