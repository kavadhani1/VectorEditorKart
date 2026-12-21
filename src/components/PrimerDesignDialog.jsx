/**
 * PrimerDesignDialog.jsx
 *
 * Comprehensive Primer3 Designer for VectorEditorKart:
 *  - Primary foci: qPCR Primers (short amplicons) & Cloning Overhangs (restriction, Gibson, tags)
 *  - Thermodynamic Delta G values (Hairpin, Self-Dimer, Cross-Dimer, 3' End Stability)
 *  - Traffic light warning badges (🟢 Optimal / 🟡 Acceptable / 🔴 Caution) with hover breakdown tooltips
 *  - Dual Tm display (Annealing Tm vs Total Tm with 5' overhang)
 *  - One-click "Add to Sequence" into OVE's native primer track
 */
import React, { useState, useMemo, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { reverseComplement } from "../utils/dnaUtils.js";
import ExternalToolsDialog from "./ExternalToolsDialog.jsx";

function hasTauriIpc() {
  return (
    typeof window !== "undefined" &&
    typeof window.__TAURI_INTERNALS__?.invoke === "function"
  );
}

// Common restriction enzyme 5' overhang presets with optimal 4bp GC-rich leader clamps
const RESTRICTION_OVERHANG_PRESETS = [
  { label: "None", value: "", leader: "" },
  { label: "EcoRI (cgcg-gaattc)", value: "gaattc", leader: "cgcg" },
  { label: "BamHI (cgcg-ggatcc)", value: "ggatcc", leader: "cgcg" },
  { label: "HindIII (cgcg-aagctt)", value: "aagctt", leader: "cgcg" },
  { label: "XhoI (ccg-ctcgag)", value: "ctcgag", leader: "ccg" },
  { label: "NdeI (ggaattcc-catatg)", value: "catatg", leader: "ggaattcc" },
  { label: "NheI (ctag-gctagc)", value: "gctagc", leader: "ctag" },
  { label: "NotI (aagg-gcggccgc)", value: "gcggccgc", leader: "aagg" },
  { label: "XbaI (ctag-tctaga)", value: "tctaga", leader: "ctag" },
  { label: "KpnI (cggg-ggtacc)", value: "ggtacc", leader: "cggg" },
  { label: "SalI (acgc-gtcgac)", value: "gtcgac", leader: "acgc" },
  { label: "Kozak Sequence (gccacc)", value: "gccacc", leader: "" },
  { label: "Stop Codon (TAA -> tta)", value: "tta", leader: "" },
  { label: "6xHis Tag (catcaccatcaccatcac)", value: "catcaccatcaccatcac", leader: "" },
];

function parseExcludedRegions(rawText, seqLength, isCircular) {
  if (!rawText || !rawText.trim() || seqLength <= 0) return [];
  const regions = [];
  for (const part of rawText.split(/[,;\s]+/)) {
    const m = part.trim().match(/^(\d+)[-:](\d+)$/);
    if (!m) continue;
    const s0 = Math.max(0, Math.min(seqLength - 1, Number(m[1]) - 1));
    const e0 = Math.max(0, Math.min(seqLength - 1, Number(m[2]) - 1));
    if (e0 >= s0) {
      regions.push([s0, e0 - s0 + 1]);
    } else if (isCircular) {
      regions.push([s0, seqLength - s0 + (e0 + 1)]);
    }
  }
  return regions;
}

function getSavedPrimerDna(primer, templateSeq, isCircular) {
  if (primer?.sequence && primer.sequence.trim()) {
    return primer.sequence.trim();
  }
  if (!templateSeq || primer?.start === undefined || primer?.end === undefined) return "";
  const len = templateSeq.length;
  const s = Math.max(0, Math.min(len - 1, Number(primer.start)));
  const e = Math.max(0, Math.min(len - 1, Number(primer.end)));
  let slice = "";
  if (e >= s) {
    slice = templateSeq.slice(s, e + 1);
  } else if (isCircular) {
    slice = templateSeq.slice(s) + templateSeq.slice(0, e + 1);
  }
  const isFwd = primer.forward !== undefined ? Boolean(primer.forward) : Number(primer.strand ?? 1) >= 0;
  return isFwd ? slice : reverseComplement(slice);
}

function qualBadgeInfo(quality) {
  if (quality === "green") return { label: "🟢 Optimal", class: "green" };
  if (quality === "yellow") return { label: "🟡 Acceptable", class: "yellow" };
  return { label: "🔴 Caution", class: "red" };
}

export default function PrimerDesignDialog({
  isOpen,
  onClose,
  sequenceData,
  initialSelection,
  onAddPrimers,
  tabId = null,
  embedded = false,
  hidden = false,
  handoffPrimers = null,
}) {
  const [activeTab, setActiveTab] = useState("qpcr"); // "qpcr" | "cloning" | "sequencing" | "check" | "custom"
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [noticeMessage, setNoticeMessage] = useState("");
  const [results, setResults] = useState([]);
  const [oligoResults, setOligoResults] = useState([]);
  const [checkedWalkSet, setCheckedWalkSet] = useState(new Set());
  const [selectedPairIndex, setSelectedPairIndex] = useState(0);

  // Region bounds & scope mode ("included" = inside selection, "target" = flank selection)
  const seqLength = sequenceData?.sequence?.length || 0;
  const isCircular = sequenceData?.circular !== false;
  const [useSelectionOnly, setUseSelectionOnly] = useState(
    initialSelection && initialSelection.start > -1
  );
  const [scopeMode, setScopeMode] = useState("included"); // "included" | "target"
  const [excludedText, setExcludedText] = useState("");
  const [regionStart, setRegionStart] = useState(
    initialSelection && initialSelection.start > -1 ? initialSelection.start : 0
  );
  const [regionEnd, setRegionEnd] = useState(
    initialSelection && initialSelection.end > -1 ? initialSelection.end : Math.max(0, seqLength - 1)
  );
  const [regionStartInput, setRegionStartInput] = useState(
    String((initialSelection && initialSelection.start > -1 ? initialSelection.start : 0) + 1)
  );
  const [regionEndInput, setRegionEndInput] = useState(
    String((initialSelection && initialSelection.end > -1 ? initialSelection.end : Math.max(0, seqLength - 1)) + 1)
  );

  // qPCR & TaqMan Internal Probe Parameters
  const [qpcrMinProduct, setQpcrMinProduct] = useState(70);
  const [qpcrMaxProduct, setQpcrMaxProduct] = useState(150);
  const [pickInternalOligo, setPickInternalOligo] = useState(false);
  const [probeMinSize, setProbeMinSize] = useState(18);
  const [probeOptSize, setProbeOptSize] = useState(25);
  const [probeMaxSize, setProbeMaxSize] = useState(30);
  const [probeMinTm, setProbeMinTm] = useState(65);
  const [probeOptTm, setProbeOptTm] = useState(69);
  const [probeMaxTm, setProbeMaxTm] = useState(74);

  // Sequencing Walk Parameters
  const [seqStrand, setSeqStrand] = useState("forward"); // "forward" | "reverse" | "both"
  const [seqSpacing, setSeqSpacing] = useState(450);
  const [seqInterval, setSeqInterval] = useState(250);
  const [seqLead, setSeqLead] = useState(50);

  // Check Primers Inputs
  const [checkFwdSeq, setCheckFwdSeq] = useState("");
  const [checkRevSeq, setCheckRevSeq] = useState("");
  const [checkInternalSeq, setCheckInternalSeq] = useState("");

  // Cloning Overhang Parameters
  const [fwdOverhangType, setFwdOverhangType] = useState("");
  const [fwdCustomOverhang, setFwdCustomOverhang] = useState("");
  const [fwdIncludeLeader, setFwdIncludeLeader] = useState(true);

  const [revOverhangType, setRevOverhangType] = useState("");
  const [revCustomOverhang, setRevCustomOverhang] = useState("");
  const [revIncludeLeader, setRevIncludeLeader] = useState(true);

  const [cloningMinProduct, setCloningMinProduct] = useState(200);
  const [cloningMaxProduct, setCloningMaxProduct] = useState(Math.min(5000, Math.max(500, seqLength)));

  // Shared Parameters
  const [minTm, setMinTm] = useState(58);
  const [optTm, setOptTm] = useState(60);
  const [maxTm, setMaxTm] = useState(62);
  const [maxDiffTm, setMaxDiffTm] = useState(1.0);
  const [minSize, setMinSize] = useState(18);
  const [optSize, setOptSize] = useState(20);
  const [maxSize, setMaxSize] = useState(24);
  const [numReturn, setNumReturn] = useState(10);
  const [showPrimer3Prompt, setShowPrimer3Prompt] = useState(false);

  const savedPrimers = useMemo(() => {
    const raw = sequenceData?.primers;
    const arr = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? Object.values(raw) : [];
    const seq = sequenceData?.sequence || "";
    return arr
      .filter(Boolean)
      .map((p, idx) => ({
        id: p.id || `sp_${idx}`,
        name: p.name || `Primer ${idx + 1}`,
        forward: p.forward !== undefined ? Boolean(p.forward) : Number(p.strand ?? 1) >= 0,
        dna: getSavedPrimerDna(p, seq, isCircular),
      }))
      .filter((p) => p.dna.length > 0);
  }, [sequenceData, isCircular]);

  // Reset/sync region bounds and stale results when dialog opens or active sequence changes
  useEffect(() => {
    if (!isOpen) return;
    setErrorMessage("");
    setNoticeMessage("");
    setResults([]);
    setOligoResults([]);
    setCheckedWalkSet(new Set());
    setSelectedPairIndex(0);
    if (initialSelection && initialSelection.start > -1) {
      setUseSelectionOnly(true);
      setRegionStart(initialSelection.start);
      setRegionEnd(initialSelection.end);
      setRegionStartInput(String(initialSelection.start + 1));
      setRegionEndInput(String(initialSelection.end + 1));
    } else {
      const defEnd = Math.max(0, seqLength - 1);
      setUseSelectionOnly(false);
      setRegionStart(0);
      setRegionEnd(defEnd);
      setRegionStartInput("1");
      setRegionEndInput(String(defEnd + 1));
    }
    setCloningMaxProduct(Math.min(5000, Math.max(500, seqLength)));
  }, [isOpen, tabId, seqLength, initialSelection]);

  // Preload primers handed off from 4-Step Cloning Wizard
  useEffect(() => {
    if (!handoffPrimers || (!handoffPrimers.fwdSeq && !handoffPrimers.revSeq)) return;
    setActiveTab("check");
    if (handoffPrimers.fwdSeq) setCheckFwdSeq(handoffPrimers.fwdSeq);
    if (handoffPrimers.revSeq) setCheckRevSeq(handoffPrimers.revSeq);
    setResults([]);
    setOligoResults([]);
    setErrorMessage("");
    setNoticeMessage("Loaded cloning primers from the 4-Step Cloning Wizard. Click Run Primer3 QC to inspect ΔG & hairpins.");
  }, [handoffPrimers]);

  useEffect(() => {
    if (!isOpen || embedded) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape" && !loading) {
        onClose?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, embedded, loading, onClose]);

  // Adjust parameters when switching between modes
  const handleTabChange = (tab) => {
    setActiveTab(tab);
    setErrorMessage("");
    setNoticeMessage("");
    setResults([]);
    setOligoResults([]);
    setCheckedWalkSet(new Set());
    if (tab === "qpcr") {
      setMinTm(58);
      setOptTm(60);
      setMaxTm(62);
      setMaxDiffTm(1.0);
      setMinSize(18);
      setOptSize(20);
      setMaxSize(24);
    } else if (tab === "cloning" || tab === "custom") {
      setMinTm(55);
      setOptTm(60);
      setMaxTm(65);
      setMaxDiffTm(2.5);
      setMinSize(18);
      setOptSize(20);
      setMaxSize(28);
    } else if (tab === "sequencing") {
      setMinTm(54);
      setOptTm(60);
      setMaxTm(64);
      setMinSize(18);
      setOptSize(20);
      setMaxSize(25);
    }
  };

  // Compute final effective 5' overhang sequences
  const effectiveFwdOverhang = useMemo(() => {
    if (activeTab !== "cloning") return "";
    if (fwdCustomOverhang.trim()) {
      return fwdCustomOverhang.trim().toLowerCase().replace(/[^a-z]/g, "");
    }
    const preset = RESTRICTION_OVERHANG_PRESETS.find((p) => p.value === fwdOverhangType);
    if (!preset || !preset.value) return "";
    return (fwdIncludeLeader && preset.leader ? preset.leader : "") + preset.value;
  }, [activeTab, fwdOverhangType, fwdCustomOverhang, fwdIncludeLeader]);

  const effectiveRevOverhang = useMemo(() => {
    if (activeTab !== "cloning") return "";
    if (revCustomOverhang.trim()) {
      return revCustomOverhang.trim().toLowerCase().replace(/[^a-z]/g, "");
    }
    const preset = RESTRICTION_OVERHANG_PRESETS.find((p) => p.value === revOverhangType);
    if (!preset || !preset.value) return "";
    return (revIncludeLeader && preset.leader ? preset.leader : "") + preset.value;
  }, [activeTab, revOverhangType, revCustomOverhang, revIncludeLeader]);

  // Run Primer3 Design / Walk / Check
  const handleDesign = async (skipInstallCheck = false) => {
    const rawSeq = sequenceData?.sequence || "";
    const isCheckMode = activeTab === "check";
    const isSeqWalk = activeTab === "sequencing";

    if (!isCheckMode && (!rawSeq || rawSeq.length < 30)) {
      setErrorMessage("Sequence is too short to design primers (minimum 30 bp required).");
      return;
    }
    if (isCheckMode && !checkFwdSeq.trim() && !checkRevSeq.trim() && !checkInternalSeq.trim()) {
      setErrorMessage("Enter at least one primer or probe sequence (5'→3') to evaluate.");
      return;
    }

    if (!hasTauriIpc()) {
      setErrorMessage(
        "Primer3 requires the VectorEditorKart Desktop app (release/VectorEditorKart.exe) because native primer3_core.exe cannot run inside a web browser tab. For browser preview, switch to the 4-Step Cloning Wizard tab for Gibson/T4 primer design."
      );
      return;
    }

    // First-use check: prompt user to install Primer3 if missing (never prompts once installed)
    if (!skipInstallCheck) {
      try {
        const statuses = await invoke("tools_get_status");
        const p3 = Array.isArray(statuses) ? statuses.find((s) => s.id === "primer3") : null;
        if (p3 && !p3.installed) {
          setShowPrimer3Prompt(true);
          return;
        }
      } catch {
        // Proceed and let backend report if unavailable
      }
    }

    setLoading(true);
    setErrorMessage("");
    setNoticeMessage("");
    setResults([]);
    setOligoResults([]);
    setCheckedWalkSet(new Set());
    setSelectedPairIndex(0);

    let includedRegion = null;
    let targetRegion = null;
    if (!isCheckMode && useSelectionOnly && seqLength > 0) {
      const parsedStart = parseInt(regionStartInput, 10);
      const parsedEnd = parseInt(regionEndInput, 10);
      if (!Number.isFinite(parsedStart) || !Number.isFinite(parsedEnd)) {
        setErrorMessage("Enter valid 1-based start and end coordinates for the target region.");
        setLoading(false);
        return;
      }
      const s = Math.max(0, Math.min(seqLength - 1, parsedStart - 1));
      const e = Math.max(0, Math.min(seqLength - 1, parsedEnd - 1));
      setRegionStart(s);
      setRegionEnd(e);
      setRegionStartInput(String(s + 1));
      setRegionEndInput(String(e + 1));
      let len = null;
      if (e >= s) {
        len = e - s + 1;
      } else if (isCircular) {
        len = seqLength - s + (e + 1);
      } else {
        setErrorMessage("Invalid target region: on linear sequences, 'From bp' must be <= 'to'.");
        setLoading(false);
        return;
      }
      if (!isSeqWalk && scopeMode === "target") {
        targetRegion = [s, len];
      } else {
        includedRegion = [s, len];
      }
    }

    const excludedRegions = !isCheckMode ? parseExcludedRegions(excludedText, seqLength, isCircular) : [];

    const payload = {
      sequence: rawSeq,
      circular: isCircular,
      task: isCheckMode
        ? "check_primers"
        : isSeqWalk
        ? "pick_sequencing_primers"
        : activeTab === "qpcr"
        ? "qpcr"
        : "generic",
      included_region: includedRegion,
      target_region: targetRegion,
      excluded_regions: excludedRegions.length > 0 ? excludedRegions : null,
      product_size_min: activeTab === "qpcr" ? Number(qpcrMinProduct) : Number(cloningMinProduct),
      product_size_max: activeTab === "qpcr" ? Number(qpcrMaxProduct) : Number(cloningMaxProduct),
      primer_size_min: Number(minSize),
      primer_size_opt: Number(optSize),
      primer_size_max: Number(maxSize),
      primer_tm_min: Number(minTm),
      primer_tm_opt: Number(optTm),
      primer_tm_max: Number(maxTm),
      max_diff_tm: Number(maxDiffTm),
      primer_gc_min: activeTab === "qpcr" ? 40.0 : 30.0,
      primer_gc_opt: 50.0,
      primer_gc_max: activeTab === "qpcr" ? 60.0 : 70.0,
      num_return: Number(numReturn),
      pick_internal_oligo: activeTab === "qpcr" && pickInternalOligo,
      internal_size_min: Number(probeMinSize),
      internal_size_opt: Number(probeOptSize),
      internal_size_max: Number(probeMaxSize),
      internal_tm_min: Number(probeMinTm),
      internal_tm_opt: Number(probeOptTm),
      internal_tm_max: Number(probeMaxTm),
      check_fwd_seq: isCheckMode ? checkFwdSeq.trim() || null : null,
      check_rev_seq: isCheckMode ? checkRevSeq.trim() || null : null,
      check_internal_seq: isCheckMode ? checkInternalSeq.trim() || null : null,
      sequencing_spacing: isSeqWalk ? Number(seqSpacing) : null,
      sequencing_interval: isSeqWalk ? Number(seqInterval) : null,
      sequencing_lead: isSeqWalk ? Number(seqLead) : null,
      sequencing_strand: isSeqWalk ? seqStrand : null,
    };

    try {
      const resp = await invoke("design_primers", { input: payload });
      if (resp && resp.success) {
        if (resp.notice) {
          setNoticeMessage(resp.notice);
        }
        const gotPairs = Array.isArray(resp.pairs) ? resp.pairs : [];
        const gotOligos = Array.isArray(resp.oligos) ? resp.oligos : [];

        if (gotPairs.length === 0 && gotOligos.length === 0) {
          const reason =
            resp.explain_pair ||
            resp.explain_internal ||
            resp.explain_left ||
            resp.explain_right ||
            "No candidate primers met the strict constraints.";
          setErrorMessage(`No candidates found. Try relaxing constraints. Details: ${reason}`);
        } else {
          setResults(gotPairs);
          setOligoResults(gotOligos);
          setCheckedWalkSet(new Set(gotOligos.map((_, i) => i)));
        }
      } else {
        setErrorMessage(resp?.error || "Primer3 execution failed.");
      }
    } catch (err) {
      const msg = typeof err === "string" ? err : err?.message || "Failed to execute Primer3.";
      if (msg.includes("TOOL_NOT_INSTALLED")) {
        setShowPrimer3Prompt(true);
      } else {
        setErrorMessage(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  // Add the chosen primer pair (+ optional TaqMan internal probe) into the sequence
  const handleAddChosen = () => {
    const pair = results[selectedPairIndex];
    if (!pair) return;

    const fwdFullSeq = effectiveFwdOverhang ? effectiveFwdOverhang + pair.left.sequence.toLowerCase() : pair.left.sequence;
    const revFullSeq = effectiveRevOverhang ? effectiveRevOverhang + pair.right.sequence.toLowerCase() : pair.right.sequence;
    const ts = Date.now();

    const toAdd = [
      {
        id: "primer_fwd_" + ts,
        name: `${pair.left.name}_Fwd (Tm: ${pair.left.tm.toFixed(1)}°C)`,
        start: pair.left.start,
        end: pair.left.end,
        forward: true,
        type: "primer",
        color: "#2563eb",
        notes: `Primer3 Fwd Primer | Tm: ${pair.left.tm.toFixed(1)}°C | GC: ${pair.left.gc_percent.toFixed(0)}% | ΔG: ${pair.left.annealing_dg || 0} kcal/mol | Seq: ${fwdFullSeq.toUpperCase()}`,
        sequence: fwdFullSeq,
      },
      {
        id: "primer_rev_" + (ts + 1),
        name: `${pair.right.name}_Rev (Tm: ${pair.right.tm.toFixed(1)}°C)`,
        start: pair.right.start,
        end: pair.right.end,
        forward: false,
        type: "primer",
        color: "#dc2626",
        notes: `Primer3 Rev Primer | Tm: ${pair.right.tm.toFixed(1)}°C | GC: ${pair.right.gc_percent.toFixed(0)}% | ΔG: ${pair.right.annealing_dg || 0} kcal/mol | Seq: ${revFullSeq.toUpperCase()}`,
        sequence: revFullSeq,
      },
    ];

    if (pair.internal_oligo) {
      const prb = pair.internal_oligo;
      toAdd.push({
        id: "primer_probe_" + (ts + 2),
        name: `${prb.name} (Tm: ${prb.tm.toFixed(1)}°C)`,
        start: prb.start,
        end: prb.end,
        forward: true,
        type: "primer",
        color: "#059669",
        notes: `TaqMan Internal Probe | Tm: ${prb.tm.toFixed(1)}°C | GC: ${prb.gc_percent.toFixed(0)}% | ΔG: ${prb.annealing_dg || 0} kcal/mol | Seq: ${prb.sequence.toUpperCase()}`,
        sequence: prb.sequence,
      });
    }

    if (onAddPrimers) {
      onAddPrimers(toAdd);
    }
    onClose();
  };

  // Add checked sequencing-walk or single checked oligos into the sequence
  const handleAddCheckedOligos = () => {
    const selected = oligoResults.filter((o, idx) => checkedWalkSet.has(idx) && o.binds_template !== false);
    if (selected.length === 0) return;
    const ts = Date.now();
    const mapped = selected.map((o, i) => ({
      id: `primer_walk_${ts}_${i}`,
      name: `${o.name} (Tm: ${o.tm.toFixed(1)}°C)`,
      start: o.start,
      end: o.end,
      forward: o.forward,
      type: "primer",
      color: o.forward ? "#2563eb" : "#dc2626",
      notes: `${activeTab === "sequencing" ? "Sequencing Walk Primer" : "Checked Primer"} | Tm: ${o.tm.toFixed(1)}°C | GC: ${o.gc_percent.toFixed(0)}% | Seq: ${o.sequence.toUpperCase()}`,
      sequence: o.sequence,
    }));
    if (onAddPrimers) {
      onAddPrimers(mapped);
    }
    onClose();
  };

  if (!isOpen) return null;

  const selectedPair = results[selectedPairIndex] || null;
  const bindingCheckedOligos = oligoResults.filter(
    (o, idx) => checkedWalkSet.has(idx) && o.binds_template !== false
  );

  const innerContent = (
    <>
      {!embedded && (
        <div className="primer-dialog-header">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ fontSize: 24 }}>🧬</span>
            <div>
              <h2 style={{ margin: 0, fontSize: 18, color: "var(--vek-text-main)", fontWeight: 700 }}>
                Primer3 Primer Designer
              </h2>
              <span style={{ fontSize: 12, color: "var(--vek-text-muted)" }}>
                Target-Specific Design, Cloning Overhangs &amp; Thermodynamic ΔG Analysis
              </span>
            </div>
          </div>
          <button
            className="primer-close-btn"
            onClick={() => !loading && onClose()}
            disabled={loading}
            title="Close dialog"
            aria-label="Close dialog"
          >
            ✕
          </button>
        </div>
      )}

      {/* Tab Selection */}
      <div className="primer-nav-tabs">
          <button
            className={`primer-nav-tab ${activeTab === "qpcr" ? "active" : ""}`}
            onClick={() => handleTabChange("qpcr")}
          >
            🔬 qPCR (SYBR / TaqMan)
          </button>
          <button
            className={`primer-nav-tab ${activeTab === "cloning" ? "active" : ""}`}
            onClick={() => handleTabChange("cloning")}
          >
            ✂️ Cloning Overhangs
          </button>
          <button
            className={`primer-nav-tab ${activeTab === "sequencing" ? "active" : ""}`}
            onClick={() => handleTabChange("sequencing")}
          >
            🧬 Sequencing Walk
          </button>
          <button
            className={`primer-nav-tab ${activeTab === "check" ? "active" : ""}`}
            onClick={() => handleTabChange("check")}
          >
            🧪 Check Primers
          </button>
          <button
            className={`primer-nav-tab ${activeTab === "custom" ? "active" : ""}`}
            onClick={() => handleTabChange("custom")}
          >
            ⚙️ Custom PCR
          </button>
        </div>

        {/* Configuration Panel */}
        <div className="primer-config-panel">
          {/* Target Region Scope & Excluded Regions (shown on design/walk tabs) */}
          {activeTab !== "check" && (
            <div className="primer-form-row">
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <input
                  type="checkbox"
                  id="chkUseSelection"
                  checked={useSelectionOnly}
                  onChange={(e) => setUseSelectionOnly(e.target.checked)}
                />
                <label htmlFor="chkUseSelection" style={{ fontSize: 13, fontWeight: 600, color: "#1e293b" }}>
                  Target region:
                </label>
              </div>
              {useSelectionOnly && (
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, flexWrap: "wrap" }}>
                  {activeTab !== "sequencing" && (
                    <select
                      className="primer-select"
                      value={scopeMode}
                      onChange={(e) => setScopeMode(e.target.value)}
                      style={{ width: "auto", padding: "4px 8px" }}
                      title="Inside: primers lie inside bounds. Flank: primers bind outside bounds to amplify across target."
                    >
                      <option value="included">Design inside region</option>
                      <option value="target">Flank target region</option>
                    </select>
                  )}
                  <span>From bp</span>
                  <input
                    type="number"
                    min={1}
                    max={Math.max(1, seqLength)}
                    className="primer-input-num"
                    value={regionStartInput}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setRegionStartInput(raw);
                      const val = parseInt(raw, 10);
                      if (Number.isFinite(val)) {
                        const maxIdx = Math.max(0, seqLength - 1);
                        setRegionStart(Math.max(0, Math.min(maxIdx, val - 1)));
                      }
                    }}
                    onBlur={() => {
                      const maxIdx = Math.max(0, seqLength - 1);
                      const val = parseInt(regionStartInput, 10);
                      const clamped = Number.isFinite(val) ? Math.max(0, Math.min(maxIdx, val - 1)) : 0;
                      setRegionStart(clamped);
                      setRegionStartInput(String(clamped + 1));
                    }}
                    style={{ width: 75 }}
                  />
                  <span>to</span>
                  <input
                    type="number"
                    min={1}
                    max={Math.max(1, seqLength)}
                    className="primer-input-num"
                    value={regionEndInput}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setRegionEndInput(raw);
                      const val = parseInt(raw, 10);
                      if (Number.isFinite(val)) {
                        const maxIdx = Math.max(0, seqLength - 1);
                        setRegionEnd(Math.max(0, Math.min(maxIdx, val - 1)));
                      }
                    }}
                    onBlur={() => {
                      const maxIdx = Math.max(0, seqLength - 1);
                      const val = parseInt(regionEndInput, 10);
                      const clamped = Number.isFinite(val) ? Math.max(0, Math.min(maxIdx, val - 1)) : maxIdx;
                      setRegionEnd(clamped);
                      setRegionEndInput(String(clamped + 1));
                    }}
                    style={{ width: 75 }}
                  />
                  <span style={{ color: "#64748b", fontSize: 12 }}>
                    ({(() => {
                      if (seqLength === 0) return "0";
                      const s = Math.max(0, Math.min(seqLength - 1, Number(regionStart) || 0));
                      const e = Math.max(0, Math.min(seqLength - 1, Number(regionEnd) || 0));
                      if (e >= s) return `${e - s + 1}`;
                      if (isCircular) return `${seqLength - s + e + 1} (wraps origin)`;
                      return "0 — invalid linear range";
                    })()} bp window)
                  </span>
                </div>
              )}
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginLeft: "auto" }}>
                <span style={{ fontSize: 12, color: "#475569", whiteSpace: "nowrap" }}>Exclude bp:</span>
                <input
                  type="text"
                  className="primer-input-text"
                  placeholder="e.g. 200-350, 900-1000"
                  value={excludedText}
                  onChange={(e) => setExcludedText(e.target.value)}
                  style={{ width: 175 }}
                  title="Optional comma-separated 1-based regions to avoid (SEQUENCE_EXCLUDED_REGION)"
                />
              </div>
            </div>
          )}

          {/* Mode-Specific Controls */}
          {activeTab === "qpcr" && (
            <div className="primer-preset-banner qpcr">
              <div style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
                <div>
                  <span style={{ fontWeight: 600, fontSize: 13, color: "#0369a1" }}>Amplicon Size Range:</span>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 4 }}>
                    <input
                      type="number"
                      className="primer-input-num"
                      value={qpcrMinProduct}
                      onChange={(e) => setQpcrMinProduct(e.target.value)}
                      style={{ width: 70 }}
                    />
                    <span>–</span>
                    <input
                      type="number"
                      className="primer-input-num"
                      value={qpcrMaxProduct}
                      onChange={(e) => setQpcrMaxProduct(e.target.value)}
                      style={{ width: 70 }}
                    />
                    <span style={{ fontSize: 12, color: "#0284c7" }}>bp (Recommended 70–150 bp)</span>
                  </div>
                </div>
                <div style={{ borderLeft: "1px solid #bae6fd", paddingLeft: 16 }}>
                  <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600, color: "#0369a1", cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={pickInternalOligo}
                      onChange={(e) => setPickInternalOligo(e.target.checked)}
                    />
                    Include TaqMan Internal Probe (3-oligo hydrolysis assay)
                  </label>
                  <div style={{ fontSize: 11.5, color: "#0284c7", marginTop: 2 }}>
                    Target Tm match ≤ 1.0°C {pickInternalOligo ? "• Probe Tm automatically tuned +8–10°C above primers" : "• Strict dimer & hairpin scoring"}
                  </div>
                </div>
              </div>
              {pickInternalOligo && (
                <div style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap", marginTop: 10, paddingTop: 10, borderTop: "1px solid #bae6fd", fontSize: 12.5 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span style={{ color: "#0369a1", fontWeight: 600 }}>Probe Size:</span>
                    <input type="number" className="primer-input-num" value={probeMinSize} onChange={(e) => setProbeMinSize(e.target.value)} style={{ width: 48 }} />
                    <span>–</span>
                    <input type="number" className="primer-input-num" value={probeOptSize} onChange={(e) => setProbeOptSize(e.target.value)} style={{ width: 48 }} />
                    <span>–</span>
                    <input type="number" className="primer-input-num" value={probeMaxSize} onChange={(e) => setProbeMaxSize(e.target.value)} style={{ width: 48 }} />
                    <span style={{ color: "#64748b" }}>bp</span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span style={{ color: "#0369a1", fontWeight: 600 }}>Probe Tm:</span>
                    <input type="number" className="primer-input-num" value={probeMinTm} onChange={(e) => setProbeMinTm(e.target.value)} style={{ width: 52 }} />
                    <span>–</span>
                    <input type="number" className="primer-input-num" value={probeOptTm} onChange={(e) => setProbeOptTm(e.target.value)} style={{ width: 52 }} />
                    <span>–</span>
                    <input type="number" className="primer-input-num" value={probeMaxTm} onChange={(e) => setProbeMaxTm(e.target.value)} style={{ width: 52 }} />
                    <span style={{ color: "#64748b" }}>°C</span>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === "cloning" && (
            <div className="primer-preset-banner cloning">
              <div style={{ fontWeight: 600, fontSize: 13, color: "#15803d", marginBottom: 6 }}>
                5′ Extension / Overhang Builder (Cloning, Restriction Sites, Homology Arms)
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                {/* Forward Overhang */}
                <div className="primer-overhang-box">
                  <span style={{ fontSize: 12, fontWeight: 700, color: "#166534" }}>Forward Primer 5′ Overhang</span>
                  <select
                    className="primer-select"
                    value={fwdOverhangType}
                    onChange={(e) => {
                      setFwdOverhangType(e.target.value);
                      setFwdCustomOverhang("");
                    }}
                    style={{ marginTop: 4 }}
                  >
                    {RESTRICTION_OVERHANG_PRESETS.map((p) => (
                      <option key={p.label} value={p.value}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 4 }}>
                    <input
                      type="text"
                      className="primer-input-text"
                      placeholder="Custom 5' overhang (e.g. atcg-gaattc)"
                      value={fwdCustomOverhang}
                      onChange={(e) => setFwdCustomOverhang(e.target.value)}
                    />
                  </div>
                  {effectiveFwdOverhang && (
                    <div style={{ fontSize: 11, color: "#166534", marginTop: 4, fontFamily: "monospace" }}>
                      5′-<span style={{ fontWeight: 700 }}>{effectiveFwdOverhang}</span>-[annealing]-3′
                    </div>
                  )}
                </div>

                {/* Reverse Overhang */}
                <div className="primer-overhang-box">
                  <span style={{ fontSize: 12, fontWeight: 700, color: "#166534" }}>Reverse Primer 5′ Overhang</span>
                  <select
                    className="primer-select"
                    value={revOverhangType}
                    onChange={(e) => {
                      setRevOverhangType(e.target.value);
                      setRevCustomOverhang("");
                    }}
                    style={{ marginTop: 4 }}
                  >
                    {RESTRICTION_OVERHANG_PRESETS.map((p) => (
                      <option key={p.label} value={p.value}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 4 }}>
                    <input
                      type="text"
                      className="primer-input-text"
                      placeholder="Custom 5' overhang / homology"
                      value={revCustomOverhang}
                      onChange={(e) => setRevCustomOverhang(e.target.value)}
                    />
                  </div>
                  {effectiveRevOverhang && (
                    <div style={{ fontSize: 11, color: "#166534", marginTop: 4, fontFamily: "monospace" }}>
                      5′-<span style={{ fontWeight: 700 }}>{effectiveRevOverhang}</span>-[annealing]-3′
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === "sequencing" && (
            <div className="primer-preset-banner sequencing">
              <div style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap", fontSize: 13 }}>
                <div>
                  <span style={{ fontWeight: 600, color: "#3730a3", display: "block", marginBottom: 4 }}>Read Strand</span>
                  <select
                    className="primer-select"
                    value={seqStrand}
                    onChange={(e) => setSeqStrand(e.target.value)}
                    style={{ width: 130 }}
                  >
                    <option value="forward">Forward (+)</option>
                    <option value="reverse">Reverse (-)</option>
                    <option value="both">Both Strands</option>
                  </select>
                </div>
                <div>
                  <span style={{ fontWeight: 600, color: "#3730a3", display: "block", marginBottom: 4 }}>Spacing (bp)</span>
                  <input
                    type="number"
                    className="primer-input-num"
                    value={seqSpacing}
                    onChange={(e) => setSeqSpacing(e.target.value)}
                    style={{ width: 75 }}
                    title="Distance between consecutive sequencing primers (PRIMER_SEQUENCING_SPACING)"
                  />
                </div>
                <div>
                  <span style={{ fontWeight: 600, color: "#3730a3", display: "block", marginBottom: 4 }}>Interval (bp)</span>
                  <input
                    type="number"
                    className="primer-input-num"
                    value={seqInterval}
                    onChange={(e) => setSeqInterval(e.target.value)}
                    style={{ width: 75 }}
                    title="Search window width around each spacing anchor (PRIMER_SEQUENCING_INTERVAL)"
                  />
                </div>
                <div>
                  <span style={{ fontWeight: 600, color: "#3730a3", display: "block", marginBottom: 4 }}>Lead (bp)</span>
                  <input
                    type="number"
                    className="primer-input-num"
                    value={seqLead}
                    onChange={(e) => setSeqLead(e.target.value)}
                    style={{ width: 65 }}
                    title="Minimum distance before the target interval starts (PRIMER_SEQUENCING_LEAD)"
                  />
                </div>
              </div>
            </div>
          )}

          {activeTab === "check" && (
            <div className="primer-preset-banner check">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, flexWrap: "wrap", gap: 8 }}>
                <span style={{ fontWeight: 700, fontSize: 13, color: "#1e293b" }}>
                  Thermodynamic Primer QC (`check_primers`) — Hairpins, Self-Dimers, Cross-Dimers & Template Binding (≤ 36 bp)
                </span>
                {savedPrimers.length > 0 && (
                  <select
                    className="primer-select"
                    value=""
                    onChange={(e) => {
                      const picked = savedPrimers.find((p) => p.id === e.target.value);
                      if (!picked) return;
                      if (picked.forward) setCheckFwdSeq(picked.dna);
                      else setCheckRevSeq(picked.dna);
                    }}
                    style={{ width: 220 }}
                  >
                    <option value="">Load saved primer from map...</option>
                    {savedPrimers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.forward ? "➡️" : "⬅️"} {p.name} ({p.dna.length} bp)
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
                <div>
                  <label style={{ fontSize: 12, fontWeight: 600, color: "#1e40af", display: "block", marginBottom: 4 }}>
                    Forward Primer (5′→3′)
                  </label>
                  <input
                    type="text"
                    className="primer-input-text"
                    placeholder="e.g. ATGAGTAAAGGAGAAGAACTTTTC"
                    value={checkFwdSeq}
                    onChange={(e) => setCheckFwdSeq(e.target.value)}
                    style={{ fontFamily: "monospace" }}
                  />
                </div>
                <div>
                  <label style={{ fontSize: 12, fontWeight: 600, color: "#991b1b", display: "block", marginBottom: 4 }}>
                    Reverse Primer (5′→3′, optional)
                  </label>
                  <input
                    type="text"
                    className="primer-input-text"
                    placeholder="e.g. TTCCTGTACATAACCTTCGGGC"
                    value={checkRevSeq}
                    onChange={(e) => setCheckRevSeq(e.target.value)}
                    style={{ fontFamily: "monospace" }}
                  />
                </div>
                <div>
                  <label style={{ fontSize: 12, fontWeight: 600, color: "#065f46", display: "block", marginBottom: 4 }}>
                    Internal Probe (5′→3′, optional)
                  </label>
                  <input
                    type="text"
                    className="primer-input-text"
                    placeholder="Optional TaqMan oligo"
                    value={checkInternalSeq}
                    onChange={(e) => setCheckInternalSeq(e.target.value)}
                    style={{ fontFamily: "monospace" }}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Quick Parameters Bar */}
          <div style={{ display: "flex", alignItems: "center", gap: 16, marginTop: 10, flexWrap: "wrap", fontSize: 13 }}>
            {activeTab !== "check" && (
              <>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ color: "#475569" }}>Primer Size:</span>
                  <input type="number" className="primer-input-num" value={minSize} onChange={(e) => setMinSize(e.target.value)} style={{ width: 50 }} />
                  <span>–</span>
                  <input type="number" className="primer-input-num" value={optSize} onChange={(e) => setOptSize(e.target.value)} style={{ width: 50 }} />
                  <span>–</span>
                  <input type="number" className="primer-input-num" value={maxSize} onChange={(e) => setMaxSize(e.target.value)} style={{ width: 50 }} />
                  <span style={{ color: "#94a3b8", fontSize: 12 }}>bp</span>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ color: "#475569" }}>Tm Range:</span>
                  <input type="number" className="primer-input-num" value={minTm} onChange={(e) => setMinTm(e.target.value)} style={{ width: 55 }} />
                  <span>–</span>
                  <input type="number" className="primer-input-num" value={optTm} onChange={(e) => setOptTm(e.target.value)} style={{ width: 55 }} />
                  <span>–</span>
                  <input type="number" className="primer-input-num" value={maxTm} onChange={(e) => setMaxTm(e.target.value)} style={{ width: 55 }} />
                  <span style={{ color: "#94a3b8", fontSize: 12 }}>°C</span>
                </div>

                {activeTab !== "sequencing" && (
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span style={{ color: "#475569" }}>Max ΔTm:</span>
                    <input type="number" step="0.5" className="primer-input-num" value={maxDiffTm} onChange={(e) => setMaxDiffTm(e.target.value)} style={{ width: 55 }} />
                    <span style={{ color: "#94a3b8", fontSize: 12 }}>°C</span>
                  </div>
                )}

                {(activeTab === "cloning" || activeTab === "custom") && (
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span style={{ color: "#475569" }}>Product:</span>
                    <input
                      type="number"
                      className="primer-input-num"
                      value={cloningMinProduct}
                      onChange={(e) => setCloningMinProduct(e.target.value)}
                      style={{ width: 62 }}
                      title="Minimum PCR amplicon size (bp)"
                    />
                    <span>–</span>
                    <input
                      type="number"
                      className="primer-input-num"
                      value={cloningMaxProduct}
                      onChange={(e) => setCloningMaxProduct(e.target.value)}
                      style={{ width: 68 }}
                      title="Maximum PCR amplicon size (bp)"
                    />
                    <span style={{ color: "#94a3b8", fontSize: 12 }}>bp</span>
                  </div>
                )}
              </>
            )}

            <button
              className="primer-btn-run"
              onClick={() => handleDesign(false)}
              disabled={loading}
            >
              {loading
                ? "Running Primer3..."
                : activeTab === "check"
                ? "🧪 Run Primer QC Check"
                : activeTab === "sequencing"
                ? "🧬 Generate Walking Primers"
                : "🔍 Run Primer3"}
            </button>
          </div>
        </div>

        {noticeMessage && (
          <div className="primer-notice-box">
            <span>ℹ️ {noticeMessage}</span>
          </div>
        )}

        {/* Error message */}
        {errorMessage && (
          <div className="primer-error-box">
            <span>⚠️ {errorMessage}</span>
          </div>
        )}

        {/* Single-Oligo Results Section (Sequencing Walk or Single Check Mode) */}
        {oligoResults.length > 0 && (
          <div className="primer-results-section">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8, gap: 10, flexWrap: "wrap" }}>
              <span style={{ fontSize: 14, fontWeight: 700, color: "#1e293b" }}>
                {activeTab === "sequencing"
                  ? `Sequencing Walking Primers (${oligoResults.length} generated)`
                  : `Primer Thermodynamic QC (${oligoResults.length} oligo${oligoResults.length > 1 ? "s" : ""})`}
              </span>
              <div style={{ display: "flex", gap: 8 }}>
                {oligoResults.some((o) => o.binds_template !== false) && (
                  <>
                    <button
                      type="button"
                      className="converter-btn-secondary"
                      disabled={bindingCheckedOligos.length === 0}
                      onClick={() => {
                        if (bindingCheckedOligos.length === 0) return;
                        const hl = bindingCheckedOligos.map((o, i) => ({
                          id: `p3_walk_hl_${Date.now()}_${i}`,
                          name: `${o.name} (${o.tm.toFixed(1)}°C)`,
                          start: o.start,
                          end: o.end,
                          strand: o.forward ? 1 : -1,
                          color: o.forward ? "#60a5fa" : "#f87171",
                        }));
                        window.dispatchEvent(new CustomEvent("vek-set-highlights", { detail: { tabId, highlights: hl } }));
                      }}
                    >
                      👁️ Preview Selected on Map
                    </button>
                    <button
                      type="button"
                      className="primer-btn-add"
                      disabled={bindingCheckedOligos.length === 0}
                      onClick={handleAddCheckedOligos}
                    >
                      ✓ Add Selected ({bindingCheckedOligos.length}) to Sequence
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="primer-table-container">
              <table className="primer-table">
                <thead>
                  <tr>
                    <th style={{ width: 34, textAlign: "center" }}>
                      <input
                        type="checkbox"
                        checked={checkedWalkSet.size === oligoResults.length && oligoResults.length > 0}
                        onChange={(e) => {
                          if (e.target.checked) setCheckedWalkSet(new Set(oligoResults.map((_, i) => i)));
                          else setCheckedWalkSet(new Set());
                        }}
                      />
                    </th>
                    <th>Name</th>
                    <th style={{ width: 95 }}>Quality</th>
                    <th>Strand</th>
                    <th>Coords</th>
                    <th>Sequence (5′→3′)</th>
                    <th style={{ width: 65 }}>Tm</th>
                    <th style={{ width: 55 }}>GC%</th>
                    <th style={{ width: 75 }}>Hairpin ΔG</th>
                    <th style={{ width: 75 }}>3′ Dimer ΔG</th>
                  </tr>
                </thead>
                <tbody>
                  {oligoResults.map((o, idx) => {
                    const badge = qualBadgeInfo(o.quality);
                    const checked = checkedWalkSet.has(idx);
                    return (
                      <tr
                        key={idx}
                        className={checked ? "selected" : ""}
                        onClick={() => {
                          setCheckedWalkSet((prev) => {
                            const next = new Set(prev);
                            if (next.has(idx)) next.delete(idx);
                            else next.add(idx);
                            return next;
                          });
                        }}
                      >
                        <td style={{ textAlign: "center" }}>
                          <input type="checkbox" checked={checked} onChange={() => {}} />
                        </td>
                        <td style={{ fontWeight: 600 }}>{o.name}</td>
                        <td>
                          <div className={`primer-quality-pill ${badge.class}`} title={o.quality_reasons.join(" • ") || "Optimal"}>
                            {badge.label}
                          </div>
                        </td>
                        <td style={{ textAlign: "center" }}>{o.forward ? "➡️ Fwd" : "⬅️ Rev"}</td>
                        <td style={{ textAlign: "center", fontFamily: "monospace", fontSize: 12 }}>
                          {o.binds_template !== false ? `${o.start + 1}..${o.end + 1}` : "Unmapped"}
                        </td>
                        <td style={{ fontFamily: "monospace", fontSize: 12 }}>{o.sequence}</td>
                        <td style={{ textAlign: "center" }}>{o.tm.toFixed(1)}°</td>
                        <td style={{ textAlign: "center" }}>{o.gc_percent.toFixed(0)}%</td>
                        <td style={{ textAlign: "center" }}>{o.hairpin_dg ? o.hairpin_dg.toFixed(1) : "0.0"}</td>
                        <td style={{ textAlign: "center" }}>{o.self_end_dg ? o.self_end_dg.toFixed(1) : "0.0"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Results Section */}
        {results.length > 0 && (
          <div className="primer-results-section">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
              <span style={{ fontSize: 14, fontWeight: 700, color: "#1e293b" }}>
                {activeTab === "check"
                  ? `Checked Primer Pair Thermodynamic QC (${results.length})`
                  : `Candidate Primer Pairs (${results.length} found)`}
              </span>
              <span style={{ fontSize: 12, color: "#64748b" }}>
                Hover over traffic lights for detailed thermodynamic ΔG breakdown
              </span>
            </div>

            {/* Candidates Table */}
            <div className="primer-table-container">
              <table className="primer-table">
                <thead>
                  <tr>
                    <th style={{ width: 45 }}>#</th>
                    <th style={{ width: 95 }}>Quality</th>
                    <th>Forward Primer (5′→3′)</th>
                    <th style={{ width: 65 }}>Tm</th>
                    <th style={{ width: 65 }}>GC%</th>
                    <th style={{ width: 75 }}>ΔG (Dimer)</th>
                    <th>Reverse Primer (5′→3′)</th>
                    <th style={{ width: 65 }}>Tm</th>
                    <th style={{ width: 65 }}>GC%</th>
                    <th style={{ width: 75 }}>ΔG (Dimer)</th>
                    <th style={{ width: 75 }}>Product</th>
                    <th style={{ width: 75 }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {results.map((pair, idx) => {
                    const isSelected = selectedPairIndex === idx;
                    const qualBadge =
                      pair.quality === "green"
                        ? { label: "🟢 Optimal", class: "green" }
                        : pair.quality === "yellow"
                        ? { label: "🟡 Acceptable", class: "yellow" }
                        : { label: "🔴 Caution", class: "red" };

                    return (
                      <tr
                        key={idx}
                        className={isSelected ? "selected" : ""}
                        onClick={() => setSelectedPairIndex(idx)}
                      >
                        <td style={{ fontWeight: 700, textAlign: "center" }}>{pair.pair_index}</td>
                        <td>
                          <div className={`primer-quality-pill ${qualBadge.class}`} title={pair.quality_reasons.join(" • ") || "All criteria optimal"}>
                            {qualBadge.label}
                          </div>
                        </td>
                        <td style={{ fontFamily: "monospace", fontSize: 12 }}>
                          {effectiveFwdOverhang && <span style={{ color: "#16a34a", fontWeight: 700 }}>{effectiveFwdOverhang}</span>}
                          {pair.left.sequence}
                        </td>
                        <td style={{ textAlign: "center" }}>{pair.left.tm.toFixed(1)}°</td>
                        <td style={{ textAlign: "center" }}>{pair.left.gc_percent.toFixed(0)}%</td>
                        <td style={{ textAlign: "center", color: pair.left.self_any_dg <= -6.0 ? "#dc2626" : pair.left.self_any_dg <= -4.5 ? "#d97706" : "#16a34a", fontWeight: 600 }}>
                          {pair.left.self_any_dg ? `${pair.left.self_any_dg.toFixed(1)}` : "0.0"}
                        </td>
                        <td style={{ fontFamily: "monospace", fontSize: 12 }}>
                          {effectiveRevOverhang && <span style={{ color: "#16a34a", fontWeight: 700 }}>{effectiveRevOverhang}</span>}
                          {pair.right.sequence}
                        </td>
                        <td style={{ textAlign: "center" }}>{pair.right.tm.toFixed(1)}°</td>
                        <td style={{ textAlign: "center" }}>{pair.right.gc_percent.toFixed(0)}%</td>
                        <td style={{ textAlign: "center", color: pair.right.self_any_dg <= -6.0 ? "#dc2626" : pair.right.self_any_dg <= -4.5 ? "#d97706" : "#16a34a", fontWeight: 600 }}>
                          {pair.right.self_any_dg ? `${pair.right.self_any_dg.toFixed(1)}` : "0.0"}
                        </td>
                        <td style={{ textAlign: "center", fontWeight: 600, color: "#2563eb" }}>
                          <div>{pair.product_size > 0 ? `${pair.product_size} bp` : "N/A"}</div>
                          {pair.internal_oligo && (
                            <div style={{ fontSize: 10.5, color: "#059669", fontWeight: 600 }}>
                              Probe {pair.internal_oligo.tm.toFixed(1)}°
                            </div>
                          )}
                        </td>
                        <td style={{ textAlign: "center" }}>
                          <button
                            className="primer-btn-select"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedPairIndex(idx);
                            }}
                          >
                            {isSelected ? "Selected" : "Select"}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Selected Pair Inspection Card with Full Thermodynamic Breakdown */}
            {selectedPair && (
              <div className="primer-selected-card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <span style={{ fontWeight: 700, fontSize: 14, color: "#0f172a" }}>
                      Pair #{selectedPair.pair_index} Detailed Thermodynamics & Overhangs
                    </span>
                    <span className={`primer-quality-pill ${selectedPair.quality}`}>
                      {selectedPair.quality === "green" ? "🟢 Optimal" : selectedPair.quality === "yellow" ? "🟡 Acceptable" : "🔴 Caution"}
                    </span>
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    {selectedPair.left.binds_template !== false && (
                      <>
                        <button
                          type="button"
                          className="converter-btn-secondary"
                          onClick={() => {
                            const ts = Date.now();
                            const hl = [
                              {
                                id: `p3_amp_${ts}`,
                                name: `Amplicon (${selectedPair.product_size} bp)`,
                                start: selectedPair.left.start,
                                end: selectedPair.right.end,
                                color: "#a7f3d0",
                              },
                              {
                                id: `p3_fwd_${ts}`,
                                name: `Fwd (${selectedPair.left.tm.toFixed(1)}°C)`,
                                start: selectedPair.left.start,
                                end: selectedPair.left.end,
                                color: "#60a5fa",
                              },
                              {
                                id: `p3_rev_${ts}`,
                                name: `Rev (${selectedPair.right.tm.toFixed(1)}°C)`,
                                start: selectedPair.right.start,
                                end: selectedPair.right.end,
                                color: "#f87171",
                              },
                              ...(selectedPair.internal_oligo
                                ? [
                                    {
                                      id: `p3_probe_${ts}`,
                                      name: `Probe (${selectedPair.internal_oligo.tm.toFixed(1)}°C)`,
                                      start: selectedPair.internal_oligo.start,
                                      end: selectedPair.internal_oligo.end,
                                      color: "#10b981",
                                    },
                                  ]
                                : []),
                            ];
                            window.dispatchEvent(
                              new CustomEvent("vek-set-highlights", {
                                detail: { tabId, highlights: hl },
                              })
                            );
                          }}
                          title="Preview primer binding & amplicon as temporary non-destructive highlights on the map"
                        >
                          👁️ Preview on Map
                        </button>
                        <button className="primer-btn-add" onClick={handleAddChosen}>
                          ✓ Add Pair #{selectedPair.pair_index} to Sequence
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                  {/* Forward Detailed Box */}
                  <div className="primer-oligo-detail-box">
                    <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, color: "#1e40af", marginBottom: 4 }}>
                      <span>
                        ➡️ Forward Primer ({selectedPair.left.binds_template !== false ? `Coordinates: ${selectedPair.left.start + 1}..${selectedPair.left.end + 1}` : "Template-free QC"})
                      </span>
                      <span>Annealing Tm: {selectedPair.left.tm.toFixed(1)}°C</span>
                    </div>
                    <div className="primer-seq-display">
                      {effectiveFwdOverhang && (
                        <span style={{ color: "#16a34a", fontWeight: 700 }} title="5' Overhang">
                          {effectiveFwdOverhang}
                        </span>
                      )}
                      <span style={{ fontWeight: 600 }}>{selectedPair.left.sequence.toUpperCase()}</span>
                    </div>
                    <div className="primer-stats-grid">
                      <div>Length: <b>{selectedPair.left.length + effectiveFwdOverhang.length} bp</b> {effectiveFwdOverhang && `(${selectedPair.left.length} core)`}</div>
                      <div>GC%: <b>{selectedPair.left.gc_percent.toFixed(0)}%</b></div>
                      <div>Hairpin ΔG: <b style={{ color: selectedPair.left.hairpin_dg <= -3.0 ? "#dc2626" : "#16a34a" }}>{selectedPair.left.hairpin_dg || "0.0"} kcal/mol</b></div>
                      <div>Self-Dimer ΔG: <b style={{ color: selectedPair.left.self_any_dg <= -6.0 ? "#dc2626" : "#16a34a" }}>{selectedPair.left.self_any_dg || "0.0"} kcal/mol</b></div>
                      <div>3′ End Dimer ΔG: <b style={{ color: selectedPair.left.self_end_dg <= -2.5 ? "#dc2626" : "#16a34a" }}>{selectedPair.left.self_end_dg || "0.0"} kcal/mol</b></div>
                      <div>Duplex ΔG: <b>{selectedPair.left.annealing_dg || "0.0"} kcal/mol</b></div>
                    </div>
                  </div>

                  {/* Reverse Detailed Box */}
                  <div className="primer-oligo-detail-box">
                    <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, color: "#991b1b", marginBottom: 4 }}>
                      <span>
                        ⬅️ Reverse Primer ({selectedPair.right.binds_template !== false ? `Coordinates: ${selectedPair.right.start + 1}..${selectedPair.right.end + 1}` : "Template-free QC"})
                      </span>
                      <span>Annealing Tm: {selectedPair.right.tm.toFixed(1)}°C</span>
                    </div>
                    <div className="primer-seq-display">
                      {effectiveRevOverhang && (
                        <span style={{ color: "#16a34a", fontWeight: 700 }} title="5' Overhang">
                          {effectiveRevOverhang}
                        </span>
                      )}
                      <span style={{ fontWeight: 600 }}>{selectedPair.right.sequence.toUpperCase()}</span>
                    </div>
                    <div className="primer-stats-grid">
                      <div>Length: <b>{selectedPair.right.length + effectiveRevOverhang.length} bp</b> {effectiveRevOverhang && `(${selectedPair.right.length} core)`}</div>
                      <div>GC%: <b>{selectedPair.right.gc_percent.toFixed(0)}%</b></div>
                      <div>Hairpin ΔG: <b style={{ color: selectedPair.right.hairpin_dg <= -3.0 ? "#dc2626" : "#16a34a" }}>{selectedPair.right.hairpin_dg || "0.0"} kcal/mol</b></div>
                      <div>Self-Dimer ΔG: <b style={{ color: selectedPair.right.self_any_dg <= -6.0 ? "#dc2626" : "#16a34a" }}>{selectedPair.right.self_any_dg || "0.0"} kcal/mol</b></div>
                      <div>3′ End Dimer ΔG: <b style={{ color: selectedPair.right.self_end_dg <= -2.5 ? "#dc2626" : "#16a34a" }}>{selectedPair.right.self_end_dg || "0.0"} kcal/mol</b></div>
                      <div>Duplex ΔG: <b>{selectedPair.right.annealing_dg || "0.0"} kcal/mol</b></div>
                    </div>
                  </div>
                </div>

                {/* Optional TaqMan Internal Probe Card */}
                {selectedPair.internal_oligo && (
                  <div className="primer-oligo-detail-box" style={{ marginTop: 12, background: "#ecfdf5", borderColor: "#a7f3d0" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, color: "#065f46", marginBottom: 4 }}>
                      <span>
                        🧪 TaqMan Internal Probe ({selectedPair.internal_oligo.binds_template !== false ? `Coordinates: ${selectedPair.internal_oligo.start + 1}..${selectedPair.internal_oligo.end + 1}` : "Template-free QC"})
                      </span>
                      <span>Probe Tm: {selectedPair.internal_oligo.tm.toFixed(1)}°C</span>
                    </div>
                    <div className="primer-seq-display">
                      <span style={{ fontWeight: 600 }}>{selectedPair.internal_oligo.sequence.toUpperCase()}</span>
                    </div>
                    <div className="primer-stats-grid">
                      <div>Length: <b>{selectedPair.internal_oligo.length} bp</b></div>
                      <div>GC%: <b>{selectedPair.internal_oligo.gc_percent.toFixed(0)}%</b></div>
                      <div>Hairpin ΔG: <b style={{ color: selectedPair.internal_oligo.hairpin_dg <= -3.0 ? "#dc2626" : "#16a34a" }}>{selectedPair.internal_oligo.hairpin_dg || "0.0"} kcal/mol</b></div>
                      <div>Self-Dimer ΔG: <b style={{ color: selectedPair.internal_oligo.self_any_dg <= -6.0 ? "#dc2626" : "#16a34a" }}>{selectedPair.internal_oligo.self_any_dg || "0.0"} kcal/mol</b></div>
                      <div>5′ Base: <b style={{ color: selectedPair.internal_oligo.sequence.toUpperCase().startsWith("G") ? "#d97706" : "#16a34a" }}>{selectedPair.internal_oligo.sequence.toUpperCase().startsWith("G") ? "G (quench risk)" : selectedPair.internal_oligo.sequence[0]}</b></div>
                      <div>Duplex ΔG: <b>{selectedPair.internal_oligo.annealing_dg || "0.0"} kcal/mol</b></div>
                    </div>
                  </div>
                )}

                {/* Cross-dimer and pair summary */}
                <div style={{ display: "flex", gap: 16, marginTop: 10, background: "#f8fafc", padding: "8px 12px", borderRadius: 6, fontSize: 12, flexWrap: "wrap" }}>
                  <div>Cross-Dimer (F/R) ΔG: <b style={{ color: selectedPair.compl_any_dg <= -6.5 ? "#dc2626" : "#16a34a" }}>{selectedPair.compl_any_dg || "0.0"} kcal/mol</b></div>
                  <div>3′ Cross-Dimer ΔG: <b style={{ color: selectedPair.compl_end_dg <= -2.5 ? "#dc2626" : "#16a34a" }}>{selectedPair.compl_end_dg || "0.0"} kcal/mol</b></div>
                  <div>Pair ΔTm: <b>{selectedPair.diff_tm.toFixed(1)}°C</b></div>
                  <div>Product Size: <b>{selectedPair.product_size > 0 ? `${selectedPair.product_size} bp` : "N/A (template-free)"}</b></div>
                  <div>Penalty Score: <b>{selectedPair.penalty.toFixed(2)}</b></div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Footer */}
        <div className="primer-dialog-footer">
          <button className="primer-btn-cancel" onClick={onClose}>
            Close
          </button>
          {results.length > 0 && selectedPair && selectedPair.left.binds_template !== false && (
            <button className="primer-btn-add" onClick={handleAddChosen}>
              ✓ Add Selected {selectedPair.internal_oligo ? "Primers + Probe" : "Primers"} to Sequence
            </button>
          )}
          {oligoResults.length > 0 && oligoResults.some((o) => o.binds_template !== false) && (
            <button
              className="primer-btn-add"
              disabled={bindingCheckedOligos.length === 0}
              onClick={handleAddCheckedOligos}
            >
              ✓ Add Selected ({bindingCheckedOligos.length}) to Sequence
            </button>
          )}
        </div>
        {showPrimer3Prompt && (
          <ExternalToolsDialog
            isOpen={true}
            focusToolId="primer3"
            onClose={() => setShowPrimer3Prompt(false)}
            onInstalled={() => {
              setShowPrimer3Prompt(false);
              handleDesign(true);
            }}
          />
        )}
    </>
  );

  if (embedded) {
    return (
      <div className="vek-embedded-panel" style={{ display: hidden ? "none" : "flex" }}>
        {innerContent}
      </div>
    );
  }

  return (
    <div
      className="primer-dialog-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Primer3 primer designer"
      onClick={(e) => !loading && e.target === e.currentTarget && onClose()}
    >
      <div className="primer-dialog-card">{innerContent}</div>
    </div>
  );
}
