use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct FeatureInput {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub name: String,
    #[serde(default, rename = "type")]
    pub feature_type: String,
    pub start: usize,
    pub end: usize,
    #[serde(default = "default_strand")]
    pub strand: i32,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub notes: Option<serde_json::Value>,
    #[serde(default)]
    pub forward: Option<bool>,
}

pub(super) fn default_strand() -> i32 {
    1
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct SequenceInput {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub sequence: String,
    #[serde(default = "default_true")]
    pub circular: bool,
    #[serde(default)]
    pub features: Vec<FeatureInput>,
    #[serde(default)]
    pub primers: Vec<FeatureInput>,
    #[serde(default)]
    pub parts: Vec<FeatureInput>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub qualities: Option<Vec<u8>>,
}

pub(super) fn default_true() -> bool {
    true
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct AlignmentTrackInput {
    pub name: String,
    pub sequence: String,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct ConversionOptions {
    #[serde(default = "default_source")]
    pub source: String,
    #[serde(default)]
    pub seqid: Option<String>,
    #[serde(default = "default_true")]
    pub include_fasta_in_gff3: bool,
    #[serde(default = "default_true")]
    pub include_primers: bool,
    #[serde(default = "default_true")]
    pub include_parts: bool,
    #[serde(default = "default_true")]
    pub map_so_terms: bool,
    #[serde(default = "default_true")]
    pub include_bed_header: bool,
    #[serde(default = "default_line_width")]
    pub line_width: usize,
}

pub(super) fn default_source() -> String {
    "VectorEditorKart".to_string()
}

pub(super) fn default_line_width() -> usize {
    80
}

impl Default for ConversionOptions {
    fn default() -> Self {
        Self {
            source: default_source(),
            seqid: None,
            include_fasta_in_gff3: true,
            include_primers: true,
            include_parts: true,
            map_so_terms: true,
            include_bed_header: true,
            line_width: 80,
        }
    }
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct ConversionRequest {
    pub format: String,
    #[serde(default)]
    pub sequence_data: Option<SequenceInput>,
    #[serde(default)]
    pub alignment_tracks: Option<Vec<AlignmentTrackInput>>,
    #[serde(default)]
    pub options: Option<ConversionOptions>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct ConversionResult {
    pub format: String,
    pub extension: String,
    pub content: String,
    pub line_count: usize,
    pub byte_size: usize,
    pub record_count: usize,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct BatchConversionFile {
    pub input_path: String,
    pub target_format: String,
    #[serde(default)]
    pub options: Option<ConversionOptions>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct BatchConversionResult {
    pub input_path: String,
    pub output_path: Option<String>,
    pub success: bool,
    pub error: Option<String>,
    pub record_count: usize,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct FormatMetadata {
    pub id: String,
    pub name: String,
    pub extension: String,
    pub category: String,
    pub description: String,
    pub supports_sequence: bool,
    pub supports_alignment: bool,
    pub supports_import: bool,
}

/// Returns metadata for all bioinformatics formats supported by the converter module.
pub fn get_supported_formats() -> Vec<FormatMetadata> {
    vec![
        FormatMetadata {
            id: "gff3".into(),
            name: "GFF3 (General Feature Format v3)".into(),
            extension: "gff3".into(),
            category: "Annotation Track".into(),
            description: "Strict GFF3 v1.26 with Sequence Ontology terms, 1-based coords, circular support, and optional ##FASTA.".into(),
            supports_sequence: true,
            supports_alignment: false,
            supports_import: true,
        },
        FormatMetadata {
            id: "gff".into(),
            name: "GFF2 (General Feature Format v2)".into(),
            extension: "gff".into(),
            category: "Annotation Track".into(),
            description: "Classic GFF v2 9-column tab-delimited feature annotation format.".into(),
            supports_sequence: true,
            supports_alignment: false,
            supports_import: true,
        },
        FormatMetadata {
            id: "gtf".into(),
            name: "GTF (Gene Transfer Format / GFF2.2)".into(),
            extension: "gtf".into(),
            category: "Annotation Track".into(),
            description: "Standard RNA-seq / transcriptomics GTF format with gene_id and transcript_id attributes.".into(),
            supports_sequence: true,
            supports_alignment: false,
            supports_import: true,
        },
        FormatMetadata {
            id: "bed".into(),
            name: "BED (UCSC Browser Extensible Data)".into(),
            extension: "bed".into(),
            category: "Annotation Track".into(),
            description: "0-based half-open BED9 genomic interval track with RGB feature colors and circular origin splitting.".into(),
            supports_sequence: true,
            supports_alignment: false,
            supports_import: true,
        },
        FormatMetadata {
            id: "genbank".into(),
            name: "GenBank Flat File".into(),
            extension: "gb".into(),
            category: "Sequence + Annotations".into(),
            description: "NCBI GenBank format with LOCUS topology, full FEATURES table, and ORIGIN nucleotide sequence.".into(),
            supports_sequence: true,
            supports_alignment: false,
            supports_import: true,
        },
        FormatMetadata {
            id: "embl".into(),
            name: "EMBL / ENA Flat File".into(),
            extension: "embl".into(),
            category: "Sequence + Annotations".into(),
            description: "European Nucleotide Archive format with ID header, FT feature table, and SQ base-counted sequence.".into(),
            supports_sequence: true,
            supports_alignment: false,
            supports_import: true,
        },
        FormatMetadata {
            id: "fasta".into(),
            name: "FASTA Sequence".into(),
            extension: "fasta".into(),
            category: "Sequence Only".into(),
            description: "Standard wrapped FASTA nucleotide/protein sequence (or aligned multi-FASTA for alignments).".into(),
            supports_sequence: true,
            supports_alignment: true,
            supports_import: true,
        },
        FormatMetadata {
            id: "fastq".into(),
            name: "FASTQ (Sequence + Phred Quality)".into(),
            extension: "fastq".into(),
            category: "Sequence Only".into(),
            description: "4-line FASTQ with Sanger Phred+33 quality scores (preserves .ab1 trace qualities or uses Q40 default).".into(),
            supports_sequence: true,
            supports_alignment: false,
            supports_import: true,
        },
        FormatMetadata {
            id: "tsv".into(),
            name: "TSV Feature & Primer Table".into(),
            extension: "tsv".into(),
            category: "Table / Spreadsheet".into(),
            description: "Tab-separated annotation table with 1-based coordinates, strand, extracted sequence, and notes.".into(),
            supports_sequence: true,
            supports_alignment: false,
            supports_import: false,
        },
        FormatMetadata {
            id: "csv".into(),
            name: "CSV Feature & Primer Table".into(),
            extension: "csv".into(),
            category: "Table / Spreadsheet".into(),
            description: "RFC-4180 comma-separated table ready for Excel, R, or pandas.".into(),
            supports_sequence: true,
            supports_alignment: false,
            supports_import: false,
        },
        FormatMetadata {
            id: "json".into(),
            name: "Structured BioJSON".into(),
            extension: "json".into(),
            category: "Structured Data".into(),
            description: "Structured JSON preserving sequence, topology, features, primers, and metadata.".into(),
            supports_sequence: true,
            supports_alignment: true,
            supports_import: true,
        },
        FormatMetadata {
            id: "clustal".into(),
            name: "ClustalW Multiple Alignment".into(),
            extension: "aln".into(),
            category: "Multiple Sequence Alignment".into(),
            description: "Interleaved ClustalW MSA format with consensus conservation symbols (*, :, .).".into(),
            supports_sequence: false,
            supports_alignment: true,
            supports_import: true,
        },
        FormatMetadata {
            id: "phylip".into(),
            name: "PHYLIP Sequential Alignment".into(),
            extension: "phy".into(),
            category: "Multiple Sequence Alignment".into(),
            description: "PHYLIP format compatible with IQ-TREE, RAxML, and PhyML phylogenetic tools.".into(),
            supports_sequence: false,
            supports_alignment: true,
            supports_import: true,
        },
        FormatMetadata {
            id: "stockholm".into(),
            name: "Stockholm Alignment".into(),
            extension: "sto".into(),
            category: "Multiple Sequence Alignment".into(),
            description: "PFAM/HMMER Stockholm 1.0 MSA format with consensus track.".into(),
            supports_sequence: false,
            supports_alignment: true,
            supports_import: true,
        },
    ]
}

