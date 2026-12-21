/**
 * cloningEngine.js
 * Full 4-Step Cloning Wizard engine:
 *   Step 1 (Digest): 267 REBASE enzymes + aliases, MCS/polylinker detection, digest fragments
 *   Step 2 (Insert): Smart insert cleaner/parser (FASTA, GenBank, DNA/RNA), protein guard, internal RE check (incl. degenerate)
 *   Step 3 (Primers): Gibson assembly homology overlaps or T4 restriction site + 5' clamp primers + Tm/GC%
 *   Step 4 (Clone): Coordinate-preserved assembly, junction reading-frame & premature stop-codon check
 */
import {
  defaultEnzymesByName,
  aliasedEnzymesByName,
  getCutsitesFromSequence,
  getDigestFragmentsForRestrictionEnzymes,
  getReverseComplementSequenceString,
  getAminoAcidStringFromSequenceString,
} from "@teselagen/sequence-utils";

const ALL_DEFAULT_ENZYMES = Object.values(defaultEnzymesByName || {});
const MCS_WINDOW_BP = 260;

const T4_CLAMP_BASES = "GCGGCC";

export function resolveEnzymeByName(name) {
  if (!name) return null;
  const key = String(name).trim().toLowerCase();
  return (
    defaultEnzymesByName?.[key] ||
    aliasedEnzymesByName?.[key] ||
    ALL_DEFAULT_ENZYMES.find((e) => e.name.toLowerCase() === key) ||
    null
  );
}

export function listAllEnzymesSorted() {
  return [...ALL_DEFAULT_ENZYMES].sort((a, b) => a.name.localeCompare(b.name));
}

export function estimatePrimerTm(seq) {
  const s = String(seq || "").toUpperCase().replace(/[^ACGT]/g, "");
  if (!s.length) return 0;
  let gc = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "G" || s[i] === "C") gc++;
  }
  const at = s.length - gc;
  if (s.length < 14) {
    return 2 * at + 4 * gc;
  }
  // Salt-adjusted standard formula (50 mM Na+) rounded to 0.1 C
  const tm = 64.9 + (41 * (gc - 16.4)) / s.length;
  return Math.round(tm * 10) / 10;
}

export function computeGcPercent(seq) {
  const s = String(seq || "").toUpperCase().replace(/[^ACGT]/g, "");
  if (!s.length) return 0;
  let gc = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "G" || s[i] === "C") gc++;
  }
  return Math.round((gc / s.length) * 1000) / 10;
}

/**
 * Step 1: Analyze vector restriction cutsites, MCS/polylinker hotspots, and digest fragments.
 */
export function computeVectorDigest(vectorSeqData, enzymeNames = []) {
  const sequence = String(vectorSeqData?.sequence || "").toUpperCase();
  const circular = vectorSeqData?.circular !== false;
  const seqLen = sequence.length;
  if (!seqLen) {
    return {
      enzymes: [],
      cutCounts: {},
      uniqueCutters: [],
      dualCutters: [],
      mcsRegions: [],
      fragments: [],
    };
  }

  // Compute cutsites across all 267 REBASE default enzymes to power cutter filter & MCS cluster detection
  const cutsitesByName = getCutsitesFromSequence(sequence, circular, ALL_DEFAULT_ENZYMES);
  const cutCounts = {};
  const uniqueCutters = [];
  const dualCutters = [];
  const uniqueSitePositions = [];

  for (const enz of ALL_DEFAULT_ENZYMES) {
    const sites = cutsitesByName[enz.name] || [];
    cutCounts[enz.name] = sites.length;
    if (sites.length === 1) {
      uniqueCutters.push(enz.name);
      uniqueSitePositions.push({
        name: enz.name,
        pos: sites[0].topSnipPosition ?? sites[0].start ?? 0,
      });
    } else if (sites.length === 2) {
      dualCutters.push(enz.name);
    }
  }

  // Detect MCS / polylinker clusters (sliding window of 260 bp with >= 4 unique cutters)
  uniqueSitePositions.sort((a, b) => a.pos - b.pos);
  const mcsRegions = [];
  for (let i = 0; i < uniqueSitePositions.length; i++) {
    const cluster = [uniqueSitePositions[i]];
    for (let j = i + 1; j < uniqueSitePositions.length; j++) {
      if (uniqueSitePositions[j].pos - uniqueSitePositions[i].pos <= MCS_WINDOW_BP) {
        cluster.push(uniqueSitePositions[j]);
      } else {
        break;
      }
    }
    if (cluster.length >= 4) {
      const start = cluster[0].pos;
      const end = cluster[cluster.length - 1].pos;
      const prev = mcsRegions[mcsRegions.length - 1];
      if (!prev || start > prev.end) {
        mcsRegions.push({
          start,
          end,
          enzymes: cluster.map((c) => c.name),
          label: `MCS (${cluster.length} unique sites: ${start + 1}..${end + 1})`,
        });
      } else if (cluster.length > prev.enzymes.length) {
        mcsRegions[mcsRegions.length - 1] = {
          start: Math.min(prev.start, start),
          end: Math.max(prev.end, end),
          enzymes: Array.from(new Set([...prev.enzymes, ...cluster.map((c) => c.name)])),
          label: `MCS (${start + 1}..${end + 1})`,
        };
      }
    }
  }

  // Digest vector with currently selected enzymes
  const cleanSelectedNames = enzymeNames.filter(Boolean);
  const selectedObjs = cleanSelectedNames.map(resolveEnzymeByName).filter(Boolean);
  let fragments = [];
  if (selectedObjs.length > 0) {
    const rawFrags = getDigestFragmentsForRestrictionEnzymes(sequence, circular, selectedObjs) || [];
    fragments = rawFrags.map((frag, idx) => {
      const fragStart = frag.start ?? 0;
      const fragEnd = frag.end ?? 0;
      const size = frag.size ?? frag.length ?? 0;
      const cut1IsEnd = !frag.cut1 || frag.cut1.type === "START_OR_END_OF_SEQ";
      const cut2IsEnd = !frag.cut2 || frag.cut2.type === "START_OR_END_OF_SEQ";
      const cut1Name = cut1IsEnd ? "5' Terminus" : (frag.cut1.restrictionEnzyme?.name || "Cut 1");
      const cut2Name = cut2IsEnd ? "3' Terminus" : (frag.cut2.restrictionEnzyme?.name || "Cut 2");
      return {
        id: `frag_${idx}_${fragStart}_${fragEnd}`,
        index: idx,
        start: fragStart,
        end: fragEnd,
        size,
        cut1Name,
        cut2Name,
        cut1IsEnd,
        cut2IsEnd,
        overhang5: cut1IsEnd ? "" : (frag.cut1?.overhangBps || ""),
        overhang3: cut2IsEnd ? "" : (frag.cut2?.overhangBps || ""),
      };
    });
    fragments.sort((a, b) => b.size - a.size);
  }

  return {
    enzymes: selectedObjs,
    cutCounts,
    uniqueCutters: uniqueCutters.sort(),
    dualCutters: dualCutters.sort(),
    mcsRegions,
    fragments,
  };
}

/**
 * Step 2: Parse pasted DNA/FASTA/GenBank insert text, validate against protein
 * letters, and check for internal cuts by cloning restriction enzymes (incl. degenerate bases).
 */
export function parseAndValidateInsert(rawInput, selectedEnzymeNames = []) {
  const raw = String(rawInput || "").trim();
  if (!raw) {
    return {
      valid: false,
      error: "Paste a DNA sequence, FASTA record, or GenBank fragment to continue.",
      sequence: "",
      name: "Insert",
      internalCuts: [],
      warnings: [],
    };
  }

  let name = "Insert";
  let extracted = raw;

  // Handle GenBank pasted snippet
  if (/^\s*LOCUS\s+/i.test(raw) && /\bORIGIN\b/i.test(raw)) {
    const locusMatch = raw.match(/^\s*LOCUS\s+(\S+)/im);
    if (locusMatch) name = locusMatch[1];
    const originIdx = raw.search(/\bORIGIN\b/i);
    extracted = raw
      .slice(originIdx + 6)
      .split("//")[0]
      .replace(/[\d\s]/g, "");
  } else if (raw.startsWith(">")) {
    const lines = raw.split(/\r?\n/);
    const header = lines[0].slice(1).trim();
    if (header) name = header.split(/\s+/)[0];
    const seqLines = [];
    for (let i = 1; i < lines.length; i++) {
      if (lines[i].trimStart().startsWith(">")) break; // stop after first FASTA record
      seqLines.push(lines[i]);
    }
    extracted = seqLines.join("");
  } else {
    extracted = raw.replace(/[\d\s\-]/g, "");
  }

  const upper = extracted.toUpperCase();
  if (!upper.length) {
    return {
      valid: false,
      error: "No nucleotide bases were found in the insert input.",
      sequence: "",
      name,
      internalCuts: [],
      warnings: [],
    };
  }

  // Guard against accidental protein sequences (amino-acid exclusive letters E, F, I, L, P, Q, X, Z, *)
  const proteinChars = upper.match(/[EFILPQXZ*]/g);
  if (proteinChars && proteinChars.length > 0) {
    const uniqueProt = Array.from(new Set(proteinChars)).slice(0, 6).join(", ");
    return {
      valid: false,
      error: `Protein/invalid letters detected (${uniqueProt}). Please provide DNA/RNA bases (A, C, G, T/U, or IUPAC degenerate codes).`,
      sequence: "",
      name,
      internalCuts: [],
      warnings: [],
    };
  }

  // Reject any non-IUPAC characters
  const badChars = upper.match(/[^ACGTURYKMSWBDHVN]/g);
  if (badChars && badChars.length > 0) {
    const uniqueBad = Array.from(new Set(badChars)).slice(0, 6).join(", ");
    return {
      valid: false,
      error: `Unsupported sequence character(s): ${uniqueBad}.`,
      sequence: "",
      name,
      internalCuts: [],
      warnings: [],
    };
  }

  const warnings = [];
  let dna = upper;
  if (dna.includes("U")) {
    dna = dna.replace(/U/g, "T");
    warnings.push("Converted RNA 'U' bases to DNA 'T'.");
  }
  if (/[^ACGTN]/.test(dna)) {
    warnings.push("Insert contains ambiguous IUPAC bases; restriction checks handle degenerate matches.");
  }

  // Check for internal restriction enzyme cuts using 4-bit IUPAC intersection
  // so both degenerate enzyme sites (e.g. BsmBI) AND degenerate insert bases (e.g. GAATTY) are flagged cleanly.
  const IUPAC_BITS = {
    A: 1, C: 2, G: 4, T: 8, U: 8,
    R: 5, Y: 10, S: 6, W: 9, K: 12, M: 3,
    B: 14, D: 13, H: 11, V: 7, N: 15,
  };
  const COMP_CHAR = {
    A: "T", T: "A", U: "A", C: "G", G: "C",
    R: "Y", Y: "R", S: "S", W: "W", K: "M", M: "K",
    B: "V", V: "B", D: "H", H: "D", N: "N",
  };
  const revSiteStr = (s) =>
    s.split("").reverse().map((c) => COMP_CHAR[c] || c).join("");

  const enzymeObjs = selectedEnzymeNames.map(resolveEnzymeByName).filter(Boolean);
  const internalCuts = [];
  const seenCutKeys = new Set();

  for (const enz of enzymeObjs) {
    const rawSite = String(enz.site || "").toUpperCase().replace(/U/g, "T");
    if (!rawSite) continue;
    const rcSite = revSiteStr(rawSite);
    const patterns =
      rcSite === rawSite
        ? [{ pat: rawSite, isRev: false }]
        : [{ pat: rawSite, isRev: false }, { pat: rcSite, isRev: true }];
    const topOff = Number(enz.topSnipOffset ?? Math.floor(rawSite.length / 2));
    const botOff = Number(enz.bottomSnipOffset ?? rawSite.length - Math.floor(rawSite.length / 2));

    for (const { pat, isRev } of patterns) {
      const snipOff = isRev ? Math.max(0, rawSite.length - botOff) : topOff;
      for (let i = 0; i <= dna.length - pat.length; i++) {
        let matched = true;
        let hasDegenerateOverlap = false;
        for (let k = 0; k < pat.length; k++) {
          const baseCh = dna[i + k];
          const enzCh = pat[k];
          const mb = IUPAC_BITS[baseCh] || 15;
          const me = IUPAC_BITS[enzCh] || 15;
          if ((mb & me) === 0) {
            matched = false;
            break;
          }
          if ((mb & ~me) !== 0) {
            hasDegenerateOverlap = true;
          }
        }
        if (matched) {
          const pos1 = Math.min(dna.length, i + snipOff + 1);
          const uniqKey = `${enz.name}:${i}`;
          if (!seenCutKeys.has(uniqKey)) {
            seenCutKeys.add(uniqKey);
            internalCuts.push({
              enzymeName: enz.name,
              position1bp: pos1,
              site: enz.site,
              degenerate: hasDegenerateOverlap,
            });
          }
        }
      }
    }
  }

  return {
    valid: true,
    error: null,
    name,
    sequence: dna,
    length: dna.length,
    gcPercent: computeGcPercent(dna),
    internalCuts,
    warnings,
  };
}

/**
 * Step 3: Generate Gibson overlap or T4 restriction cloning primers for insert amplification.
 */
export function designCloningPrimers({
  vectorSequence,
  circular = true,
  selectedFragment,
  insertSequence,
  orientation = "fwd",
  assemblyMethod = "gibson", // "gibson" | "t4"
  enzyme1Name = "",
  enzyme2Name = "",
  annealingLength = 22,
  homologyLength = 20,
}) {
  const vec = String(vectorSequence || "").toUpperCase();
  const rawInsert = String(insertSequence || "").toUpperCase();
  const orientedInsert =
    orientation === "rev" ? getReverseComplementSequenceString(rawInsert) : rawInsert;

  if (!vec.length || !orientedInsert.length || !selectedFragment) {
    return null;
  }

  const annealLen = Math.min(orientedInsert.length, Math.max(15, Number(annealingLength) || 22));
  const homLen = Math.max(12, Math.min(40, Number(homologyLength) || 20));
  const fragStart = selectedFragment.start ?? 0;
  const fragEnd = selectedFragment.end ?? 0;

  // Compute left/right backbone ends around the chosen fragment
  const extractVectorSlice = (startIdx, count) => {
    let out = "";
    for (let i = 0; i < count; i++) {
      const idx = circular
        ? ((startIdx + i) % vec.length + vec.length) % vec.length
        : startIdx + i;
      if (idx >= 0 && idx < vec.length) out += vec[idx];
    }
    return out;
  };

  const fwdAnneal = orientedInsert.slice(0, annealLen);
  const revAnneal = getReverseComplementSequenceString(orientedInsert.slice(-annealLen));

  let fwdTail = "";
  let revTail = "";

  // Left junction attaches to backbone's 3' end (cut2); right junction wraps to backbone's 5' start (cut1).
  const leftEnzName = !selectedFragment.cut2IsEnd ? (selectedFragment.cut2Name || enzyme1Name) : "";
  const rightEnzName = !selectedFragment.cut1IsEnd ? (selectedFragment.cut1Name || enzyme2Name || enzyme1Name) : "";

  if (assemblyMethod === "t4") {
    const eLeft = resolveEnzymeByName(leftEnzName);
    const eRight = resolveEnzymeByName(rightEnzName);
    const siteLeft = (eLeft?.site || "").toUpperCase();
    const siteRight = (eRight?.site || "").toUpperCase();
    fwdTail = siteLeft ? `${T4_CLAMP_BASES}${siteLeft}` : "";
    revTail = siteRight ? `${T4_CLAMP_BASES}${getReverseComplementSequenceString(siteRight)}` : "";
  } else {
    // Gibson / HiFi overlap with flanking backbone ends
    const leftFlank = extractVectorSlice(fragEnd + 1 - homLen, homLen);
    const rightFlank = extractVectorSlice(fragStart, homLen);
    fwdTail = leftFlank;
    revTail = getReverseComplementSequenceString(rightFlank);
  }

  const fwdFull = `${fwdTail}${fwdAnneal}`;
  const revFull = `${revTail}${revAnneal}`;

  return {
    assemblyMethod,
    orientation,
    orientedInsert,
    leftEnzName,
    rightEnzName,
    forwardPrimer: {
      name: `Clone_Fwd (${assemblyMethod === "t4" ? leftEnzName || "T4" : "Gibson"})`,
      sequence: fwdFull,
      tail: fwdTail,
      anneal: fwdAnneal,
      length: fwdFull.length,
      annealTm: estimatePrimerTm(fwdAnneal),
      fullTm: estimatePrimerTm(fwdFull),
      gcPercent: computeGcPercent(fwdFull),
    },
    reversePrimer: {
      name: `Clone_Rev (${assemblyMethod === "t4" ? rightEnzName || "T4" : "Gibson"})`,
      sequence: revFull,
      tail: revTail,
      anneal: revAnneal,
      length: revFull.length,
      annealTm: estimatePrimerTm(revAnneal),
      fullTm: estimatePrimerTm(revFull),
      gcPercent: computeGcPercent(revFull),
    },
  };
}

/**
 * Step 4: Analyze translational continuity across fusion junctions (premature stops, frame alignment)
 * and assemble the recombinant construct as an unsaved OVE sequenceData object.
 */
export function assembleCloneConstruct({
  vectorSeqData,
  selectedFragment,
  insertName = "Insert",
  insertSequence,
  orientation = "fwd",
  assemblyMethod = "gibson",
  enzyme1Name = "",
  enzyme2Name = "",
  primerResult = null,
  readingFrameOffset = 0, // 0, 1, 2
  cloneName = "",
}) {
  const vecSeq = String(vectorSeqData?.sequence || "").toUpperCase();
  const vecLen = vecSeq.length;
  const circular = vectorSeqData?.circular !== false;
  if (!vecLen || !selectedFragment || !insertSequence) {
    throw new Error("Vector sequence, backbone fragment, and insert are required.");
  }

  const fragStart = selectedFragment.start ?? 0;
  const fragEnd = selectedFragment.end ?? 0;

  // Slice retained vector backbone bases [fragStart .. fragEnd] (handling origin wrap-around cleanly!)
  let backboneSeq = "";
  let backboneCoords = []; // maps newIndex -> oldVectorIndex for surviving features
  if (fragStart <= fragEnd) {
    backboneSeq = vecSeq.slice(fragStart, fragEnd + 1);
    for (let i = fragStart; i <= fragEnd; i++) backboneCoords.push(i);
  } else {
    backboneSeq = vecSeq.slice(fragStart) + vecSeq.slice(0, fragEnd + 1);
    for (let i = fragStart; i < vecLen; i++) backboneCoords.push(i);
    for (let i = 0; i <= fragEnd; i++) backboneCoords.push(i);
  }

  const rawOriented =
    orientation === "rev"
      ? getReverseComplementSequenceString(String(insertSequence).toUpperCase())
      : String(insertSequence).toUpperCase();

  const leftEnzName = !selectedFragment.cut2IsEnd ? (selectedFragment.cut2Name || enzyme1Name) : "";
  const rightEnzName = !selectedFragment.cut1IsEnd ? (selectedFragment.cut1Name || enzyme2Name || enzyme1Name) : "";
  const eLeft = resolveEnzymeByName(leftEnzName);
  const eRight = resolveEnzymeByName(rightEnzName);

  // Backbone slice starts at cut1.topSnipPosition and ends at cut2.topSnipPosition - 1,
  // so it already holds siteLeft[0..topSnipLeft] at its 3' end and siteRight[topSnipRight..] at its 5' start.
  let leftScar = "";
  let rightScar = "";
  if (assemblyMethod === "t4") {
    if (eLeft?.site) {
      const s = eLeft.site.toUpperCase();
      const top = Number(eLeft.topSnipOffset ?? Math.floor(s.length / 2));
      leftScar = s.slice(Math.max(0, Math.min(s.length, top)));
    }
    if (eRight?.site) {
      const s = eRight.site.toUpperCase();
      const top = Number(eRight.topSnipOffset ?? Math.floor(s.length / 2));
      rightScar = s.slice(0, Math.max(0, Math.min(s.length, top)));
    }
  }
  const assembledInsert = `${leftScar}${rawOriented}${rightScar}`;

  const backboneLen = backboneSeq.length;
  const finalSeq = `${backboneSeq}${assembledInsert}`;
  const insertStartIdx = backboneLen;
  const insertEndIdx = backboneLen + assembledInsert.length - 1;
  const coreStartIdx = insertStartIdx + leftScar.length;
  const coreEndIdx = coreStartIdx + rawOriented.length - 1;

  // Map surviving vector features only when the ENTIRE feature span lies continuously in the retained backbone
  const oldToNewMap = new Int32Array(vecLen).fill(-1);
  for (let newIdx = 0; newIdx < backboneCoords.length; newIdx++) {
    oldToNewMap[backboneCoords[newIdx]] = newIdx;
  }

  const rawVecFeatures = Array.isArray(vectorSeqData.features)
    ? vectorSeqData.features
    : Object.values(vectorSeqData.features || {});
  const preservedFeatures = [];

  for (let i = 0; i < rawVecFeatures.length; i++) {
    const f = rawVecFeatures[i];
    if (!f) continue;
    const os = ((f.start % vecLen) + vecLen) % vecLen;
    const oe = ((f.end % vecLen) + vecLen) % vecLen;
    const ns = oldToNewMap[os];
    const ne = oldToNewMap[oe];
    if (ns >= 0 && ne >= 0) {
      const origSpan = os <= oe ? oe - os + 1 : vecLen - os + oe + 1;
      const mappedSpan = ns <= ne ? ne - ns + 1 : backboneLen - ns + ne + 1;
      if (origSpan === mappedSpan) {
        preservedFeatures.push({
          ...f,
          id: f.id || `vec_feat_${i}`,
          start: ns,
          end: ne,
        });
      }
    }
  }

  preservedFeatures.push({
    id: `clone_insert_${Date.now()}`,
    name: insertName || "Insert",
    type: "CDS",
    start: coreStartIdx,
    end: coreEndIdx,
    forward: orientation !== "rev",
    color: "#10b981",
    notes: {
      note: [`Cloned via ${assemblyMethod.toUpperCase()} (${orientation.toUpperCase()})`],
    },
  });

  if (leftScar) {
    const siteLeftLen = eLeft?.site?.length || leftScar.length;
    preservedFeatures.push({
      id: `clone_site_5_${Date.now()}`,
      name: leftEnzName || "5' Site",
      type: "misc_feature",
      start: Math.max(0, coreStartIdx - siteLeftLen),
      end: Math.max(0, coreStartIdx - 1),
      forward: true,
      color: "#f59e0b",
    });
  }
  if (rightScar) {
    const siteRightLen = eRight?.site?.length || rightScar.length;
    const rightSiteStart = coreEndIdx + 1;
    const rightSiteEnd = (rightSiteStart + siteRightLen - 1) % finalSeq.length;
    preservedFeatures.push({
      id: `clone_site_3_${Date.now()}`,
      name: rightEnzName || "3' Site",
      type: "misc_feature",
      start: rightSiteStart,
      end: rightSiteEnd,
      forward: true,
      color: "#f59e0b",
    });
  }

  const primers = [];
  if (primerResult?.forwardPrimer) {
    primers.push({
      id: `clone_pf_${Date.now()}`,
      name: primerResult.forwardPrimer.name,
      start: coreStartIdx,
      end: Math.min(coreEndIdx, coreStartIdx + primerResult.forwardPrimer.anneal.length - 1),
      forward: true,
      type: "primer_bind",
      color: "#3b82f6",
      notes: { note: [`Sequence: ${primerResult.forwardPrimer.sequence} | Tm: ${primerResult.forwardPrimer.annealTm} C`] },
    });
  }
  if (primerResult?.reversePrimer) {
    primers.push({
      id: `clone_pr_${Date.now()}`,
      name: primerResult.reversePrimer.name,
      start: Math.max(coreStartIdx, coreEndIdx - primerResult.reversePrimer.anneal.length + 1),
      end: coreEndIdx,
      forward: false,
      type: "primer_bind",
      color: "#ef4444",
      notes: { note: [`Sequence: ${primerResult.reversePrimer.sequence} | Tm: ${primerResult.reversePrimer.annealTm} C`] },
    });
  }

  // Junction reading frame & internal stop-codon check
  const offset = Math.max(0, Math.min(2, Number(readingFrameOffset) || 0));
  const checkWindowLeft = backboneSeq.slice(-15) + assembledInsert;
  const frameDna = checkWindowLeft.slice(offset);
  const aaTranslation = getAminoAcidStringFromSequenceString(frameDna) || "";
  const stopIndices = [];
  for (let idx = 0; idx < aaTranslation.length - 1; idx++) {
    if (aaTranslation[idx] === "*") stopIndices.push(idx + 1);
  }
  const mod3Aligned = assembledInsert.length % 3 === 0;

  const finalName =
    (cloneName && cloneName.trim()) ||
    `${vectorSeqData.name || "Vector"}_${insertName || "Insert"}`;

  return {
    sequenceData: {
      name: finalName,
      sequence: finalSeq,
      circular,
      features: preservedFeatures,
      primers,
      parts: [],
      description: `Recombinant construct assembled from ${vectorSeqData.name || "Vector"} + ${insertName} via ${assemblyMethod.toUpperCase()}`,
    },
    frameCheck: {
      readingFrameOffset: offset,
      insertMod3Clean: mod3Aligned,
      insertLengthBp: assembledInsert.length,
      totalLengthBp: finalSeq.length,
      internalStopsCount: stopIndices.length,
      firstStopCodonIndex: stopIndices[0] ?? null,
      translationPreview: aaTranslation.slice(0, 60),
    },
  };
}
