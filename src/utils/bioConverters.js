/**
 * bioConverters.js
 * Frontend bioinformatics format conversion engine & parsers.
 * Bridges native Rust converter module (src-tauri/src/converter.rs) via Tauri IPC
 * and provides parsers for GFF3, GFF2, GTF, BED, EMBL, ClustalW, PHYLIP, and Stockholm.
 */
import { invoke } from "@tauri-apps/api/core";
import { jsonToGenbank, jsonToFasta, jsonToBed } from "@teselagen/bio-parsers";
import { tidyUpSequenceData } from "@teselagen/sequence-utils";

export const BIO_FORMATS = [
  {
    id: "gff3",
    name: "GFF3",
    fullName: "General Feature Format v3 (.gff3)",
    extension: "gff3",
    category: "Annotation Track",
    description: "Strict GFF3 v1.26 with SO terms, 1-based coords, circular origin wrap, & optional ##FASTA.",
    supportsSequence: true,
    supportsAlignment: false,
  },
  {
    id: "gff",
    name: "GFF2",
    fullName: "General Feature Format v2 (.gff)",
    extension: "gff",
    category: "Annotation Track",
    description: "Classic GFF2 9-column tab-delimited feature annotation format.",
    supportsSequence: true,
    supportsAlignment: false,
  },
  {
    id: "gtf",
    name: "GTF",
    fullName: "Gene Transfer Format (.gtf)",
    extension: "gtf",
    category: "Annotation Track",
    description: "RNA-seq / transcriptomics GTF (GFF2.2) with gene_id & transcript_id attributes.",
    supportsSequence: true,
    supportsAlignment: false,
  },
  {
    id: "bed",
    name: "BED",
    fullName: "UCSC BED Track (.bed)",
    extension: "bed",
    category: "Annotation Track",
    description: "0-based half-open BED9 genomic intervals with RGB feature colors & origin splitting.",
    supportsSequence: true,
    supportsAlignment: false,
  },
  {
    id: "genbank",
    name: "GenBank",
    fullName: "NCBI GenBank Flat File (.gb)",
    extension: "gb",
    category: "Sequence + Annotations",
    description: "Full LOCUS topology, FEATURES/primers table, and ORIGIN sequence.",
    supportsSequence: true,
    supportsAlignment: false,
  },
  {
    id: "embl",
    name: "EMBL",
    fullName: "EMBL / ENA Flat File (.embl)",
    extension: "embl",
    category: "Sequence + Annotations",
    description: "European Nucleotide Archive flat file with FT table and SQ base counts.",
    supportsSequence: true,
    supportsAlignment: false,
  },
  {
    id: "fasta",
    name: "FASTA",
    fullName: "FASTA Sequence (.fasta)",
    extension: "fasta",
    category: "Sequence Only",
    description: "Standard 80-col wrapped FASTA (or aligned multi-FASTA for alignment tabs).",
    supportsSequence: true,
    supportsAlignment: true,
  },
  {
    id: "fastq",
    name: "FASTQ",
    fullName: "FASTQ Sequence + Quality (.fastq)",
    extension: "fastq",
    category: "Sequence Only",
    description: "4-line FASTQ with Phred+33 quality scores (uses .ab1 chromatogram scores or Q40 default).",
    supportsSequence: true,
    supportsAlignment: false,
  },
  {
    id: "tsv",
    name: "TSV Table",
    fullName: "TSV Annotation & Primer Table (.tsv)",
    extension: "tsv",
    category: "Table / Spreadsheet",
    description: "Tab-separated spreadsheet of features, primers, 1-bp coords, and extracted DNA.",
    supportsSequence: true,
    supportsAlignment: false,
  },
  {
    id: "csv",
    name: "CSV Table",
    fullName: "CSV Annotation & Primer Table (.csv)",
    extension: "csv",
    category: "Table / Spreadsheet",
    description: "RFC-4180 comma-separated table ready for Excel, R, or pandas.",
    supportsSequence: true,
    supportsAlignment: false,
  },
  {
    id: "json",
    name: "BioJSON",
    fullName: "Structured BioJSON (.json)",
    extension: "json",
    category: "Structured Data",
    description: "Structured JSON preserving sequence, topology, features, primers, & notes.",
    supportsSequence: true,
    supportsAlignment: true,
  },
  {
    id: "clustal",
    name: "ClustalW",
    fullName: "ClustalW Alignment (.aln)",
    extension: "aln",
    category: "Multiple Sequence Alignment",
    description: "Interleaved ClustalW MSA with consensus conservation symbols (*, :, .).",
    supportsSequence: false,
    supportsAlignment: true,
  },
  {
    id: "phylip",
    name: "PHYLIP",
    fullName: "PHYLIP Sequential (.phy)",
    extension: "phy",
    category: "Multiple Sequence Alignment",
    description: "PHYLIP alignment compatible with IQ-TREE, RAxML, and PhyML.",
    supportsSequence: false,
    supportsAlignment: true,
  },
  {
    id: "stockholm",
    name: "Stockholm",
    fullName: "Stockholm 1.0 Alignment (.sto)",
    extension: "sto",
    category: "Multiple Sequence Alignment",
    description: "PFAM/HMMER Stockholm alignment format.",
    supportsSequence: false,
    supportsAlignment: true,
  },
];

function normalizeAnnotationList(rawList, kind = "feature", seqLen = 0) {
  const arr = Array.isArray(rawList)
    ? rawList
    : rawList && typeof rawList === "object"
    ? Object.values(rawList)
    : [];

  return arr
    .filter(Boolean)
    .map((item, idx) => {
      let start = Number.isFinite(Number(item.start)) ? Math.max(0, Number(item.start)) : 0;
      let end = Number.isFinite(Number(item.end)) ? Math.max(0, Number(item.end)) : start;
      if (seqLen > 0) {
        start = Math.min(seqLen - 1, start);
        end = Math.min(seqLen - 1, end);
      }
      let strand = 1;
      if (typeof item.forward === "boolean") {
        strand = item.forward ? 1 : -1;
      } else if (Number(item.strand) < 0) {
        strand = -1;
      }
      return {
        id: item.id ? String(item.id) : `${kind}_${idx + 1}`,
        name: String(item.name || item.type || `${kind}_${idx + 1}`),
        type: String(item.type || (kind === "primer" ? "primer_bind" : "misc_feature")),
        start,
        end,
        strand,
        color: item.color ? String(item.color) : null,
        notes: item.notes ?? null,
        forward: strand >= 0,
      };
    });
}

function extractQualities(seqData) {
  if (Array.isArray(seqData?.qualNums) && seqData.qualNums.length > 0) {
    return seqData.qualNums.map((q) => Math.max(0, Math.min(93, Number(q) || 0)));
  }
  const chrom = seqData?.chromatogramData;
  if (!chrom) return null;
  if (Array.isArray(chrom.qualNums) && chrom.qualNums.length > 0) {
    return chrom.qualNums.map((q) => Math.max(0, Math.min(93, Number(q) || 0)));
  }
  if (Array.isArray(chrom.phred) && chrom.phred.length > 0) {
    return chrom.phred.map((q) => Math.max(0, Math.min(93, Number(q) || 0)));
  }
  if (Array.isArray(chrom.baseTraces) && chrom.baseTraces.length > 0) {
    return chrom.baseTraces.map((b) => Math.max(0, Math.min(93, Number(b?.qual ?? 40) || 40)));
  }
  return null;
}

/**
 * Converts OVE sequenceData (which may store features/primers as maps or arrays)
 * into clean Rust SequenceInput JSON.
 */
export function normalizeSequenceForBackend(seqData) {
  if (!seqData) return null;
  const seqStr = String(seqData.sequence || "");
  const seqLen = seqStr.length;
  return {
    name: String(seqData.name || "Untitled"),
    sequence: seqStr,
    circular: seqData.circular !== false,
    features: normalizeAnnotationList(seqData.features, "feature", seqLen),
    primers: normalizeAnnotationList(seqData.primers, "primer", seqLen),
    parts: normalizeAnnotationList(seqData.parts, "part", seqLen),
    description: seqData.description ? String(seqData.description) : null,
    qualities: extractQualities(seqData),
  };
}

/**
 * Extracts aligned tracks from an alignment tab's sequenceData.
 */
export function extractAlignmentTracks(seqData) {
  const aln = seqData?.alignmentData;
  if (!aln) return [];
  if (Array.isArray(aln.alignmentTracks) && aln.alignmentTracks.length > 0) {
    return aln.alignmentTracks.map((t, i) => ({
      name: t.alignmentData?.name || t.sequenceData?.name || `Seq_${i + 1}`,
      sequence: t.alignmentData?.sequence || t.sequenceData?.sequence || "",
    }));
  }
  if (Array.isArray(aln.pairwiseAlignments) && aln.pairwiseAlignments.length > 0) {
    const tracks = [];
    aln.pairwiseAlignments.forEach((pair, pIdx) => {
      pair.forEach((t, tIdx) => {
        tracks.push({
          name: `${t.alignmentData?.name || `Seq`}_pair${pIdx + 1}_${tIdx + 1}`,
          sequence: t.alignmentData?.sequence || "",
        });
      });
    });
    return tracks;
  }
  return [];
}

/**
 * Converts sequenceData or alignmentData to the requested target format.
 * Uses native Rust backend via Tauri IPC with clean JS fallback.
 */
export async function convertBioData(seqData, formatId, options = {}) {
  const fmt = (formatId || "gff3").toLowerCase();
  const isAlignment = !!seqData?.isAlignment;
  const alignmentTracks = isAlignment ? extractAlignmentTracks(seqData) : null;

  const backendOpts = {
    source: options.source || "VectorEditorKart",
    seqid: options.seqid || null,
    include_fasta_in_gff3: options.includeFastaInGff3 !== false,
    include_primers: options.includePrimers !== false,
    include_parts: options.includeParts !== false,
    map_so_terms: options.mapSoTerms !== false,
    include_bed_header: options.includeBedHeader !== false,
    line_width: Number(options.lineWidth) || 80,
  };

  const payload = {
    format: fmt,
    sequence_data: !isAlignment ? normalizeSequenceForBackend(seqData) : null,
    alignment_tracks: alignmentTracks,
    options: backendOpts,
  };

  try {
    const res = await invoke("convert_bio_sequence", { request: payload });
    if (res && typeof res.content === "string") {
      return res;
    }
  } catch (err) {
    console.warn("Rust converter IPC fallback to JS:", err);
  }

  // Fallback pure-JS conversion (e.g., if running inside plain Vite browser preview)
  return convertInJsFallback(seqData, fmt, options);
}

function escapeGff3(val) {
  return String(val)
    .replace(/%/g, "%25")
    .replace(/;/g, "%3B")
    .replace(/=/g, "%3D")
    .replace(/&/g, "%26")
    .replace(/,/g, "%2C")
    .replace(/\t/g, "%09")
    .replace(/\n/g, "%0A");
}

function normalizeNoteScalar(val) {
  if (typeof val === "string") return val;
  if (typeof val === "object") return JSON.stringify(val);
  return String(val);
}

/**
 * Normalizes feature/annotation qualifier notes so @teselagen/bio-parsers'
 * jsonToGenbank never crashes in mangleOrStripUrls when given numeric qualifiers
 * (e.g. codon_start: [1], transl_table: [11]) and drops downstream qualifiers.
 */
export function prepareSequenceForGenbank(seqData) {
  if (!seqData || typeof seqData !== "object") return seqData;
  const prepared = { ...seqData };
  if (prepared.definition != null && typeof prepared.definition !== "string") {
    prepared.definition = String(prepared.definition);
  }
  if (prepared.description != null && typeof prepared.description !== "string") {
    prepared.description = String(prepared.description);
  }

  const normalizeAnnotation = (ann) => {
    if (!ann || typeof ann !== "object") return ann;
    const next = { ...ann };
    if (next.name != null && typeof next.name !== "string") {
      next.name = String(next.name);
    }
    if (next.type != null && typeof next.type !== "string") {
      next.type = String(next.type);
    }
    if (next.color != null && typeof next.color !== "string") {
      next.color = String(next.color);
    }
    if (next.labelColor != null && typeof next.labelColor !== "string") {
      next.labelColor = String(next.labelColor);
    }

    let rawNotes = next.notes;
    if (typeof rawNotes === "string") {
      try {
        const parsed = JSON.parse(rawNotes);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          rawNotes = parsed;
        }
      } catch {
        // Leave unparseable string for upstream handler
      }
    }

    if (rawNotes && typeof rawNotes === "object" && !Array.isArray(rawNotes)) {
      const nextNotes = {};
      for (const [key, val] of Object.entries(rawNotes)) {
        if (val === undefined || val === null) continue;
        if (key === "color" || key === "labelColor") {
          const single = Array.isArray(val) ? val.find((v) => v !== undefined && v !== null) : val;
          if (single !== undefined && single !== null && String(single) !== "") {
            nextNotes[key] = String(single);
          }
          continue;
        }
        if (Array.isArray(val)) {
          nextNotes[key] = val
            .filter((v) => v !== undefined && v !== null)
            .map(normalizeNoteScalar);
        } else {
          nextNotes[key] = [normalizeNoteScalar(val)];
        }
      }
      next.notes = nextNotes;
    }
    return next;
  };

  for (const field of ["features", "primers", "parts", "warnings", "assemblyPieces", "lineageAnnotations"]) {
    const coll = prepared[field];
    if (Array.isArray(coll)) {
      prepared[field] = coll.map(normalizeAnnotation);
    } else if (coll && typeof coll === "object") {
      const nextObj = {};
      for (const [k, item] of Object.entries(coll)) {
        nextObj[k] = normalizeAnnotation(item);
      }
      prepared[field] = nextObj;
    }
  }

  return prepared;
}

export function serializeGenbankSafe(seqData, options) {
  return jsonToGenbank(prepareSequenceForGenbank(seqData), options);
}

function convertInJsFallback(seqData, fmt, options = {}) {
  const norm = normalizeSequenceForBackend(seqData) || {
    name: "Untitled",
    sequence: "",
    circular: true,
    features: [],
    primers: [],
    parts: [],
  };

  let content = "";
  let extension = fmt;
  let recordCount = norm.features.length;

  if (fmt === "genbank" || fmt === "gb" || fmt === "gbk" || fmt === "gbff") {
    content = serializeGenbankSafe(tidyUpSequenceData({ ...seqData }));
    extension = fmt === "gbff" ? "gbff" : "gb";
  } else if (fmt === "fasta" || fmt === "fa") {
    content = jsonToFasta(tidyUpSequenceData({ ...seqData }));
    extension = "fasta";
    recordCount = 1;
  } else if (fmt === "fastq" || fmt === "fq") {
    const cleanSeq = (norm.sequence || "").replace(/\s+/g, "").toUpperCase();
    const quals = Array.from({ length: cleanSeq.length }, (_, idx) => {
      const q = norm.qualities?.[idx] ?? 40;
      return String.fromCharCode(Math.max(0, Math.min(93, q)) + 33);
    }).join("");
    const id = (options.seqid || norm.name || "sequence_1").replace(/\s+/g, "_");
    content = `@${id}\n${cleanSeq}\n+\n${quals}\n`;
    extension = "fastq";
    recordCount = 1;
  } else if (fmt === "bed") {
    const seqid = (options.seqid || norm.name || "sequence_1").replace(/\s+/g, "_");
    const seqLen = norm.sequence.length;
    const lines = [];
    if (options.includeBedHeader !== false) {
      lines.push(`track name="${seqid}" description="${seqid} annotations" itemRgb="On"`);
    }
    const items = [
      ...norm.features,
      ...(options.includePrimers !== false ? norm.primers : []),
      ...(options.includeParts !== false ? norm.parts : []),
    ];
    recordCount = 0;
    items.forEach((f, i) => {
      const fname = (f.name || `feat_${i + 1}`).replace(/\t/g, " ");
      const strand = f.strand < 0 ? "-" : "+";
      if (norm.circular && f.end < f.start && seqLen > f.start) {
        lines.push(`${seqid}\t${f.start}\t${seqLen}\t${fname}_part1\t0\t${strand}\t${f.start}\t${seqLen}\t96,165,250`);
        const p2End = Math.min(seqLen, f.end + 1);
        lines.push(`${seqid}\t0\t${p2End}\t${fname}_part2\t0\t${strand}\t0\t${p2End}\t96,165,250`);
        recordCount += 2;
      } else {
        const s0 = f.start;
        const rawEnd = Math.max(s0 + 1, f.end + 1);
        const e0 = seqLen > 0 ? Math.max(s0 + 1, Math.min(seqLen, rawEnd)) : rawEnd;
        lines.push(`${seqid}\t${s0}\t${e0}\t${fname}\t0\t${strand}\t${s0}\t${e0}\t96,165,250`);
        recordCount += 1;
      }
    });
    content = lines.join("\n") + "\n";
    extension = "bed";
  } else if (fmt === "json") {
    content = JSON.stringify(norm, null, 2) + "\n";
    extension = "json";
  } else if (fmt === "gff3" || fmt === "gff" || fmt === "gtf") {
    const seqid = (options.seqid || norm.name || "sequence_1").replace(/\s+/g, "_");
    const regionLen = Math.max(1, norm.sequence.length);
    const lines =
      fmt === "gff3"
        ? ["##gff-version 3", `##sequence-region ${seqid} 1 ${regionLen}`]
        : fmt === "gff"
        ? ["##gff-version 2"]
        : [`# GTF2.2 for ${seqid}`];
    if (fmt === "gff3" && norm.circular) {
      lines.push(
        `${seqid}\tVectorEditorKart\tregion\t1\t${regionLen}\t.\t+\t.\tID=${escapeGff3(seqid)}_region;Name=${escapeGff3(norm.name || seqid)};Is_circular=true`
      );
    }
    const items = [
      ...norm.features.map((f) => ({ ...f, kind: "feature" })),
      ...(options.includePrimers !== false ? norm.primers.map((p) => ({ ...p, kind: "primer" })) : []),
      ...(options.includeParts !== false ? norm.parts.map((pt) => ({ ...pt, kind: "part" })) : []),
    ];
    recordCount = items.length;
    items.forEach((f, i) => {
      const s1 = f.start + 1;
      const e1 = norm.circular && f.end < f.start ? f.end + 1 + norm.sequence.length : Math.max(s1, f.end + 1);
      const strand = f.strand < 0 ? "-" : "+";
      const phase = f.type === "CDS" ? "0" : ".";
      const attr =
        fmt === "gff3"
          ? `ID=${escapeGff3(f.id || `f_${i + 1}`)};Name=${escapeGff3(f.name)}`
          : fmt === "gtf"
          ? `gene_id "${f.id || f.name}"; transcript_id "${f.id || f.name}.1";`
          : `Sequence "${f.name}"`;
      lines.push(`${seqid}\tVectorEditorKart\t${f.type}\t${s1}\t${e1}\t.\t${strand}\t${phase}\t${attr}`);
    });
    if (fmt === "gff3" && options.includeFastaInGff3 !== false && norm.sequence) {
      lines.push("##FASTA", `>${seqid}`, norm.sequence.toUpperCase());
    }
    content = lines.join("\n") + "\n";
  } else {
    content = JSON.stringify(norm, null, 2);
  }

  return {
    format: fmt,
    extension,
    content,
    line_count: content.split("\n").length,
    byte_size: content.length,
    record_count: recordCount,
  };
}

/**
 * Sniff file content to normalize format extension for @teselagen/bio-parsers.
 */
export function sniffFileName(fileName, text = "") {
  const trimmed = String(text).trimStart();
  const lower = (fileName || "").toLowerCase();

  if (/^locus\b/i.test(trimmed) || lower.endsWith(".ape") || lower.endsWith(".gb") || lower.endsWith(".genbank") || lower.endsWith(".gbk") || lower.endsWith(".gbff")) {
    return fileName.replace(/\.[^.]+$/, "") + ".gb";
  }
  if (trimmed.startsWith(">") || lower.endsWith(".fasta") || lower.endsWith(".fa") || lower.endsWith(".fna")) {
    return fileName.replace(/\.[^.]+$/, "") + ".fasta";
  }
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return fileName.replace(/\.[^.]+$/, "") + ".json";
  }
  if (trimmed.startsWith("<")) {
    return fileName.replace(/\.[^.]+$/, "") + ".xml";
  }
  return fileName;
}

/**
 * Checks whether a file should be parsed by our extended bioinformatics parser
 * (GFF3, GFF2, GTF, BED, EMBL, FASTQ, ClustalW, PHYLIP, Stockholm).
 */
export function isExtendedFormat(fileName, text = "") {
  const lower = (fileName || "").toLowerCase();
  const trimmed = String(text).trimStart();
  if (
    lower.endsWith(".gff3") ||
    lower.endsWith(".gff") ||
    lower.endsWith(".gtf") ||
    lower.endsWith(".bed") ||
    lower.endsWith(".embl") ||
    lower.endsWith(".emb") ||
    lower.endsWith(".fastq") ||
    lower.endsWith(".fq") ||
    lower.endsWith(".aln") ||
    lower.endsWith(".clustal") ||
    lower.endsWith(".phy") ||
    lower.endsWith(".phylip") ||
    lower.endsWith(".sto") ||
    lower.endsWith(".stockholm")
  ) {
    return true;
  }
  return (
    trimmed.startsWith("##gff-version") ||
    trimmed.startsWith("ID   ") ||
    trimmed.startsWith("@") ||
    trimmed.startsWith("CLUSTAL") ||
    trimmed.startsWith("# STOCKHOLM")
  );
}

/**
 * Parses GFF/GFF3/GTF/BED/EMBL text files into OVE-compatible sequenceData.
 * Delegates to Rust parser when available, with JS parser fallback.
 */
export async function parseExtendedBioFile(fileName, text) {
  const lower = (fileName || "").toLowerCase();

  // Check if alignment format (ClustalW / PHYLIP / Stockholm)
  if (
    lower.endsWith(".aln") ||
    lower.endsWith(".clustal") ||
    text.trimStart().startsWith("CLUSTAL")
  ) {
    return parseClustalAlignment(fileName, text);
  }
  if (lower.endsWith(".sto") || lower.endsWith(".stockholm") || text.trimStart().startsWith("# STOCKHOLM")) {
    return parseStockholmAlignment(fileName, text);
  }
  if (lower.endsWith(".phy") || lower.endsWith(".phylip")) {
    return parsePhylipAlignment(fileName, text);
  }

  try {
    const parsed = await invoke("parse_bio_file_text", { fileName, content: text });
    if (parsed) {
      return tidyUpSequenceData({
        name: parsed.name || fileName.replace(/\.[^/.]+$/, ""),
        sequence: parsed.sequence || "",
        circular: !!parsed.circular,
        features: parsed.features || [],
        primers: parsed.primers || [],
        parts: parsed.parts || [],
        description: parsed.description || "",
        ...(Array.isArray(parsed.qualities) && parsed.qualities.length > 0
          ? { qualNums: parsed.qualities }
          : {}),
      });
    }
  } catch (err) {
    console.warn("Rust parse_bio_file_text unavailable, falling back to JS parser:", err);
  }

  return parseGffOrBedJsFallback(fileName, text);
}

function parseClustalAlignment(fileName, text) {
  const trackMap = new Map();
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (
      !trimmed ||
      trimmed.startsWith("CLUSTAL") ||
      trimmed.startsWith("MUSCLE") ||
      /^[.*:\s]+$/.test(trimmed) ||
      line.startsWith(" ")
    ) {
      continue;
    }
    const parts = trimmed.split(/\s+/);
    if (parts.length >= 2) {
      const name = parts[0];
      const chunk = parts[1].replace(/\d+$/, "");
      if (/^[A-Za-z\-*.]+$/.test(chunk)) {
        trackMap.set(name, (trackMap.get(name) || "") + chunk);
      }
    }
  }
  if (trackMap.size === 0) return null;

  const tracks = Array.from(trackMap.entries()).map(([name, seq]) => ({
    sequenceData: { name, sequence: seq.replace(/-/g, ""), circular: false },
    alignmentData: { name, sequence: seq },
  }));

  const title = fileName.replace(/\.[^/.]+$/, "");
  return {
    name: title,
    sequence: tracks[0].sequenceData.sequence,
    circular: false,
    features: [],
    isAlignment: true,
    alignmentData: {
      id: `align_${Date.now()}`,
      name: title,
      alignmentTracks: tracks,
    },
  };
}

function parseStockholmAlignment(fileName, text) {
  const trackMap = new Map();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line === "//") continue;
    const parts = line.split(/\s+/);
    if (parts.length >= 2) {
      trackMap.set(parts[0], (trackMap.get(parts[0]) || "") + parts[1]);
    }
  }
  if (trackMap.size === 0) return null;

  const tracks = Array.from(trackMap.entries()).map(([name, seq]) => ({
    sequenceData: { name, sequence: seq.replace(/[-.]/g, ""), circular: false },
    alignmentData: { name, sequence: seq.replace(/\./g, "-") },
  }));
  const title = fileName.replace(/\.[^/.]+$/, "");
  return {
    name: title,
    sequence: tracks[0].sequenceData.sequence,
    circular: false,
    features: [],
    isAlignment: true,
    alignmentData: {
      id: `align_${Date.now()}`,
      name: title,
      alignmentTracks: tracks,
    },
  };
}

function parsePhylipAlignment(fileName, text) {
  const lines = text.split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return null;
  const headerMatch = lines[0].trim().match(/^(\d+)\s+(\d+)/);
  if (!headerMatch) return null;
  const numSeqs = parseInt(headerMatch[1], 10);
  const alignLen = parseInt(headerMatch[2], 10);
  if (numSeqs <= 0) return null;

  const entries = [];
  let blockCursor = 0;

  for (let i = 1; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;

    if (entries.length < numSeqs) {
      const parts = trimmed.split(/\s+/);
      const cur = entries[entries.length - 1];
      // Sequential multi-line continuation if only 1 token and previous track hasn't reached alignLen
      if (
        cur &&
        parts.length === 1 &&
        alignLen > 0 &&
        cur.seq.length < alignLen &&
        /^[A-Za-z\-*.]+$/.test(parts[0])
      ) {
        cur.seq += parts[0].replace(/\./g, "-");
        continue;
      }
      if (parts.length >= 2) {
        entries.push({
          name: parts[0],
          seq: parts.slice(1).join("").replace(/\./g, "-"),
        });
      }
    } else {
      const seqChunk = trimmed.replace(/\s+/g, "").replace(/\./g, "-");
      // Sequential mode if earlier entries are already complete; otherwise interleaved round-robin
      const isSequentialMode = alignLen > 0 && entries[0].seq.length >= alignLen;
      if (isSequentialMode) {
        const nextIncomplete = entries.find((e) => e.seq.length < alignLen) || entries[entries.length - 1];
        nextIncomplete.seq += seqChunk;
      } else {
        const targetIdx = blockCursor % numSeqs;
        entries[targetIdx].seq += seqChunk;
        blockCursor++;
      }
    }
  }

  if (entries.length === 0) return null;
  const tracks = entries.map((e) => ({
    sequenceData: { name: e.name, sequence: e.seq.replace(/-/g, ""), circular: false },
    alignmentData: { name: e.name, sequence: e.seq },
  }));
  const title = fileName.replace(/\.[^/.]+$/, "");
  return {
    name: title,
    sequence: tracks[0].sequenceData.sequence,
    circular: false,
    features: [],
    isAlignment: true,
    alignmentData: {
      id: `align_${Date.now()}`,
      name: title,
      alignmentTracks: tracks,
    },
  };
}

function parseFastqJsFallback(fileName, text) {
  const lines = text.split(/\r?\n/);
  let name = "";
  let description = "";
  let seq = "";
  let qualRaw = "";
  let state = 0; // 0: seek @, 1: seq, 2: qual

  for (const raw of lines) {
    const t = raw.trim();
    if (!t) continue;
    if (state === 0) {
      if (!t.startsWith("@")) return null;
      const hdr = t.slice(1).trim();
      const firstWs = hdr.search(/\s/);
      if (firstWs > -1) {
        name = hdr.slice(0, firstWs) || "Sequence";
        description = hdr.slice(firstWs + 1).trim();
      } else {
        name = hdr || "Sequence";
      }
      state = 1;
    } else if (state === 1) {
      if (t.startsWith("+")) {
        if (!seq) return null;
        state = 2;
      } else {
        seq += t.replace(/\s+/g, "").toUpperCase();
      }
    } else {
      qualRaw += t.replace(/\s+/g, "");
      if (qualRaw.length >= seq.length) break;
    }
  }
  if (state !== 2 || !seq) return null;
  const qualNums = [];
  for (let i = 0; i < seq.length; i++) {
    qualNums.push(i < qualRaw.length ? Math.max(0, qualRaw.charCodeAt(i) - 33) : 40);
  }
  return tidyUpSequenceData({
    name: name || fileName.replace(/\.[^/.]+$/, ""),
    sequence: seq,
    circular: false,
    features: [],
    description,
    qualNums,
  });
}

function parseGffOrBedJsFallback(fileName, text) {
  const lines = text.split(/\r?\n/);
  const lower = (fileName || "").toLowerCase();
  const trimmedStart = text.trimStart();
  if (lower.endsWith(".fastq") || lower.endsWith(".fq") || trimmedStart.startsWith("@")) {
    const fq = parseFastqJsFallback(fileName, text);
    if (fq) return fq;
  }

  const features = [];
  let seqName = fileName.replace(/\.[^/.]+$/, "");
  let fastaMode = false;
  let seq = "";
  let circular = false;
  let maxEnd = 0;
  let regionEnd = 0;

  if (lower.endsWith(".bed")) {
    lines.forEach((line, idx) => {
      const t = line.trim();
      if (!t || t.startsWith("#") || t.startsWith("track ") || t.startsWith("browser ")) return;
      const cols = t.split("\t");
      if (cols.length < 3) return;
      seqName = cols[0] || seqName;
      const start = Math.max(0, parseInt(cols[1], 10) || 0);
      const endHalf = Math.max(start + 1, parseInt(cols[2], 10) || start + 1);
      maxEnd = Math.max(maxEnd, endHalf);
      features.push({
        id: `bed_${idx + 1}`,
        name: cols[3] && cols[3] !== "." ? cols[3] : `region_${idx + 1}`,
        type: "misc_feature",
        start,
        end: endHalf - 1,
        strand: cols[5] === "-" ? -1 : 1,
      });
    });
    return tidyUpSequenceData({
      name: seqName,
      sequence: "N".repeat(maxEnd),
      circular: false,
      features,
    });
  }

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line === "##FASTA") {
      fastaMode = true;
      continue;
    }
    if (fastaMode) {
      if (!line.startsWith(">")) seq += line.replace(/\s+/g, "");
      continue;
    }
    if (line.startsWith("##sequence-region")) {
      const parts = line.slice("##sequence-region".length).trim().split(/\s+/);
      if (parts.length >= 3) {
        if (!seqName || seqName === fileName.replace(/\.[^/.]+$/, "")) {
          seqName = parts[0] || seqName;
        }
        const rEnd = parseInt(parts[2], 10);
        if (Number.isFinite(rEnd) && rEnd > 0) {
          regionEnd = Math.max(regionEnd, rEnd);
          maxEnd = Math.max(maxEnd, rEnd);
        }
      }
      continue;
    }
    if (line.startsWith("#")) continue;
    const cols = line.split("\t");
    if (cols.length < 8) continue;
    seqName = cols[0] || seqName;
    const fType = (cols[2] || "").trim();
    const start1 = Math.max(1, parseInt(cols[3], 10) || 1);
    const end1 = Math.max(start1, parseInt(cols[4], 10) || start1);
    maxEnd = Math.max(maxEnd, end1);

    const attrs = cols[8] || "";
    if (/Is_circular=true/i.test(attrs)) {
      const fLower = fType.toLowerCase();
      if (["region", "chromosome", "contig", "plasmid", "landmark", "source"].includes(fLower)) {
        circular = true;
        if (fLower === "region") {
          regionEnd = Math.max(regionEnd, end1);
          continue;
        }
      }
    }

    const nameMatch = attrs.match(/Name=([^;]+)/i) || attrs.match(/gene_id\s+"([^"]+)"/i);
    features.push({
      name: nameMatch ? decodeURIComponent(nameMatch[1]) : fType || "misc_feature",
      type: fType || "misc_feature",
      start: start1 - 1,
      end: end1 - 1,
      strand: cols[6] === "-" ? -1 : 1,
    });
  }

  const effectiveLen = seq ? seq.length : circular && regionEnd > 0 ? regionEnd : maxEnd;
  const finalSeq = seq || "N".repeat(effectiveLen);
  const finalFeatures = features.map((f) => {
    if (effectiveLen <= 0) return f;
    if (circular) {
      return {
        ...f,
        start: f.start % effectiveLen,
        end: f.end % effectiveLen,
      };
    }
    return {
      ...f,
      start: Math.min(effectiveLen - 1, f.start),
      end: Math.min(effectiveLen - 1, f.end),
    };
  });

  return tidyUpSequenceData({
    name: seqName,
    sequence: finalSeq,
    circular,
    features: finalFeatures,
  });
}
