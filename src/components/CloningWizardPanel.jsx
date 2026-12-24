/**
 * CloningWizardPanel.jsx
 * Interactive 4-Step Cloning Wizard (Digest -> Insert -> Primers -> Clone):
 *  - Step 1: 267 REBASE enzyme selector + MCS cluster shortcuts + fragment selector
 *  - Step 2: Smart insert parser (DNA/RNA/FASTA/GenBank), protein rejection, internal cut check
 *  - Step 3: Gibson overlap or T4 restriction primers with Tm/GC% & handoff to Primer Designer QC
 *  - Step 4: Junction reading-frame & premature stop codon check + Open Recombinant Clone Tab
 */
import React, { useState, useMemo, useEffect } from "react";
import { getLiveSequenceData } from "../utils/dnaUtils.js";
import {
  listAllEnzymesSorted,
  computeVectorDigest,
  parseAndValidateInsert,
  designCloningPrimers,
  assembleCloneConstruct,
} from "../utils/cloningEngine.js";

const STEPS = [
  { id: 1, title: "Digest Vector" },
  { id: 2, title: "Prepare Insert" },
  { id: 3, title: "Cloning Primers" },
  { id: 4, title: "Assemble Clone" },
];

export default function CloningWizardPanel({
  isActive = true,
  tabs = [],
  activeTabId = null,
  draft = null,
  onSaveDraft,
  onOpenCloneInTab,
  onHandoffPrimersToDesigner,
}) {
  const sequenceTabs = useMemo(
    () => tabs.filter((t) => t?.sequenceData?.sequence && !t.sequenceData.isAlignment),
    [tabs]
  );

  const [step, setStep] = useState(draft?.step || 1);
  const [vectorTabId, setVectorTabId] = useState(draft?.vectorTabId || activeTabId || "");
  const [enzyme1, setEnzyme1] = useState(draft?.enzyme1 || "EcoRI");
  const [enzyme2, setEnzyme2] = useState(draft?.enzyme2 || "BamHI");
  const [useDualEnzyme, setUseDualEnzyme] = useState(draft?.useDualEnzyme ?? true);
  const [enzymeFilter, setEnzymeFilter] = useState("all"); // "all" | "unique" | "dual"
  const [selectedFragmentId, setSelectedFragmentId] = useState(draft?.selectedFragmentId || "");

  // Step 2: Insert
  const [insertText, setInsertText] = useState(draft?.insertText || "");
  const [insertSourceTabId, setInsertSourceTabId] = useState("");
  const [orientation, setOrientation] = useState(draft?.orientation || "fwd");

  // Step 3: Primers
  const [assemblyMethod, setAssemblyMethod] = useState(draft?.assemblyMethod || "gibson");
  const [annealingLength, setAnnealingLength] = useState(draft?.annealingLength || 22);
  const [homologyLength, setHomologyLength] = useState(draft?.homologyLength || 20);
  const [copiedPrimer, setCopiedPrimer] = useState("");

  // Step 4: Clone
  const [frameOffset, setFrameOffset] = useState(draft?.frameOffset || 0);
  const [cloneName, setCloneName] = useState(draft?.cloneName || "");
  const [assembleError, setAssembleError] = useState("");

  // Sync default vector tab when active tab changes
  useEffect(() => {
    if (!vectorTabId || !sequenceTabs.some((t) => t.id === vectorTabId)) {
      const def = sequenceTabs.find((t) => t.id === activeTabId) || sequenceTabs[0];
      if (def) setVectorTabId(def.id);
    }
  }, [sequenceTabs, activeTabId, vectorTabId]);

  // Persist draft state cleanly across tab switches inside the hub
  useEffect(() => {
    onSaveDraft?.({
      step,
      vectorTabId,
      enzyme1,
      enzyme2,
      useDualEnzyme,
      selectedFragmentId,
      insertText,
      orientation,
      assemblyMethod,
      annealingLength,
      homologyLength,
      frameOffset,
      cloneName,
    });
  }, [
    step,
    vectorTabId,
    enzyme1,
    enzyme2,
    useDualEnzyme,
    selectedFragmentId,
    insertText,
    orientation,
    assemblyMethod,
    annealingLength,
    homologyLength,
    frameOffset,
    cloneName,
    onSaveDraft,
  ]);

  const activeVectorData = useMemo(() => {
    const tab = sequenceTabs.find((t) => t.id === vectorTabId);
    if (!tab) return null;
    return getLiveSequenceData(tab) || tab.sequenceData || null;
  }, [sequenceTabs, vectorTabId]);

  const allEnzymes = useMemo(() => listAllEnzymesSorted(), []);

  const selectedEnzymeList = useMemo(
    () => (useDualEnzyme && enzyme2 ? [enzyme1, enzyme2] : [enzyme1]).filter(Boolean),
    [useDualEnzyme, enzyme1, enzyme2]
  );

  const digest = useMemo(() => {
    if (!activeVectorData?.sequence) {
      return { cutCounts: {}, uniqueCutters: [], dualCutters: [], mcsRegions: [], fragments: [] };
    }
    return computeVectorDigest(activeVectorData, selectedEnzymeList);
  }, [activeVectorData, selectedEnzymeList]);

  // Auto-select the largest backbone fragment whenever digest updates
  useEffect(() => {
    if (!digest.fragments.length) {
      setSelectedFragmentId("");
      return;
    }
    if (!digest.fragments.some((f) => f.id === selectedFragmentId)) {
      setSelectedFragmentId(digest.fragments[0].id);
    }
  }, [digest.fragments, selectedFragmentId]);

  const selectedFragment = useMemo(
    () => digest.fragments.find((f) => f.id === selectedFragmentId) || digest.fragments[0] || null,
    [digest.fragments, selectedFragmentId]
  );

  const filteredEnzymes = useMemo(() => {
    const uniqueSet = new Set(digest.uniqueCutters);
    const dualSet = new Set(digest.dualCutters);
    return allEnzymes.filter((e) => {
      if (enzymeFilter === "unique") return uniqueSet.has(e.name);
      if (enzymeFilter === "dual") return dualSet.has(e.name);
      return true;
    });
  }, [allEnzymes, enzymeFilter, digest.uniqueCutters, digest.dualCutters]);

  const autoPickedVectorRef = React.useRef("");

  // Pick smart default MCS enzymes once per selected vector tab when default EcoRI/BamHI don't cut it
  useEffect(() => {
    if (!digest.mcsRegions?.length) return;
    if (autoPickedVectorRef.current === vectorTabId) return;
    autoPickedVectorRef.current = vectorTabId;
    const c1 = digest.cutCounts[enzyme1] || 0;
    const c2 = digest.cutCounts[enzyme2] || 0;
    if (c1 === 0 && c2 === 0) {
      const mcsEnzs = digest.mcsRegions[0].enzymes;
      if (mcsEnzs[0]) setEnzyme1(mcsEnzs[0]);
      if (mcsEnzs[1]) {
        setEnzyme2(mcsEnzs[1]);
        setUseDualEnzyme(true);
      }
    }
  }, [vectorTabId, digest.mcsRegions, digest.cutCounts, enzyme1, enzyme2]);

  // Step 2: Insert validation & internal cut check
  const insertValidation = useMemo(() => {
    if (!insertText.trim()) {
      return { valid: false, error: null, sequence: "", name: "Insert", internalCuts: [], warnings: [] };
    }
    return parseAndValidateInsert(insertText, selectedEnzymeList);
  }, [insertText, selectedEnzymeList]);

  // Step 3: Primer design
  const primerResult = useMemo(() => {
    if (!activeVectorData?.sequence || !selectedFragment || !insertValidation.valid) return null;
    return designCloningPrimers({
      vectorSequence: activeVectorData.sequence,
      circular: activeVectorData.circular !== false,
      selectedFragment,
      insertSequence: insertValidation.sequence,
      orientation,
      assemblyMethod,
      enzyme1Name: enzyme1,
      enzyme2Name: useDualEnzyme ? enzyme2 : enzyme1,
      annealingLength,
      homologyLength,
    });
  }, [
    activeVectorData,
    selectedFragment,
    insertValidation,
    orientation,
    assemblyMethod,
    enzyme1,
    enzyme2,
    useDualEnzyme,
    annealingLength,
    homologyLength,
  ]);

  // Step 4: Clone assembly & frame preview
  const assemblyPreview = useMemo(() => {
    if (!activeVectorData?.sequence || !selectedFragment || !insertValidation.valid) return null;
    try {
      return assembleCloneConstruct({
        vectorSeqData: activeVectorData,
        selectedFragment,
        insertName: insertValidation.name,
        insertSequence: insertValidation.sequence,
        orientation,
        assemblyMethod,
        enzyme1Name: enzyme1,
        enzyme2Name: useDualEnzyme ? enzyme2 : enzyme1,
        primerResult,
        readingFrameOffset: frameOffset,
        cloneName,
      });
    } catch {
      return null;
    }
  }, [
    activeVectorData,
    selectedFragment,
    insertValidation,
    orientation,
    assemblyMethod,
    enzyme1,
    enzyme2,
    useDualEnzyme,
    primerResult,
    frameOffset,
    cloneName,
  ]);

  const handleLoadInsertFromTab = (tabId) => {
    setInsertSourceTabId(tabId);
    const t = sequenceTabs.find((x) => x.id === tabId);
    if (!t) return;
    const live = getLiveSequenceData(t) || t.sequenceData;
    if (live?.sequence) {
      setInsertText(`>${live.name || t.name || "Insert"}\n${live.sequence}`);
    }
  };

  const handleCopyText = (label, text) => {
    navigator.clipboard?.writeText?.(text).then(() => {
      setCopiedPrimer(label);
      setTimeout(() => setCopiedPrimer(""), 1400);
    });
  };

  const handleCreateCloneTab = () => {
    setAssembleError("");
    if (!assemblyPreview?.sequenceData) {
      setAssembleError("Complete vector digestion and insert preparation first.");
      return;
    }
    onOpenCloneInTab?.(assemblyPreview.sequenceData);
  };

  return (
    <div
      className="vek-embedded-panel"
      style={{ display: isActive ? "flex" : "none" }}
    >
      {/* Stepper Bar */}
      <div className="vek-stepper">
        {STEPS.map((s) => {
          const isCur = step === s.id;
          const isDone =
            (s.id === 1 && Boolean(selectedFragment)) ||
            (s.id === 2 && insertValidation.valid) ||
            (s.id === 3 && Boolean(primerResult)) ||
            (s.id === 4 && Boolean(assemblyPreview));
          return (
            <button
              key={s.id}
              type="button"
              className={`vek-step-btn ${isCur ? "active" : isDone ? "done" : ""}`}
              onClick={() => setStep(s.id)}
            >
              <span className="vek-step-num">{isDone && !isCur ? "✓" : s.id}</span>
              <span>{s.title}</span>
            </button>
          );
        })}
      </div>

      {/* Scrollable Body */}
      <div style={{ flex: 1, overflowY: "auto", padding: "16px 20px", display: "flex", flexDirection: "column", gap: 14 }}>
        {step === 1 && (
          <>
            <div className="vek-card-box" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <div>
                <label className="converter-label">1. Target Vector Plasmid</label>
                <select
                  className="converter-select"
                  value={vectorTabId}
                  onChange={(e) => setVectorTabId(e.target.value)}
                >
                  {sequenceTabs.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({(getLiveSequenceData(t)?.sequence?.length || t.sequenceData?.sequence?.length || 0).toLocaleString()} bp)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                  <label className="converter-label" style={{ marginBottom: 0 }}>
                    Enzyme List Filter (267 REBASE Enzymes)
                  </label>
                  <button
                    type="button"
                    className="auto-annotate-link-btn"
                    style={{ fontSize: 11, padding: "2px 8px" }}
                    onClick={() =>
                      window.dispatchEvent(
                        new CustomEvent("open-zero-cutters", { detail: { tabId: vectorTabId } })
                      )
                    }
                    title="Open Zero-Cutter Enzymes dialog showing all non-cutting enzymes, recognition sequences, and cut sites"
                  >
                    🚫 Zero-Cutters Dialog…
                  </button>
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {[
                    { id: "all", label: `All (${allEnzymes.length})` },
                    { id: "unique", label: `Unique Cutters (${digest.uniqueCutters.length})` },
                    { id: "dual", label: `2-Cutters (${digest.dualCutters.length})` },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      className={`library-pill ${enzymeFilter === f.id ? "active" : ""}`}
                      onClick={() => setEnzymeFilter(f.id)}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {digest.mcsRegions.length > 0 && (
              <div className="vek-card-box">
                <div className="converter-label" style={{ marginBottom: 6 }}>
                  Detected Polylinker / MCS Hotspots (Click to Auto-Select Cloning Pair)
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {digest.mcsRegions.map((mcs, idx) => (
                    <button
                      key={idx}
                      type="button"
                      className="vek-mcs-chip"
                      onClick={() => {
                        setEnzyme1(mcs.enzymes[0]);
                        if (mcs.enzymes[1]) {
                          setEnzyme2(mcs.enzymes[mcs.enzymes.length > 2 ? 2 : 1]);
                          setUseDualEnzyme(true);
                        }
                      }}
                    >
                      📍 {mcs.label}: {mcs.enzymes.slice(0, 5).join(", ")}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="vek-card-box" style={{ display: "grid", gridTemplateColumns: "1fr 1fr auto", gap: 12, alignItems: "end" }}>
              <div>
                <label className="converter-label">5′ Restriction Enzyme</label>
                <select className="converter-select" value={enzyme1} onChange={(e) => setEnzyme1(e.target.value)}>
                  {filteredEnzymes.map((e) => (
                    <option key={e.name} value={e.name}>
                      {e.name} ({e.site}) — {digest.cutCounts[e.name] ?? 0}x
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="converter-label">3′ Restriction Enzyme</label>
                <select
                  className="converter-select"
                  value={enzyme2}
                  disabled={!useDualEnzyme}
                  onChange={(e) => setEnzyme2(e.target.value)}
                >
                  {filteredEnzymes.map((e) => (
                    <option key={e.name} value={e.name}>
                      {e.name} ({e.site}) — {digest.cutCounts[e.name] ?? 0}x
                    </option>
                  ))}
                </select>
              </div>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, paddingBottom: 8, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={useDualEnzyme}
                  onChange={(e) => setUseDualEnzyme(e.target.checked)}
                />
                Directional Dual Digest
              </label>
            </div>

            <div className="vek-card-box">
              <div className="converter-label" style={{ marginBottom: 8 }}>
                Vector Digest Fragments ({digest.fragments.length} generated — Choose Backbone to Keep)
              </div>
              {digest.fragments.length === 0 ? (
                <div style={{ fontSize: 12, color: "var(--vek-text-muted)" }}>
                  Selected enzyme(s) do not cut this vector. Choose a cutting enzyme above or pick from MCS hotspots.
                </div>
              ) : (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: 8 }}>
                  {digest.fragments.map((frag, idx) => {
                    const active = frag.id === selectedFragment?.id;
                    return (
                      <button
                        key={frag.id}
                        type="button"
                        onClick={() => setSelectedFragmentId(frag.id)}
                        style={{
                          textAlign: "left",
                          padding: "9px 11px",
                          borderRadius: 7,
                          border: active ? "2px solid var(--vek-accent)" : "1px solid var(--vek-border)",
                          background: active ? "var(--vek-accent-light)" : "var(--vek-bg-surface)",
                          color: "var(--vek-text-main)",
                          cursor: "pointer",
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, fontSize: 12.5 }}>
                          <span>{idx === 0 ? "⭐ Backbone" : `Fragment ${idx + 1}`}</span>
                          <span>{frag.size.toLocaleString()} bp</span>
                        </div>
                        <div style={{ fontSize: 11, color: "var(--vek-text-muted)", marginTop: 3 }}>
                          {frag.cut1Name} ({frag.start + 1}) → {frag.cut2Name} ({frag.end + 1})
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <div className="vek-card-box" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <label className="converter-label" style={{ margin: 0 }}>
                  Paste Insert DNA (Raw, FASTA, or GenBank Snippet)
                </label>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <select
                    className="converter-select"
                    style={{ width: 220 }}
                    value={insertSourceTabId}
                    onChange={(e) => handleLoadInsertFromTab(e.target.value)}
                  >
                    <option value="">Or import insert from open tab…</option>
                    {sequenceTabs
                      .filter((t) => t.id !== vectorTabId)
                      .map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <textarea
                rows={7}
                className="converter-input"
                style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 12 }}
                placeholder={">My_GFP_Insert\nATGGTGAGCAAGGGCGAGGAGCTGTTCACCGGGGTGGTGCCCATCCTGGTCGAGCTGGACGGCGAC..."}
                value={insertText}
                onChange={(e) => setInsertText(e.target.value)}
              />

              <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
                <span style={{ fontSize: 12, fontWeight: 600 }}>Insert Orientation:</span>
                <label style={{ fontSize: 12, display: "inline-flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                  <input type="radio" checked={orientation === "fwd"} onChange={() => setOrientation("fwd")} />
                  Forward (5′ → 3′)
                </label>
                <label style={{ fontSize: 12, display: "inline-flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                  <input type="radio" checked={orientation === "rev"} onChange={() => setOrientation("rev")} />
                  Reverse-Complement (3′ ← 5′)
                </label>
              </div>
            </div>

            {insertValidation.error && (
              <div className="converter-error-banner">⚠️ {insertValidation.error}</div>
            )}

            {insertValidation.valid && (
              <div className="vek-card-box" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ display: "flex", gap: 16, fontSize: 12.5, flexWrap: "wrap" }}>
                  <span>Insert: <b>{insertValidation.name}</b></span>
                  <span>Length: <b>{insertValidation.length.toLocaleString()} bp</b></span>
                  <span>GC: <b>{insertValidation.gcPercent}%</b></span>
                </div>
                {insertValidation.warnings.map((w, idx) => (
                  <div key={idx} style={{ fontSize: 11.5, color: "var(--vek-accent)" }}>ℹ️ {w}</div>
                ))}
                {insertValidation.internalCuts.length > 0 ? (
                  <div className="vek-loss-banner">
                    <span>⚠️</span>
                    <div>
                      <strong>Internal Cut Warning:</strong> Selected enzyme(s) cut inside your insert at{" "}
                      {insertValidation.internalCuts
                        .map((c) => `${c.enzymeName} (bp ${c.position1bp}${c.degenerate ? ", degenerate" : ""})`)
                        .join(", ")}
                      . Switch to <b>Gibson Assembly</b> in Step 3 or change cloning enzymes in Step 1.
                    </div>
                  </div>
                ) : (
                  <div className="converter-success-banner">
                    ✓ Clean Insert: Zero internal cuts by {selectedEnzymeList.join(" / ")} (including degenerate IUPAC check).
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {step === 3 && (
          <>
            <div className="vek-card-box" style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}>
              <div>
                <label className="converter-label">Cloning Chemistry</label>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    className={`library-pill ${assemblyMethod === "gibson" ? "active" : ""}`}
                    onClick={() => setAssemblyMethod("gibson")}
                  >
                    🧩 Gibson / HiFi
                  </button>
                  <button
                    type="button"
                    className={`library-pill ${assemblyMethod === "t4" ? "active" : ""}`}
                    onClick={() => setAssemblyMethod("t4")}
                  >
                    ✂️ T4 Restriction
                  </button>
                </div>
              </div>
              <div>
                <label className="converter-label">Annealing Core Length ({annealingLength} bp)</label>
                <input
                  type="range"
                  min={15}
                  max={34}
                  value={annealingLength}
                  onChange={(e) => setAnnealingLength(Number(e.target.value))}
                  style={{ width: "100%" }}
                />
              </div>
              <div>
                <label className="converter-label">
                  {assemblyMethod === "gibson" ? `Gibson Overlap (${homologyLength} bp)` : "5′ Restriction Clamp"}
                </label>
                {assemblyMethod === "gibson" ? (
                  <input
                    type="range"
                    min={15}
                    max={40}
                    value={homologyLength}
                    onChange={(e) => setHomologyLength(Number(e.target.value))}
                    style={{ width: "100%" }}
                  />
                ) : (
                  <div style={{ fontSize: 12, paddingTop: 6, color: "var(--vek-text-muted)" }}>
                    Auto 6-bp clamp + {enzyme1} / {useDualEnzyme ? enzyme2 : enzyme1}
                  </div>
                )}
              </div>
            </div>

            {!primerResult ? (
              <div className="converter-error-banner">
                Select a backbone fragment in Step 1 and provide a valid DNA insert in Step 2 to generate primers.
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {[primerResult.forwardPrimer, primerResult.reversePrimer].map((p) => (
                  <div key={p.name} className="vek-card-box" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <strong>{p.name}</strong>
                      <div style={{ display: "flex", gap: 10, fontSize: 11.5, alignItems: "center" }}>
                        <span>{p.length} nt</span>
                        <span>Anneal Tm: <b>{p.annealTm}°C</b></span>
                        <span>Full Tm: <b>{p.fullTm}°C</b></span>
                        <span>GC: <b>{p.gcPercent}%</b></span>
                        <button
                          type="button"
                          className="converter-btn-secondary"
                          style={{ padding: "3px 8px", fontSize: 11 }}
                          onClick={() => handleCopyText(p.name, p.sequence)}
                        >
                          {copiedPrimer === p.name ? "✓ Copied" : "📋 Copy"}
                        </button>
                      </div>
                    </div>
                    <div
                      style={{
                        fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                        fontSize: 12,
                        padding: "6px 8px",
                        borderRadius: 6,
                        background: "var(--vek-code-bg)",
                        wordBreak: "break-all",
                      }}
                    >
                      <span style={{ color: "var(--vek-warning)", fontWeight: 700 }} title="5' Overhang / Tail">
                        {p.tail.toLowerCase()}
                      </span>
                      <span style={{ color: "var(--vek-text-main)", fontWeight: 600 }} title="Template Annealing Core">
                        {p.anneal}
                      </span>
                    </div>
                  </div>
                ))}

                {onHandoffPrimersToDesigner && (
                  <div style={{ display: "flex", justifyContent: "flex-end" }}>
                    <button
                      type="button"
                      className="converter-btn-secondary"
                      onClick={() =>
                        onHandoffPrimersToDesigner({
                          fwdSeq: primerResult.forwardPrimer.sequence,
                          revSeq: primerResult.reversePrimer.sequence,
                        })
                      }
                    >
                      🧪 Tune / QC Hairpin &amp; Dimer in Primer Designer →
                    </button>
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {step === 4 && (
          <>
            {assembleError && <div className="converter-error-banner">⚠️ {assembleError}</div>}
            {!assemblyPreview ? (
              <div className="converter-error-banner">
                Complete Steps 1–2 (digest fragment + valid insert) to inspect junctions and assemble clone.
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <div className="vek-card-box" style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 12 }}>
                  <div>
                    <label className="converter-label">Construct Name</label>
                    <input
                      type="text"
                      className="converter-input"
                      placeholder={assemblyPreview.sequenceData.name}
                      value={cloneName}
                      onChange={(e) => setCloneName(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="converter-label">Junction Frame Check</label>
                    <select
                      className="converter-select"
                      value={frameOffset}
                      onChange={(e) => setFrameOffset(Number(e.target.value))}
                    >
                      <option value={0}>Frame Offset +0 bp</option>
                      <option value={1}>Frame Offset +1 bp</option>
                      <option value={2}>Frame Offset +2 bp</option>
                    </select>
                  </div>
                </div>

                <div className="vek-card-box" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <div style={{ display: "flex", gap: 18, fontSize: 12.5, flexWrap: "wrap" }}>
                    <span>Construct Length: <b>{assemblyPreview.frameCheck.totalLengthBp.toLocaleString()} bp</b></span>
                    <span>Insert Length: <b>{assemblyPreview.frameCheck.insertLengthBp.toLocaleString()} bp</b></span>
                    <span>Mod-3 Frame: <b>{assemblyPreview.frameCheck.insertMod3Clean ? "✓ Multiple of 3" : "⚠️ Frameshift (not 3n)"}</b></span>
                    <span>
                      Junction Stops:{" "}
                      <b style={{ color: assemblyPreview.frameCheck.internalStopsCount > 0 ? "var(--vek-warning)" : "var(--vek-success)" }}>
                        {assemblyPreview.frameCheck.internalStopsCount === 0
                          ? "✓ 0 internal stops"
                          : `⚠️ ${assemblyPreview.frameCheck.internalStopsCount} stop(s) at AA #${assemblyPreview.frameCheck.firstStopCodonIndex}`}
                      </b>
                    </span>
                  </div>
                  <div style={{ fontSize: 11.5, color: "var(--vek-text-muted)", fontFamily: "ui-monospace, monospace" }}>
                    Junction Translation Preview: {assemblyPreview.frameCheck.translationPreview || "N/A"}
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Footer Navigation */}
      <div className="primer-dialog-footer" style={{ justifyContent: "space-between" }}>
        <button
          type="button"
          className="primer-btn-cancel"
          disabled={step <= 1}
          onClick={() => setStep((s) => Math.max(1, s - 1))}
        >
          ← Back
        </button>
        <div style={{ display: "flex", gap: 8 }}>
          {step < 4 ? (
            <button
              type="button"
              className="primer-btn-add"
              disabled={(step === 1 && !selectedFragment) || (step === 2 && !insertValidation.valid)}
              onClick={() => setStep((s) => Math.min(4, s + 1))}
            >
              Next: {STEPS[step].title} →
            </button>
          ) : (
            <button
              type="button"
              className="primer-btn-add"
              disabled={!assemblyPreview}
              onClick={handleCreateCloneTab}
            >
              ✨ Open Recombinant Clone in New Tab
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
