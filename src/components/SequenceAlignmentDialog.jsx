import React, { useState, useMemo, useEffect, useRef } from "react";
import { SAMPLE_PLASMIDS } from "../utils/samplePlasmids.js";
import { getLiveSequenceData, shouldReverseComplement } from "../utils/dnaUtils.js";
import ExternalToolsDialog from "./ExternalToolsDialog.jsx";

export default function SequenceAlignmentDialog({
  isOpen,
  onClose,
  tabs = [],
  onRunAlignment,
  onAddFile,
  onAddSample,
}) {
  // Candidate sequence tabs (exclude alignment tabs and empty tabs)
  const candidateTabs = useMemo(() => {
    return tabs.filter((t) => {
      if (t.sequenceData?.isAlignment) return false;
      const live = getLiveSequenceData(t) || t.sequenceData;
      return live?.sequence && live.sequence.trim().length > 0;
    });
  }, [tabs]);

  const [selectedTabIds, setSelectedTabIds] = useState(new Set());
  const [referenceTabId, setReferenceTabId] = useState("");
  const [revCompMap, setRevCompMap] = useState({});
  const [alignmentMode, setAlignmentMode] = useState("muscle"); // "muscle" | "pairwise_global" | "pairwise_local"
  const [orientationMode, setOrientationMode] = useState("auto"); // "auto" | "manual"
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [gapOpen, setGapOpen] = useState(-10);
  const [gapExtend, setGapExtend] = useState(-1);
  const [matchScore, setMatchScore] = useState(2);
  const [mismatchPenalty, setMismatchPenalty] = useState(-3);
  const [isRunning, setIsRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [sampleDropdownOpen, setSampleDropdownOpen] = useState(false);
  const wasOpenRef = useRef(false);
  const knownCandidateIdsRef = useRef(new Set());
  const sampleDropdownRef = useRef(null);

  // Initialize on dialog open; preserve existing selections when adding tabs/samples mid-session
  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      knownCandidateIdsRef.current = new Set();
      setSampleDropdownOpen(false);
      return;
    }

    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      setErrorMsg("");
      setIsRunning(false);
      const initialIds = candidateTabs.map((t) => t.id);
      knownCandidateIdsRef.current = new Set(initialIds);
      setSelectedTabIds(new Set(initialIds));
      setReferenceTabId(candidateTabs[0]?.id || "");
      return;
    }

    const newIds = [];
    candidateTabs.forEach((t) => {
      if (!knownCandidateIdsRef.current.has(t.id)) {
        knownCandidateIdsRef.current.add(t.id);
        newIds.push(t.id);
      }
    });
    if (newIds.length > 0) {
      setSelectedTabIds((prev) => {
        const next = new Set(prev);
        newIds.forEach((id) => next.add(id));
        return next;
      });
      setReferenceTabId((prevRef) => prevRef || newIds[0]);
    }
  }, [isOpen, candidateTabs]);

  const [capabilities, setCapabilities] = useState({
    muscleAvailable: false,
    mafftAvailable: false,
    clustaloAvailable: false,
    biomsaAvailable: true,
  });
  const [mafftStrategy, setMafftStrategy] = useState("auto");
  const [clustaloIterations, setClustaloIterations] = useState(0);
  const [showMusclePrompt, setShowMusclePrompt] = useState(false);

  // Probe available aligner binaries in Rust backend whenever dialog opens
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    (async () => {
      if (typeof window !== "undefined" && typeof window.__TAURI_INTERNALS__?.invoke === "function") {
        try {
          const core = await import("@tauri-apps/api/core");
          const caps = await core.invoke("get_aligner_capabilities");
          if (!cancelled && caps) setCapabilities(caps);
          return;
        } catch {
          // Fall back to pure JS capability info
        }
      }
      if (!cancelled) {
        setCapabilities({
          muscleAvailable: false,
          mafftAvailable: false,
          clustaloAvailable: false,
          biomsaAvailable: true,
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  // Close sample dropdown on outside click; handle Escape safely
  useEffect(() => {
    if (!isOpen) return;
    const onMouseDown = (e) => {
      if (sampleDropdownOpen && sampleDropdownRef.current && !sampleDropdownRef.current.contains(e.target)) {
        setSampleDropdownOpen(false);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        if (sampleDropdownOpen) {
          setSampleDropdownOpen(false);
        } else if (!isRunning) {
          onClose?.();
        }
      }
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen, sampleDropdownOpen, isRunning, onClose]);

  // Keep reference tab valid when selection changes
  useEffect(() => {
    if (selectedTabIds.size > 0 && !selectedTabIds.has(referenceTabId)) {
      const firstSelected = candidateTabs.find((t) => selectedTabIds.has(t.id));
      if (firstSelected) {
        setReferenceTabId(firstSelected.id);
      }
    }
  }, [selectedTabIds, referenceTabId, candidateTabs]);

  if (!isOpen) return null;

  const toggleSelectTab = (tabId) => {
    setSelectedTabIds((prev) => {
      const next = new Set(prev);
      if (next.has(tabId)) {
        next.delete(tabId);
      } else {
        next.add(tabId);
      }
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedTabIds.size === candidateTabs.length) {
      setSelectedTabIds(new Set());
    } else {
      setSelectedTabIds(new Set(candidateTabs.map((t) => t.id)));
    }
  };

  const toggleRevComp = (tabId) => {
    setRevCompMap((prev) => ({
      ...prev,
      [tabId]: !prev[tabId],
    }));
  };

  const executeAlignment = async (modeOverride = null) => {
    const modeToUse = modeOverride || alignmentMode;
    setIsRunning(true);
    setErrorMsg("");

    try {
      // Order sequences: Reference sequence first, then remaining selected sequences
      const orderedCandidateTabs = [...candidateTabs].sort((a, b) => {
        if (a.id === referenceTabId) return -1;
        if (b.id === referenceTabId) return 1;
        return 0;
      });

      const selectedTabsToAlign = orderedCandidateTabs.filter((t) => selectedTabIds.has(t.id));

      await onRunAlignment({
        selectedTabs: selectedTabsToAlign,
        referenceTabId,
        revCompMap,
        alignmentMode: modeToUse,
        algorithm: modeToUse,
        mafftStrategy,
        clustaloIterations,
        orientationMode,
        parameters: {
          gapOpen,
          gapExtend,
          matchScore,
          mismatchPenalty,
        },
      });

      onClose();
    } catch (err) {
      console.error("Alignment execution error:", err);
      setErrorMsg(err.message || String(err));
    } finally {
      setIsRunning(false);
    }
  };

  const handleStartAlignment = async () => {
    if (selectedTabIds.size < 2) {
      setErrorMsg("Please select at least 2 sequences to align.");
      return;
    }

    // First-use check: prompt user to install MUSCLE if missing (never prompts once installed)
    if (
      alignmentMode === "muscle" &&
      typeof window !== "undefined" &&
      typeof window.__TAURI_INTERNALS__?.invoke === "function"
    ) {
      try {
        const core = await import("@tauri-apps/api/core");
        const caps = await core.invoke("get_aligner_capabilities");
        if (caps) setCapabilities(caps);
        if (caps && !caps.muscleAvailable) {
          setShowMusclePrompt(true);
          return;
        }
      } catch {
        // Proceed with built-in fallback if capability probe fails
      }
    }

    await executeAlignment(alignmentMode);
  };

  return (
    <div
      className="seq-align-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Align sequences"
      onClick={() => !isRunning && onClose()}
    >
      <div className="seq-align-card" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="seq-align-header">
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <span style={{ fontSize: "22px" }}>🔗</span>
            <div>
              <h2 className="seq-align-title">Align Sequences</h2>
              <p className="seq-align-subtitle">
                Select open sequence tabs to align, choose orientation, and run Multiple Sequence Alignment.
              </p>
            </div>
          </div>
          <button
            className="seq-align-close-btn"
            onClick={() => !isRunning && onClose()}
            disabled={isRunning}
            title="Close dialog"
            aria-label="Close dialog"
          >
            ✕
          </button>
        </div>

        {/* Content Body */}
        <div className="seq-align-body">
          {errorMsg && (
            <div className="seq-align-alert-error">
              <span>⚠️</span>
              <div style={{ flex: 1 }}>{errorMsg}</div>
            </div>
          )}

          {/* Sequences Section */}
          <div className="seq-align-section">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "8px" }}>
              <div style={{ fontWeight: 600, fontSize: "13.5px", color: "var(--vek-text-main)" }}>
                Open Sequences ({selectedTabIds.size} of {candidateTabs.length} selected)
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <button
                  type="button"
                  className="seq-align-btn-sm"
                  onClick={toggleSelectAll}
                  title="Toggle select all"
                >
                  {selectedTabIds.size === candidateTabs.length ? "Deselect All" : "Select All"}
                </button>
                {onAddFile && (
                  <button
                    type="button"
                    className="seq-align-btn-sm"
                    onClick={async () => {
                      if (onAddFile) await onAddFile();
                    }}
                    title="Open a file from computer"
                  >
                    📁 Add File...
                  </button>
                )}
                {onAddSample && (
                  <div ref={sampleDropdownRef} style={{ position: "relative" }}>
                    <button
                      type="button"
                      className="seq-align-btn-sm"
                      onClick={() => setSampleDropdownOpen((prev) => !prev)}
                      title="Load built-in plasmid sample"
                    >
                      📚 Add Sample ▾
                    </button>
                    {sampleDropdownOpen && (
                      <div className="seq-align-dropdown-menu">
                        {SAMPLE_PLASMIDS.map((p) => (
                          <div
                            key={p.id}
                            className="seq-align-dropdown-item"
                            onClick={() => {
                              onAddSample(p);
                              setSampleDropdownOpen(false);
                            }}
                          >
                            <span>{p.icon}</span>
                            <strong>{p.displayName}</strong>
                            <span style={{ fontSize: "11px", color: "#64748b", marginLeft: "auto" }}>
                              {p.size.toLocaleString()} bp
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {candidateTabs.length === 0 ? (
              <div className="seq-align-empty-box">
                <p style={{ margin: "0 0 10px", color: "#64748b" }}>
                  No open sequences found with valid sequence data.
                </p>
                <div style={{ display: "flex", gap: "10px", justifyContent: "center" }}>
                  {onAddFile && (
                    <button className="seq-align-btn-secondary" onClick={onAddFile}>
                      📁 Open Sequence File
                    </button>
                  )}
                  {onAddSample && (
                    <button
                      className="seq-align-btn-secondary"
                      onClick={() => onAddSample(SAMPLE_PLASMIDS[0])}
                    >
                      🔵 Load Sample pUC19
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="seq-align-table-wrapper">
                <table className="seq-align-table">
                  <thead>
                    <tr>
                      <th style={{ width: "36px", textAlign: "center" }}>
                        <input
                          type="checkbox"
                          checked={candidateTabs.length > 0 && selectedTabIds.size === candidateTabs.length}
                          onChange={toggleSelectAll}
                        />
                      </th>
                      <th>Sequence Name</th>
                      <th style={{ width: "90px" }}>Length</th>
                      <th style={{ width: "95px" }}>Topology</th>
                      <th style={{ width: "110px", textAlign: "center" }}>Reference</th>
                      <th style={{ width: "130px", textAlign: "center" }}>Rev-Comp</th>
                    </tr>
                  </thead>
                  <tbody>
                    {candidateTabs.map((tab, idx) => {
                      const live = getLiveSequenceData(tab) || tab.sequenceData || {};
                      const isSelected = selectedTabIds.has(tab.id);
                      const isRef = referenceTabId === tab.id;
                      const isRev = !!revCompMap[tab.id];
                      const len = (live.sequence || "").length;

                      return (
                        <tr
                          key={tab.id}
                          className={isSelected ? "seq-align-row-selected" : ""}
                          onClick={() => toggleSelectTab(tab.id)}
                          style={{ cursor: "pointer" }}
                        >
                          <td style={{ textAlign: "center" }} onClick={(e) => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleSelectTab(tab.id)}
                            />
                          </td>
                          <td>
                            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                              <span style={{ fontSize: "14px" }}>🧬</span>
                              <strong style={{ color: "var(--vek-text-main)", fontSize: "13px" }}>
                                {tab.name || live.name || `Sequence ${idx + 1}`}
                              </strong>
                              {isRef && isSelected && (
                                <span className="seq-align-badge-ref">REFERENCE</span>
                              )}
                            </div>
                          </td>
                          <td style={{ color: "var(--vek-text-muted)", fontSize: "12.5px" }}>
                            {len.toLocaleString()} bp
                          </td>
                          <td>
                            <span className={live.circular ? "seq-align-badge-circ" : "seq-align-badge-lin"}>
                              {live.circular ? "Circular" : "Linear"}
                            </span>
                          </td>
                          <td style={{ textAlign: "center" }} onClick={(e) => e.stopPropagation()}>
                            <input
                              type="radio"
                              name="reference-seq"
                              checked={isRef}
                              disabled={!isSelected}
                              onChange={() => {
                                setReferenceTabId(tab.id);
                                if (!isSelected) toggleSelectTab(tab.id);
                              }}
                              title="Set as reference sequence for alignment"
                            />
                          </td>
                          <td style={{ textAlign: "center" }} onClick={(e) => e.stopPropagation()}>
                            {(() => {
                              const revDisabled = !isSelected || orientationMode === "auto";
                              return (
                                <label
                                  title={
                                    orientationMode === "auto"
                                      ? "Disabled in Auto-Detect orientation mode; switch to Manual to toggle"
                                      : !isSelected
                                      ? "Select this sequence first to set orientation"
                                      : "Reverse-complement this sequence before alignment"
                                  }
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: "5px",
                                    cursor: revDisabled ? "not-allowed" : "pointer",
                                    opacity: revDisabled ? 0.6 : 1,
                                    fontSize: "12px",
                                    color: isRev ? "#dc2626" : "#475569",
                                    fontWeight: isRev ? 600 : 400,
                                  }}
                                >
                                  <input
                                    type="checkbox"
                                    checked={isRev}
                                    disabled={revDisabled}
                                    onChange={() => toggleRevComp(tab.id)}
                                  />
                                  {isRev ? "REV-COMP" : "Forward"}
                                </label>
                              );
                            })()}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Alignment Configuration */}
          <div className="seq-align-section" style={{ marginTop: "14px" }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "14px" }}>
              {/* Alignment Mode */}
              <div className="seq-align-config-card">
                <div className="seq-align-config-title">Alignment Method</div>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <label className="seq-align-radio-label">
                    <input
                      type="radio"
                      name="alignment-mode"
                      value="muscle"
                      checked={alignmentMode === "muscle"}
                      onChange={(e) => setAlignmentMode(e.target.value)}
                    />
                    <div>
                      <strong>
                        MUSCLE Multiple Alignment (v5)
                        <span className={`vek-cap-badge ${capabilities.muscleAvailable ? "ready" : "fallback"}`}>
                          {capabilities.muscleAvailable ? "Native Ready" : "BioMSA Fallback"}
                        </span>
                      </strong>
                      <div className="seq-align-radio-desc">
                        Gold-standard profile multiple sequence alignment engine.
                      </div>
                    </div>
                  </label>

                  <label className="seq-align-radio-label">
                    <input
                      type="radio"
                      name="alignment-mode"
                      value="biomsa"
                      checked={alignmentMode === "biomsa"}
                      onChange={(e) => setAlignmentMode(e.target.value)}
                    />
                    <div>
                      <strong>
                        BioMSA (Built-in Progressive UPGMA)
                        <span className="vek-cap-badge ready">Always Ready</span>
                      </strong>
                      <div className="seq-align-radio-desc">
                        Progressive guide-tree + affine Needleman-Wunsch profile aligner (DNA &amp; BLOSUM62 protein).
                      </div>
                    </div>
                  </label>

                  <label className="seq-align-radio-label">
                    <input
                      type="radio"
                      name="alignment-mode"
                      value="mafft"
                      checked={alignmentMode === "mafft"}
                      onChange={(e) => setAlignmentMode(e.target.value)}
                    />
                    <div style={{ width: "100%" }}>
                      <strong>
                        MAFFT
                        <span className={`vek-cap-badge ${capabilities.mafftAvailable ? "ready" : "fallback"}`}>
                          {capabilities.mafftAvailable ? "Detected" : "BioMSA Fallback"}
                        </span>
                      </strong>
                      <div className="seq-align-radio-desc">
                        Fast Fourier / iterative MSA.{" "}
                        {!capabilities.mafftAvailable && "Not installed locally — runs BioMSA automatically if selected."}
                      </div>
                      {alignmentMode === "mafft" && (
                        <div style={{ marginTop: 6 }} onClick={(e) => e.stopPropagation()}>
                          <select
                            className="converter-select"
                            value={mafftStrategy}
                            onChange={(e) => setMafftStrategy(e.target.value)}
                          >
                            <option value="auto">--auto (Recommended)</option>
                            <option value="fftns2">FFT-NS-2 (Fast progressive)</option>
                            <option value="fftnsi">FFT-NS-i (Iterative refinement)</option>
                            <option value="linsi">L-INS-i (High-accuracy local)</option>
                            <option value="ginsi">G-INS-i (Global accuracy)</option>
                            <option value="einsi">E-INS-i (Generalized affine gap)</option>
                          </select>
                        </div>
                      )}
                    </div>
                  </label>

                  <label className="seq-align-radio-label">
                    <input
                      type="radio"
                      name="alignment-mode"
                      value="clustalo"
                      checked={alignmentMode === "clustalo"}
                      onChange={(e) => setAlignmentMode(e.target.value)}
                    />
                    <div style={{ width: "100%" }}>
                      <strong>
                        Clustal Omega
                        <span className={`vek-cap-badge ${capabilities.clustaloAvailable ? "ready" : "fallback"}`}>
                          {capabilities.clustaloAvailable ? "Detected" : "BioMSA Fallback"}
                        </span>
                      </strong>
                      <div className="seq-align-radio-desc">
                        HMM profile-profile progressive MSA.{" "}
                        {!capabilities.clustaloAvailable && "Not installed locally — runs BioMSA automatically."}
                      </div>
                      {alignmentMode === "clustalo" && (
                        <div style={{ marginTop: 6, display: "flex", alignItems: "center", gap: 8 }} onClick={(e) => e.stopPropagation()}>
                          <span style={{ fontSize: 11.5 }}>HMM Iterations:</span>
                          <select
                            className="converter-select"
                            style={{ width: 90 }}
                            value={clustaloIterations}
                            onChange={(e) => setClustaloIterations(Number(e.target.value))}
                          >
                            {[0, 1, 2, 3, 4, 5].map((n) => (
                              <option key={n} value={n}>{n}</option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                  </label>

                  <label className="seq-align-radio-label">
                    <input
                      type="radio"
                      name="alignment-mode"
                      value="pairwise_global"
                      checked={alignmentMode === "pairwise_global"}
                      onChange={(e) => setAlignmentMode(e.target.value)}
                    />
                    <div>
                      <strong>Pairwise Global (Needleman-Wunsch)</strong>
                      <div className="seq-align-radio-desc">
                        End-to-end global alignment of each sequence against Reference.
                      </div>
                    </div>
                  </label>

                  <label className="seq-align-radio-label">
                    <input
                      type="radio"
                      name="alignment-mode"
                      value="pairwise_local"
                      checked={alignmentMode === "pairwise_local"}
                      onChange={(e) => setAlignmentMode(e.target.value)}
                    />
                    <div>
                      <strong>Pairwise Local (Smith-Waterman)</strong>
                      <div className="seq-align-radio-desc">
                        Finds highest-scoring local homologous region against Reference.
                      </div>
                    </div>
                  </label>

                  <label className="seq-align-radio-label">
                    <input
                      type="radio"
                      name="alignment-mode"
                      value="pairwise_semiglobal"
                      checked={alignmentMode === "pairwise_semiglobal"}
                      onChange={(e) => setAlignmentMode(e.target.value)}
                    />
                    <div>
                      <strong>Pairwise Semiglobal (Overlap)</strong>
                      <div className="seq-align-radio-desc">
                        Overhang-free end-gap alignment for sequencing reads, primers, and overlapping fragments.
                      </div>
                    </div>
                  </label>
                </div>
              </div>

              {/* Orientation Mode */}
              <div className="seq-align-config-card">
                <div className="seq-align-config-title">Strand & Orientation Options</div>
                <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                  <label className="seq-align-radio-label">
                    <input
                      type="radio"
                      name="orientation-mode"
                      value="auto"
                      checked={orientationMode === "auto"}
                      onChange={(e) => setOrientationMode(e.target.value)}
                    />
                    <div>
                      <strong>Auto-detect orientation (Recommended)</strong>
                      <div className="seq-align-radio-desc">
                        Automatically scans forward & reverse-complement strands against reference and picks the orientation with optimal identity.
                      </div>
                    </div>
                  </label>

                  <label className="seq-align-radio-label">
                    <input
                      type="radio"
                      name="orientation-mode"
                      value="manual"
                      checked={orientationMode === "manual"}
                      onChange={(e) => setOrientationMode(e.target.value)}
                    />
                    <div>
                      <strong>Use manual orientations</strong>
                      <div className="seq-align-radio-desc">
                        Align sequences exactly as specified in the table above (checking Rev-Comp will reverse-complement that sequence).
                      </div>
                    </div>
                  </label>
                </div>
              </div>
            </div>

            {/* Advanced Parameters Accordion */}
            <div style={{ marginTop: "12px" }}>
              <button
                type="button"
                className="seq-align-accordion-toggle"
                onClick={() => setShowAdvanced((prev) => !prev)}
              >
                <span>{showAdvanced ? "▼" : "▶"} Advanced Alignment Scoring Parameters</span>
                <span style={{ fontSize: "11.5px", color: "#64748b" }}>
                  Gap Open ({gapOpen}), Gap Extend ({gapExtend}), Match ({matchScore}), Mismatch ({mismatchPenalty})
                </span>
              </button>

              {showAdvanced && (
                <div className="seq-align-advanced-pane">
                  {alignmentMode === "muscle" && (
                    <div style={{ fontSize: "11.5px", color: "var(--vek-text-muted)", marginBottom: "8px" }}>
                      Note: MUSCLE v5 uses its built-in alignment scoring; these parameters apply to Pairwise modes and built-in BioMSA progressive fallback.
                    </div>
                  )}
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: "12px" }}>
                    <div>
                      <label className="seq-align-input-label">Match Score</label>
                      <input
                        type="number"
                        className="seq-align-input"
                        value={matchScore}
                        onChange={(e) => setMatchScore(parseInt(e.target.value, 10) || 0)}
                      />
                    </div>
                    <div>
                      <label className="seq-align-input-label">Mismatch Penalty</label>
                      <input
                        type="number"
                        className="seq-align-input"
                        value={mismatchPenalty}
                        onChange={(e) => setMismatchPenalty(parseInt(e.target.value, 10) || 0)}
                      />
                    </div>
                    <div>
                      <label className="seq-align-input-label">Gap Open Penalty</label>
                      <input
                        type="number"
                        className="seq-align-input"
                        value={gapOpen}
                        onChange={(e) => setGapOpen(parseInt(e.target.value, 10) || 0)}
                      />
                    </div>
                    <div>
                      <label className="seq-align-input-label">Gap Extend Penalty</label>
                      <input
                        type="number"
                        className="seq-align-input"
                        value={gapExtend}
                        onChange={(e) => setGapExtend(parseInt(e.target.value, 10) || 0)}
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="seq-align-footer">
          <div style={{ fontSize: "12.5px", color: selectedTabIds.size < 2 ? "#dc2626" : "#475569" }}>
            {selectedTabIds.size < 2 ? (
              <span>⚠️ Please select at least 2 sequences to run alignment</span>
            ) : (
              <span>
                <strong>{selectedTabIds.size}</strong> sequences will be aligned into a new tab
              </span>
            )}
          </div>
          <div style={{ display: "flex", gap: "8px" }}>
            <button
              type="button"
              className="seq-align-btn-secondary"
              onClick={onClose}
              disabled={isRunning}
            >
              Cancel
            </button>
            <button
              type="button"
              className="seq-align-btn-primary"
              disabled={selectedTabIds.size < 2 || isRunning}
              onClick={handleStartAlignment}
            >
              {isRunning ? (
                <>
                  <span className="seq-align-spinner" />
                  Running Alignment...
                </>
              ) : (
                <>
                  <span>🔗</span>
                  Run Alignment
                </>
              )}
            </button>
          </div>
        </div>
      </div>
      {showMusclePrompt && (
        <ExternalToolsDialog
          isOpen={true}
          focusToolId="muscle"
          onClose={() => setShowMusclePrompt(false)}
          onInstalled={async () => {
            setShowMusclePrompt(false);
            try {
              const core = await import("@tauri-apps/api/core");
              const caps = await core.invoke("get_aligner_capabilities");
              if (caps) setCapabilities(caps);
            } catch {
              // ignore
            }
            await executeAlignment("muscle");
          }}
          fallbackLabel="Continue with Built-in BioMSA"
          onContinueFallback={async () => {
            setShowMusclePrompt(false);
            setAlignmentMode("biomsa");
            await executeAlignment("biomsa");
          }}
        />
      )}
    </div>
  );
}
