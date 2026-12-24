/**
 * enzymeUtils.js
 * Restriction enzyme utilities for zero-cutter discovery, recognition site
 * & cut-offset formatting (palindromic, asymmetric, blunt, and Type IIS).
 */
import {
  defaultEnzymesByName,
  aliasedEnzymesByName,
  getCutsitesFromSequence,
} from "@teselagen/sequence-utils";
import { iupacToRegexString, reverseComplement } from "./dnaUtils.js";

const COMPLEMENT_IUPAC = {
  A: "T",
  T: "A",
  U: "A",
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

function complementSiteString(seq) {
  return String(seq || "")
    .toUpperCase()
    .split("")
    .map((ch) => COMPLEMENT_IUPAC[ch] || ch)
    .join("");
}

export function loadSavedCustomEnzymesList() {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem("vek_custom_enzymes");
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function getAllRestrictionEnzymes({ includeAliases = false } = {}) {
  const byLowerName = new Map();

  if (includeAliases && aliasedEnzymesByName) {
    for (const enz of Object.values(aliasedEnzymesByName)) {
      if (enz?.name && enz?.site) {
        byLowerName.set(enz.name.toLowerCase(), { ...enz, isCustom: false });
      }
    }
  }

  if (defaultEnzymesByName) {
    for (const enz of Object.values(defaultEnzymesByName)) {
      if (enz?.name && enz?.site) {
        byLowerName.set(enz.name.toLowerCase(), { ...enz, isCustom: false });
      }
    }
  }

  for (const custom of loadSavedCustomEnzymesList()) {
    if (!custom?.name || !custom?.site) continue;
    const hasRange =
      (custom.rangeStart !== null && custom.rangeStart !== undefined && custom.rangeStart !== "") ||
      (custom.rangeEnd !== null && custom.rangeEnd !== undefined && custom.rangeEnd !== "");
    if (hasRange) continue;
    byLowerName.set(custom.name.toLowerCase(), {
      name: custom.name,
      site: custom.site.toLowerCase(),
      forwardRegex: iupacToRegexString(custom.site),
      reverseRegex: iupacToRegexString(reverseComplement(custom.site)),
      topSnipOffset: Number(custom.topSnipOffset) || 0,
      bottomSnipOffset: Number(custom.bottomSnipOffset) || 0,
      isType2S: Boolean(custom.isType2S),
      aliases: Array.isArray(custom.aliases) ? custom.aliases : [],
      color: custom.color || "#ec4899",
      isCustom: true,
    });
  }

  return Array.from(byLowerName.values()).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Formats an enzyme's recognition sequence, cut pattern notation (e.g. G^AATTC or GGTCTC (1/5)),
 * overhang classification, and crisp 2-strand cut preview lines.
 */
export function formatEnzymeCutSite(enzyme) {
  const site = String(enzyme?.site || "").toUpperCase();
  const len = site.length;
  const top = Number.isFinite(Number(enzyme?.topSnipOffset)) ? Number(enzyme.topSnipOffset) : 0;
  const bot = Number.isFinite(Number(enzyme?.bottomSnipOffset)) ? Number(enzyme.bottomSnipOffset) : 0;
  const compSite = complementSiteString(site);
  const diff = bot - top;

  let overhangKind = "blunt";
  let overhangBp = 0;
  let overhangSeq = "";
  let overhangLabel = "Blunt end";

  if (diff > 0) {
    overhangKind = "5'";
    overhangBp = diff;
    if (top >= 0 && bot <= len) {
      overhangSeq = site.slice(top, bot);
      overhangLabel = `5' overhang (${diff} bp: ${overhangSeq})`;
    } else {
      overhangSeq = "N".repeat(diff);
      overhangLabel = `5' overhang (${diff} bp)`;
    }
  } else if (diff < 0) {
    overhangKind = "3'";
    overhangBp = Math.abs(diff);
    if (bot >= 0 && top <= len) {
      overhangSeq = site.slice(bot, top);
      overhangLabel = `3' overhang (${overhangBp} bp: ${overhangSeq})`;
    } else {
      overhangSeq = "N".repeat(overhangBp);
      overhangLabel = `3' overhang (${overhangBp} bp)`;
    }
  }

  const cutsOutside = top < 0 || bot < 0 || top > len || bot > len;
  let cutNotation = site;
  let cutCoordinatesLabel = `Top: ${top} | Bottom: ${bot}`;
  let topLine = "";
  let bottomLine = "";

  if (!cutsOutside && len > 0) {
    const topWithCaret = `${site.slice(0, top)}^${site.slice(top)}`;
    cutNotation = top === bot ? topWithCaret : `${topWithCaret} (${top}/${bot})`;
    cutCoordinatesLabel = `Cut inside site · Top: +${top}, Bottom: +${bot}`;
    topLine = `5'- ${site.slice(0, top)}▼${site.slice(top)} -3'`;
    bottomLine = `3'- ${compSite.slice(0, bot)}▲${compSite.slice(bot)} -5'`;
  } else if (len > 0) {
    const topRel = top >= 0 ? top - len : top;
    const botRel = bot >= 0 ? bot - len : bot;
    cutNotation = `${site} (${topRel}/${botRel})`;
    cutCoordinatesLabel = `Cuts outside site · Top: ${topRel >= 0 ? "+" : ""}${topRel}, Bottom: ${botRel >= 0 ? "+" : ""}${botRel} bp`;

    const maxExt = Math.max(top, bot) - len;
    if (top >= 0 && bot >= 0 && maxExt >= 0 && maxExt <= 10) {
      const extNs = "N".repeat(maxExt);
      const topFull = `${site}${extNs}`;
      const botFull = `${compSite}${extNs}`;
      const topCutIdx = Math.min(topFull.length, top);
      const botCutIdx = Math.min(botFull.length, bot);
      const topDisp = `${topFull.slice(0, len)} ${topFull.slice(len, topCutIdx)}▼${topFull.slice(topCutIdx)}`.replace(/\s+/g, " ").trim();
      const botDisp = `${botFull.slice(0, len)} ${botFull.slice(len, botCutIdx)}▲${botFull.slice(botCutIdx)}`.replace(/\s+/g, " ").trim();
      topLine = `5'- ${topDisp} -3'`;
      bottomLine = `3'- ${botDisp} -5'`;
    } else {
      topLine = `5'- ${site} ... (N)${topRel}▼ -3'`;
      bottomLine = `3'- ${compSite} ... (N)${botRel}▲ -5'`;
    }
  }

  const isDegenerate = /[^ACGT]/.test(site);
  const aliases = Array.isArray(enzyme?.aliases)
    ? enzyme.aliases.filter((a) => a && a.toLowerCase() !== String(enzyme?.name || "").toLowerCase())
    : [];

  return {
    name: enzyme?.name || "",
    recognitionSeq: site,
    siteLength: len,
    isType2S: Boolean(enzyme?.isType2S || cutsOutside),
    isCustom: Boolean(enzyme?.isCustom),
    isDegenerate,
    aliases,
    cutNotation,
    overhangKind,
    overhangLabel,
    overhangBp,
    overhangSeq,
    topCutOffset: top,
    bottomCutOffset: bot,
    cutsOutside,
    cutCoordinatesLabel,
    topLine,
    bottomLine,
  };
}

/**
 * Finds all zero-cutter restriction enzymes (`0` cuts) on `sequence`.
 * Yields between chunks on >= 100 kb sequences so large genomes keep UI responsive.
 */
export async function findZeroCutterEnzymes(
  sequence,
  circular = true,
  { includeAliases = false, chunkSize = 40, onProgress = null, signal = null } = {}
) {
  const cleanSeq = String(sequence || "").replace(/[\s0-9]+/g, "").toUpperCase();
  const enzymes = getAllRestrictionEnzymes({ includeAliases });
  if (!cleanSeq) {
    return {
      zeroCutters: [],
      totalEnzymesScanned: enzymes.length,
      cuttingCount: 0,
      elapsedMs: 0,
    };
  }

  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const shouldYield = cleanSeq.length >= 100_000 || enzymes.length > 400;
  const zeroCutters = [];
  let cuttingCount = 0;

  for (let i = 0; i < enzymes.length; i += chunkSize) {
    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    const batch = enzymes.slice(i, i + chunkSize);
    const cutsitesByName = getCutsitesFromSequence(cleanSeq, circular, batch) || {};

    for (const enz of batch) {
      const cuts = cutsitesByName[enz.name] || cutsitesByName[enz.name.toLowerCase()] || [];
      if (cuts.length === 0) {
        zeroCutters.push(formatEnzymeCutSite(enz));
      } else {
        cuttingCount++;
      }
    }

    if (onProgress) {
      onProgress(Math.min(enzymes.length, i + batch.length), enzymes.length);
    }
    if (shouldYield && i + chunkSize < enzymes.length) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  const elapsedMs = Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0);
  return {
    zeroCutters,
    totalEnzymesScanned: enzymes.length,
    cuttingCount,
    elapsedMs,
  };
}

/**
 * Formats zero-cutter rows as clean TSV or plain name list for clipboard/export.
 */
export function formatZeroCuttersReport(items = [], mode = "tsv") {
  if (mode === "names") {
    return items.map((e) => e.name).join("\n");
  }
  const header = ["Enzyme", "Recognition_Seq_5_to_3", "Cut_Site_Pattern", "Overhang", "Top_Cut", "Bottom_Cut", "Cuts"].join("\t");
  const rows = items.map((e) =>
    [
      e.name,
      e.recognitionSeq,
      e.cutNotation,
      e.overhangLabel,
      e.topCutOffset,
      e.bottomCutOffset,
      0,
    ].join("\t")
  );
  return [header, ...rows].join("\n");
}
