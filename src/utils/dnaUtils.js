/**
 * dnaUtils.js
 * High-performance DNA / RNA utilities for sequence manipulation,
 * reverse-complement computation, live store sequence extraction,
 * and alignment orientation detection.
 */

/**
 * Extracts live in-memory sequenceData from the shared Redux store slice for the tab,
 * falling back to tab.sequenceData if unavailable.
 * Intentionally avoids importing appStore directly so Web Workers stay free of @teselagen/ove.
 */
export function getLiveSequenceData(tab) {
  if (!tab) return null;
  if (typeof window !== "undefined") {
    const entry = window._oveTabStores?.[tab.id];
    if (entry && entry.store && entry.editorName) {
      try {
        const state = entry.store.getState();
        const liveSeq = state?.VectorEditor?.[entry.editorName]?.sequenceData;
        if (liveSeq && liveSeq.sequence !== undefined) {
          return liveSeq;
        }
      } catch (e) {
        console.warn("Failed to get live sequence:", e);
      }
    }
  }
  return tab.sequenceData || null;
}

const COMPLEMENT_MAP = {
  A: "T", a: "t",
  T: "A", t: "a",
  U: "A", u: "a",
  C: "G", c: "g",
  G: "C", g: "c",
  R: "Y", r: "y",
  Y: "R", y: "r",
  S: "S", s: "s",
  W: "W", w: "w",
  K: "M", k: "m",
  M: "K", m: "k",
  B: "V", b: "v",
  D: "H", d: "h",
  H: "D", h: "d",
  V: "B", v: "b",
  N: "N", n: "n",
  "-": "-",
};

/**
 * Returns the reverse-complement string of a DNA/RNA sequence.
 */
export function reverseComplement(sequence) {
  if (!sequence || typeof sequence !== "string") return "";
  const arr = sequence.split("");
  const len = arr.length;
  const result = new Array(len);
  for (let i = 0; i < len; i++) {
    const char = arr[len - 1 - i];
    result[i] = COMPLEMENT_MAP[char] || char;
  }
  return result.join("");
}

function flipAnnotationCoord(item, len) {
  if (!item || len <= 0) return item;
  const rawStart = item.start !== undefined ? Number(item.start) : 0;
  const rawEnd = item.end !== undefined ? Number(item.end) : rawStart;
  const clampedStart = Math.max(0, Math.min(len - 1, rawStart));
  const clampedEnd = Math.max(0, Math.min(len - 1, rawEnd));
  const nextForward = typeof item.forward === "boolean" ? !item.forward : (item.strand || 1) < 0;
  return {
    ...item,
    start: len - 1 - clampedEnd,
    end: len - 1 - clampedStart,
    strand: nextForward ? 1 : -1,
    forward: nextForward,
  };
}

function flipAnnotationCollection(raw, len) {
  if (!raw) return raw;
  if (Array.isArray(raw)) {
    return raw.map((item) => flipAnnotationCoord(item, len));
  }
  if (typeof raw === "object") {
    const out = {};
    for (const [k, v] of Object.entries(raw)) {
      out[k] = flipAnnotationCoord(v, len);
    }
    return out;
  }
  return raw;
}

/**
 * Reverse complements full sequenceData including annotation coordinates and strands.
 */
export function reverseComplementSequenceData(seqData) {
  if (!seqData) return seqData;
  const seq = seqData.sequence || "";
  const len = seq.length;
  const revSeq = reverseComplement(seq);

  return {
    ...seqData,
    sequence: revSeq,
    features: seqData.features !== undefined ? flipAnnotationCollection(seqData.features, len) : [],
    primers: seqData.primers !== undefined ? flipAnnotationCollection(seqData.primers, len) : [],
    ...(seqData.parts !== undefined ? { parts: flipAnnotationCollection(seqData.parts, len) } : {}),
  };
}

/**
 * Fast k-mer frequency heuristic to determine if querySeq has a higher identity
 * match to refSeq in the reverse-complement orientation than in the forward orientation.
 * Returns true if reverse-complement matches significantly better.
 */
export function shouldReverseComplement(refSeq, querySeq, k = 7) {
  if (!refSeq || !querySeq) return false;
  const refClean = refSeq.replace(/-/g, "").toUpperCase();
  const queryClean = querySeq.replace(/-/g, "").toUpperCase();

  const minLen = Math.min(refClean.length, queryClean.length);
  const kmerSize = Math.max(4, Math.min(k, Math.floor(minLen / 2)));
  if (kmerSize < 4) return false;

  const refKmers = new Set();
  for (let i = 0; i <= refClean.length - kmerSize; i++) {
    refKmers.add(refClean.slice(i, i + kmerSize));
  }

  let fwdHits = 0;
  for (let i = 0; i <= queryClean.length - kmerSize; i++) {
    if (refKmers.has(queryClean.slice(i, i + kmerSize))) {
      fwdHits++;
    }
  }

  const queryRev = reverseComplement(queryClean);
  let revHits = 0;
  for (let i = 0; i <= queryRev.length - kmerSize; i++) {
    if (refKmers.has(queryRev.slice(i, i + kmerSize))) {
      revHits++;
    }
  }

  return revHits > fwdHits;
}

const IUPAC_BASES = {
  A: new Set(["A"]),
  C: new Set(["C"]),
  G: new Set(["G"]),
  T: new Set(["T", "U"]),
  U: new Set(["U", "T"]),
  R: new Set(["A", "G"]),
  Y: new Set(["C", "T", "U"]),
  S: new Set(["G", "C"]),
  W: new Set(["A", "T", "U"]),
  K: new Set(["G", "T", "U"]),
  M: new Set(["A", "C"]),
  B: new Set(["C", "G", "T", "U"]),
  D: new Set(["A", "G", "T", "U"]),
  H: new Set(["A", "C", "T", "U"]),
  V: new Set(["A", "C", "G"]),
  N: new Set(["A", "C", "G", "T", "U", "N"]),
};

export const BP_COLOR_PRESETS = {
  classic: {
    label: "Classic OVE",
    colors: { A: "#86efac", C: "#658fff", G: "#fde047", T: "#ee6262" },
  },
  colorblind: {
    label: "Colorblind Safe (Okabe-Ito)",
    colors: { A: "#56b4e9", C: "#009e73", G: "#f0e442", T: "#d55e00" },
  },
  gcFocus: {
    label: "GC-Rich Contrast",
    colors: { A: "#e2e8f0", C: "#2563eb", G: "#1d4ed8", T: "#cbd5e1" },
  },
  pastel: {
    label: "Soft Pastel",
    colors: { A: "#bbf7d0", C: "#bfdbfe", G: "#fef08a", T: "#fecaca" },
  },
};

export const CUSTOM_ENZYME_PRESETS = [
  { name: "SpCas9_NGG", site: "NGG", topSnipOffset: 0, bottomSnipOffset: 0, color: "#ec4899" },
  { name: "SaCas9_NNGRRT", site: "NNGRRT", topSnipOffset: 0, bottomSnipOffset: 0, color: "#8b5cf6" },
  { name: "Cas12a_TTTV", site: "TTTV", topSnipOffset: 0, bottomSnipOffset: 0, color: "#10b981" },
  { name: "Nb_BbvCI_Nick", site: "CCTCAGC", topSnipOffset: 2, bottomSnipOffset: 2, color: "#f59e0b" },
];

const IUPAC_REGEX_CHAR = {
  A: "a", C: "c", G: "g", T: "t", U: "[tu]",
  R: "[ag]", Y: "[ct]", S: "[gc]", W: "[at]",
  K: "[gt]", M: "[ac]", B: "[cgt]", D: "[agt]",
  H: "[act]", V: "[acg]", N: "[atgc]",
};

/**
 * Converts an IUPAC DNA recognition sequence into a regex pattern string
 * suitable for OVE's Enzyme restriction cutsite engine.
 */
export function iupacToRegexString(site) {
  if (!site) return "";
  return site
    .toUpperCase()
    .split("")
    .map((ch) => IUPAC_REGEX_CHAR[ch] || ch.toLowerCase())
    .join("");
}

function isWithinRange(start, pLen, seqLen, circular, rangeStart, rangeEnd) {
  const hasStart = rangeStart !== null && rangeStart !== undefined && rangeStart !== "";
  const hasEnd = rangeEnd !== null && rangeEnd !== undefined && rangeEnd !== "";
  if (!hasStart && !hasEnd) {
    return true;
  }
  const rs = Math.max(0, Math.min(seqLen - 1, hasStart ? Number(rangeStart) : 0));
  const re = Math.max(0, Math.min(seqLen - 1, hasEnd ? Number(rangeEnd) : seqLen - 1));
  if (circular) {
    const rangeLen = rs <= re ? re - rs + 1 : seqLen - rs + re + 1;
    const offset = (start - rs + seqLen) % seqLen;
    return offset + pLen <= rangeLen;
  }
  return re >= rs && start >= rs && start + pLen - 1 <= re;
}

function scanSingleStrandIupac(haystack, seqLen, isCircular, pattern, maxMismatches, isReverseStrand, rangeStart, rangeEnd, maxHits) {
  const hits = [];
  const pLen = pattern.length;
  if (pLen === 0 || seqLen === 0 || pLen > seqLen) return hits;

  const limit = isCircular ? seqLen - 1 : seqLen - pLen;
  for (let i = 0; i <= limit; i++) {
    let mismatches = 0;
    const mismatchPositions = [];
    for (let j = 0; j < pLen; j++) {
      const base = haystack[i + j];
      const pat = pattern[j];
      const allowed = IUPAC_BASES[pat];
      const ok = allowed ? allowed.has(base) : base === pat;
      if (!ok) {
        mismatches++;
        mismatchPositions.push(j);
        if (mismatches > maxMismatches) break;
      }
    }
    if (mismatches <= maxMismatches) {
      const start = i % seqLen;
      const end = (i + pLen - 1) % seqLen;
      if (!isWithinRange(start, pLen, seqLen, isCircular, rangeStart, rangeEnd)) continue;
      hits.push({
        start,
        end,
        forward: !isReverseStrand,
        strand: isReverseStrand ? -1 : 1,
        mismatches,
        mismatchPositions,
        matchedSeq: haystack.slice(i, i + pLen),
      });
      if (hits.length >= maxHits) break;
    }
  }
  return hits;
}

/**
 * IUPAC-aware & mismatch-tolerant DNA sequence scanner with circular wrapping and optional range bounds.
 */
export function findApproxMatchesInSeq(
  sequence,
  query,
  {
    circular = true,
    maxMismatches = 0,
    searchRevComp = true,
    rangeStart = null,
    rangeEnd = null,
    maxHits = 80,
  } = {}
) {
  if (!sequence || !query) return [];
  const seq = sequence.toUpperCase();
  const pat = query.replace(/[^A-Za-z]/g, "").toUpperCase();
  if (!seq || !pat || pat.length > seq.length) return [];

  const haystack = circular ? seq + seq.slice(0, pat.length - 1) : seq;
  const mm = Math.max(0, Math.min(3, Number(maxMismatches) || 0));

  const fwdHits = scanSingleStrandIupac(haystack, seq.length, circular, pat, mm, false, rangeStart, rangeEnd, maxHits);
  let allHits = [...fwdHits];

  if (searchRevComp) {
    const revPat = reverseComplement(pat);
    if (revPat !== pat || mm > 0) {
      const revHits = scanSingleStrandIupac(haystack, seq.length, circular, revPat, mm, true, rangeStart, rangeEnd, maxHits);
      allHits = allHits.concat(revHits);
    }
  }

  allHits.sort((a, b) => a.mismatches - b.mismatches || a.start - b.start);
  return allHits.slice(0, maxHits);
}

const CODON_TABLE = {
  TTT:"F",TTC:"F",TTA:"L",TTG:"L",CTT:"L",CTC:"L",CTA:"L",CTG:"L",
  ATT:"I",ATC:"I",ATA:"I",ATG:"M",GTT:"V",GTC:"V",GTA:"V",GTG:"V",
  TCT:"S",TCC:"S",TCA:"S",TCG:"S",CCT:"P",CCC:"P",CCA:"P",CCG:"P",
  ACT:"T",ACC:"T",ACA:"T",ACG:"T",GCT:"A",GCC:"A",GCA:"A",GCG:"A",
  TAT:"Y",TAC:"Y",TAA:"*",TAG:"*",CAT:"H",CAC:"H",CAA:"Q",CAG:"Q",
  AAT:"N",AAC:"N",AAA:"K",AAG:"K",GAT:"D",GAC:"D",GAA:"E",GAG:"E",
  TGT:"C",TGC:"C",TGA:"*",TGG:"W",CGT:"R",CGC:"R",CGA:"R",CGG:"R",
  AGT:"S",AGC:"S",AGA:"R",AGG:"R",GGT:"G",GGC:"G",GGA:"G",GGG:"G",
};

const AA_WEIGHTS = {
  A:89.09,R:174.20,N:132.12,D:133.10,C:121.16,Q:146.15,E:147.13,
  G:75.07,H:155.16,I:131.17,L:131.17,K:146.19,M:149.21,F:165.19,
  P:115.13,S:105.09,T:119.12,W:204.23,Y:181.19,V:117.15,
};

/**
 * Extracts DNA slice [start0, end0] (0-based inclusive, supports circular wrapping)
 * and translates it into amino acids in the given reading frame (1, 2, 3, -1, -2, -3).
 */
export function translateDnaRange(sequence, start0, end0, { frame = 1, circular = true } = {}) {
  if (!sequence || sequence.length === 0) return { dna: "", protein: "", mwDa: 0, codons: 0 };
  const seq = sequence.toUpperCase();
  const len = seq.length;
  const rawStart = start0 === null || start0 === undefined || Number.isNaN(Number(start0)) ? 0 : Number(start0);
  const rawEnd = end0 === null || end0 === undefined || Number.isNaN(Number(end0)) ? len - 1 : Number(end0);
  const s = Math.max(0, Math.min(len - 1, rawStart));
  const e = Math.max(0, Math.min(len - 1, rawEnd));

  let slice = "";
  if (e >= s) {
    slice = seq.slice(s, e + 1);
  } else if (circular) {
    slice = seq.slice(s) + seq.slice(0, e + 1);
  } else {
    return { dna: "", protein: "", mwDa: 0, codons: 0 };
  }

  const f = Number(frame) || 1;
  const workingDna = f < 0 ? reverseComplement(slice) : slice;
  const offset = (Math.abs(f) - 1) % 3;
  const framedDna = workingDna.slice(offset);

  let protein = "";
  let mwDa = 0;
  for (let i = 0; i + 2 < framedDna.length; i += 3) {
    const codon = framedDna.slice(i, i + 3).replace(/U/g, "T");
    const aa = CODON_TABLE[codon] || "X";
    protein += aa;
    if (AA_WEIGHTS[aa]) mwDa += AA_WEIGHTS[aa] - 18.015;
  }
  if (mwDa > 0) mwDa += 18.015;

  return {
    dna: framedDna,
    protein,
    mwDa: Math.round(mwDa * 10) / 10,
    codons: protein.length,
  };
}

/**
 * Normalizes annotation strand direction from `.strand` or `.forward`.
 */
export function normalizeAnnotationStrand(ann) {
  if (!ann) return 1;
  if (ann.strand !== undefined && ann.strand !== null && ann.strand !== "") {
    return Number(ann.strand) >= 0 ? 1 : -1;
  }
  if (typeof ann.forward === "boolean") {
    return ann.forward ? 1 : -1;
  }
  return 1;
}

/**
 * Extracts the oriented DNA sequence for an annotation on `parentSequence`,
 * handling circular origin-wrapping coordinates (`end < start`) and `-1` strand.
 */
export function extractAnnotationSequence(parentSequence, ann) {
  const seq = String(parentSequence || "");
  const seqLen = seq.length;
  if (!seqLen || !ann) return "";
  const start = Number(ann.start);
  const end = Number(ann.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < 0) {
    return "";
  }
  const s = ((Math.trunc(start) % seqLen) + seqLen) % seqLen;
  const e = ((Math.trunc(end) % seqLen) + seqLen) % seqLen;
  const rawSlice =
    s <= e ? seq.slice(s, e + 1) : `${seq.slice(s)}${seq.slice(0, e + 1)}`;
  const strand = normalizeAnnotationStrand(ann);
  return (strand < 0 ? reverseComplement(rawSlice) : rawSlice).toUpperCase();
}

/**
 * Builds a canonical key over normalized annotation name, coordinates `(start, end, strand)`,
 * and sequence (`entry.matchedSequence || entry.sequence` or extracted sequence slice).
 */
export function getAnnotationDedupKey(entry, parentSequence = "") {
  if (!entry) return "";
  const name = String(entry.name || "").trim().toLowerCase();
  const start = Number(entry.start);
  const end = Number(entry.end);
  const strand = normalizeAnnotationStrand(entry);
  const explicitSeq = String(entry.matchedSequence || entry.sequence || "")
    .replace(/\s+/g, "")
    .toUpperCase();
  const parentSlice = extractAnnotationSequence(parentSequence, entry);
  const seqKey = explicitSeq || parentSlice;
  return `${name}\0${start}\0${end}\0${strand}\0${seqKey}`;
}

/**
 * Filters candidate annotations so entries identical in name, coordinates, and sequence
 * (either within `candidates` or against `existingFeatures`) produce only one annotation.
 */
export function deduplicateAutoAnnotations(
  candidates = [],
  { existingFeatures = [], parentSequence = "" } = {}
) {
  const seenKeys = new Set();
  for (const existing of existingFeatures || []) {
    if (!existing) continue;
    const key = getAnnotationDedupKey(existing, parentSequence);
    if (key) seenKeys.add(key);
  }

  const unique = [];
  const duplicates = [];
  for (const item of candidates || []) {
    if (!item) continue;
    const key = getAnnotationDedupKey(item, parentSequence);
    if (key && seenKeys.has(key)) {
      duplicates.push(item);
      continue;
    }
    if (key) seenKeys.add(key);
    unique.push(item);
  }

  return {
    unique,
    duplicates,
    skippedCount: duplicates.length,
  };
}
