/**
 * CloningPrimerStudioDialog.jsx
 * Consolidated Cloning & Primer Studio Hub:
 *   Mode 1: Primer3 Primer Designer (qPCR, Cloning Overhangs, Seq Walk, QC, Custom)
 *   Mode 2: 4-Step Cloning Wizard (Digest -> Insert -> Primers -> Clone)
 * Preserves inactive mode state via CSS display hiding and supports per-tab drafts
 * plus one-click primer handoff from Cloning Wizard into Primer Designer QC.
 */
import React, { useState, useEffect, useCallback, useRef } from "react";
import PrimerDesignDialog from "./PrimerDesignDialog.jsx";
import CloningWizardPanel from "./CloningWizardPanel.jsx";

export default function CloningPrimerStudioDialog({
  isOpen,
  initialMode = "primer", // "primer" | "cloning"
  onClose,
  tabs = [],
  activeTabId = null,
  sequenceData,
  initialSelection = null,
  onAddPrimers,
  onOpenCloneInTab,
}) {
  const [mode, setMode] = useState(initialMode === "cloning" ? "cloning" : "primer");
  const [handoffPrimers, setHandoffPrimers] = useState(null);
  const draftsRef = useRef(new Map());

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode === "cloning" ? "cloning" : "primer");
    }
  }, [isOpen, initialMode]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  const handleSaveDraft = useCallback(
    (tabKey, draft) => {
      draftsRef.current.set(tabKey || "default", draft);
    },
    []
  );

  const handleHandoff = useCallback((primers) => {
    setHandoffPrimers({ ...primers, token: Date.now() });
    setMode("primer");
  }, []);

  if (!isOpen) return null;

  const activeDraft = draftsRef.current.get(activeTabId || "default") || null;

  return (
    <div
      className="primer-dialog-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Cloning and Primer Studio"
      onClick={(e) => e.target === e.currentTarget && onClose?.()}
    >
      <div className="primer-dialog-card" style={{ width: 1020, height: "90vh" }}>
        <div className="primer-dialog-header">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ fontSize: 23 }}>🧬</span>
            <div>
              <h2 style={{ margin: 0, fontSize: 17.5, color: "var(--vek-text-main)", fontWeight: 700 }}>
                Cloning &amp; Primer Studio
              </h2>
              <span style={{ fontSize: 12, color: "var(--vek-text-muted)" }}>
                Primer3 Thermodynamic Design, 4-Step Gibson / T4 Cloning Wizard &amp; Junction Frame QC
              </span>
            </div>
          </div>
          <button className="primer-close-btn" onClick={onClose} title="Close" aria-label="Close dialog">
            ✕
          </button>
        </div>

        <div className="vek-hub-tabs">
          <button
            type="button"
            className={`vek-hub-tab ${mode === "primer" ? "active" : ""}`}
            onClick={() => setMode("primer")}
          >
            🧬 Primer Designer (Primer3)
          </button>
          <button
            type="button"
            className={`vek-hub-tab ${mode === "cloning" ? "active" : ""}`}
            onClick={() => setMode("cloning")}
          >
            ✂️ 4-Step Cloning Wizard
          </button>
        </div>

        <PrimerDesignDialog
          key={`primer_${activeTabId || "default"}`}
          embedded={true}
          hidden={mode !== "primer"}
          isOpen={isOpen}
          onClose={onClose}
          sequenceData={sequenceData}
          initialSelection={initialSelection}
          onAddPrimers={onAddPrimers}
          tabId={activeTabId}
          handoffPrimers={handoffPrimers}
        />

        <CloningWizardPanel
          key={`cloning_${activeTabId || "default"}`}
          isActive={mode === "cloning"}
          tabs={tabs}
          activeTabId={activeTabId}
          draft={activeDraft}
          onSaveDraft={(d) => handleSaveDraft(activeTabId || "default", d)}
          onOpenCloneInTab={(seqData) => {
            onOpenCloneInTab?.(seqData);
            onClose?.();
          }}
          onHandoffPrimersToDesigner={handleHandoff}
        />
      </div>
    </div>
  );
}
