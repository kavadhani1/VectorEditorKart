/**
 * SequencingLabDialog.jsx
 * Consolidated Sequencing QC Lab Hub:
 *   Mode 1: Sanger (.ab1) Chromatogram Viewer, Mott Trimming, Mixed Peak Calling & Alignment
 *   Mode 2: Streaming FASTQ / .fastq.gz QC Dashboard, Read Explorer & Reference Mapping
 * Coordinates canvas visibility and theme updates for crisp Light/Dark HiDPI plots.
 */
import React, { useState, useEffect } from "react";
import SangerAb1Dialog from "./SangerAb1Dialog.jsx";
import FastqInspectorDialog from "./FastqInspectorDialog.jsx";

export default function SequencingLabDialog({
  isOpen,
  initialMode = "sanger", // "sanger" | "fastq"
  resolvedTheme = "light",
  onClose,
  tabs = [],
  activeTabId = null,
  fastqInitialSource = null,
  onApplyToTab,
  onOpenNewTab,
}) {
  const [mode, setMode] = useState(initialMode === "fastq" ? "fastq" : "sanger");

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode === "fastq" ? "fastq" : "sanger");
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

  if (!isOpen) return null;

  return (
    <div
      className="primer-dialog-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Sequencing Lab (Sanger AB1 and FASTQ QC)"
      onClick={(e) => e.target === e.currentTarget && onClose?.()}
    >
      <div className="primer-dialog-card" style={{ width: 1080, height: "90vh" }}>
        <div className="primer-dialog-header">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ fontSize: 22 }}>📈</span>
            <div>
              <h2 className="auto-annotate-title">Sequencing Analysis Lab</h2>
              <div className="auto-annotate-subtitle">
                Sanger (.ab1) Chromatogram Trace Analysis &amp; Multi-Core FASTQ / .fastq.gz QC Suite
              </div>
            </div>
          </div>
          <button className="primer-close-btn" onClick={onClose} title="Close" aria-label="Close dialog">
            ✕
          </button>
        </div>

        <div className="vek-hub-tabs">
          <button
            type="button"
            className={`vek-hub-tab ${mode === "sanger" ? "active" : ""}`}
            onClick={() => setMode("sanger")}
          >
            📈 Sanger (.ab1) Trace
          </button>
          <button
            type="button"
            className={`vek-hub-tab ${mode === "fastq" ? "active" : ""}`}
            onClick={() => setMode("fastq")}
          >
            📊 FASTQ / .fastq.gz QC
          </button>
        </div>

        <SangerAb1Dialog
          embedded={true}
          hidden={mode !== "sanger"}
          resolvedTheme={resolvedTheme}
          isOpen={isOpen}
          onClose={onClose}
          tabs={tabs}
          activeTabId={activeTabId}
          onApplyToTab={onApplyToTab}
          onOpenNewTab={onOpenNewTab}
        />

        <FastqInspectorDialog
          embedded={true}
          hidden={mode !== "fastq"}
          resolvedTheme={resolvedTheme}
          isOpen={isOpen}
          onClose={onClose}
          tabs={tabs}
          activeTabId={activeTabId}
          initialSource={fastqInitialSource}
          onOpenSequenceInTab={onOpenNewTab}
        />
      </div>
    </div>
  );
}
