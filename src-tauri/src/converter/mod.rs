use std::collections::HashMap;
use std::path::Path;
pub(crate) use crate::seq_core::reverse_complement_str;
use crate::seq_core::normalize_line_endings_and_bom;

mod alignment_io;
mod export;
mod parse;
mod types;
#[cfg(test)]
mod tests;

pub use alignment_io::*;
pub use export::*;
pub use parse::*;
pub use types::*;
// ── Shared Helpers ──────────────────────────────────────────────────────────

pub(super) fn sanitize_seqid(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return "sequence_1".to_string();
    }
    trimmed
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.' | ':') {
                c
            } else {
                '_'
            }
        })
        .collect()
}

pub(super) fn sanitize_source(raw: &str) -> String {
    let s: String = raw
        .trim()
        .chars()
        .map(|c| if c.is_whitespace() { '_' } else { c })
        .collect();
    if s.is_empty() {
        "VectorEditorKart".to_string()
    } else {
        s
    }
}

/// Escapes special characters per GFF3 v1.26 specification.
pub(super) fn escape_gff3(val: &str) -> String {
    let mut out = String::with_capacity(val.len());
    for ch in val.chars() {
        match ch {
            '%' => out.push_str("%25"),
            ';' => out.push_str("%3B"),
            '=' => out.push_str("%3D"),
            '&' => out.push_str("%26"),
            ',' => out.push_str("%2C"),
            '\t' => out.push_str("%09"),
            '\n' => out.push_str("%0A"),
            '\r' => out.push_str("%0D"),
            _ => out.push(ch),
        }
    }
    out
}

pub(super) fn escape_quoted(val: &str) -> String {
    val.replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('\n', " ")
        .replace('\r', "")
}

pub(super) fn escape_csv_cell(val: &str) -> String {
    if val.contains(',') || val.contains('"') || val.contains('\n') || val.contains('\r') {
        format!("\"{}\"", val.replace('"', "\"\""))
    } else {
        val.to_string()
    }
}

pub(super) fn unescape_gff3(val: &str) -> String {
    val.replace("%3B", ";")
        .replace("%3D", "=")
        .replace("%26", "&")
        .replace("%2C", ",")
        .replace("%09", "\t")
        .replace("%0A", "\n")
        .replace("%0D", "\r")
        .replace("%25", "%")
}

pub(super) fn map_to_so_type(raw_type: &str, kind: &str) -> String {
    if kind == "primer" {
        return "primer_bind".to_string();
    }
    if kind == "part" && raw_type.trim().is_empty() {
        return "engineered_region".to_string();
    }
    let normalized = raw_type.trim();
    match normalized.to_ascii_lowercase().as_str() {
        "cds" | "coding_sequence" => "CDS".to_string(),
        "gene" => "gene".to_string(),
        "mrna" | "transcript" => "mRNA".to_string(),
        "exon" => "exon".to_string(),
        "intron" => "intron".to_string(),
        "promoter" => "promoter".to_string(),
        "terminator" => "terminator".to_string(),
        "rbs" | "ribosome_binding_site" => "ribosome_entry_site".to_string(),
        "rep_origin" | "ori" | "origin" => "origin_of_replication".to_string(),
        "primer" | "primer_bind" | "oligo" => "primer_bind".to_string(),
        "enhancer" => "enhancer".to_string(),
        "operator" => "operator".to_string(),
        "poly_a_signal" | "polya_signal" => "polyA_signal_sequence".to_string(),
        "5'utr" | "five_prime_utr" => "five_prime_UTR".to_string(),
        "3'utr" | "three_prime_utr" => "three_prime_UTR".to_string(),
        "ncrna" => "ncRNA".to_string(),
        "trna" => "tRNA".to_string(),
        "rrna" => "rRNA".to_string(),
        "protein_bind" => "protein_binding_site".to_string(),
        "misc_feature" | "misc" | "" => "region".to_string(),
        "misc_rna" => "transcript_region".to_string(),
        "misc_recomb" => "recombination_feature".to_string(),
        "regulatory" => "regulatory_region".to_string(),
        "tag" | "epitope" => "polypeptide_region".to_string(),
        _ => sanitize_source(normalized),
    }
}

pub(super) fn strand_symbol(feat: &FeatureInput) -> char {
    if let Some(fwd) = feat.forward {
        return if fwd { '+' } else { '-' };
    }
    if feat.strand < 0 {
        '-'
    } else if feat.strand > 0 {
        '+'
    } else {
        '.'
    }
}

pub(crate) fn extract_notes_text(notes: &Option<serde_json::Value>) -> String {
    let Some(val) = notes else {
        return String::new();
    };
    match val {
        serde_json::Value::String(s) => s.clone(),
        serde_json::Value::Array(arr) => arr
            .iter()
            .filter_map(|v| v.as_str())
            .collect::<Vec<_>>()
            .join("; "),
        serde_json::Value::Object(map) => {
            let mut parts = Vec::new();
            for (k, v) in map {
                let text = match v {
                    serde_json::Value::Array(a) => a
                        .iter()
                        .filter_map(|x| x.as_str().map(|s| s.to_string()).or_else(|| Some(x.to_string())))
                        .collect::<Vec<_>>()
                        .join(", "),
                    serde_json::Value::String(s) => s.clone(),
                    other => other.to_string(),
                };
                if !text.is_empty() {
                    parts.push(format!("{}={}", k, text));
                }
            }
            parts.join("; ")
        }
        other => other.to_string(),
    }
}

pub(super) fn hex_to_rgb(color: Option<&str>) -> String {
    let default_rgb = "59,130,246".to_string();
    let Some(raw) = color else {
        return default_rgb;
    };
    let hex = raw.trim().trim_start_matches('#');
    if hex.is_ascii() && hex.len() == 6 {
        if let (Ok(r), Ok(g), Ok(b)) = (
            u8::from_str_radix(&hex[0..2], 16),
            u8::from_str_radix(&hex[2..4], 16),
            u8::from_str_radix(&hex[4..6], 16),
        ) {
            return format!("{},{},{}", r, g, b);
        }
    }
    default_rgb
}

pub(super) fn split_at_char_limit(s: &str, max_chars: usize) -> (&str, &str) {
    match s.char_indices().nth(max_chars) {
        Some((idx, _)) => s.split_at(idx),
        None => (s, ""),
    }
}

pub(super) fn truncate_chars(s: &mut String, max_chars: usize) {
    if let Some((idx, _)) = s.char_indices().nth(max_chars) {
        s.truncate(idx);
    }
}

pub(super) fn wrap_sequence(seq: &str, width: usize) -> Vec<String> {
    let w = if width == 0 { 80 } else { width };
    seq.as_bytes()
        .chunks(w)
        .map(|chunk| String::from_utf8_lossy(chunk).to_string())
        .collect()
}

pub(super) struct UnifiedAnnotation<'a> {
    kind: &'a str, // "feature" | "primer" | "part"
    feat: &'a FeatureInput,
}

pub(super) fn collect_annotations<'a>(seq: &'a SequenceInput, opts: &ConversionOptions) -> Vec<UnifiedAnnotation<'a>> {
    let mut items = Vec::new();
    for f in &seq.features {
        items.push(UnifiedAnnotation { kind: "feature", feat: f });
    }
    if opts.include_primers {
        for p in &seq.primers {
            items.push(UnifiedAnnotation { kind: "primer", feat: p });
        }
    }
    if opts.include_parts {
        for pt in &seq.parts {
            items.push(UnifiedAnnotation { kind: "part", feat: pt });
        }
    }
    items.sort_by_key(|a| (a.feat.start, a.feat.end));
    items
}

pub(super) fn clamp_feature_coords(start0: usize, end0: usize, seq_len: usize) -> (usize, usize) {
    if seq_len == 0 {
        (start0, end0)
    } else {
        let max_idx = seq_len - 1;
        (start0.min(max_idx), end0.min(max_idx))
    }
}

pub(super) fn compute_1based_coords(start0: usize, end0: usize, seq_len: usize, circular: bool) -> (usize, usize) {
    let (cs, ce) = clamp_feature_coords(start0, end0, seq_len);
    let s1 = cs + 1;
    let e1 = if circular && ce < cs && seq_len > 0 {
        // Per GFF3 v1.26 circular genome spec: coordinates wrapping origin extend beyond seq_len
        ce + 1 + seq_len
    } else {
        (ce + 1).max(s1)
    };
    (s1, e1)
}

pub(super) fn extract_feature_subsequence(sequence: &str, start0: usize, end0: usize, strand: char, circular: bool) -> String {
    if sequence.is_empty() {
        return String::new();
    }
    let bytes = sequence.as_bytes();
    let len = bytes.len();
    if start0 >= len {
        return String::new();
    }
    let raw = if end0 >= start0 {
        let clamped_end = end0.min(len - 1);
        String::from_utf8_lossy(&bytes[start0..=clamped_end]).to_string()
    } else if circular {
        let first = String::from_utf8_lossy(&bytes[start0..len]);
        let clamped_end = end0.min(len - 1);
        let second = String::from_utf8_lossy(&bytes[0..=clamped_end]);
        format!("{}{}", first, second)
    } else {
        String::new()
    };

    if strand == '-' {
        reverse_complement_str(&raw)
    } else {
        raw
    }
}

// ── Format Serializers ──────────────────────────────────────────────────────

