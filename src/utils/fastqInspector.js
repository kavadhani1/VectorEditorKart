/**
 * fastqInspector.js
 *
 * Pure-JavaScript / WebView2 streaming FASTQ & .fastq.gz QC inspector,
 * read query engine, and reference mapper (used when running in browser preview
 * or as fallback; Tauri desktop delegates heavy files to Rust `fastq.rs` + `rayon`).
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

/**
 * Decodes raw .fastq or .fastq.gz File/Blob/Uint8Array cleanly into UTF-8 text.
 */
export async function decodeFastqSourceToText(fileOrBytes) {
  let bytes;
  if (fileOrBytes instanceof Uint8Array) {
    bytes = fileOrBytes;
  } else if (fileOrBytes instanceof ArrayBuffer) {
    bytes = new Uint8Array(fileOrBytes);
  } else if (fileOrBytes && typeof fileOrBytes.arrayBuffer === "function") {
    bytes = new Uint8Array(await fileOrBytes.arrayBuffer());
  } else if (typeof fileOrBytes === "string") {
    return fileOrBytes;
  } else {
    throw new Error("Unsupported FASTQ input source.");
  }

  const isGzip = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (!isGzip) {
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  }

  if (typeof DecompressionStream !== "undefined") {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    return await new Response(stream).text();
  }
  throw new Error("Gzip (.fastq.gz) decompression requires the desktop backend or modern browser DecompressionStream.");
}

/**
 * Generator yielding parsed FASTQ records sequentially from text (supports wrapped lines).
 */
export function* iterateFastqRecords(text, limit = Infinity) {
  if (!text || typeof text !== "string") return;
  const lines = text.split(/\r?\n/);
  let state = 0; // 0: seek @, 1: seq, 2: qual
  let header = "";
  let seq = "";
  let qual = "";
  let yielded = 0;

  const flushRecord = () => {
    if (!header || !seq) return null;
    const hdr = header.slice(1).trim();
    const wsIdx = hdr.search(/\s/);
    const id = wsIdx > -1 ? hdr.slice(0, wsIdx) : hdr || `Read_${yielded + 1}`;
    const description = wsIdx > -1 ? hdr.slice(wsIdx + 1).trim() : "";
    const qClean = qual.slice(0, seq.length);
    return { index: yielded++, id, description, seq: seq.toUpperCase(), qual: qClean };
  };

  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) continue;
    if (state === 0) {
      if (t.startsWith("@")) {
        header = t;
        seq = "";
        qual = "";
        state = 1;
      }
    } else if (state === 1) {
      if (t.startsWith("+")) {
        state = seq.length > 0 ? 2 : 0;
      } else {
        seq += t.replace(/\s+/g, "");
      }
    } else {
      qual += t.replace(/\s+/g, "");
      if (qual.length >= seq.length) {
        const rec = flushRecord();
        if (rec) {
          yield rec;
          if (yielded >= limit) return;
        }
        state = 0;
      }
    }
  }

  if (state === 2 && seq.length > 0 && yielded < limit) {
    const rec = flushRecord();
    if (rec) yield rec;
  }
}

function summarizeHistogramFromPhredBins(bins, maxLen) {
  const numBins = bins.length;
  const out = [];
  for (let b = 0; b < numBins; b++) {
    const bin = bins[b];
    if (bin.count === 0) continue;
    const p10 = percentileFromHist(bin.qHist, bin.totalBases, 0.1);
    const q25 = percentileFromHist(bin.qHist, bin.totalBases, 0.25);
    const median = percentileFromHist(bin.qHist, bin.totalBases, 0.5);
    const q75 = percentileFromHist(bin.qHist, bin.totalBases, 0.75);
    const p90 = percentileFromHist(bin.qHist, bin.totalBases, 0.9);
    const meanQ = bin.totalBases > 0 ? Number((bin.qSum / bin.totalBases).toFixed(1)) : 0;
    const totNuc = Math.max(1, bin.a + bin.c + bin.g + bin.t + bin.n);
    out.push({
      binIndex: b,
      posStart: bin.posStart,
      posEnd: bin.posEnd,
      label: bin.posStart === bin.posEnd ? String(bin.posStart) : `${bin.posStart}-${bin.posEnd}`,
      baseCount: bin.totalBases,
      meanQ,
      p10,
      q25,
      median,
      q75,
      p90,
      pctA: Number(((bin.a * 100) / totNuc).toFixed(1)),
      pctC: Number(((bin.c * 100) / totNuc).toFixed(1)),
      pctG: Number(((bin.g * 100) / totNuc).toFixed(1)),
      pctT: Number(((bin.t * 100) / totNuc).toFixed(1)),
      pctN: Number(((bin.n * 100) / totNuc).toFixed(1)),
    });
  }
  return out;
}

function percentileFromHist(hist, total, frac) {
  if (!total) return 0;
  const target = Math.max(1, Math.ceil(total * frac));
  let cum = 0;
  for (let q = 0; q < hist.length; q++) {
    cum += hist[q];
    if (cum >= target) return q;
  }
  return hist.length - 1;
}

/**
 * Computes full FastQC-style metrics + sample reads from raw FASTQ/.fastq.gz bytes/text.
 */
export async function inspectFastqJs(source, fileName = "reads.fastq") {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const text = await decodeFastqSourceToText(source);

  let totalReads = 0;
  let totalBases = 0;
  let minLen = Infinity;
  let maxLen = 0;
  let totalA = 0;
  let totalC = 0;
  let totalG = 0;
  let totalT = 0;
  let totalN = 0;
  let totalQSum = 0;
  let q20Bases = 0;
  let q30Bases = 0;

  const lengths = [];
  const gcHist = new Array(20).fill(0);
  const kmerCounts = new Map();
  const sampleReads = [];

  // Pass 1: exact maxLen and read count without retaining duplicate record objects in RAM
  for (const rec of iterateFastqRecords(text)) {
    const len = rec.seq.length;
    totalReads++;
    totalBases += len;
    if (len < minLen) minLen = len;
    if (len > maxLen) maxLen = len;
    lengths.push(len);
  }

  if (totalReads === 0) {
    throw new Error(`No valid FASTQ records found in "${fileName}".`);
  }

  const targetBins = Math.min(maxLen, 80);
  const binSpan = Math.max(1, Math.ceil(maxLen / targetBins));
  const actualBinCount = Math.ceil(maxLen / binSpan);
  const posBins = Array.from({ length: actualBinCount }, (_, b) => ({
    posStart: b * binSpan + 1,
    posEnd: Math.min(maxLen, (b + 1) * binSpan),
    count: 0,
    totalBases: 0,
    qSum: 0,
    qHist: new Array(46).fill(0),
    a: 0,
    c: 0,
    g: 0,
    t: 0,
    n: 0,
  }));

  let r = 0;
  for (const rec of iterateFastqRecords(text)) {
    const len = rec.seq.length;
    const seq = rec.seq;
    const qual = rec.qual;

    let gc = 0;
    let readQSum = 0;
    let readQ20 = 0;

    for (let i = 0; i < len; i++) {
      const ch = seq[i];
      const qRaw = i < qual.length ? Math.max(0, Math.min(45, qual.charCodeAt(i) - 33)) : 40;
      totalQSum += qRaw;
      readQSum += qRaw;
      if (qRaw >= 20) {
        q20Bases++;
        readQ20++;
      }
      if (qRaw >= 30) q30Bases++;

      const bIdx = Math.min(actualBinCount - 1, Math.floor(i / binSpan));
      const bin = posBins[bIdx];
      bin.count++;
      bin.totalBases++;
      bin.qSum += qRaw;
      bin.qHist[qRaw]++;

      if (ch === "A") { totalA++; bin.a++; }
      else if (ch === "C") { totalC++; gc++; bin.c++; }
      else if (ch === "G") { totalG++; gc++; bin.g++; }
      else if (ch === "T" || ch === "U") { totalT++; bin.t++; }
      else { totalN++; bin.n++; }
    }

    const gcPct = (gc * 100) / Math.max(1, len);
    const gcBin = Math.min(19, Math.max(0, Math.floor(gcPct / 5)));
    gcHist[gcBin]++;

    if (r < 60_000 && len >= 20) {
      const k20 = seq.slice(0, 20);
      if (!k20.includes("N")) {
        kmerCounts.set(k20, (kmerCounts.get(k20) || 0) + 1);
      }
    }

    if (sampleReads.length < 25) {
      sampleReads.push({
        index: r,
        id: rec.id,
        description: rec.description,
        length: len,
        meanQ: Number((readQSum / Math.max(1, len)).toFixed(1)),
        q20Pct: Number(((readQ20 * 100) / Math.max(1, len)).toFixed(1)),
        gcPct: Number(gcPct.toFixed(1)),
        seqPreview: len > 120 ? seq.slice(0, 120) + "…" : seq,
        sequence: seq,
        qualNums: Array.from({ length: len }, (_, k) =>
          k < qual.length ? Math.max(0, Math.min(60, qual.charCodeAt(k) - 33)) : 40
        ),
      });
    }
    r++;
  }

  // Exact median & N50
  const sortedLens = [...lengths].sort((a, b) => a - b);
  const medianLen = sortedLens[Math.floor(sortedLens.length / 2)] || 0;
  let n50 = 0;
  let cumBp = 0;
  const halfBp = totalBases / 2;
  for (let i = sortedLens.length - 1; i >= 0; i--) {
    cumBp += sortedLens[i];
    if (cumBp >= halfBp) {
      n50 = sortedLens[i];
      break;
    }
  }

  // Length histogram (up to 18 bins)
  const lenHistBins = [];
  if (maxLen === minLen) {
    lenHistBins.push({ minLen, maxLen, label: `${minLen} bp`, count: totalReads });
  } else {
    const lBins = Math.min(18, Math.max(1, maxLen - minLen + 1));
    const lStep = Math.max(1, Math.ceil((maxLen - minLen + 1) / lBins));
    const counts = new Array(lBins).fill(0);
    for (const l of lengths) {
      const idx = Math.min(lBins - 1, Math.floor((l - minLen) / lStep));
      counts[idx]++;
    }
    for (let i = 0; i < lBins; i++) {
      const lo = minLen + i * lStep;
      const hi = Math.min(maxLen, lo + lStep - 1);
      lenHistBins.push({
        minLen: lo,
        maxLen: hi,
        label: lo === hi ? `${lo}` : `${lo}-${hi}`,
        count: counts[i],
      });
    }
  }

  const gcHistogram = gcHist.map((count, i) => ({
    rangeLabel: `${i * 5}-${i * 5 + 5}%`,
    midPct: i * 5 + 2.5,
    count,
    pct: Number(((count * 100) / totalReads).toFixed(1)),
  }));

  const overrepresented = Array.from(kmerCounts.entries())
    .filter(([, cnt]) => cnt >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([seq20, count]) => ({
      sequence: seq20,
      count,
      pctOfReads: Number(((count * 100) / Math.min(totalReads, 60_000)).toFixed(2)),
    }));

  const elapsedMs = Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0);

  return {
    fileName,
    totalReads,
    totalBases,
    minLength: minLen,
    maxLength: maxLen,
    meanLength: Number((totalBases / totalReads).toFixed(1)),
    medianLength: medianLen,
    n50,
    meanQ: Number((totalQSum / Math.max(1, totalBases)).toFixed(1)),
    q20Pct: Number(((q20Bases * 100) / Math.max(1, totalBases)).toFixed(1)),
    q30Pct: Number(((q30Bases * 100) / Math.max(1, totalBases)).toFixed(1)),
    gcPct: Number((((totalG + totalC) * 100) / Math.max(1, totalBases)).toFixed(1)),
    nPct: Number(((totalN * 100) / Math.max(1, totalBases)).toFixed(2)),
    baseCounts: { a: totalA, c: totalC, g: totalG, t: totalT, n: totalN },
    perBaseBins: summarizeHistogramFromPhredBins(posBins, maxLen),
    gcHistogram,
    lengthHistogram: lenHistBins,
    overrepresented,
    sampleReads,
    elapsedMs,
  };
}

/**
 * Queries filtered & paginated reads from raw FASTQ text or gzip source.
 */
export async function queryFastqReadsJs(
  source,
  { search = "", minLen = 0, maxLen = 0, minMeanQ = 0, offset = 0, limit = 25 } = {}
) {
  const text = await decodeFastqSourceToText(source);
  const qLower = String(search || "").trim().toLowerCase();
  const minL = Number(minLen) || 0;
  const maxL = Number(maxLen) || 0;
  const minQ = Number(minMeanQ) || 0;

  let matchedTotal = 0;
  const items = [];

  for (const rec of iterateFastqRecords(text)) {
    const len = rec.seq.length;
    if (minL > 0 && len < minL) continue;
    if (maxL > 0 && len > maxL) continue;

    if (qLower) {
      const hitText =
        rec.id.toLowerCase().includes(qLower) ||
        rec.description.toLowerCase().includes(qLower) ||
        rec.seq.toLowerCase().includes(qLower);
      if (!hitText) continue;
    }

    let qSum = 0;
    let q20 = 0;
    let gc = 0;
    for (let i = 0; i < len; i++) {
      const ch = rec.seq[i];
      if (ch === "C" || ch === "G") gc++;
      const qv = i < rec.qual.length ? Math.max(0, Math.min(60, rec.qual.charCodeAt(i) - 33)) : 40;
      qSum += qv;
      if (qv >= 20) q20++;
    }
    const meanQ = qSum / Math.max(1, len);
    if (minQ > 0 && meanQ < minQ) continue;

    if (matchedTotal >= offset && items.length < limit) {
      items.push({
        index: rec.index,
        id: rec.id,
        description: rec.description,
        length: len,
        meanQ: Number(meanQ.toFixed(1)),
        q20Pct: Number(((q20 * 100) / Math.max(1, len)).toFixed(1)),
        gcPct: Number(((gc * 100) / Math.max(1, len)).toFixed(1)),
        seqPreview: len > 120 ? rec.seq.slice(0, 120) + "…" : rec.seq,
        sequence: rec.seq,
        qualNums: Array.from({ length: len }, (_, k) =>
          k < rec.qual.length ? Math.max(0, Math.min(60, rec.qual.charCodeAt(k) - 33)) : 40
        ),
      });
    }
    matchedTotal++;
  }

  return { matchedTotal, offset, limit, items };
}

/**
 * Fast k-mer read mapper checking how FASTQ reads align across an open plasmid
 * or small genome reference (hashes sampled reads & streams the reference linearly).
 */
export async function mapFastqReadsToRefJs(source, referenceSeqRaw, opts = {}) {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const refUpper = String(referenceSeqRaw || "").toUpperCase().replace(/[^A-Z]/g, "");
  const refLen = refUpper.length;
  if (refLen < 20) throw new Error("Reference sequence must be at least 20 bp.");

  const text = await decodeFastqSourceToText(source);
  const maxSampleReads = Math.max(100, Math.min(4000, Number(opts.maxReads) || 1500));
  const K = 11;
  const mask = (1 << (2 * K)) - 1;

  // Collect up to maxSampleReads and index up to 8 spread 11-mers per strand per read
  const reads = [];
  const kmerIndex = new Map(); // kmer -> Array<{ readIdx, readPos, strand }>

  for (const rec of iterateFastqRecords(text, maxSampleReads)) {
    const rIdx = reads.length;
    const fwd = rec.seq;
    const rc = reverseComplement(fwd);
    reads.push({ id: rec.id, len: fwd.length, fwd, rc });

    const indexStrand = (seq, strand) => {
      if (seq.length < K) return;
      const step = Math.max(1, Math.floor((seq.length - K) / 10));
      for (let pos = 0; pos <= seq.length - K; pos += step) {
        let kmer = 0;
        let ok = true;
        for (let d = 0; d < K; d++) {
          const c = seq.charCodeAt(pos + d);
          const bit = c < 128 ? DNA_2BIT[c] : -1;
          if (bit < 0) { ok = false; break; }
          kmer = ((kmer << 2) | bit) & mask;
        }
        if (ok) {
          let list = kmerIndex.get(kmer);
          if (!list) {
            list = [];
            kmerIndex.set(kmer, list);
          }
          if (list.length < 24) list.push({ rIdx, pos, strand });
        }
      }
    };

    indexStrand(fwd, 1);
    indexStrand(rc, -1);
  }

  const voteBins = new Map(); // `${rIdx}_${strand}_${diagBucket}` -> count
  let kmer = 0;
  let run = 0;

  for (let i = 0; i < refLen; i++) {
    const c = refUpper.charCodeAt(i);
    const bit = c < 128 ? DNA_2BIT[c] : -1;
    if (bit >= 0) {
      kmer = ((kmer << 2) | bit) & mask;
      run++;
      if (run >= K) {
        const refPos = i + 1 - K;
        const hits = kmerIndex.get(kmer);
        if (hits) {
          for (let h = 0; h < hits.length; h++) {
            const { rIdx, pos, strand } = hits[h];
            const diagBucket = Math.round((refPos - pos) / 32);
            const key = `${rIdx}_${strand}_${diagBucket}`;
            voteBins.set(key, (voteBins.get(key) || 0) + 1);
          }
        }
      }
    } else {
      kmer = 0;
      run = 0;
    }
  }

  const bestPerRead = new Array(reads.length).fill(null);
  for (const [key, votes] of voteBins.entries()) {
    if (votes < 2) continue;
    const [rStr, sStr, dStr] = key.split("_");
    const rIdx = Number(rStr);
    const strand = Number(sStr);
    const refStart = Math.max(0, Math.min(refLen - 1, Number(dStr) * 32));
    if (!bestPerRead[rIdx] || votes > bestPerRead[rIdx].votes) {
      bestPerRead[rIdx] = { rIdx, strand, refStart, votes };
    }
  }

  const covBinsCount = 80;
  const covBins = new Array(covBinsCount).fill(0);
  let mappedCount = 0;
  let fwdCount = 0;
  let revCount = 0;
  const topHits = [];

  for (let i = 0; i < bestPerRead.length; i++) {
    const m = bestPerRead[i];
    if (!m) continue;
    mappedCount++;
    if (m.strand >= 0) fwdCount++;
    else revCount++;

    const rLen = reads[i].len;
    const endPos = Math.min(refLen - 1, m.refStart + rLen - 1);
    const b0 = Math.floor((m.refStart * covBinsCount) / refLen);
    const b1 = Math.floor((endPos * covBinsCount) / refLen);
    for (let b = b0; b <= b1 && b < covBinsCount; b++) {
      covBins[b]++;
    }
    if (topHits.length < 40) {
      topHits.push({
        id: reads[i].id,
        length: rLen,
        strand: m.strand,
        refStart1Based: m.refStart + 1,
        refEnd1Based: endPos + 1,
        seedHits: m.votes,
      });
    }
  }

  const coverageBins = covBins.map((depth, idx) => ({
    binIndex: idx,
    posStart: Math.floor((idx * refLen) / covBinsCount) + 1,
    posEnd: Math.floor(((idx + 1) * refLen) / covBinsCount),
    readsCovering: depth,
  }));

  const elapsedMs = Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0);
  return {
    referenceName: opts.refName || "Reference",
    referenceLength: refLen,
    sampledReads: reads.length,
    mappedReads: mappedCount,
    unmappedReads: reads.length - mappedCount,
    mappedPct: reads.length > 0 ? Number(((mappedCount * 100) / reads.length).toFixed(1)) : 0,
    fwdCount,
    revCount,
    coverageBins,
    sampleMappedReads: topHits,
    elapsedMs,
  };
}
