/**
 * msaEngine.js
 * Pure-JS progressive UPGMA + Needleman-Wunsch profile alignment ("BioMSA")
 * and pairwise global / local / semi-global aligner used as fallback in pure
 * browser sessions (without Tauri IPC) and for fast local previewing.
 */

const BLOSUM62_ORDER = "ARNDCQEGHILKMFPSTWYVBZX*";
const BLOSUM62 = [
  [ 4,-1,-2,-2, 0,-1,-1, 0,-2,-1,-1,-1,-1,-2,-1, 1, 0,-3,-2, 0,-2,-1, 0,-4],
  [-1, 5, 0,-2,-3, 1, 0,-2, 0,-3,-2, 2,-1,-3,-2,-1,-1,-3,-2,-3,-1, 0,-1,-4],
  [-2, 0, 6, 1,-3, 0, 0, 0, 1,-3,-3, 0,-2,-3,-2, 1, 0,-4,-2,-3, 3, 0,-1,-4],
  [-2,-2, 1, 6,-3, 0, 2,-1,-1,-3,-4,-1,-3,-3,-1, 0,-1,-4,-3,-3, 4, 1,-1,-4],
  [ 0,-3,-3,-3, 9,-3,-4,-3,-3,-1,-1,-3,-1,-2,-3,-1,-1,-2,-2,-1,-3,-3,-2,-4],
  [-1, 1, 0, 0,-3, 5, 2,-2, 0,-3,-2, 1, 0,-3,-1, 0,-1,-2,-1,-2, 0, 3,-1,-4],
  [-1, 0, 0, 2,-4, 2, 5,-2, 0,-3,-3, 1,-2,-3,-1, 0,-1,-3,-2,-2, 1, 4,-1,-4],
  [ 0,-2, 0,-1,-3,-2,-2, 6,-2,-4,-4,-2,-3,-3,-2, 0,-2,-2,-3,-3,-1,-2,-1,-4],
  [-2, 0, 1,-1,-3, 0, 0,-2, 8,-3,-3,-1,-2,-1,-2,-1,-2,-2, 2,-3, 0, 0,-1,-4],
  [-1,-3,-3,-3,-1,-3,-3,-4,-3, 4, 2,-3, 1, 0,-3,-2,-1,-3,-1, 3,-3,-3,-1,-4],
  [-1,-2,-3,-4,-1,-2,-3,-4,-3, 2, 4,-2, 2, 0,-3,-2,-1,-2,-1, 1,-4,-3,-1,-4],
  [-1, 2, 0,-1,-3, 1, 1,-2,-1,-3,-2, 5,-1,-3,-1, 0,-1,-3,-2,-2, 0, 1,-1,-4],
  [-1,-1,-2,-3,-1, 0,-2,-3,-2, 1, 2,-1, 5, 0,-2,-1,-1,-1,-1, 1,-3,-1,-1,-4],
  [-2,-3,-3,-3,-2,-3,-3,-3,-1, 0, 0,-3, 0, 6,-4,-2,-2, 1, 3,-1,-3,-3,-1,-4],
  [-1,-2,-2,-1,-3,-1,-1,-2,-2,-3,-3,-1,-2,-4, 7,-1,-1,-4,-3,-2,-2,-1,-2,-4],
  [ 1,-1, 1, 0,-1, 0, 0, 0,-1,-2,-2, 0,-1,-2,-1, 4, 1,-3,-2,-2, 0, 0, 0,-4],
  [ 0,-1, 0,-1,-1,-1,-1,-2,-2,-1,-1,-1,-1,-2,-1, 1, 5,-2,-2, 0,-1,-1, 0,-4],
  [-3,-3,-4,-4,-2,-2,-3,-2,-2,-3,-2,-3,-1, 1,-4,-3,-2,11, 2,-3,-4,-3,-2,-4],
  [-2,-2,-2,-3,-2,-1,-2,-3, 2,-1,-1,-2,-1, 3,-3,-2,-2, 2, 7,-1,-3,-2,-1,-4],
  [ 0,-3,-3,-3,-1,-2,-2,-3,-3, 3, 1,-2, 1,-1,-2,-2, 0,-3,-1, 4,-3,-2,-1,-4],
  [-2,-1, 3, 4,-3, 0, 1,-1, 0,-3,-4, 0,-3,-3,-2, 0,-1,-4,-3,-3, 4, 1,-1,-4],
  [-1, 0, 0, 1,-3, 3, 4,-2, 0,-3,-3, 1,-1,-3,-1, 0,-1,-3,-2,-2, 1, 4,-1,-4],
  [ 0,-1,-1,-1,-2,-1,-1,-1,-1,-1,-1,-1,-1,-1,-2, 0, 0,-2,-1,-1,-1,-1,-1,-4],
  [-4,-4,-4,-4,-4,-4,-4,-4,-4,-4,-4,-4,-4,-4,-4,-4,-4,-4,-4,-4,-4,-4,-4, 1],
];

const BLOSUM_INDEX = new Map(BLOSUM62_ORDER.split("").map((ch, idx) => [ch, idx]));

function cleanSeq(seq) {
  return String(seq || "").replace(/[\s\-.]/g, "").toUpperCase();
}

export function detectProteinSequences(sequences) {
  const sample = sequences.map((s) => cleanSeq(s.sequence || "")).join("").slice(0, 4096);
  if (!sample) return false;
  let acgtu = 0;
  for (let i = 0; i < sample.length; i++) {
    const ch = sample[i];
    if (ch === "A" || ch === "C" || ch === "G" || ch === "T" || ch === "U" || ch === "N") {
      acgtu++;
    }
  }
  return acgtu / sample.length <= 0.8;
}

function substScore(a, b, isProtein, matchScore, mismatchPenalty) {
  if (isProtein) {
    const ia = BLOSUM_INDEX.get(a) ?? 22;
    const ib = BLOSUM_INDEX.get(b) ?? 22;
    return BLOSUM62[ia][ib];
  }
  const na = a === "U" ? "T" : a;
  const nb = b === "U" ? "T" : b;
  if (na === "N" || nb === "N") return 0;
  return na === nb ? matchScore : mismatchPenalty;
}

export function alignPairwiseJs(seqX, seqY, { mode = "pairwise_global", isProtein = false, parameters = {} } = {}) {
  const x = cleanSeq(seqX);
  const y = cleanSeq(seqY);
  const n = x.length;
  const m = y.length;
  if (n === 0) return { alignedX: "-".repeat(m), alignedY: y, score: 0 };
  if (m === 0) return { alignedX: x, alignedY: "-".repeat(n), score: 0 };

  const matchScore = parameters?.matchScore ?? 2;
  const mismatchPenalty = parameters?.mismatchPenalty ?? -1;
  const rawGo = parameters?.gapOpen ?? (isProtein ? -10 : -5);
  const rawGe = parameters?.gapExtend ?? -1;
  const gapOpen = rawGo > 0 ? -rawGo : rawGo;
  const gapExtend = rawGe > 0 ? -rawGe : rawGe;

  if (n * m > 9_000_000) {
    const maxLen = Math.max(n, m);
    return {
      alignedX: x.padEnd(maxLen, "-"),
      alignedY: y.padEnd(maxLen, "-"),
      score: 0,
    };
  }

  const cols = m + 1;
  const total = (n + 1) * cols;
  const NEG_INF = -1e9;
  const M = new Int32Array(total).fill(NEG_INF);
  const Ix = new Int32Array(total).fill(NEG_INF);
  const Iy = new Int32Array(total).fill(NEG_INF);

  const isLocal = mode === "pairwise_local";
  const isSemiglobal = mode === "pairwise_semiglobal";

  M[0] = 0;
  if (isLocal) {
    M.fill(0);
    Ix.fill(0);
    Iy.fill(0);
  } else if (isSemiglobal) {
    for (let j = 1; j <= m; j++) Iy[j] = 0;
    for (let i = 1; i <= n; i++) Ix[i * cols] = 0;
  } else {
    for (let j = 1; j <= m; j++) Iy[j] = gapOpen + j * gapExtend;
    for (let i = 1; i <= n; i++) Ix[i * cols] = gapOpen + i * gapExtend;
  }

  let localBest = 0;
  let localEndI = 0;
  let localEndJ = 0;

  for (let i = 1; i <= n; i++) {
    const row = i * cols;
    const prev = (i - 1) * cols;
    const xi = x[i - 1];
    for (let j = 1; j <= m; j++) {
      const sub = substScore(xi, y[j - 1], isProtein, matchScore, mismatchPenalty);
      const diag = Math.max(M[prev + j - 1], Ix[prev + j - 1], Iy[prev + j - 1]);
      let mVal = diag + sub;
      let ixVal = Math.max(Math.max(M[prev + j], Iy[prev + j]) + gapOpen + gapExtend, Ix[prev + j] + gapExtend);
      let iyVal = Math.max(Math.max(M[row + j - 1], Ix[row + j - 1]) + gapOpen + gapExtend, Iy[row + j - 1] + gapExtend);

      if (isLocal) {
        mVal = Math.max(0, mVal);
        ixVal = Math.max(0, ixVal);
        iyVal = Math.max(0, iyVal);
        const bestCell = Math.max(mVal, ixVal, iyVal);
        if (bestCell > localBest) {
          localBest = bestCell;
          localEndI = i;
          localEndJ = j;
        }
      }
      M[row + j] = mVal;
      Ix[row + j] = ixVal;
      Iy[row + j] = iyVal;
    }
  }

  let endI = n;
  let endJ = m;
  let bestScore = -1e9;
  let state = 0;

  if (isLocal) {
    bestScore = localBest;
    endI = localEndI;
    endJ = localEndJ;
    state = 0;
  } else if (isSemiglobal) {
    for (let j = 0; j <= m; j++) {
      const idx = n * cols + j;
      const arr = [M[idx], Ix[idx], Iy[idx]];
      for (let st = 0; st < 3; st++) {
        if (arr[st] > bestScore) {
          bestScore = arr[st];
          endI = n;
          endJ = j;
          state = st;
        }
      }
    }
    for (let i = 0; i <= n; i++) {
      const idx = i * cols + m;
      const arr = [M[idx], Ix[idx], Iy[idx]];
      for (let st = 0; st < 3; st++) {
        if (arr[st] > bestScore) {
          bestScore = arr[st];
          endI = i;
          endJ = m;
          state = st;
        }
      }
    }
  } else {
    const last = n * cols + m;
    const arr = [M[last], Ix[last], Iy[last]];
    for (let st = 0; st < 3; st++) {
      if (arr[st] > bestScore) {
        bestScore = arr[st];
        state = st;
      }
    }
  }

  const outX = [];
  const outY = [];

  if (!isLocal) {
    for (let k = m - 1; k >= endJ; k--) {
      outX.push("-");
      outY.push(y[k]);
    }
    for (let k = n - 1; k >= endI; k--) {
      outX.push(x[k]);
      outY.push("-");
    }
  }

  let i = endI;
  let j = endJ;
  while (i > 0 && j > 0) {
    const row = i * cols;
    const prev = (i - 1) * cols;
    const activeVal = state === 0 ? M[row + j] : state === 1 ? Ix[row + j] : Iy[row + j];
    if (isLocal && activeVal <= 0) break;

    if (state === 0) {
      const sub = substScore(x[i - 1], y[j - 1], isProtein, matchScore, mismatchPenalty);
      const target = M[row + j] - sub;
      outX.push(x[i - 1]);
      outY.push(y[j - 1]);
      if (M[prev + j - 1] === target) state = 0;
      else if (Ix[prev + j - 1] === target) state = 1;
      else state = 2;
      i--;
      j--;
    } else if (state === 1) {
      const cur = Ix[row + j];
      outX.push(x[i - 1]);
      outY.push("-");
      if (cur === Ix[prev + j] + gapExtend) state = 1;
      else if (cur === M[prev + j] + gapOpen + gapExtend) state = 0;
      else state = 2;
      i--;
    } else {
      const cur = Iy[row + j];
      outX.push("-");
      outY.push(y[j - 1]);
      if (cur === Iy[row + j - 1] + gapExtend) state = 2;
      else if (cur === M[row + j - 1] + gapOpen + gapExtend) state = 0;
      else state = 1;
      j--;
    }
  }

  if (!isLocal) {
    while (i > 0) {
      outX.push(x[i - 1]);
      outY.push("-");
      i--;
    }
    while (j > 0) {
      outX.push("-");
      outY.push(y[j - 1]);
      j--;
    }
  }

  outX.reverse();
  outY.reverse();
  return { alignedX: outX.join(""), alignedY: outY.join(""), score: bestScore };
}

function alignProfilesJs(p1, p2, isProtein, parameters = {}) {
  const l1 = p1[0]?.length || 0;
  const l2 = p2[0]?.length || 0;
  if (l1 === 0) return [...p1.map(() => "-".repeat(l2)), ...p2];
  if (l2 === 0) return [...p1, ...p2.map(() => "-".repeat(l1))];

  if (l1 * l2 > 4_000_000) {
    const maxL = Math.max(l1, l2);
    return [...p1.map((r) => r.padEnd(maxL, "-")), ...p2.map((r) => r.padEnd(maxL, "-"))];
  }

  const matchScore = parameters?.matchScore ?? 2;
  const mismatchPenalty = parameters?.mismatchPenalty ?? -1;
  const gapOpen = (parameters?.gapOpen ?? (isProtein ? -10 : -5)) * 100;
  const gapExtend = (parameters?.gapExtend ?? -1) * 100;

  const colHist = (rows, col) => {
    const map = new Map();
    let nonGap = 0;
    for (let r = 0; r < rows.length; r++) {
      const ch = rows[r][col] || "-";
      if (ch !== "-" && ch !== ".") {
        map.set(ch, (map.get(ch) || 0) + 1);
        nonGap++;
      }
    }
    return { map, frac: nonGap / Math.max(1, rows.length), total: Math.max(1, rows.length) };
  };

  const c1 = Array.from({ length: l1 }, (_, i) => colHist(p1, i));
  const c2 = Array.from({ length: l2 }, (_, j) => colHist(p2, j));

  const colScore = (a, b) => {
    if (a.frac === 0 || b.frac === 0) return -50;
    let sum = 0;
    for (const [ca, na] of a.map) {
      const fa = na / a.total;
      for (const [cb, nb] of b.map) {
        sum += fa * (nb / b.total) * substScore(ca, cb, isProtein, matchScore, mismatchPenalty);
      }
    }
    return Math.round(sum * 100);
  };

  const cols = l2 + 1;
  const total = (l1 + 1) * cols;
  const NEG_INF = -1e9;
  const M = new Int32Array(total).fill(NEG_INF);
  const Ix = new Int32Array(total).fill(NEG_INF);
  const Iy = new Int32Array(total).fill(NEG_INF);

  M[0] = 0;
  for (let j = 1; j <= l2; j++) {
    const ge = Math.round(gapExtend * Math.max(0.1, c2[j - 1].frac));
    Iy[j] = j === 1 ? Math.round(gapOpen * c2[j - 1].frac) + ge : Iy[j - 1] + ge;
  }
  for (let i = 1; i <= l1; i++) {
    const ge = Math.round(gapExtend * Math.max(0.1, c1[i - 1].frac));
    Ix[i * cols] = i === 1 ? Math.round(gapOpen * c1[i - 1].frac) + ge : Ix[(i - 1) * cols] + ge;
  }

  for (let i = 1; i <= l1; i++) {
    const row = i * cols;
    const prev = (i - 1) * cols;
    const goI = Math.round(gapOpen * c1[i - 1].frac);
    const geI = Math.round(gapExtend * c1[i - 1].frac);
    for (let j = 1; j <= l2; j++) {
      const sub = colScore(c1[i - 1], c2[j - 1]);
      M[row + j] = Math.max(M[prev + j - 1], Ix[prev + j - 1], Iy[prev + j - 1]) + sub;
      Ix[row + j] = Math.max(Math.max(M[prev + j], Iy[prev + j]) + goI + geI, Ix[prev + j] + geI);
      const goJ = Math.round(gapOpen * c2[j - 1].frac);
      const geJ = Math.round(gapExtend * c2[j - 1].frac);
      Iy[row + j] = Math.max(Math.max(M[row + j - 1], Ix[row + j - 1]) + goJ + geJ, Iy[row + j - 1] + geJ);
    }
  }

  const last = l1 * cols + l2;
  let state = M[last] >= Ix[last] && M[last] >= Iy[last] ? 0 : Ix[last] >= Iy[last] ? 1 : 2;
  const ops = [];
  let i = l1;
  let j = l2;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && state === 0) {
      const row = i * cols;
      const prev = (i - 1) * cols;
      const target = M[row + j] - colScore(c1[i - 1], c2[j - 1]);
      ops.push([0, i - 1, j - 1]);
      state = M[prev + j - 1] === target ? 0 : Ix[prev + j - 1] === target ? 1 : 2;
      i--;
      j--;
    } else if (i > 0 && (j === 0 || state === 1)) {
      const row = i * cols;
      const prev = (i - 1) * cols;
      const goI = Math.round(gapOpen * c1[i - 1].frac);
      const geI = Math.round(gapExtend * c1[i - 1].frac);
      const cur = Ix[row + j];
      ops.push([1, i - 1, -1]);
      state = cur === Ix[prev + j] + geI ? 1 : cur === M[prev + j] + goI + geI ? 0 : 2;
      i--;
    } else {
      const row = i * cols;
      const goJ = Math.round(gapOpen * c2[j - 1].frac);
      const geJ = Math.round(gapExtend * c2[j - 1].frac);
      const cur = Iy[row + j];
      ops.push([2, -1, j - 1]);
      state = cur === Iy[row + j - 1] + geJ ? 2 : cur === M[row + j - 1] + goJ + geJ ? 0 : 1;
      j--;
    }
  }
  ops.reverse();

  const res = [];
  for (const r of p1) {
    res.push(ops.map(([kind, cIdx]) => (kind === 2 ? "-" : r[cIdx] || "-")).join(""));
  }
  for (const r of p2) {
    res.push(ops.map(([kind, , cIdx]) => (kind === 1 ? "-" : r[cIdx] || "-")).join(""));
  }
  return res;
}

export function computeJsAlignmentSummary(tracks) {
  if (!tracks || tracks.length === 0) return null;
  const alnLen = tracks[0].sequence?.length || 0;
  if (alnLen === 0) return null;
  let identicalSites = 0;
  let mismatchSites = 0;
  let totalGaps = 0;
  let pairComps = 0;
  let pairMatches = 0;

  for (let col = 0; col < alnLen; col++) {
    let first = null;
    let allId = true;
    let hasBase = false;
    let hasDiff = false;
    for (let r = 0; r < tracks.length; r++) {
      const c = tracks[r].sequence[col] || "-";
      if (c === "-") {
        totalGaps++;
        allId = false;
      } else {
        hasBase = true;
        if (first === null) first = c;
        else if (c !== first) {
          allId = false;
          hasDiff = true;
        }
      }
    }
    if (allId && hasBase) identicalSites++;
    else if (hasDiff) mismatchSites++;

    for (let i = 0; i < tracks.length; i++) {
      const ci = tracks[i].sequence[col] || "-";
      if (ci === "-") continue;
      for (let j = i + 1; j < tracks.length; j++) {
        const cj = tracks[j].sequence[col] || "-";
        if (cj === "-") continue;
        pairComps++;
        if (ci === cj) pairMatches++;
      }
    }
  }

  const avgIdentity = pairComps > 0 ? Math.round((pairMatches / pairComps) * 10000) / 100 : 100;
  return {
    alignmentLength: alnLen,
    numSequences: tracks.length,
    overallIdentityScore: avgIdentity,
    pairwiseIdentityPct: avgIdentity,
    identicalSites,
    mismatchSites,
    totalGaps,
    gapPercentage: Math.round((totalGaps / (alnLen * tracks.length)) * 10000) / 100,
  };
}

export function runJsAlignmentFallback(input) {
  const seqs = input?.sequencesToAlign || [];
  if (seqs.length === 0) {
    return {
      alignedSequences: [],
      engineUsed: "biomsa_js",
      requestedEngine: input?.algorithm || input?.alignmentMode || "biomsa",
      usedFallback: true,
      fallbackReason: "Browser runtime executed local JS BioMSA progressive aligner.",
    };
  }

  const isProtein = detectProteinSequences(seqs);
  const mode = input?.algorithm || input?.alignmentMode || "biomsa";
  const isPairwise = Boolean(input?.isPairwiseAlignment) || mode.startsWith("pairwise_");

  if (isPairwise && seqs.length >= 2) {
    const template = seqs[0];
    const pairs = [];
    for (let i = 1; i < seqs.length; i++) {
      const res = alignPairwiseJs(template.sequence, seqs[i].sequence, {
        mode,
        isProtein,
        parameters: input?.parameters,
      });
      pairs.push([
        { name: template.name, sequence: res.alignedX, score: res.score },
        { name: seqs[i].name, sequence: res.alignedY, score: res.score },
      ]);
    }
    return {
      pairwiseAlignments: pairs,
      engineUsed: mode.startsWith("pairwise_") ? `${mode}_js` : "pairwise_global_js",
      requestedEngine: mode,
      usedFallback: mode !== "biomsa" && !mode.startsWith("pairwise_"),
      fallbackReason:
        mode.startsWith("pairwise_")
          ? null
          : "Tauri native backend unavailable in browser preview; executed JS pairwise engine.",
    };
  }

  if (seqs.length === 1) {
    const tracks = [{ name: seqs[0].name, sequence: cleanSeq(seqs[0].sequence), score: 0 }];
    return {
      alignedSequences: tracks,
      summary: computeJsAlignmentSummary(tracks),
      engineUsed: "biomsa_js",
      requestedEngine: mode,
      usedFallback: mode !== "biomsa",
      fallbackReason: mode === "biomsa" ? null : "Executed JS BioMSA progressive engine in browser preview.",
    };
  }

  const cleaned = seqs.map((s) => cleanSeq(s.sequence));
  const k = isProtein ? 2 : 4;
  const n = cleaned.length;
  const dist = Array.from({ length: n }, () => new Float64Array(n));
  const kmers = cleaned.map((seq) => {
    const set = new Set();
    for (let i = 0; i <= seq.length - k; i++) set.add(seq.slice(i, i + k));
    return set;
  });

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      let inter = 0;
      for (const mer of kmers[i]) if (kmers[j].has(mer)) inter++;
      const uni = Math.max(1, kmers[i].size + kmers[j].size - inter);
      const d = 1 - inter / uni;
      dist[i][j] = d;
      dist[j][i] = d;
    }
  }

  const clusters = cleaned.map((s, idx) => ({ indices: [idx], profile: [s], weight: 1 }));
  let remaining = n;
  while (remaining > 1) {
    let bi = 0;
    let bj = 1;
    let bd = Infinity;
    for (let i = 0; i < clusters.length; i++) {
      if (!clusters[i]) continue;
      for (let j = i + 1; j < clusters.length; j++) {
        if (!clusters[j]) continue;
        if (dist[i][j] < bd) {
          bd = dist[i][j];
          bi = i;
          bj = j;
        }
      }
    }
    const ci = clusters[bi];
    const cj = clusters[bj];
    clusters[bj] = null;
    const mergedProfile = alignProfilesJs(ci.profile, cj.profile, isProtein, input?.parameters);
    const totalW = ci.weight + cj.weight;
    clusters[bi] = {
      indices: [...ci.indices, ...cj.indices],
      profile: mergedProfile,
      weight: totalW,
    };
    remaining--;
    for (let mIdx = 0; mIdx < clusters.length; mIdx++) {
      if (mIdx === bi || !clusters[mIdx]) continue;
      const dn = (dist[bi][mIdx] * ci.weight + dist[bj][mIdx] * cj.weight) / totalW;
      dist[bi][mIdx] = dn;
      dist[mIdx][bi] = dn;
    }
  }

  const root = clusters.find(Boolean);
  const ordered = new Array(n);
  root.indices.forEach((origIdx, rowPos) => {
    ordered[origIdx] = root.profile[rowPos];
  });

  const tracks = seqs.map((s, idx) => ({
    name: s.name,
    sequence: ordered[idx],
    score: 0,
  }));

  return {
    alignedSequences: tracks,
    summary: computeJsAlignmentSummary(tracks),
    engineUsed: "biomsa_js",
    requestedEngine: mode,
    usedFallback: mode !== "biomsa",
    fallbackReason:
      mode === "biomsa"
        ? null
        : `${mode.toUpperCase()} desktop binary unavailable in browser preview; executed built-in JS BioMSA progressive aligner.`,
  };
}
