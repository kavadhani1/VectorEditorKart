/**
 * autoAnnotateFallback.js
 *
 * Pure-JavaScript Auto-Annotate matching engine used when running outside the
 * Tauri desktop runtime (e.g., Vite dev/preview in a regular browser) or if
 * Tauri IPC is unavailable. Mirrors the Rust engine (`src-tauri/src/auto_annotate.rs`):
 *  - CSR k-mer seed-and-extend (K=10 DNA, K=6 short motifs) + banded local SW
 *  - 6-frame BLOSUM62 translated protein matching against FPbase (K=4 AA)
 *  - Circular origin-wrapping detection & pLannotate 15%-wiggle overlap resolution
 */
import { reverseComplement } from "./dnaUtils.js";

const DNA_K = 10;
const DNA_BUCKETS = 1 << (2 * DNA_K); // 1,048,576
const SHORT_K = 6;
const SHORT_BUCKETS = 1 << (2 * SHORT_K); // 4,096
const PROT_K = 4;
const PROT_ALPHA = 20;
const PROT_BUCKETS = 20 * 20 * 20 * 20; // 160,000

const MAX_CIRCULAR_EXT = 32_000;
const OVERLAP_WIGGLE = 0.15;
const DNA_MATCH_SCORE = 2;
const DNA_MISMATCH_PENALTY = -4;
const DNA_GAP_PENALTY = -6;
const PROT_GAP_PENALTY = -6;
const STOP_AA = 20;
const UNKNOWN_AA = 21;

const BLOSUM62 = [
  [ 4,-1,-2,-2, 0,-1,-1, 0,-2,-1,-1,-1,-1,-2,-1, 1, 0,-3,-2, 0], // A
  [-1, 5, 0,-2,-3, 1, 0,-2, 0,-3,-2, 2,-1,-3,-2,-1,-1,-3,-2,-3], // R
  [-2, 0, 6, 1,-3, 0, 0, 0, 1,-3,-3, 0,-2,-3,-2, 1, 0,-4,-2,-3], // N
  [-2,-2, 1, 6,-3, 0, 2,-1,-1,-3,-4,-1,-3,-3,-1, 0,-1,-4,-3,-3], // D
  [ 0,-3,-3,-3, 9,-3,-4,-3,-3,-1,-1,-3,-1,-2,-3,-1,-1,-2,-2,-1], // C
  [-1, 1, 0, 0,-3, 5, 2,-2, 0,-3,-2, 1, 0,-3,-1, 0,-1,-2,-1,-2], // Q
  [-1, 0, 0, 2,-4, 2, 5,-2, 0,-3,-3, 1,-2,-3,-1, 0,-1,-3,-2,-2], // E
  [ 0,-2, 0,-1,-3,-2,-2, 6,-2,-4,-4,-2,-3,-3,-2, 0,-2,-2,-3,-3], // G
  [-2, 0, 1,-1,-3, 0, 0,-2, 8,-3,-3,-1,-2,-1,-2,-1,-2,-2, 2,-3], // H
  [-1,-3,-3,-3,-1,-3,-3,-4,-3, 4, 2,-3, 1, 0,-3,-2,-1,-3,-1, 3], // I
  [-1,-2,-3,-4,-1,-2,-3,-4,-3, 2, 4,-2, 2, 0,-3,-2,-1,-2,-1, 1], // L
  [-1, 2, 0,-1,-3, 1, 1,-2,-1,-3,-2, 5,-1,-3,-1, 0,-1,-3,-2,-2], // K
  [-1,-1,-2,-3,-1, 0,-2,-3,-2, 1, 2,-1, 5, 0,-2,-1,-1,-1,-1, 1], // M
  [-2,-3,-3,-3,-2,-3,-3,-3,-1, 0, 0,-3, 0, 6,-4,-2,-2, 1, 3,-1], // F
  [-1,-2,-2,-1,-3,-1,-1,-2,-2,-3,-3,-1,-2,-4, 7,-1,-1,-4,-3,-2], // P
  [ 1,-1, 1, 0,-1, 0, 0, 0,-1,-2,-2, 0,-1,-2,-1, 4, 1,-3,-2,-2], // S
  [ 0,-1, 0,-1,-1,-1,-1,-2,-2,-1,-1,-1,-1,-2,-1, 1, 5,-2,-2, 0], // T
  [-3,-3,-4,-4,-2,-2,-3,-2,-2,-3,-2,-3,-1, 1,-4,-3,-2,11, 2,-3], // W
  [-2,-2,-2,-3,-2,-1,-2,-3, 2,-1,-1,-2,-1, 3,-3,-2,-2, 2, 7,-1], // Y
  [ 0,-3,-3,-3,-1,-2,-2,-3,-3, 3, 1,-2, 1,-1,-2,-2, 0,-3,-1, 4], // V
];

// Index: A=0, C=1, G=2, T=3
const CODON_TABLE = new Uint8Array([
  11,  2, 11,  2, // AAA=K, AAC=N, AAG=K, AAT=N
  16, 16, 16, 16, // ACA..ACT=T
   1, 15,  1, 15, // AGA=R, AGC=S, AGG=R, AGT=S
   9,  9, 12,  9, // ATA=I, ATC=I, ATG=M, ATT=I
   5,  8,  5,  8, // CAA=Q, CAC=H, CAG=Q, CAT=H
  14, 14, 14, 14, // CCA..CCT=P
   1,  1,  1,  1, // CGA..CGT=R
  10, 10, 10, 10, // CTA..CTT=L
   6,  3,  6,  3, // GAA=E, GAC=D, GAG=E, GAT=D
   0,  0,  0,  0, // GCA..GCT=A
   7,  7,  7,  7, // GGA..GGT=G
  19, 19, 19, 19, // GTA..GTT=V
  STOP_AA, 18, STOP_AA, 18, // TAA=*, TAC=Y, TAG=*, TAT=Y
  15, 15, 15, 15,           // TCA..TCT=S
  STOP_AA,  4, 17,  4,      // TGA=*, TGC=C, TGG=W, TGT=C
  10, 13, 10, 13,           // TTA=L, TTC=F, TTG=L, TTT=F
]);

const BASE_2BIT = new Int8Array(128).fill(-1);
for (const [ch, val] of [["A", 0], ["a", 0], ["C", 1], ["c", 1], ["G", 2], ["g", 2], ["T", 3], ["t", 3], ["U", 3], ["u", 3]]) {
  BASE_2BIT[ch.charCodeAt(0)] = val;
}

const IUPAC_MASK = new Uint8Array(128);
const IUPAC_ENTRIES = {
  A: 0b0001, C: 0b0010, G: 0b0100, T: 0b1000, U: 0b1000,
  R: 0b0101, Y: 0b1010, S: 0b0110, W: 0b1001, K: 0b1100,
  M: 0b0011, B: 0b1110, D: 0b1101, H: 0b1011, V: 0b0111, N: 0b1111,
};
for (const [ch, mask] of Object.entries(IUPAC_ENTRIES)) {
  IUPAC_MASK[ch.charCodeAt(0)] = mask;
  IUPAC_MASK[ch.toLowerCase().charCodeAt(0)] = mask;
}

const AA_LOOKUP = new Uint8Array(128).fill(UNKNOWN_AA);
const AA_ORDER = "ARNDCQEGHILKMFPSTWYV*";
for (let i = 0; i < AA_ORDER.length; i++) {
  const c = AA_ORDER[i];
  AA_LOOKUP[c.charCodeAt(0)] = i;
  AA_LOOKUP[c.toLowerCase().charCodeAt(0)] = i;
}

function dnaBasesMatch(qb, fb) {
  const mq = qb < 128 ? IUPAC_MASK[qb] : 0;
  const mf = fb < 128 ? IUPAC_MASK[fb] : 0;
  return mq !== 0 && (mq & mf) !== 0;
}

function asciiToBytes(str) {
  const n = str.length;
  const arr = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    arr[i] = str.charCodeAt(i) & 0x7f;
  }
  return arr;
}

function aaStrToCodes(str) {
  const n = str.length;
  const arr = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const c = str.charCodeAt(i);
    arr[i] = c < 128 ? AA_LOOKUP[c] : UNKNOWN_AA;
  }
  return arr;
}

function normalizeDna(raw) {
  return String(raw || "")
    .replace(/[\s0-9]+/g, "")
    .toUpperCase()
    .replace(/U/g, "T");
}

function emitDnaKmers(seqBytes, k, cb) {
  if (seqBytes.length < k) return;
  const mask = (1 << (2 * k)) - 1;
  let kmer = 0;
  let run = 0;
  for (let i = 0; i < seqBytes.length; i++) {
    const ch = seqBytes[i];
    const bit = ch < 128 ? BASE_2BIT[ch] : -1;
    if (bit >= 0) {
      kmer = ((kmer << 2) | bit) & mask;
      run++;
      if (run >= k) {
        cb(i + 1 - k, kmer);
      }
    } else {
      kmer = 0;
      run = 0;
    }
  }
}

function encodeProtKmer(aas, start) {
  let code = 0;
  for (let offset = 0; offset < PROT_K; offset++) {
    const aa = aas[start + offset];
    if (aa >= PROT_ALPHA) return -1;
    code = code * PROT_ALPHA + aa;
  }
  return code;
}

function buildDnaCsrIndex(dnaSeqBytes, k, bucketCount, filterFn) {
  const counts = new Int32Array(bucketCount);
  let total = 0;
  for (let idx = 0; idx < dnaSeqBytes.length; idx++) {
    if (!filterFn(idx, dnaSeqBytes[idx])) continue;
    emitDnaKmers(dnaSeqBytes[idx], k, (_pos, kmer) => {
      counts[kmer]++;
      total++;
    });
  }
  const offsets = new Int32Array(bucketCount + 1);
  for (let b = 0; b < bucketCount; b++) {
    offsets[b + 1] = offsets[b] + counts[b];
  }
  const cursor = new Int32Array(offsets);
  const postings = new Uint32Array(total);
  for (let idx = 0; idx < dnaSeqBytes.length; idx++) {
    if (!filterFn(idx, dnaSeqBytes[idx])) continue;
    emitDnaKmers(dnaSeqBytes[idx], k, (pos, kmer) => {
      postings[cursor[kmer]++] = ((idx << 17) | pos) >>> 0;
    });
  }
  return { offsets, postings };
}

function buildProtCsrIndex(protAas) {
  const counts = new Int32Array(PROT_BUCKETS);
  let total = 0;
  for (let idx = 0; idx < protAas.length; idx++) {
    const aas = protAas[idx];
    if (aas.length < PROT_K) continue;
    for (let i = 0; i <= aas.length - PROT_K; i++) {
      const b = encodeProtKmer(aas, i);
      if (b >= 0) {
        counts[b]++;
        total++;
      }
    }
  }
  const offsets = new Int32Array(PROT_BUCKETS + 1);
  for (let b = 0; b < PROT_BUCKETS; b++) {
    offsets[b + 1] = offsets[b] + counts[b];
  }
  const cursor = new Int32Array(offsets);
  const postings = new Uint32Array(total);
  for (let idx = 0; idx < protAas.length; idx++) {
    const aas = protAas[idx];
    if (aas.length < PROT_K) continue;
    for (let i = 0; i <= aas.length - PROT_K; i++) {
      const b = encodeProtKmer(aas, i);
      if (b >= 0) {
        postings[cursor[b]++] = ((idx << 17) | i) >>> 0;
      }
    }
  }
  return { offsets, postings };
}

/**
 * Compiles raw JSON database into compact TypedArray CSR indices for fast matching.
 */
export function buildFeatureLibraryFromJson(db) {
  const dnaFeatures = db.dna_features || [];
  const proteinFeatures = db.protein_features || [];

  const dnaSeqBytes = new Array(dnaFeatures.length);
  const isUsableDna = new Uint8Array(dnaFeatures.length);
  const isShortConcreteDna = new Uint8Array(dnaFeatures.length);
  const specialDnaIndices = [];

  for (let idx = 0; idx < dnaFeatures.length; idx++) {
    const upper = String(dnaFeatures[idx].seq || "").toUpperCase();
    const bytes = asciiToBytes(upper);
    dnaSeqBytes[idx] = bytes;

    let concreteCount = 0;
    for (let i = 0; i < bytes.length; i++) {
      if (bytes[i] < 128 && BASE_2BIT[bytes[i]] >= 0) concreteCount++;
    }
    if (concreteCount < 6 || concreteCount * 4 < bytes.length * 3) {
      continue;
    }
    isUsableDna[idx] = 1;
    const hasAmbiguity = concreteCount < bytes.length;
    if (!hasAmbiguity && bytes.length < DNA_K) {
      specialDnaIndices.push(idx);
    }
    if (!hasAmbiguity && bytes.length < 24 && bytes.length >= SHORT_K) {
      isShortConcreteDna[idx] = 1;
    }
  }

  const proteinAas = new Array(proteinFeatures.length);
  for (let idx = 0; idx < proteinFeatures.length; idx++) {
    proteinAas[idx] = aaStrToCodes(proteinFeatures[idx].seq || "");
  }

  const dnaK10Index = buildDnaCsrIndex(dnaSeqBytes, DNA_K, DNA_BUCKETS, (i) => isUsableDna[i] === 1);
  const shortK6Index = buildDnaCsrIndex(dnaSeqBytes, SHORT_K, SHORT_BUCKETS, (i) => isShortConcreteDna[i] === 1);
  const protK4Index = buildProtCsrIndex(proteinAas);

  return {
    metadata: db.metadata || { sources: [], snapgene_version: "", fpbase_version: "" },
    dnaFeatures,
    dnaSeqBytes,
    proteinFeatures,
    proteinAas,
    dnaK10Index,
    shortK6Index,
    specialDnaIndices,
    protK4Index,
  };
}

let cachedLibraryPromise = null;

async function fetchDatabaseJson() {
  const candidates = [];
  if (typeof window !== "undefined" && window.location?.href) {
    candidates.push(new URL("./data/auto_annotate_features.json", window.location.href).href);
    candidates.push(new URL("./auto_annotate_features.json", window.location.href).href);
  }
  candidates.push("./data/auto_annotate_features.json", "/data/auto_annotate_features.json");

  let lastErr = null;
  for (const url of candidates) {
    try {
      const resp = await fetch(url);
      if (resp.ok) {
        const ctype = (resp.headers.get("content-type") || "").toLowerCase();
        if (ctype.includes("text/html")) {
          lastErr = new Error(
            "DATABASE_NOT_INSTALLED: No annotation database is loaded in browser mode. Use Upload Annotation Data… (or run the desktop app) to import a .json, .csv, .tsv, .fasta, .gb, .gff3, or .bed feature library."
          );
          continue;
        }
        return await resp.json();
      }
      lastErr = new Error(`HTTP ${resp.status} fetching ${url}`);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error(
    "DATABASE_NOT_INSTALLED: Could not load auto_annotate_features.json."
  );
}

export async function getJsFeatureLibrary() {
  if (!cachedLibraryPromise) {
    cachedLibraryPromise = fetchDatabaseJson()
      .then((json) => buildFeatureLibraryFromJson(json))
      .catch((err) => {
        cachedLibraryPromise = null;
        throw err;
      });
  }
  return cachedLibraryPromise;
}

class DpWorkspace {
  constructor() {
    this.prevRow = new Int32Array(2048);
    this.currRow = new Int32Array(2048);
    this.trace = new Uint8Array(128 * 1024);
  }

  prepare(qLen, fLen, bandWidth) {
    if (this.prevRow.length < qLen + 2) {
      const cap = Math.max(qLen + 2, this.prevRow.length * 2);
      this.prevRow = new Int32Array(cap);
      this.currRow = new Int32Array(cap);
    } else {
      this.prevRow.fill(0, 0, qLen + 2);
      this.currRow.fill(0, 0, qLen + 2);
    }
    const neededTrace = (fLen + 1) * bandWidth;
    if (this.trace.length < neededTrace) {
      this.trace = new Uint8Array(Math.max(neededTrace, this.trace.length * 2));
    } else {
      this.trace.fill(0, 0, neededTrace);
    }
  }
}

function bandedLocalAlign(qSub, qStart0, qLen, fSub, fStart0, fLen, diagMidLocal, halfBand, gapPenalty, isProt, ws) {
  if (qLen <= 0 || fLen <= 0) return null;

  const bandWidth = 2 * halfBand + 1;
  ws.prepare(qLen, fLen, bandWidth);

  let bestScore = 0;
  let bestR = 0;
  let bestC = 0;
  let prevLo = 1;
  let prevHi = qLen;

  for (let r = 1; r <= fLen; r++) {
    const cStart = Math.max(1, r + diagMidLocal - halfBand);
    const cEnd = Math.min(qLen, Math.max(0, r + diagMidLocal + halfBand));

    if (cStart > cEnd) {
      ws.currRow.fill(0, 0, qLen + 1);
      const tmp = ws.prevRow;
      ws.prevRow = ws.currRow;
      ws.currRow = tmp;
      prevLo = 1;
      prevHi = 0;
      continue;
    }

    if (cStart > 0) ws.currRow[cStart - 1] = 0;
    const fb = fSub[fStart0 + r - 1];
    const bandOrigin = r + diagMidLocal - halfBand;
    const rowTraceBase = r * bandWidth;

    for (let c = cStart; c <= cEnd; c++) {
      const qb = qSub[qStart0 + c - 1];
      let subScore;
      if (isProt) {
        if (qb < 20 && fb < 20) subScore = BLOSUM62[qb][fb];
        else if (qb === STOP_AA || fb === STOP_AA) subScore = -8;
        else subScore = -1;
      } else {
        subScore = dnaBasesMatch(qb, fb) ? DNA_MATCH_SCORE : DNA_MISMATCH_PENALTY;
      }

      const diagPrev = c - 1 >= prevLo - 1 && c - 1 <= prevHi ? ws.prevRow[c - 1] : 0;
      const upPrev = c >= prevLo && c <= prevHi ? ws.prevRow[c] : 0;
      const leftCurr = ws.currRow[c - 1];

      let best = 0;
      let dir = 0;
      const diagVal = diagPrev + subScore;
      const upVal = upPrev + gapPenalty;
      const leftVal = leftCurr + gapPenalty;
      if (diagVal > best) {
        best = diagVal;
        dir = 1;
      }
      if (upVal > best) {
        best = upVal;
        dir = 2;
      }
      if (leftVal > best) {
        best = leftVal;
        dir = 3;
      }

      ws.currRow[c] = best;
      ws.trace[rowTraceBase + (c - bandOrigin)] = dir;

      if (best > bestScore) {
        bestScore = best;
        bestR = r;
        bestC = c;
      }
    }

    if (cEnd < qLen) ws.currRow[cEnd + 1] = 0;
    prevLo = cStart;
    prevHi = cEnd;
    const tmp = ws.prevRow;
    ws.prevRow = ws.currRow;
    ws.currRow = tmp;
  }

  if (bestScore <= 0 || bestR === 0 || bestC === 0) return null;

  let r = bestR;
  let c = bestC;
  let matches = 0;
  let alnCols = 0;

  while (r > 0 && c > 0) {
    const bandOrigin = r + diagMidLocal - halfBand;
    const offset = c - bandOrigin;
    if (offset < 0 || offset >= bandWidth) break;
    const dir = ws.trace[r * bandWidth + offset];
    if (dir === 0) break;
    if (dir === 1) {
      const qb = qSub[qStart0 + c - 1];
      const fb = fSub[fStart0 + r - 1];
      if (isProt ? qb < 20 && qb === fb : dnaBasesMatch(qb, fb)) {
        matches++;
      }
      alnCols++;
      r--;
      c--;
    } else if (dir === 2) {
      alnCols++;
      r--;
    } else if (dir === 3) {
      alnCols++;
      c--;
    } else {
      break;
    }
  }

  if (alnCols === 0) return null;
  return { qStart: c, qEnd: bestC, fStart: r, fEnd: bestR, matches, alnCols };
}

function computeHitScore(pctId, pctCov, matchLength, priority, isProtein) {
  const piPermatch = (pctId * pctCov) / 100.0;
  let exactBonus = 0.0;
  if (pctId >= 99.9 && pctCov >= 99.9) exactBonus = 25.0;
  else if (pctCov >= 95.0 && pctId >= 95.0) exactBonus = 10.0;
  const lenBonus = Math.min(matchLength, 5000) * 0.015;
  const kindBonus = isProtein ? 0.0 : 1.0;
  const prioBonus = (priority || 0) * 0.25;
  return piPermatch + exactBonus + lenBonus + kindBonus + prioBonus;
}

function mapStrandCoords(qStart, qEnd, extLen, strand) {
  return strand >= 0 ? [qStart, qEnd] : [extLen - qEnd, extLen - qStart];
}

function evaluateDnaCluster(
  lib,
  featIdx,
  strand,
  extBytes,
  seqLen,
  qMin,
  qMax,
  fMin,
  fMax,
  diagMin,
  diagMax,
  ws,
  minIdentity,
  minCoverage,
  effectiveMinLen,
  includeFragments
) {
  const featSeq = lib.dnaSeqBytes[featIdx];
  const featLen = featSeq.length;
  const featMeta = lib.dnaFeatures[featIdx];

  const diagMidExact = Math.trunc((diagMin + diagMax) / 2);
  if (diagMidExact >= 0) {
    const estQ = diagMidExact;
    if (featLen <= 28) {
      const qLo = Math.max(0, estQ - 4);
      const qHi = Math.min(extBytes.length, estQ + featLen + 4);
      if (qHi >= qLo + featLen) {
        let bestPos = 0;
        let bestMatches = 0;
        for (let qs = qLo; qs <= qHi - featLen; qs++) {
          let m = 0;
          for (let off = 0; off < featLen; off++) {
            if (dnaBasesMatch(extBytes[qs + off], featSeq[off])) m++;
          }
          if (m > bestMatches) {
            bestMatches = m;
            bestPos = qs;
          }
        }
        const pctId = (bestMatches * 100.0) / featLen;
        const reqId = featLen < 15 ? 100.0 : Math.max(minIdentity, 85.0);
        if (featLen >= effectiveMinLen && pctId >= reqId) {
          const [rawStart, rawEnd] = mapStrandCoords(bestPos, bestPos + featLen, extBytes.length, strand);
          if (rawStart < seqLen) {
            return {
              isProtein: false,
              featIdx,
              strand,
              rawStart,
              rawEnd: Math.min(rawEnd, rawStart + seqLen),
              totalFeatUnits: featLen,
              percentIdentity: pctId,
              percentCoverage: 100.0,
              score: computeHitScore(pctId, 100.0, featLen, featMeta.priority, false),
              fragment: false,
            };
          }
          return null;
        }
        if (pctId < minIdentity - 25.0) return null;
      }
    } else if (diagMax - diagMin <= 2 && estQ + featLen <= extBytes.length) {
      let m = 0;
      for (let off = 0; off < featLen; off++) {
        if (dnaBasesMatch(extBytes[estQ + off], featSeq[off])) m++;
      }
      const pctId = (m * 100.0) / featLen;
      if (pctId >= Math.max(minIdentity, 95.0)) {
        const [rawStart, rawEnd] = mapStrandCoords(estQ, estQ + featLen, extBytes.length, strand);
        if (rawStart < seqLen) {
          return {
            isProtein: false,
            featIdx,
            strand,
            rawStart,
            rawEnd: Math.min(rawEnd, rawStart + seqLen),
            totalFeatUnits: featLen,
            percentIdentity: pctId,
            percentCoverage: 100.0,
            score: computeHitScore(pctId, 100.0, featLen, featMeta.priority, false),
            fragment: false,
          };
        }
        return null;
      }
    }
  }

  const fMaxClamped = Math.min(fMax, featLen);
  const qMaxClamped = Math.min(qMax, extBytes.length);
  const leftExt = Math.min(fMin, qMin + 32, 120);
  const rightExt = Math.min(Math.max(0, featLen - fMaxClamped), Math.max(0, extBytes.length - qMaxClamped) + 32, 120);
  const fSubStart = Math.max(0, fMin - leftExt);
  const fSubEnd = Math.min(featLen, fMaxClamped + rightExt);
  const qSubStart = Math.max(0, qMin - (leftExt + 16));
  const qSubEnd = Math.min(extBytes.length, qMaxClamped + rightExt + 16);

  const diagMid = Math.trunc((diagMin + diagMax) / 2) + fSubStart - qSubStart;
  const halfBand = Math.max(24, Math.min(96, Math.trunc((diagMax - diagMin) / 2) + 28));

  const aln = bandedLocalAlign(
    extBytes,
    qSubStart,
    qSubEnd - qSubStart,
    featSeq,
    fSubStart,
    fSubEnd - fSubStart,
    diagMid,
    halfBand,
    DNA_GAP_PENALTY,
    false,
    ws
  );
  if (!aln) return null;

  const matchLenOnQ = aln.qEnd - aln.qStart;
  const matchedF = aln.fEnd - aln.fStart;
  const pctId = (aln.matches * 100.0) / aln.alnCols;
  const pctCov = (matchedF * 100.0) / featLen;

  if (pctId < minIdentity) return null;
  if (featLen < effectiveMinLen || matchLenOnQ < Math.min(effectiveMinLen, featLen)) return null;
  if (featLen < 15 && pctId < 99.9) return null;

  const isFragment = pctCov < 95.0;
  const passesCov = pctCov >= minCoverage;
  const passesFrag = includeFragments && matchLenOnQ >= 45 && pctId >= Math.max(minIdentity, 90.0);
  if (!passesCov && !passesFrag) return null;

  const [rawStart, rawEnd] = mapStrandCoords(qSubStart + aln.qStart, qSubStart + aln.qEnd, extBytes.length, strand);
  if (rawStart >= seqLen) return null;

  const clampedEnd = Math.min(rawEnd, rawStart + seqLen);
  const finalMatchLen = clampedEnd - rawStart;
  return {
    isProtein: false,
    featIdx,
    strand,
    rawStart,
    rawEnd: clampedEnd,
    totalFeatUnits: featLen,
    percentIdentity: pctId,
    percentCoverage: pctCov,
    score: computeHitScore(pctId, pctCov, finalMatchLen, featMeta.priority, false),
    fragment: isFragment,
  };
}

function scanDnaStrand(lib, extBytes, seqLen, strand, effectiveMinLen, minIdentity, minCoverage, includeFragments, ws, out) {
  const seeds = [];
  const k10Off = lib.dnaK10Index.offsets;
  const k10Post = lib.dnaK10Index.postings;

  emitDnaKmers(extBytes, DNA_K, (qPos, kmer) => {
    const start = k10Off[kmer];
    const end = k10Off[kmer + 1];
    if (end - start > 256) return;
    for (let i = start; i < end; i++) {
      const p = k10Post[i];
      const f = p >>> 17;
      const fp = p & 0x1ffff;
      seeds.push({ f, d: qPos - fp, q: qPos, fp });
    }
  });

  if (effectiveMinLen < 24) {
    const k6Off = lib.shortK6Index.offsets;
    const k6Post = lib.shortK6Index.postings;
    emitDnaKmers(extBytes, SHORT_K, (qPos, kmer) => {
      const start = k6Off[kmer];
      const end = k6Off[kmer + 1];
      if (end - start > 96) return;
      for (let i = start; i < end; i++) {
        const p = k6Post[i];
        const f = p >>> 17;
        const fp = p & 0x1ffff;
        seeds.push({ f, d: qPos - fp, q: qPos, fp });
      }
    });
  }

  seeds.sort((a, b) => a.f - b.f || a.d - b.d || a.q - b.q);

  let idx = 0;
  while (idx < seeds.length) {
    const featIdx = seeds[idx].f;
    const featLen = lib.dnaSeqBytes[featIdx].length;
    let qMin = seeds[idx].q;
    let qMax = qMin + 10;
    let fMin = seeds[idx].fp;
    let fMax = fMin + 10;
    let diagMin = seeds[idx].d;
    let diagMax = diagMin;
    let seedCount = 1;

    let j = idx + 1;
    while (j < seeds.length && seeds[j].f === featIdx) {
      const d = seeds[j].d;
      const qp = seeds[j].q;
      const fp = seeds[j].fp;
      if (Math.abs(d - diagMax) <= 32 && qp <= qMax + 250) {
        if (qp < qMin) qMin = qp;
        if (qp + 10 > qMax) qMax = qp + 10;
        if (fp < fMin) fMin = fp;
        if (fp + 10 > fMax) fMax = fp + 10;
        if (d < diagMin) diagMin = d;
        if (d > diagMax) diagMax = d;
        seedCount++;
        j++;
      } else {
        break;
      }
    }
    idx = j;

    if (featLen < effectiveMinLen) continue;
    if (strand >= 0 && diagMin - 32 >= seqLen) continue;
    const span = Math.max(0, qMax - qMin);
    if (featLen >= 36 && (seedCount < 2 || (span > 100 && seedCount * 50 < span))) continue;

    const hit = evaluateDnaCluster(
      lib,
      featIdx,
      strand,
      extBytes,
      seqLen,
      qMin,
      qMax,
      fMin,
      fMax,
      diagMin,
      diagMax,
      ws,
      minIdentity,
      minCoverage,
      effectiveMinLen,
      includeFragments
    );
    if (hit) out.push(hit);
  }

  // Exact concrete <10 bp motifs
  for (const featIdx of lib.specialDnaIndices) {
    const featSeq = lib.dnaSeqBytes[featIdx];
    const featLen = featSeq.length;
    if (featLen < effectiveMinLen || extBytes.length < featLen) continue;
    const featMeta = lib.dnaFeatures[featIdx];
    const reqId = featLen < 15 ? 100.0 : Math.max(minIdentity, 85.0);
    const maxMismatch = Math.floor(((100.0 - reqId) / 100.0) * featLen);

    for (let qs = 0; qs <= extBytes.length - featLen; qs++) {
      let mismatches = 0;
      for (let k = 0; k < featLen; k++) {
        if (!dnaBasesMatch(extBytes[qs + k], featSeq[k])) {
          mismatches++;
          if (mismatches > maxMismatch) break;
        }
      }
      if (mismatches <= maxMismatch) {
        const [rawStart, rawEnd] = mapStrandCoords(qs, qs + featLen, extBytes.length, strand);
        if (rawStart < seqLen) {
          const pctId = ((featLen - mismatches) * 100.0) / featLen;
          out.push({
            isProtein: false,
            featIdx,
            strand,
            rawStart,
            rawEnd: Math.min(rawEnd, rawStart + seqLen),
            totalFeatUnits: featLen,
            percentIdentity: pctId,
            percentCoverage: 100.0,
            score: computeHitScore(pctId, 100.0, featLen, featMeta.priority, false),
            fragment: false,
          });
        }
      }
    }
  }
}

function translateFrame(seqBytes, frame) {
  if (seqBytes.length < frame + 3) return new Uint8Array(0);
  const codonCount = Math.trunc((seqBytes.length - frame) / 3);
  const aas = new Uint8Array(codonCount);
  for (let c = 0; c < codonCount; c++) {
    const b = frame + c * 3;
    const b0 = seqBytes[b] < 128 ? BASE_2BIT[seqBytes[b]] : -1;
    const b1 = seqBytes[b + 1] < 128 ? BASE_2BIT[seqBytes[b + 1]] : -1;
    const b2 = seqBytes[b + 2] < 128 ? BASE_2BIT[seqBytes[b + 2]] : -1;
    aas[c] = b0 >= 0 && b1 >= 0 && b2 >= 0 ? CODON_TABLE[(b0 << 4) | (b1 << 2) | b2] : UNKNOWN_AA;
  }
  return aas;
}

function scanProteinFrame(lib, extLen, seqLen, frameBytes, frameOffset, strand, minIdentity, minCoverage, includeFragments, ws, out) {
  const aas = translateFrame(frameBytes, frameOffset);
  if (aas.length < PROT_K) return;

  const pOff = lib.protK4Index.offsets;
  const pPost = lib.protK4Index.postings;
  const seeds = [];

  for (let qPos = 0; qPos <= aas.length - PROT_K; qPos++) {
    const bucket = encodeProtKmer(aas, qPos);
    if (bucket < 0) continue;
    const start = pOff[bucket];
    const end = pOff[bucket + 1];
    if (end - start > 256) continue;
    for (let i = start; i < end; i++) {
      const p = pPost[i];
      const f = p >>> 17;
      const fp = p & 0x1ffff;
      seeds.push({ f, d: qPos - fp, q: qPos, fp });
    }
  }

  seeds.sort((a, b) => a.f - b.f || a.d - b.d || a.q - b.q);
  const seenBoxes = new Set();
  let idx = 0;

  while (idx < seeds.length) {
    const featIdx = seeds[idx].f;
    const featAa = lib.proteinAas[featIdx];
    const featAaLen = featAa.length;
    let qMin = seeds[idx].q;
    let qMax = qMin + PROT_K;
    let fMin = seeds[idx].fp;
    let fMax = fMin + PROT_K;
    let diagMin = seeds[idx].d;
    let diagMax = diagMin;
    let seedCount = 1;

    let j = idx + 1;
    while (j < seeds.length && seeds[j].f === featIdx) {
      const d = seeds[j].d;
      const qp = seeds[j].q;
      const fp = seeds[j].fp;
      if (Math.abs(d - diagMax) <= 16 && qp <= qMax + 60) {
        if (qp < qMin) qMin = qp;
        if (qp + PROT_K > qMax) qMax = qp + PROT_K;
        if (fp < fMin) fMin = fp;
        if (fp + PROT_K > fMax) fMax = fp + PROT_K;
        if (d < diagMin) diagMin = d;
        if (d > diagMax) diagMax = d;
        seedCount++;
        j++;
      } else {
        break;
      }
    }
    idx = j;

    if (seedCount < 2) continue;
    const aaSpan = Math.max(0, qMax - qMin);
    if (aaSpan > 50 && seedCount * 25 < aaSpan) continue;
    const boxKey = `${featIdx}_${Math.trunc((qMin + qMax) / 2 / 12)}`;
    if (seenBoxes.has(boxKey)) continue;
    seenBoxes.add(boxKey);

    const fMaxClamped = Math.min(fMax, featAaLen);
    const qMaxClamped = Math.min(qMax, aas.length);
    const leftExt = Math.min(fMin, qMin + 12, 45);
    const rightExt = Math.min(Math.max(0, featAaLen - fMaxClamped), Math.max(0, aas.length - qMaxClamped) + 12, 45);
    const fSubStart = Math.max(0, fMin - leftExt);
    const fSubEnd = Math.min(featAaLen, fMaxClamped + rightExt);
    const qSubStart = Math.max(0, qMin - (leftExt + 8));
    const qSubEnd = Math.min(aas.length, qMaxClamped + rightExt + 8);

    const diagMid = Math.trunc((diagMin + diagMax) / 2) + fSubStart - qSubStart;
    const halfBand = Math.max(10, Math.min(40, Math.trunc((diagMax - diagMin) / 2) + 12));

    const aln = bandedLocalAlign(
      aas,
      qSubStart,
      qSubEnd - qSubStart,
      featAa,
      fSubStart,
      fSubEnd - fSubStart,
      diagMid,
      halfBand,
      PROT_GAP_PENALTY,
      true,
      ws
    );
    if (!aln) continue;

    const matchedFAa = aln.fEnd - aln.fStart;
    const pctId = (aln.matches * 100.0) / aln.alnCols;
    const pctCov = (matchedFAa * 100.0) / featAaLen;

    const aaMinId = Math.max(70.0, Math.min(90.0, minIdentity));
    if (pctId < aaMinId) continue;

    const isFragment = pctCov < 95.0;
    const passesCov = pctCov >= minCoverage;
    const passesFrag = includeFragments && matchedFAa >= 40 && pctId >= 85.0;
    if (!passesCov && !passesFrag) continue;

    const dnaS = frameOffset + (qSubStart + aln.qStart) * 3;
    const dnaE = frameOffset + (qSubStart + aln.qEnd) * 3;
    const [rawStart, rawEnd] = mapStrandCoords(dnaS, dnaE, extLen, strand);
    if (rawStart >= seqLen) continue;

    const clampedEnd = Math.min(rawEnd, rawStart + seqLen);
    const dnaMatchLen = clampedEnd - rawStart;
    const protMeta = lib.proteinFeatures[featIdx];

    out.push({
      isProtein: true,
      featIdx,
      strand,
      rawStart,
      rawEnd: clampedEnd,
      totalFeatUnits: featAaLen * 3,
      percentIdentity: pctId,
      percentCoverage: pctCov,
      score: computeHitScore(pctId, pctCov, dnaMatchLen, protMeta.priority, true),
      fragment: isFragment,
    });
  }
}

function toLinearIntervals(start, end, seqLen) {
  return start <= end ? [[start, end + 1]] : [[start, seqLen], [0, end + 1]];
}

function circularOverlapBp(s1, e1, s2, e2, seqLen) {
  const a = toLinearIntervals(s1, e1, seqLen);
  const b = toLinearIntervals(s2, e2, seqLen);
  let ov = 0;
  for (const [as_, ae] of a) {
    for (const [bs, be] of b) {
      const lo = Math.max(as_, bs);
      const hi = Math.min(ae, be);
      if (hi > lo) ov += hi - lo;
    }
  }
  return ov;
}

function extractOrientedDnaSlice(norm, start, end, strand) {
  const seqLen = norm ? norm.length : 0;
  if (!seqLen || start < 0 || end < 0 || start >= seqLen || end >= seqLen) return "";
  const raw = start <= end ? norm.slice(start, end + 1) : norm.slice(start) + norm.slice(0, end + 1);
  return strand < 0 ? reverseComplement(raw) : raw;
}

function selectHits(lib, norm, rawHits, seqLen, resolveOverlaps) {
  rawHits.sort((a, b) => b.score - a.score || (b.rawEnd - b.rawStart) - (a.rawEnd - a.rawStart));

  const deduped = [];
  const seenExact = new Set();

  for (const r of rawHits) {
    const start = r.rawStart % seqLen;
    const end = (r.rawEnd - 1) % seqLen;
    const matchLength = Math.min(r.rawEnd - r.rawStart, seqLen);

    const meta = r.isProtein ? lib.proteinFeatures[r.featIdx] : lib.dnaFeatures[r.featIdx];
    const exactKey = `${meta.id}__${start}_${end}_${r.strand}`;
    if (seenExact.has(exactKey)) continue;
    seenExact.add(exactKey);

    if (resolveOverlaps) {
      let blocked = false;
      for (const existing of deduped) {
        const ov = circularOverlapBp(start, end, existing.start, existing.end, seqLen);
        const shorter = Math.max(1, Math.min(matchLength, existing.matchLength));
        if (ov > OVERLAP_WIGGLE * matchLength || ov > 0.65 * shorter) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;
    } else {
      const nameLower = meta.name.toLowerCase();
      const sameLocusSameName = deduped.some((existing) => {
        if (existing.strand !== r.strand) return false;
        if (existing.name.toLowerCase() !== nameLower) return false;
        const ov = circularOverlapBp(start, end, existing.start, existing.end, seqLen);
        return ov * 10 >= Math.min(matchLength, existing.matchLength) * 8;
      });
      if (sameLocusSameName) continue;
    }

    deduped.push({
      id: meta.id,
      name: meta.name,
      featureType: meta.feature_type,
      start,
      end,
      strand: r.strand,
      matchLength,
      featureLength: r.totalFeatUnits,
      percentIdentity: Math.round(r.percentIdentity * 10) / 10,
      percentCoverage: Math.round(r.percentCoverage * 10) / 10,
      score: Math.round(r.score * 10) / 10,
      fragment: r.fragment,
      matchKind: r.isProtein ? "Protein (6-frame)" : "DNA",
      source: meta.source,
      color: meta.color,
      blurb: meta.blurb || "",
      aliases: meta.aliases || [],
      sequence: extractOrientedDnaSlice(norm, start, end, r.strand),
    });
  }

  deduped.sort((a, b) => a.start - b.start || b.matchLength - a.matchLength);
  return deduped;
}

/**
 * Runs auto-annotation directly against a compiled JS FeatureLibrary object.
 */
export function annotateWithLibrary(lib, request) {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const norm = normalizeDna(request?.sequence);
  const seqLen = norm.length;

  if (seqLen === 0) {
    return {
      hits: [],
      sequenceLength: 0,
      circular: Boolean(request?.circular),
      dnaFeaturesSearched: lib.dnaFeatures.length,
      proteinFeaturesSearched: lib.proteinFeatures.length,
      elapsedMs: 0,
    };
  }

  const minIdentity = Math.max(60, Math.min(100, Number(request?.minIdentity ?? 85)));
  const minCoverage = Math.max(10, Math.min(100, Number(request?.minCoverage ?? 50)));
  const includeShortMotifs = Boolean(request?.includeShortMotifs);
  let effectiveMinLen = Math.max(6, Math.min(500, Number(request?.minLength ?? 15)));
  if (includeShortMotifs && effectiveMinLen > 6) effectiveMinLen = 6;
  const includeProteins = request?.includeProteins !== false;
  const includeFragments = request?.includeFragments !== false;
  const resolveOverlaps = request?.resolveOverlaps !== false;

  const wrapLen = request?.circular ? Math.min(seqLen, MAX_CIRCULAR_EXT) : 0;
  const extFwdStr = wrapLen > 0 ? norm + norm.slice(0, wrapLen) : norm;
  const extRcStr = reverseComplement(extFwdStr);
  const extFwdBytes = asciiToBytes(extFwdStr);
  const extRcBytes = asciiToBytes(extRcStr);

  const ws = new DpWorkspace();
  const rawHits = [];

  scanDnaStrand(lib, extFwdBytes, seqLen, 1, effectiveMinLen, minIdentity, minCoverage, includeFragments, ws, rawHits);
  scanDnaStrand(lib, extRcBytes, seqLen, -1, effectiveMinLen, minIdentity, minCoverage, includeFragments, ws, rawHits);

  if (includeProteins && seqLen >= 60) {
    for (let frame = 0; frame < 3; frame++) {
      scanProteinFrame(lib, extFwdBytes.length, seqLen, extFwdBytes, frame, 1, minIdentity, minCoverage, includeFragments, ws, rawHits);
      scanProteinFrame(lib, extRcBytes.length, seqLen, extRcBytes, frame, -1, minIdentity, minCoverage, includeFragments, ws, rawHits);
    }
  }

  const hits = selectHits(lib, norm, rawHits, seqLen, resolveOverlaps);
  const elapsedMs = Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0);

  return {
    hits,
    sequenceLength: seqLen,
    circular: Boolean(request?.circular),
    dnaFeaturesSearched: lib.dnaFeatures.length,
    proteinFeaturesSearched: includeProteins ? lib.proteinFeatures.length : 0,
    elapsedMs,
  };
}

export async function getAutoAnnotateStatsJs() {
  const lib = await getJsFeatureLibrary();
  return {
    dnaCount: lib.dnaFeatures.length,
    proteinCount: lib.proteinFeatures.length,
    snapgeneVersion: lib.metadata.snapgene_version,
    fpbaseVersion: lib.metadata.fpbase_version,
    sources: lib.metadata.sources,
  };
}

export async function autoAnnotateSequenceJs(request) {
  const lib = await getJsFeatureLibrary();
  return annotateWithLibrary(lib, request);
}
