/**
 * sangerUtils.js
 *
 * Pure-JavaScript ABIF (.ab1) binary parser, trace slicer, Mott quality trimmer,
 * mixed/heterozygous peak detector, and fast k-mer + banded Sanger-to-Reference
 * aligner (works in both browser preview and as fallback/UI trace helper).
 */
import { reverseComplement } from "./dnaUtils.js";

const DNA_2BIT = new Int8Array(128).fill(-1);
for (const [ch, bit] of [
  ["A", 0], ["a", 0],
  ["C", 1], ["c", 1],
  ["G", 2], ["g", 2],
  ["T", 3], ["t", 3],
  ["U", 3], ["u", 3],
]) {
  DNA_2BIT[ch.charCodeAt(0)] = bit;
}

const IUPAC_PAIR_MAP = {
  AG: "R", GA: "R",
  CT: "Y", TC: "Y",
  CG: "S", GC: "S",
  AT: "W", TA: "W",
  GT: "K", TG: "K",
  AC: "M", CA: "M",
};

/**
 * Ensures OVE-compatible `baseTraces` array exists on chromatogramData built
 * from raw channels + `basePos` sample indices.
 */
export function ensurePerBpTrace(chromData) {
  if (!chromData) return null;
  if (Array.isArray(chromData.baseTraces) && chromData.baseTraces.length > 0) {
    return chromData;
  }
  const basePos = chromData.basePos;
  const aTrace = chromData.aTrace;
  const cTrace = chromData.cTrace;
  const gTrace = chromData.gTrace;
  const tTrace = chromData.tTrace;
  if (!Array.isArray(basePos) || basePos.length === 0 || !aTrace?.length) {
    return chromData;
  }

  const len = aTrace.length;
  const n = basePos.length;
  const peakEdges = new Array(n + 1);
  peakEdges[0] = 0;
  for (let i = 0; i < n - 1; i++) {
    peakEdges[i + 1] = Math.max(0, Math.min(len, Math.ceil((basePos[i] + basePos[i + 1]) / 2)));
  }
  peakEdges[n] = len;

  if (n >= 3) {
    const firstW = peakEdges[1] - peakEdges[0];
    const secondW = peakEdges[2] - peakEdges[1];
    if (firstW > secondW) peakEdges[0] = Math.max(0, peakEdges[1] - secondW);

    const lastW = peakEdges[n] - peakEdges[n - 1];
    const prevW = peakEdges[n - 1] - peakEdges[n - 2];
    if (lastW > prevW) peakEdges[n] = Math.min(len, peakEdges[n - 1] + prevW + 1);
  }

  const baseTraces = new Array(n);
  for (let i = 0; i < n; i++) {
    const start = Math.max(0, Math.min(len, peakEdges[i]));
    const end = Math.max(start, Math.min(len, peakEdges[i + 1]));
    baseTraces[i] = {
      aTrace: aTrace.slice(start, end),
      tTrace: (tTrace || aTrace).slice(start, end),
      gTrace: (gTrace || aTrace).slice(start, end),
      cTrace: (cTrace || aTrace).slice(start, end),
    };
  }

  return {
    ...chromData,
    baseTraces,
  };
}

export function reverseComplementChromatogram(chromData) {
  if (!chromData || !Array.isArray(chromData.baseCalls) || !chromData.baseCalls.length) {
    return undefined;
  }
  const compMap = { A: "T", T: "A", U: "A", C: "G", G: "C", R: "Y", Y: "R", S: "S", W: "W", K: "M", M: "K", B: "V", D: "H", H: "D", V: "B", N: "N" };
  const calls = [...chromData.baseCalls].reverse().map((b) => {
    const u = String(b || "N").toUpperCase();
    return compMap[u] || u;
  });
  const quals = Array.isArray(chromData.qualNums) ? [...chromData.qualNums].reverse() : undefined;
  const maxPos = Math.max(
    chromData.aTrace?.length || 0,
    ...(Array.isArray(chromData.basePos) && chromData.basePos.length ? [chromData.basePos[chromData.basePos.length - 1] + 1] : [0])
  );
  const basePos = Array.isArray(chromData.basePos)
    ? [...chromData.basePos].reverse().map((p) => Math.max(0, maxPos - 1 - p))
    : undefined;
  const aTrace = Array.isArray(chromData.tTrace) ? [...chromData.tTrace].reverse() : undefined;
  const tTrace = Array.isArray(chromData.aTrace) ? [...chromData.aTrace].reverse() : undefined;
  const cTrace = Array.isArray(chromData.gTrace) ? [...chromData.gTrace].reverse() : undefined;
  const gTrace = Array.isArray(chromData.cTrace) ? [...chromData.cTrace].reverse() : undefined;
  const baseTraces = Array.isArray(chromData.baseTraces)
    ? [...chromData.baseTraces].reverse().map((bt) => ({
        aTrace: Array.isArray(bt?.tTrace) ? [...bt.tTrace].reverse() : [],
        tTrace: Array.isArray(bt?.aTrace) ? [...bt.aTrace].reverse() : [],
        cTrace: Array.isArray(bt?.gTrace) ? [...bt.gTrace].reverse() : [],
        gTrace: Array.isArray(bt?.cTrace) ? [...bt.cTrace].reverse() : [],
      }))
    : undefined;

  return {
    ...chromData,
    baseCalls: calls,
    ...(quals ? { qualNums: quals } : {}),
    ...(basePos ? { basePos } : {}),
    ...(aTrace ? { aTrace } : {}),
    ...(cTrace ? { cTrace } : {}),
    ...(gTrace ? { gTrace } : {}),
    ...(tTrace ? { tTrace } : {}),
    ...(baseTraces ? { baseTraces } : {}),
  };
}

/**
 * Slices sequenceData + chromatogramData cleanly to [start0, end0Exclusive).
 */
export function sliceSequenceWithChromatogram(seqData, start0, end0Exclusive) {
  if (!seqData?.sequence) return seqData;
  const total = seqData.sequence.length;
  const s = Math.max(0, Math.min(total, start0));
  const e = Math.max(s, Math.min(total, end0Exclusive));
  const nextSeq = seqData.sequence.slice(s, e);

  let nextChrom = undefined;
  const chrom = seqData.chromatogramData;
  if (chrom) {
    const slicedCalls = Array.isArray(chrom.baseCalls) ? chrom.baseCalls.slice(s, e) : nextSeq.split("");
    const slicedQuals = Array.isArray(chrom.qualNums) ? chrom.qualNums.slice(s, e) : undefined;
    const slicedPos = Array.isArray(chrom.basePos) ? chrom.basePos.slice(s, e) : undefined;
    const slicedTraces = Array.isArray(chrom.baseTraces) ? chrom.baseTraces.slice(s, e) : undefined;

    nextChrom = {
      ...chrom,
      baseCalls: slicedCalls,
      ...(slicedQuals ? { qualNums: slicedQuals } : {}),
      ...(slicedPos ? { basePos: slicedPos } : {}),
      ...(slicedTraces ? { baseTraces: slicedTraces } : {}),
    };
  }

  const existingFeatures = Array.isArray(seqData.features)
    ? seqData.features
    : Object.values(seqData.features || {});

  const slicedFeatures = existingFeatures
    .filter((f) => f && f.end >= s && f.start < e)
    .map((f) => ({
      ...f,
      start: Math.max(0, f.start - s),
      end: Math.min(nextSeq.length - 1, f.end - s),
    }));

  return {
    ...seqData,
    sequence: nextSeq,
    size: nextSeq.length,
    features: slicedFeatures,
    chromatogramData: nextChrom,
  };
}

function readTagBytes(view, offset, len) {
  let out = "";
  for (let i = 0; i < len; i++) {
    out += String.fromCharCode(view.getUint8(offset + i));
  }
  return out;
}

function readAbifRawEntryData(view, dirOffset) {
  const elemType = view.getInt16(dirOffset + 8, false);
  const elemSize = view.getInt16(dirOffset + 10, false);
  const numElems = view.getInt32(dirOffset + 12, false);
  const dataSize = view.getInt32(dirOffset + 16, false);
  const dataOffsetOrInline = view.getInt32(dirOffset + 20, false);

  const totalBytes = dataSize > 0 ? dataSize : elemSize * numElems;
  if (totalBytes <= 0 || numElems <= 0) return null;

  const startOffset = totalBytes <= 4 ? dirOffset + 20 : dataOffsetOrInline;
  if (startOffset < 0 || startOffset + totalBytes > view.byteLength) {
    return null;
  }

  return { elemType, elemSize, numElems, dataSize: totalBytes, startOffset };
}

function decodeAbifString(view, entry) {
  if (!entry) return "";
  const { elemType, dataSize, startOffset } = entry;
  if (elemType === 18) {
    // Pascal string (length byte + chars)
    const pLen = Math.min(dataSize - 1, view.getUint8(startOffset));
    return readTagBytes(view, startOffset + 1, Math.max(0, pLen)).replace(/\0+$/, "").trim();
  }
  if (elemType === 19) {
    // Null-terminated C-string
    return readTagBytes(view, startOffset, dataSize).split("\0")[0].trim();
  }
  return readTagBytes(view, startOffset, dataSize).replace(/\0+$/, "").trim();
}

function decodeAbifIntArray(view, entry, signed = true) {
  if (!entry) return [];
  const { elemSize, numElems, startOffset } = entry;
  const out = new Array(numElems);
  for (let i = 0; i < numElems; i++) {
    const pos = startOffset + i * elemSize;
    if (pos + elemSize > view.byteLength) break;
    if (elemSize === 1) {
      out[i] = signed ? view.getInt8(pos) : view.getUint8(pos);
    } else if (elemSize === 2) {
      out[i] = signed ? view.getInt16(pos, false) : view.getUint16(pos, false);
    } else if (elemSize === 4) {
      out[i] = signed ? view.getInt32(pos, false) : view.getUint32(pos, false);
    } else {
      out[i] = 0;
    }
  }
  return out;
}

function decodeAbifFloat(view, entry) {
  if (!entry || entry.elemSize !== 4) return null;
  return view.getFloat32(entry.startOffset, false);
}

function decodeAbifDate(view, entry) {
  if (!entry || entry.dataSize < 4) return "";
  const y = view.getInt16(entry.startOffset, false);
  const m = view.getUint8(entry.startOffset + 2);
  const d = view.getUint8(entry.startOffset + 3);
  if (!y || !m || !d) return "";
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function decodeAbifTime(view, entry) {
  if (!entry || entry.dataSize < 3) return "";
  const h = view.getUint8(entry.startOffset);
  const m = view.getUint8(entry.startOffset + 1);
  const s = view.getUint8(entry.startOffset + 2);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/**
 * Full spec-compliant ABIF binary parser.
 * Dynamically maps FWO_ dye filter wheel channels onto A/C/G/T trace arrays
 * and extracts instrument/run metadata alongside OVE-ready chromatogramData.
 */
export function parseAb1Buffer(arrayBuffer, fileName = "trace.ab1") {
  if (!arrayBuffer || arrayBuffer.byteLength < 128) {
    throw new Error("File is too small to be a valid ABIF (.ab1) chromatogram.");
  }
  const view = new DataView(arrayBuffer);
  const magic = readTagBytes(view, 0, 4);
  if (magic !== "ABIF") {
    throw new Error(`Invalid AB1 header magic "${magic}" (expected "ABIF").`);
  }

  const version = view.getUint16(4, false);
  const numElements = view.getInt32(18, false);
  const dirOffset = view.getInt32(26, false);
  if (dirOffset < 0 || numElements <= 0 || dirOffset + numElements * 28 > view.byteLength) {
    throw new Error("Corrupted AB1 directory offset/element count.");
  }

  const tags = new Map();
  for (let i = 0; i < numElements; i++) {
    const entryOffset = dirOffset + i * 28;
    const tagName = readTagBytes(view, entryOffset, 4);
    const tagNum = view.getInt32(entryOffset + 4, false);
    const raw = readAbifRawEntryData(view, entryOffset);
    if (raw) {
      tags.set(`${tagName}:${tagNum}`, raw);
    }
  }

  const fwoStr = (decodeAbifString(view, tags.get("FWO_:1")) || "GATC").toUpperCase();
  const fwo = /^[ACGT]{4}$/.test(fwoStr) ? fwoStr : "GATC";

  const channels = { A: [], C: [], G: [], T: [] };
  let traceSource = [9, 10, 11, 12];
  if (!tags.has("DATA:9") && tags.has("DATA:1")) {
    traceSource = [1, 2, 3, 4];
  }
  for (let ch = 0; ch < 4; ch++) {
    const base = fwo[ch];
    const dataTag = tags.get(`DATA:${traceSource[ch]}`);
    channels[base] = decodeAbifIntArray(view, dataTag, true).map((v) => Math.max(0, v));
  }

  const rawCalls =
    decodeAbifString(view, tags.get("PBAS:2")) ||
    decodeAbifString(view, tags.get("PBAS:1")) ||
    "";
  const sequence = rawCalls.replace(/[^A-Za-z]/g, "").toUpperCase();
  const baseCalls = sequence.split("");

  let basePos = decodeAbifIntArray(view, tags.get("PLOC:2"), true);
  if (!basePos.length) {
    basePos = decodeAbifIntArray(view, tags.get("PLOC:1"), true);
  }
  basePos = basePos.slice(0, sequence.length).map((v) => Math.max(0, v));

  let qualNums = decodeAbifIntArray(view, tags.get("PCON:2"), false);
  if (!qualNums.length) {
    qualNums = decodeAbifIntArray(view, tags.get("PCON:1"), false);
  }
  const hasRealQual = qualNums.some((q) => q > 1 && q <= 93);
  if (hasRealQual) {
    qualNums = qualNums.slice(0, sequence.length);
    while (qualNums.length < sequence.length) qualNums.push(20);
  } else {
    qualNums = new Array(sequence.length).fill(40);
  }

  // Synthesize or extrapolate basePos monotonically if an unusual AB1 omitted/truncated PLOC
  if (sequence.length > 0 && basePos.length < sequence.length) {
    const traceLen = Math.max(channels.A.length, sequence.length);
    if (!basePos.length) {
      const step = traceLen / sequence.length;
      basePos = Array.from({ length: sequence.length }, (_, i) => Math.round((i + 0.5) * step));
    } else {
      const step =
        basePos.length >= 2
          ? Math.max(1, (basePos[basePos.length - 1] - basePos[0]) / (basePos.length - 1))
          : Math.max(1, traceLen / sequence.length);
      while (basePos.length < sequence.length) {
        const prev = basePos[basePos.length - 1] ?? 0;
        basePos.push(Math.min(traceLen - 1, Math.round(prev + step)));
      }
    }
  }

  const snrArr = decodeAbifIntArray(view, tags.get("S/N%:1"), true);
  const snr = {};
  if (snrArr.length >= 4) {
    for (let ch = 0; ch < 4; ch++) {
      snr[fwo[ch]] = snrArr[ch];
    }
  }

  const spacingVal = decodeAbifFloat(view, tags.get("SPAC:1"));
  const laneArr = decodeAbifIntArray(view, tags.get("LANE:1"), true);
  const sampleName =
    decodeAbifString(view, tags.get("SMPL:1")) ||
    String(fileName).replace(/\.[^/.]+$/, "");

  const metadata = {
    abifVersion: (version / 100).toFixed(2),
    sampleName,
    channelOrder: fwo,
    instrument: decodeAbifString(view, tags.get("MCHN:1")) || "",
    model: decodeAbifString(view, tags.get("MODL:1")) || "",
    dyeSet: decodeAbifString(view, tags.get("DYEP:1")) || decodeAbifString(view, tags.get("PDMF:1")) || "",
    runDate: decodeAbifDate(view, tags.get("RUND:1")),
    runTime: decodeAbifTime(view, tags.get("RUNT:1")),
    lane: laneArr.length ? laneArr[0] : null,
    avgSpacing: spacingVal && spacingVal > 0 ? Number(spacingVal.toFixed(2)) : null,
    snr,
    hasPhredScores: hasRealQual,
    traceSamples: channels.A.length,
  };

  const chromData = ensurePerBpTrace({
    baseCalls,
    basePos,
    qualNums,
    aTrace: channels.A,
    cTrace: channels.C,
    gTrace: channels.G,
    tTrace: channels.T,
    abifMetadata: metadata,
  });

  return {
    name: sampleName || String(fileName).replace(/\.[^/.]+$/, ""),
    sequence,
    circular: false,
    features: [],
    chromatogramData: chromData,
    abifMetadata: metadata,
  };
}

/**
 * Modified Mott quality trimming algorithm (Ewing & Green / Phred error prob).
 */
export function computeQualityTrim(qualNums, sequence = "", qCutoff = 20) {
  const quals = Array.isArray(qualNums) ? qualNums : [];
  const n = quals.length || sequence.length;
  if (n === 0) {
    return {
      qCutoff,
      rawLength: 0,
      trimStart: 0,
      trimEnd: 0,
      trimmedLength: 0,
      meanQRaw: 0,
      meanQTrimmed: 0,
      q20Count: 0,
      q30Count: 0,
      q20Pct: 0,
      q30Pct: 0,
      nCount: 0,
    };
  }

  const cutoffErr = Math.pow(10, -Math.max(1, Number(qCutoff) || 20) / 10);
  let curStart = 0;
  let curScore = 0;
  let bestScore = 0;
  let bestStart = 0;
  let bestEnd = 0;

  let sumQ = 0;
  let q20Count = 0;
  let q30Count = 0;

  for (let i = 0; i < n; i++) {
    const q = Math.max(0, Math.min(93, Number(quals[i] ?? 20)));
    sumQ += q;
    if (q >= 20) q20Count++;
    if (q >= 30) q30Count++;

    const err = Math.pow(10, -q / 10);
    curScore += cutoffErr - err;
    if (curScore < 0) {
      curScore = 0;
      curStart = i + 1;
    } else if (curScore > bestScore) {
      bestScore = curScore;
      bestStart = curStart;
      bestEnd = i + 1;
    }
  }

  if (bestScore <= 0) {
    bestStart = 0;
    bestEnd = 0;
  }

  let trimSumQ = 0;
  const trimmedLen = Math.max(0, bestEnd - bestStart);
  for (let i = bestStart; i < bestEnd; i++) {
    trimSumQ += Math.max(0, Math.min(93, Number(quals[i] ?? 20)));
  }

  let nCount = 0;
  const upper = String(sequence || "").toUpperCase();
  for (let i = 0; i < upper.length; i++) {
    if (upper[i] === "N") nCount++;
  }

  return {
    qCutoff: Number(qCutoff) || 20,
    rawLength: n,
    trimStart: bestStart,
    trimEnd: bestEnd,
    trimmedLength: trimmedLen,
    meanQRaw: Number((sumQ / n).toFixed(1)),
    meanQTrimmed: trimmedLen > 0 ? Number((trimSumQ / trimmedLen).toFixed(1)) : 0,
    q20Count,
    q30Count,
    q20Pct: Number(((q20Count * 100) / n).toFixed(1)),
    q30Pct: Number(((q30Count * 100) / n).toFixed(1)),
    nCount,
  };
}

/**
 * Scans 4-channel trace peaks around each called base position to flag heterozygous
 * or mixed Sanger positions where secondary peak >= minRatio * primary peak.
 */
export function detectMixedPeaks(chromData, { minRatio = 0.25, minPrimarySignal = 0 } = {}) {
  if (!chromData?.basePos?.length || !chromData.aTrace?.length) {
    return { minRatio, thresholdSignal: 0, peaks: [] };
  }
  const { basePos, baseCalls = [], qualNums = [], aTrace, cTrace, gTrace, tTrace } = chromData;
  const n = basePos.length;
  const traceLen = aTrace.length;

  let avgSpacing = 12;
  if (n > 1) {
    avgSpacing = Math.max(4, (basePos[n - 1] - basePos[0]) / (n - 1));
  }
  const halfWin = Math.max(2, Math.min(6, Math.round(avgSpacing * 0.42)));

  // First compute per-base channel peaks to derive robust median signal floor
  const perBase = new Array(n);
  const primaries = [];
  for (let i = 0; i < n; i++) {
    const center = basePos[i] || 0;
    const lo = Math.max(0, center - halfWin);
    const hi = Math.min(traceLen - 1, center + halfWin);
    let maxA = 0;
    let maxC = 0;
    let maxG = 0;
    let maxT = 0;
    for (let k = lo; k <= hi; k++) {
      if ((aTrace[k] || 0) > maxA) maxA = aTrace[k];
      if ((cTrace[k] || 0) > maxC) maxC = cTrace[k];
      if ((gTrace[k] || 0) > maxG) maxG = gTrace[k];
      if ((tTrace[k] || 0) > maxT) maxT = tTrace[k];
    }
    const sorted = [
      { base: "A", val: maxA },
      { base: "C", val: maxC },
      { base: "G", val: maxG },
      { base: "T", val: maxT },
    ].sort((x, y) => y.val - x.val);
    perBase[i] = sorted;
    if (sorted[0].val > 0) primaries.push(sorted[0].val);
  }

  primaries.sort((a, b) => a - b);
  const medianPrimary = primaries.length ? primaries[Math.floor(primaries.length / 2)] : 1000;
  const thresholdSignal = minPrimarySignal > 0 ? minPrimarySignal : Math.max(60, Math.round(medianPrimary * 0.08));

  const peaks = [];
  for (let i = 0; i < n; i++) {
    const top1 = perBase[i][0];
    const top2 = perBase[i][1];
    if (top1.val < thresholdSignal) continue;
    const ratio = top2.val / Math.max(1, top1.val);
    if (ratio >= minRatio) {
      const iupacCode = IUPAC_PAIR_MAP[top1.base + top2.base] || "N";
      peaks.push({
        index: i,
        pos1Based: i + 1,
        calledBase: String(baseCalls[i] || top1.base).toUpperCase(),
        primaryBase: top1.base,
        primaryHeight: Math.round(top1.val),
        secondaryBase: top2.base,
        secondaryHeight: Math.round(top2.val),
        secondaryRatio: Number((ratio * 100).toFixed(1)),
        iupacCode,
        phredQ: Number(qualNums[i] ?? 0),
      });
    }
  }

  return { minRatio, thresholdSignal, peaks };
}

function packKmerMapFromRead(seqStr, k = 10) {
  const map = new Map();
  if (!seqStr || seqStr.length < k) return map;
  const mask = (1 << (2 * k)) - 1;
  let kmer = 0;
  let run = 0;
  for (let i = 0; i < seqStr.length; i++) {
    const c = seqStr.charCodeAt(i);
    const bit = c < 128 ? DNA_2BIT[c] : -1;
    if (bit >= 0) {
      kmer = ((kmer << 2) | bit) & mask;
      run++;
      if (run >= k) {
        const startPos = i + 1 - k;
        let list = map.get(kmer);
        if (!list) {
          list = [];
          map.set(kmer, list);
        }
        if (list.length < 16) list.push(startPos);
      }
    } else {
      kmer = 0;
      run = 0;
    }
  }
  return map;
}

function findTopCandidateRegion(readSeq, extRef, refLen, k = 10) {
  const kmap = packKmerMapFromRead(readSeq, k);
  if (kmap.size === 0) return null;

  const diagCounts = new Map();
  const mask = (1 << (2 * k)) - 1;
  let kmer = 0;
  let run = 0;
  let bestDiagBucket = 0;
  let bestCount = 0;

  for (let r = 0; r < extRef.length; r++) {
    const c = extRef.charCodeAt(r);
    const bit = c < 128 ? DNA_2BIT[c] : -1;
    if (bit >= 0) {
      kmer = ((kmer << 2) | bit) & mask;
      run++;
      if (run >= k) {
        const refStart = r + 1 - k;
        if (refStart >= refLen && refStart - refLen > readSeq.length) {
          continue;
        }
        const readPositions = kmap.get(kmer);
        if (readPositions) {
          for (let j = 0; j < readPositions.length; j++) {
            const diag = refStart - readPositions[j];
            const bucket = Math.round(diag / 16);
            const cnt = (diagCounts.get(bucket) || 0) + 1;
            diagCounts.set(bucket, cnt);
            if (cnt > bestCount) {
              bestCount = cnt;
              bestDiagBucket = bucket;
            }
          }
        }
      }
    } else {
      kmer = 0;
      run = 0;
    }
  }

  if (bestCount === 0) return null;
  const approxDiag = bestDiagBucket * 16;
  return { approxDiag, seedHits: bestCount };
}

function smithWatermanBanded(refSub, readSub, expectedDiag = 0) {
  const rLen = refSub.length;
  const qLen = readSub.length;
  if (!rLen || !qLen) return null;

  const MATCH = 2;
  const MISMATCH = -4;
  const GAP = -5;
  const halfBand = 140;
  const diagMid = expectedDiag;
  const bandW = 2 * halfBand + 1;

  const prev = new Int32Array(qLen + 1);
  const curr = new Int32Array(qLen + 1);
  const trace = new Uint8Array((rLen + 1) * bandW);

  let bestScore = 0;
  let bestR = 0;
  let bestC = 0;

  for (let r = 1; r <= rLen; r++) {
    const rb = refSub.charCodeAt(r - 1);
    const cLo = Math.max(1, r + diagMid - halfBand);
    const cHi = Math.min(qLen, Math.max(0, r + diagMid + halfBand));
    const origin = r + diagMid - halfBand;
    const rowBase = r * bandW;

    if (cLo <= cHi && cLo > 0) curr[cLo - 1] = 0;
    for (let c = cLo; c <= cHi; c++) {
      const qb = readSub.charCodeAt(c - 1);
      const sub = rb === qb || rb === 78 || qb === 78 ? MATCH : MISMATCH;
      const dVal = prev[c - 1] + sub;
      const uVal = prev[c] + GAP;
      const lVal = curr[c - 1] + GAP;

      let best = 0;
      let dir = 0;
      if (dVal > best) { best = dVal; dir = 1; }
      if (uVal > best) { best = uVal; dir = 2; }
      if (lVal > best) { best = lVal; dir = 3; }

      curr[c] = best;
      trace[rowBase + (c - origin)] = dir;
      if (best > bestScore) {
        bestScore = best;
        bestR = r;
        bestC = c;
      }
    }
    if (cHi < qLen) curr[cHi + 1] = 0;
    prev.set(curr);
    curr.fill(0);
  }

  if (bestScore <= 0) return null;

  let r = bestR;
  let c = bestC;
  const pairs = [];
  while (r > 0 && c > 0) {
    const origin = r + diagMid - halfBand;
    const off = c - origin;
    if (off < 0 || off >= bandW) break;
    const dir = trace[r * bandW + off];
    if (dir === 0) break;
    if (dir === 1) {
      pairs.push([r - 1, c - 1]);
      r--;
      c--;
    } else if (dir === 2) {
      pairs.push([r - 1, -1]);
      r--;
    } else {
      pairs.push([-1, c - 1]);
      c--;
    }
  }
  pairs.reverse();

  return {
    score: bestScore,
    refStart: r,
    refEnd: bestR,
    readStart: c,
    readEnd: bestC,
    pairs,
  };
}

/**
 * Aligns a Sanger read against a linear or circular reference sequence (including 3+ Mb bacterial genomes)
 * automatically evaluating both forward (+) and reverse-complement (-) orientations.
 */
export function alignSangerToReference(readSeqRaw, qualNums, _chromData, referenceSeqRaw, opts = {}) {
  const readFwd = String(readSeqRaw || "").toUpperCase().replace(/[^A-Z]/g, "");
  const refSeq = String(referenceSeqRaw || "").toUpperCase().replace(/[^A-Z]/g, "");
  if (readFwd.length < 10 || refSeq.length < 10) {
    throw new Error("Both read and reference sequences must be at least 10 bp.");
  }

  const refLen = refSeq.length;
  const wrapLen = opts.refCircular !== false ? Math.min(refLen, readFwd.length + 120) : 0;
  const extRef = wrapLen > 0 ? refSeq + refSeq.slice(0, wrapLen) : refSeq;

  const readRc = reverseComplement(readFwd);
  const candidates = [
    { strand: 1, seq: readFwd },
    { strand: -1, seq: readRc },
  ];

  let bestResult = null;

  for (const cand of candidates) {
    const hit = findTopCandidateRegion(cand.seq, extRef, refLen, 10);
    if (!hit) continue;

    const rStart = Math.max(0, hit.approxDiag - 96);
    const rEnd = Math.min(extRef.length, hit.approxDiag + cand.seq.length + 96);
    const refSub = extRef.slice(rStart, rEnd);
    const aln = smithWatermanBanded(refSub, cand.seq, rStart - hit.approxDiag);
    if (!aln) continue;

    if (!bestResult || aln.score > bestResult.aln.score) {
      bestResult = { strand: cand.strand, seq: cand.seq, rStart, aln };
    }
  }

  if (!bestResult) {
    return null;
  }

  const { strand, seq, rStart, aln } = bestResult;
  const absRefStart = rStart + aln.refStart;
  const absRefEndExcl = rStart + aln.refEnd;
  const wrappedStart = absRefStart % refLen;
  const wrappedEnd = (absRefEndExcl - 1) % refLen;

  let matches = 0;
  let mismatches = 0;
  let gaps = 0;
  let alnRef = "";
  let alnMid = "";
  let alnRead = "";
  const variants = [];
  const alignedColumns = [];

  for (const [rLocal, qLocal] of aln.pairs) {
    const rBase = rLocal >= 0 ? extRef[rStart + rLocal] : "-";
    const qBase = qLocal >= 0 ? seq[qLocal] : "-";
    const refPos0 = rLocal >= 0 ? (rStart + rLocal) % refLen : null;
    const origReadIdx =
      qLocal >= 0 ? (strand === 1 ? qLocal : readFwd.length - 1 - qLocal) : null;
    const phredQ =
      origReadIdx !== null && Array.isArray(qualNums) ? Number(qualNums[origReadIdx] ?? 0) : null;

    let kind = "match";
    if (rLocal < 0) {
      kind = "insertion";
      gaps++;
      alnMid += " ";
    } else if (qLocal < 0) {
      kind = "deletion";
      gaps++;
      alnMid += " ";
    } else if (rBase === qBase) {
      matches++;
      alnMid += "|";
    } else {
      kind = "mismatch";
      mismatches++;
      alnMid += "*";
    }

    alnRef += rBase;
    alnRead += qBase;

    if (kind !== "match") {
      variants.push({
        type: kind,
        refPos1Based: refPos0 !== null ? refPos0 + 1 : null,
        readPos1Based: origReadIdx !== null ? origReadIdx + 1 : null,
        refBase: rBase,
        readBase: qBase,
        phredQ,
      });
    }

    alignedColumns.push({
      refPos0,
      readIdx0: origReadIdx,
      refBase: rBase,
      readBase: qBase,
      kind,
      phredQ,
    });
  }

  const totalCols = aln.pairs.length;
  const percentIdentity = totalCols > 0 ? Number(((matches * 100) / totalCols).toFixed(1)) : 0;

  return {
    referenceName: opts.refName || "Reference",
    referenceLength: refLen,
    strand,
    refStart0: wrappedStart,
    refEnd0: wrappedEnd,
    readStart0: strand === 1 ? aln.readStart : Math.max(0, readFwd.length - aln.readEnd),
    readEnd0: strand === 1 ? aln.readEnd - 1 : Math.max(0, readFwd.length - aln.readStart - 1),
    alignedLength: totalCols,
    matches,
    mismatches,
    gaps,
    percentIdentity,
    alignedRef: alnRef,
    alignedMid: alnMid,
    alignedRead: alnRead,
    variants,
    alignedColumns,
  };
}
