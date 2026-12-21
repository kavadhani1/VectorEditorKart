/**
 * largeDnaUtils.js
 * Typed-array packed SiteGroup cutsite storage, spatial block indexing,
 * fast IUPAC enzyme matcher, and 6-frame ORF scanner for large (>=100 kb)
 * DNA sequences (plasmid clusters, BACs, bacterial/viral chromosomes).
 */

export const LARGE_DNA_THRESHOLD = 100_000;
export const SITE_STRIDE = 8; // [start, end, topSnip, bottomSnip, enzymeIdx, forwardFlag, recStart, recEnd]
export const SPATIAL_BLOCK_SIZE = 64;

const IUPAC_REGEX_MAP = {
  A: "A",
  C: "C",
  G: "G",
  T: "T",
  U: "T",
  R: "[AG]",
  Y: "[CT]",
  S: "[GC]",
  W: "[AT]",
  K: "[GT]",
  M: "[AC]",
  B: "[CGT]",
  D: "[AGT]",
  H: "[ACT]",
  V: "[ACG]",
  N: "[ACGTN]",
};

const COMP_BASE = {
  A: "T",
  T: "A",
  C: "G",
  G: "C",
  R: "Y",
  Y: "R",
  S: "S",
  W: "W",
  K: "M",
  M: "K",
  B: "V",
  V: "B",
  D: "H",
  H: "D",
  N: "N",
};

function revCompIupac(site) {
  let out = "";
  for (let i = site.length - 1; i >= 0; i--) {
    const c = site[i].toUpperCase();
    out += COMP_BASE[c] || c;
  }
  return out;
}

function siteToRegex(site) {
  let pat = "";
  for (let i = 0; i < site.length; i++) {
    const c = site[i].toUpperCase();
    pat += IUPAC_REGEX_MAP[c] || "N";
  }
  return new RegExp(pat, "g");
}

function mod(n, m) {
  return ((n % m) + m) % m;
}

/**
 * Scan DNA sequence against a map/array of restriction enzymes and pack hits
 * into flat Int32Array SiteGroup columns + 64-site spatial min/max blocks.
 * Pure typed buffers so Web Workers transfer zero-copy via ArrayBuffers.
 */
export function scanCutsitesPacked(sequence, circular, enzymesByNameOrList) {
  const seqRaw = String(sequence || "").toUpperCase().replace(/U/g, "T");
  const len = seqRaw.length;
  const list = Array.isArray(enzymesByNameOrList)
    ? enzymesByNameOrList
    : Object.values(enzymesByNameOrList || {});

  if (!len || !list.length) {
    return {
      buffer: new ArrayBuffer(0),
      blocksBuffer: new ArrayBuffer(0),
      siteCount: 0,
      enzymeNames: [],
      cutCountsByName: {},
    };
  }

  const hits = []; // flat [start, end, topSnip, bottomSnip, enzIdx, forward, recStart, recEnd]
  const enzymeNames = [];
  const cutCountsByName = Object.create(null);

  for (let eIdx = 0; eIdx < list.length; eIdx++) {
    const enz = list[eIdx];
    if (!enz || !enz.name || !enz.site || enz.site.length < 2) continue;

    const siteUpper = String(enz.site).toUpperCase().replace(/U/g, "T");
    const siteLen = siteUpper.length;
    if (siteLen > len) continue;

    const enzIdx = enzymeNames.length;
    enzymeNames.push(enz.name);
    cutCountsByName[enz.name] = 0;

    // For circular templates, extend search window by siteLen - 1 bases so origin-spanning cuts are captured once
    const searchStr = circular ? seqRaw + seqRaw.slice(0, siteLen - 1) : seqRaw;
    const fwdRx = siteToRegex(siteUpper);
    const rcSite = revCompIupac(siteUpper);
    const isPalindrome = rcSite === siteUpper;

    const topCut = Number(enz.topSnipOffset ?? Math.floor(siteLen / 2));
    const botCut = Number(enz.bottomSnipOffset ?? siteLen - Math.floor(siteLen / 2));

    const matchStrands = [{ rx: fwdRx, forward: 1 }];
    if (!isPalindrome) {
      matchStrands.push({ rx: siteToRegex(rcSite), forward: 0 });
    }

    for (const { rx, forward } of matchStrands) {
      rx.lastIndex = 0;
      let m;
      while ((m = rx.exec(searchStr)) !== null) {
        const matchPos = m.index;
        if (matchPos >= len) break;
        const rawTop = forward ? matchPos + topCut : matchPos + (siteLen - botCut);
        const rawBot = forward ? matchPos + botCut : matchPos + (siteLen - topCut);
        const topPos = circular ? mod(rawTop, len) : Math.max(0, Math.min(len, rawTop));
        const botPos = circular ? mod(rawBot, len) : Math.max(0, Math.min(len, rawBot));
        const snipMin = circular ? mod(Math.min(rawTop, rawBot), len) : Math.max(0, Math.min(topPos, botPos));
        const snipMax = circular
          ? mod(Math.max(rawTop, rawBot) - 1, len)
          : Math.max(snipMin, Math.min(len - 1, Math.max(topPos, botPos) - 1));

        hits.push([
          circular ? mod(matchPos, len) : matchPos,
          circular ? mod(matchPos + siteLen - 1, len) : Math.min(len - 1, matchPos + siteLen - 1),
          topPos,
          botPos,
          enzIdx,
          forward,
          snipMin,
          snipMax,
        ]);
        cutCountsByName[enz.name]++;

        // Advance past overlap cleanly while preventing infinite zero-length loop
        rx.lastIndex = matchPos + 1;
      }
    }
  }

  hits.sort((a, b) => a[0] - b[0] || a[4] - b[4]);

  const siteCount = hits.length;
  const packed = new Int32Array(siteCount * SITE_STRIDE);
  const BLOCK_STRIDE = 3; // [minStart, maxEnd, hasWrappingSite]
  const blockCount = Math.ceil(siteCount / SPATIAL_BLOCK_SIZE);
  const blocks = new Int32Array(blockCount * BLOCK_STRIDE);

  for (let b = 0; b < blockCount; b++) {
    blocks[b * BLOCK_STRIDE] = 0x7fffffff;
    blocks[b * BLOCK_STRIDE + 1] = -1;
    blocks[b * BLOCK_STRIDE + 2] = 0;
  }

  for (let i = 0; i < siteCount; i++) {
    const h = hits[i];
    const base = i * SITE_STRIDE;
    packed[base] = h[0];
    packed[base + 1] = h[1];
    packed[base + 2] = h[2];
    packed[base + 3] = h[3];
    packed[base + 4] = h[4];
    packed[base + 5] = h[5];
    packed[base + 6] = h[6];
    packed[base + 7] = h[7];

    const blk = Math.floor(i / SPATIAL_BLOCK_SIZE) * BLOCK_STRIDE;
    const sPos = h[0];
    const ePos = h[1];
    if (sPos < blocks[blk]) blocks[blk] = sPos;
    if (ePos > blocks[blk + 1]) blocks[blk + 1] = ePos;
    if (sPos > ePos) {
      // Mark block as containing an origin-wrapping site so queries near 0 never skip it
      blocks[blk + 2] = 1;
    }
  }

  return {
    buffer: packed.buffer,
    blocksBuffer: blocks.buffer,
    sequenceLength: len,
    siteCount,
    enzymeNames,
    cutCountsByName,
  };
}

function circularIntervalsOverlap(s1, e1, s2, e2) {
  const wraps1 = s1 > e1;
  const wraps2 = s2 > e2;
  if (!wraps1 && !wraps2) {
    return e1 >= s2 && s1 <= e2;
  }
  if (wraps1 && wraps2) {
    return true;
  }
  if (wraps1) {
    // [s1, +inf) U (-inf, e1] vs [s2, e2]
    return e2 >= s1 || s2 <= e1;
  }
  // [s1, e1] vs [s2, +inf) U (-inf, e2]
  return e1 >= s2 || s1 <= e2;
}

/**
 * Unpack visible restriction sites within [rangeStart, rangeEnd] using O(N/64)
 * spatial block culling so huge genomes remain 60 FPS when scrolling/zooming.
 */
export function unpackVisibleCutsites(
  packedPayload,
  rangeStart = 0,
  rangeEnd = Infinity,
  { maxResults = 400, allowedEnzymeSet = null } = {}
) {
  if (!packedPayload || !packedPayload.siteCount || !packedPayload.buffer) return [];
  const data =
    packedPayload.buffer instanceof Int32Array
      ? packedPayload.buffer
      : new Int32Array(packedPayload.buffer);
  const blocks =
    packedPayload.blocksBuffer instanceof Int32Array
      ? packedPayload.blocksBuffer
      : new Int32Array(packedPayload.blocksBuffer || 0);
  const names = packedPayload.enzymeNames || [];
  const count = packedPayload.siteCount;
  const wraps = rangeStart > rangeEnd;

  const out = [];
  const BLOCK_STRIDE = 3;
  const blockCount = Math.ceil(count / SPATIAL_BLOCK_SIZE);

  for (let b = 0; b < blockCount; b++) {
    const bMin = blocks.length >= (b + 1) * BLOCK_STRIDE ? blocks[b * BLOCK_STRIDE] : 0;
    const bMax = blocks.length >= (b + 1) * BLOCK_STRIDE ? blocks[b * BLOCK_STRIDE + 1] : 0x7fffffff;
    const bHasWrap = blocks.length >= (b + 1) * BLOCK_STRIDE ? blocks[b * BLOCK_STRIDE + 2] === 1 : true;
    if (!wraps && !bHasWrap && (bMax < rangeStart || bMin > rangeEnd)) {
      continue;
    }

    const iStart = b * SPATIAL_BLOCK_SIZE;
    const iEnd = Math.min(count, iStart + SPATIAL_BLOCK_SIZE);
    for (let i = iStart; i < iEnd; i++) {
      const base = i * SITE_STRIDE;
      const start = data[base];
      const end = data[base + 1];
      if (!circularIntervalsOverlap(start, end, rangeStart, rangeEnd)) continue;

      const enzName = names[data[base + 4]] || "Unknown";
      if (allowedEnzymeSet && !allowedEnzymeSet.has(enzName.toLowerCase())) {
        continue;
      }

      out.push({
        id: `packed_cs_${i}`,
        name: enzName,
        start,
        end,
        topSnipPosition: data[base + 2],
        bottomSnipPosition: data[base + 3],
        forward: data[base + 5] === 1,
        recognitionSiteStart: start,
        recognitionSiteEnd: end,
      });

      if (out.length >= maxResults) return out;
    }
  }
  return out;
}

/**
 * Fast 6-frame bacterial/plasmid ORF scanner returning OVE-compatible ORF records.
 */
export function fastScanOrfs(sequence, circular = false, minLengthBp = 300, maxOrfs = 2500) {
  const seq = String(sequence || "").toUpperCase().replace(/U/g, "T");
  const len = seq.length;
  if (len < minLengthBp) return [];

  const stopCodons = new Set(["TAA", "TAG", "TGA"]);
  const revComp = (() => {
    const arr = new Array(len);
    for (let i = 0; i < len; i++) {
      arr[len - 1 - i] = COMP_BASE[seq[i]] || "N";
    }
    return arr.join("");
  })();

  const orfs = [];
  const scanStrand = (str, forward) => {
    const doubled = circular ? str + str.slice(0, Math.min(len, 6000)) : str;
    for (let frame = 0; frame < 3; frame++) {
      let openStart = -1;
      let i = frame;
      const limit = circular ? len + frame : str.length - 2;
      while (i + 2 < doubled.length && i < limit + (openStart >= 0 ? 6000 : 0)) {
        const codon = doubled.slice(i, i + 3);
        if (openStart < 0) {
          if (i >= len && circular) break;
          if (codon === "ATG") {
            openStart = i;
          }
        } else if (stopCodons.has(codon)) {
          const span = i + 3 - openStart;
          if (span >= minLengthBp && span <= len) {
            const rawStart = openStart % len;
            const rawEnd = (i + 2) % len;
            const start = forward ? rawStart : (len - 1 - rawEnd + len) % len;
            const end = forward ? rawEnd : (len - 1 - rawStart + len) % len;
            orfs.push({
              id: `fast_orf_${forward ? "f" : "r"}_${frame}_${rawStart}`,
              start,
              end,
              forward,
              frame: (forward ? 1 : -1) * (frame + 1),
              isOrf: true,
              length: span,
            });
            if (orfs.length >= maxOrfs) return;
          }
          openStart = -1;
        }
        i += 3;
      }
    }
  };

  scanStrand(seq, true);
  if (orfs.length < maxOrfs) scanStrand(revComp, false);
  return orfs;
}
