/**
 * Toolbar.jsx
 * Consolidated top toolbar designed for 1024px+ viewports:
 *   Left clusters: File (Open | New | Sequences ▾) · Engineering (Clone & Primers ▾ | Align) · Sequencing & Export (Seq Lab ▾ | Export)
 *   Right cluster: Topology/Length badge + Save Safety Pill (Save / Save As) + Theme Pill (Auto | Light | Dark)
 */
import React, { useState, useEffect, useRef } from "react";
import { getLiveSequenceData } from "../utils/dnaUtils.js";
import { getSourceFileInfo } from "../utils/fileHandlers.js";
import { SAMPLE_PLASMIDS } from "../utils/samplePlasmids.js";

export { getLiveSequenceData };

export default function Toolbar({
  activeTab,
  isDirty = false,
  themeMode = "system",
  onChangeThemeMode,
  onOpen,
  onNew,
  onOpenSample,
  onSave,
  onAlign,
  onDesignPrimers,
  onOpenCloningWizard,
  onOpenZeroCutters,
  onOpenConverter,
  onOpenLibrarySearch,
  onOpenAccessionFetch,
  onOpenExternalTools,
  onOpenSanger,
  onOpenFastq,
}) {
  const [openMenu, setOpenMenu] = useState(null); // null | "sources" | "engineering" | "seqlab"
  const barRef = useRef(null);

  const liveSeqData = activeTab ? getLiveSequenceData(activeTab) : null;
  const seqLen = liveSeqData?.sequence?.length || 0;
  const isCircular = liveSeqData?.circular !== false;
  const isAlignment = Boolean(liveSeqData?.isAlignment);
  const canAnnotateOrClone = Boolean(seqLen > 0 && !isAlignment);

  const sourceInfo = activeTab
    ? getSourceFileInfo({
        fileName: activeTab.name,
        sourceFileName: activeTab.sourceFileName,
        filePath: activeTab.filePath,
        isSample: activeTab.isSample,
      })
    : null;

  useEffect(() => {
    if (!openMenu) return;
    const onMouseDown = (e) => {
      if (barRef.current && !barRef.current.contains(e.target)) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === "Escape") setOpenMenu(null);
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [openMenu]);

  const toggleMenu = (id) => setOpenMenu((prev) => (prev === id ? null : id));

  const savePillState = (() => {
    if (!activeTab) return null;
    if (sourceInfo?.isReadOnlyImport || sourceInfo?.isSample) {
      return {
        tone: "info",
        text: isDirty ? "🔒 Save As (.gb)" : "🔒 Read-Only",
        title: sourceInfo.isSample
          ? "Built-in sample plasmid — click to Save As a writable GenBank (.gb) copy"
          : `Imported .${sourceInfo.ext} format — overwrite blocked; saves safely as .gb`,
      };
    }
    if (sourceInfo?.isFasta) {
      return {
        tone: isDirty ? "warning" : "clean",
        text: isDirty ? "⚠️ Save (.fasta*)" : "⚠️ FASTA (No Feats)",
        title: "FASTA files do not store features/primers — Save As GenBank (.gb) to preserve annotations",
      };
    }
    if (isDirty || activeTab.isNewBlank) {
      return {
        tone: "warning",
        text: activeTab.filePath ? "● Save" : "💾 Save As",
        title: activeTab.filePath ? `Save changes to ${activeTab.filePath} (Ctrl+S)` : "Save sequence to disk (Ctrl+S)",
      };
    }
    return {
      tone: "clean",
      text: "✓ Saved",
      title: activeTab.filePath ? `Saved at ${activeTab.filePath}` : "All changes saved",
    };
  })();

  return (
    <div className="app-toolbar" ref={barRef}>
      {/* Group 1: File & Sequence Sources */}
      <button className="toolbar-btn" onClick={onOpen} title="Open sequence file (Ctrl+O)">
        <span className="toolbar-icon">📂</span> Open
      </button>

      <button className="toolbar-btn" onClick={onNew} title="Create new blank sequence tab (Ctrl+T)">
        <span className="toolbar-icon">✨</span> New
      </button>

      <div className="vek-toolbar-menu-wrap">
        <button
          type="button"
          className={`toolbar-btn ${openMenu === "sources" ? "active" : ""}`}
          onClick={() => toggleMenu("sources")}
          title="Search local SQLite library, fetch NCBI/iGEM accessions, or open built-in plasmids"
        >
          <span className="toolbar-icon">🔍</span> Sources ▾
        </button>
        {openMenu === "sources" && (
          <div className="vek-toolbar-dropdown">
            <button
              type="button"
              className="vek-toolbar-dropdown-item"
              onClick={() => {
                setOpenMenu(null);
                onOpenLibrarySearch?.();
              }}
            >
              <span>🗄️</span> Local SQLite Library (Ctrl+Shift+F)
            </button>
            <button
              type="button"
              className="vek-toolbar-dropdown-item"
              onClick={() => {
                setOpenMenu(null);
                onOpenAccessionFetch?.();
              }}
            >
              <span>🌐</span> Fetch NCBI / iGEM (Ctrl+Shift+G)
            </button>
            <button
              type="button"
              className="vek-toolbar-dropdown-item"
              onClick={() => {
                setOpenMenu(null);
                onOpenExternalTools?.();
              }}
            >
              <span>🧰</span> External Tools & Databases…
            </button>
            <div className="vek-dropdown-sep" />
            {SAMPLE_PLASMIDS.map((p) => (
              <button
                key={p.id}
                type="button"
                className="vek-toolbar-dropdown-item"
                onClick={() => {
                  setOpenMenu(null);
                  onOpenSample?.(p);
                }}
              >
                <span>{p.icon}</span>
                <span>Sample: {p.displayName}</span>
                <span style={{ marginLeft: "auto", fontSize: 10.5, color: "var(--vek-text-muted)" }}>
                  {(p.size / 1000).toFixed(1)} kb
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="toolbar-separator" />

      {/* Group 2: Cloning & Alignment Engineering */}
      <div className="vek-toolbar-menu-wrap">
        <button
          type="button"
          className={`toolbar-btn ${openMenu === "engineering" ? "active" : ""}`}
          disabled={!canAnnotateOrClone}
          onClick={() => toggleMenu("engineering")}
          title="Design Primer3 primers or assemble constructs with the 4-Step Cloning Wizard"
        >
          <span className="toolbar-icon">🧬</span> Clone ▾
        </button>
        {openMenu === "engineering" && (
          <div className="vek-toolbar-dropdown">
            <button
              type="button"
              className="vek-toolbar-dropdown-item"
              disabled={!canAnnotateOrClone}
              onClick={() => {
                setOpenMenu(null);
                onDesignPrimers?.();
              }}
            >
              <span>🧬</span> Primer3 Primer Designer
            </button>
            <button
              type="button"
              className="vek-toolbar-dropdown-item"
              disabled={!canAnnotateOrClone}
              onClick={() => {
                setOpenMenu(null);
                onOpenCloningWizard?.();
              }}
            >
              <span>✂️</span> 4-Step Cloning Wizard (Gibson / T4)
            </button>
            <button
              type="button"
              className="vek-toolbar-dropdown-item"
              disabled={!canAnnotateOrClone || Boolean(liveSeqData?.isProtein)}
              onClick={() => {
                setOpenMenu(null);
                onOpenZeroCutters?.();
              }}
            >
              <span>🚫</span> Zero-Cutter Enzymes (0 Cuts)
            </button>
          </div>
        )}
      </div>

      <button
        className="toolbar-btn"
        onClick={onAlign}
        title="Align sequences with MUSCLE, BioMSA, MAFFT, Clustal Omega, or Pairwise NW/SW/Semiglobal"
      >
        <span className="toolbar-icon">🔗</span> Align
      </button>

      <div className="toolbar-separator" />

      {/* Group 3: Sequencing Lab & Format Export */}
      <div className="vek-toolbar-menu-wrap">
        <button
          type="button"
          className={`toolbar-btn ${openMenu === "seqlab" ? "active" : ""}`}
          onClick={() => toggleMenu("seqlab")}
          title="Sanger .ab1 Trace Analyzer & FASTQ QC Dashboard"
        >
          <span className="toolbar-icon">📈</span> Seq Lab ▾
        </button>
        {openMenu === "seqlab" && (
          <div className="vek-toolbar-dropdown">
            <button
              type="button"
              className="vek-toolbar-dropdown-item"
              onClick={() => {
                setOpenMenu(null);
                onOpenSanger?.();
              }}
            >
              <span>📈</span> Sanger (.ab1) Chromatogram Trace
            </button>
            <button
              type="button"
              className="vek-toolbar-dropdown-item"
              onClick={() => {
                setOpenMenu(null);
                onOpenFastq?.();
              }}
            >
              <span>📊</span> FASTQ / .fastq.gz QC Inspector
            </button>
          </div>
        )}
      </div>

      <button
        className="toolbar-btn"
        onClick={onOpenConverter}
        title="Convert or batch export files (GFF3, GenBank, BED, FASTA, etc.)"
      >
        <span className="toolbar-icon">🔄</span> Export
      </button>

      {/* Right Utility Cluster: Sequence status, Save safety pill & Theme switcher */}
      <div style={{ flex: 1 }} />

      {activeTab && !isAlignment && seqLen > 0 && (
        <span
          className="vek-toolbar-seq-badge"
          style={{
            fontSize: "11px",
            color: "var(--ove-text-muted)",
            marginRight: "6px",
            fontWeight: 500,
            whiteSpace: "nowrap",
          }}
        >
          {isCircular ? "⭕ Circular" : "📏 Linear"} · {seqLen.toLocaleString()} bp
        </span>
      )}

      {savePillState && (
        <button
          type="button"
          className={`vek-save-pill ${savePillState.tone}`}
          style={{ marginRight: "8px" }}
          onClick={() => onSave?.(activeTab)}
          title={savePillState.title}
        >
          {savePillState.text}
        </button>
      )}

      <div className="vek-theme-pill" role="group" aria-label="Color theme">
        {[
          { id: "system", label: "Auto", title: "Follow system Light/Dark preference" },
          { id: "light", label: "☀️", title: "SnapGene Light theme" },
          { id: "dark", label: "🌙", title: "SnapGene Dark theme" },
        ].map((opt) => (
          <button
            key={opt.id}
            type="button"
            className={`vek-theme-opt ${themeMode === opt.id ? "active" : ""}`}
            onClick={() => onChangeThemeMode?.(opt.id)}
            title={opt.title}
            aria-pressed={themeMode === opt.id}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
}
