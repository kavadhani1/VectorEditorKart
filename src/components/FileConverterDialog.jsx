/**
 * FileConverterDialog.jsx
 *
 * Comprehensive Bioinformatics Format Converter & Exporter:
 *  - Converts open tabs (live edited sequence, features, primers, alignments) or disk files
 *  - Supports GFF3, GFF2, GTF, BED, GenBank, EMBL, FASTA, TSV, CSV, JSON, ClustalW, PHYLIP, Stockholm
 *  - Live formatted preview with Copy & native Save As
 *  - Batch File Converter supporting multi-file selection and directory export
 */
import React, { useState, useEffect, useMemo, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { BIO_FORMATS, convertBioData } from "../utils/bioConverters.js";
import { getLiveSequenceData } from "../utils/dnaUtils.js";
import { parseFilePath, promptAndSaveSequence, wouldLoseAnnotationsInFormat } from "../utils/fileHandlers.js";

const FORMAT_CATEGORIES = [
  "Annotation Track",
  "Sequence + Annotations",
  "Sequence Only",
  "Table / Spreadsheet",
  "Structured Data",
  "Multiple Sequence Alignment",
];

export default function FileConverterDialog({
  isOpen,
  onClose,
  tabs = [],
  activeTabId = null,
}) {
  const [mode, setMode] = useState("single"); // "single" | "batch"
  const [selectedTabId, setSelectedTabId] = useState("");
  const [externalSeqData, setExternalSeqData] = useState(null);
  const [targetFormat, setTargetFormat] = useState("gff3");

  // Options
  const [seqidOverride, setSeqidOverride] = useState("");
  const [sourceTag, setSourceTag] = useState("VectorEditorKart");
  const [includeFastaInGff3, setIncludeFastaInGff3] = useState(true);
  const [includePrimers, setIncludePrimers] = useState(true);
  const [includeParts, setIncludeParts] = useState(true);
  const [mapSoTerms, setMapSoTerms] = useState(true);
  const [includeBedHeader, setIncludeBedHeader] = useState(true);

  // Preview state
  const [conversionResult, setConversionResult] = useState(null);
  const [converting, setConverting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [copied, setCopied] = useState(false);
  const [saveMessage, setSaveMessage] = useState("");

  // Batch state
  const [batchFiles, setBatchFiles] = useState([]); // { path, name, status, message }
  const [batchFormat, setBatchFormat] = useState("gff3");
  const [outputDir, setOutputDir] = useState("");
  const [batchRunning, setBatchRunning] = useState(false);

  // Initialize selected tab when dialog opens
  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg("");
    setSaveMessage("");
    setCopied(false);

    if (activeTabId && tabs.some((t) => t.id === activeTabId)) {
      setSelectedTabId(activeTabId);
      setExternalSeqData(null);
    } else if (tabs.length > 0) {
      setSelectedTabId(tabs[0].id);
      setExternalSeqData(null);
    } else {
      setSelectedTabId("");
    }
  }, [isOpen, activeTabId, tabs]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape" && !batchRunning) {
        onClose?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, batchRunning, onClose]);

  const activeSourceData = useMemo(() => {
    if (selectedTabId === "__external__" && externalSeqData) {
      return externalSeqData;
    }
    const tab = tabs.find((t) => t.id === selectedTabId);
    if (!tab) return externalSeqData || null;
    return getLiveSequenceData(tab) || tab.sequenceData || null;
  }, [selectedTabId, externalSeqData, tabs]);

  const isAlignmentSource = !!activeSourceData?.isAlignment;
  const fastaLossInfo = useMemo(
    () => wouldLoseAnnotationsInFormat(activeSourceData, targetFormat),
    [activeSourceData, targetFormat]
  );

  // Ensure selected targetFormat matches source type (sequence vs alignment)
  useEffect(() => {
    if (!isOpen || !activeSourceData) return;
    const fmtObj = BIO_FORMATS.find((f) => f.id === targetFormat);
    if (isAlignmentSource) {
      if (!fmtObj?.supportsAlignment) {
        setTargetFormat("clustal");
      }
    } else {
      if (!fmtObj?.supportsSequence) {
        setTargetFormat("gff3");
      }
    }
  }, [isOpen, isAlignmentSource, targetFormat, activeSourceData]);

  // Available formats filtered for current source type
  const availableFormats = useMemo(() => {
    return BIO_FORMATS.filter((f) =>
      isAlignmentSource ? f.supportsAlignment : f.supportsSequence
    );
  }, [isAlignmentSource]);

  const conversionOptions = useMemo(
    () => ({
      source: sourceTag || "VectorEditorKart",
      seqid: seqidOverride.trim() || null,
      includeFastaInGff3,
      includePrimers,
      includeParts,
      mapSoTerms,
      includeBedHeader,
      lineWidth: 80,
    }),
    [
      sourceTag,
      seqidOverride,
      includeFastaInGff3,
      includePrimers,
      includeParts,
      mapSoTerms,
      includeBedHeader,
    ]
  );

  // Live conversion whenever source, format, or options change
  useEffect(() => {
    if (!isOpen || mode !== "single" || !activeSourceData) {
      if (!activeSourceData) setConversionResult(null);
      return;
    }
    let cancelled = false;
    setConverting(true);
    setErrorMsg("");

    convertBioData(activeSourceData, targetFormat, conversionOptions)
      .then((res) => {
        if (!cancelled) {
          setConversionResult(res);
          setConverting(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(String(err));
          setConversionResult(null);
          setConverting(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, mode, activeSourceData, targetFormat, conversionOptions]);

  const handleLoadExternalSingleFile = useCallback(async () => {
    try {
      const paths = await invoke("prompt_open_files_for_conversion");
      if (paths && paths.length > 0) {
        const parsed = await parseFilePath(paths[0]);
        if (parsed) {
          setExternalSeqData(parsed);
          setSelectedTabId("__external__");
          setSaveMessage("");
        } else {
          setErrorMsg(`Could not parse sequence file: ${paths[0]}`);
        }
      }
    } catch (err) {
      setErrorMsg(`Failed to open file: ${err}`);
    }
  }, []);

  const handleCopy = useCallback(async () => {
    if (!conversionResult?.content) return;
    try {
      await navigator.clipboard.writeText(conversionResult.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setErrorMsg("Could not access clipboard.");
    }
  }, [conversionResult]);

  const handleSaveSingle = useCallback(async () => {
    if (!activeSourceData || !conversionResult) return;
    setSaveMessage("");
    const ext = conversionResult.extension || targetFormat;
    const saved = await promptAndSaveSequence(activeSourceData, ext, {
      conversionOptions,
      lockKey: "converter",
    });
    if (saved) {
      setSaveMessage(`Saved to ${saved}`);
    }
  }, [activeSourceData, conversionResult, targetFormat, conversionOptions]);

  // ── Batch Conversion Handlers ───────────────────────────────────────────
  const handleAddBatchFiles = useCallback(async () => {
    try {
      const paths = await invoke("prompt_open_files_for_conversion");
      if (paths && paths.length > 0) {
        setBatchFiles((prev) => {
          const existing = new Set(prev.map((f) => f.path));
          const additions = paths
            .filter((p) => !existing.has(p))
            .map((p) => ({
              path: p,
              name: p.split(/[/\\]/).pop() || p,
              kind: "file",
              status: "ready",
              message: "Queued",
            }));
          return [...prev, ...additions];
        });
      }
    } catch (err) {
      setErrorMsg(`Error picking files: ${err}`);
    }
  }, []);

  const handleAddOpenTabsToBatch = useCallback(() => {
    const validTabs = tabs.filter((t) => !t.sequenceData?.isAlignment && (getLiveSequenceData(t)?.sequence || "").length > 0);
    const skippedAlignmentCount = tabs.filter((t) => t.sequenceData?.isAlignment).length;
    setErrorMsg("");
    setSaveMessage("");
    setBatchFiles((prev) => {
      const existing = new Set(prev.map((f) => f.path));
      const additions = validTabs
        .filter((t) => !existing.has(`tab://${t.id}`))
        .map((t) => ({
          path: `tab://${t.id}`,
          tabId: t.id,
          name: t.name || "Untitled",
          kind: "tab",
          status: "ready",
          message: "Open tab (live edits)",
        }));
      if (skippedAlignmentCount > 0) {
        if (additions.length === 0 && validTabs.length === 0) {
          setErrorMsg(`${skippedAlignmentCount} open alignment tab(s) skipped: batch mode converts single-sequence tabs/files only (use Single Preview for alignment formats).`);
        } else {
          setSaveMessage(`Skipped ${skippedAlignmentCount} alignment tab(s) (batch mode converts sequences only).`);
        }
      }
      return [...prev, ...additions];
    });
  }, [tabs]);

  const handleChooseOutputDir = useCallback(async () => {
    try {
      const dir = await invoke("prompt_select_output_dir");
      if (dir) setOutputDir(dir);
    } catch (err) {
      setErrorMsg(`Could not select output folder: ${err}`);
    }
  }, []);

  const handleRunBatch = useCallback(async () => {
    if (batchFiles.length === 0) {
      setErrorMsg("Please add at least one file or open tab to convert.");
      return;
    }
    if (!outputDir) {
      setErrorMsg("Please choose an output directory.");
      return;
    }

    setBatchRunning(true);
    setErrorMsg("");

    const fmtMeta = BIO_FORMATS.find((f) => f.id === batchFormat);
    const outExt = fmtMeta?.extension || batchFormat;

    const updated = [...batchFiles];
    for (let i = 0; i < updated.length; i++) {
      const item = updated[i];
      updated[i] = { ...item, status: "running", message: "Converting..." };
      setBatchFiles([...updated]);

      try {
        let seqData = null;
        if (item.kind === "tab") {
          const tab = tabs.find((t) => t.id === item.tabId);
          seqData = getLiveSequenceData(tab) || tab?.sequenceData;
        } else {
          seqData = await parseFilePath(item.path);
        }

        if (!seqData) {
          updated[i] = { ...item, status: "error", message: "Failed to parse input file" };
          setBatchFiles([...updated]);
          continue;
        }

        const conv = await convertBioData(seqData, batchFormat, conversionOptions);
        const baseName = item.name.replace(/\.[^/.]+$/, "").replace(/[\\/:*?"<>|]/g, "_");
        const sep = outputDir.includes("\\") ? "\\" : "/";
        const outPath = `${outputDir.replace(/[\\/]$/, "")}${sep}${baseName}.${conv.extension || outExt}`;

        await invoke("save_file_direct", { path: outPath, content: conv.content });
        updated[i] = {
          ...item,
          status: "done",
          message: `${conv.record_count} records -> ${baseName}.${conv.extension || outExt}`,
        };
      } catch (err) {
        updated[i] = { ...item, status: "error", message: String(err) };
      }
      setBatchFiles([...updated]);
    }

    setBatchRunning(false);
  }, [batchFiles, outputDir, batchFormat, tabs, conversionOptions]);

  if (!isOpen) return null;

  const selectedFmtMeta = BIO_FORMATS.find((f) => f.id === targetFormat);
  const previewText = conversionResult?.content || "";
  const previewLines = previewText.split("\n");
  const isTruncated = previewLines.length > 250;
  const displayedPreview = isTruncated
    ? previewLines.slice(0, 250).join("\n") + `\n... (${previewLines.length - 250} more lines truncated in preview)`
    : previewText;

  return (
    <div
      className="converter-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Bioinformatics format converter"
      onClick={(e) => e.target === e.currentTarget && !batchRunning && onClose()}
    >
      <div className="converter-modal">
        {/* Header */}
        <div className="converter-header">
          <div>
            <h2 className="converter-title">🔄 Bioinformatics Format Converter</h2>
            <p className="converter-subtitle">
              Convert sequences, annotations, primers, and alignments to GFF3, GFF2, GTF, BED, EMBL, GenBank, FASTA, TSV/CSV, ClustalW, PHYLIP &amp; Stockholm
            </p>
          </div>
          <button
            className="converter-close-btn"
            onClick={() => !batchRunning && onClose()}
            disabled={batchRunning}
            title="Close"
            aria-label="Close dialog"
          >
            ✕
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="converter-mode-bar">
          <button
            className={`converter-mode-tab ${mode === "single" ? "active" : ""}`}
            onClick={() => setMode("single")}
          >
            📄 Single Sequence / Live Preview
          </button>
          <button
            className={`converter-mode-tab ${mode === "batch" ? "active" : ""}`}
            onClick={() => setMode("batch")}
          >
            📦 Batch File Converter ({batchFiles.length})
          </button>
        </div>

        {errorMsg && (
          <div className="converter-error-banner">
            ⚠️ {errorMsg}
          </div>
        )}

        {saveMessage && (
          <div className="converter-success-banner">
            ✅ {saveMessage}
          </div>
        )}

        {/* Body */}
        {mode === "single" ? (
          <div className="converter-body-single">
            {/* Left Column: Source, Format Cards, Options */}
            <div className="converter-left-col">
              {/* Source selector */}
              <div className="converter-section">
                <label className="converter-label">Source Sequence or Alignment</label>
                <div style={{ display: "flex", gap: 6 }}>
                  <select
                    className="converter-select"
                    value={selectedTabId}
                    onChange={(e) => {
                      setSelectedTabId(e.target.value);
                      setSaveMessage("");
                    }}
                  >
                    {tabs.length === 0 && !externalSeqData && (
                      <option value="">No open tabs — load a file →</option>
                    )}
                    {tabs.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.sequenceData?.isAlignment ? "🔗 " : "🧬 "}
                        {t.name} ({(getLiveSequenceData(t)?.sequence?.length || 0).toLocaleString()} bp)
                      </option>
                    ))}
                    {externalSeqData && (
                      <option value="__external__">
                        📁 {externalSeqData.name || "Loaded File"} ({(externalSeqData.sequence?.length || 0).toLocaleString()} bp)
                      </option>
                    )}
                  </select>
                  <button
                    className="converter-btn-secondary"
                    onClick={handleLoadExternalSingleFile}
                    title="Browse sequence file from disk"
                  >
                    📂 Browse…
                  </button>
                </div>
              </div>

              {/* Target Format Grid */}
              <div className="converter-section">
                <label className="converter-label">Target Output Format</label>
                <div className="converter-format-groups">
                  {FORMAT_CATEGORIES.map((cat) => {
                    const fmts = availableFormats.filter((f) => f.category === cat);
                    if (fmts.length === 0) return null;
                    return (
                      <div key={cat} className="converter-format-group">
                        <div className="converter-group-heading">{cat}</div>
                        <div className="converter-format-pills">
                          {fmts.map((f) => (
                            <button
                              key={f.id}
                              type="button"
                              className={`converter-format-pill ${targetFormat === f.id ? "active" : ""}`}
                              onClick={() => {
                                setTargetFormat(f.id);
                                setSaveMessage("");
                              }}
                              title={f.description}
                            >
                              <span className="pill-name">{f.name}</span>
                              <span className="pill-ext">.{f.extension}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
                {selectedFmtMeta && (
                  <div className="converter-format-desc">
                    <strong>{selectedFmtMeta.fullName}:</strong> {selectedFmtMeta.description}
                  </div>
                )}
              </div>

              {/* Format Options (scoped to options supported by targetFormat) */}
              {!isAlignmentSource && targetFormat !== "json" && (
                <div className="converter-section">
                  <label className="converter-label">Conversion Options</label>
                  <div className="converter-options-grid">
                    <div>
                      <span className="opt-sublabel">SeqID / Chromosome</span>
                      <input
                        type="text"
                        className="converter-input"
                        placeholder={activeSourceData?.name || "auto"}
                        value={seqidOverride}
                        onChange={(e) => setSeqidOverride(e.target.value)}
                      />
                    </div>
                    {["gff3", "gff", "gtf", "genbank"].includes(targetFormat) && (
                      <div>
                        <span className="opt-sublabel">
                          {targetFormat === "genbank" ? "Keywords / Source Tag" : "GFF / GTF Source"}
                        </span>
                        <input
                          type="text"
                          className="converter-input"
                          value={sourceTag}
                          onChange={(e) => setSourceTag(e.target.value)}
                        />
                      </div>
                    )}
                  </div>
                  {["gff3", "gff", "gtf", "bed", "genbank", "embl", "tsv", "csv"].includes(targetFormat) && (
                    <div className="converter-checkbox-list">
                      <label className="converter-checkbox">
                        <input
                          type="checkbox"
                          checked={includePrimers}
                          onChange={(e) => setIncludePrimers(e.target.checked)}
                        />
                        Include primers (<code>primer_bind</code>)
                      </label>
                      <label className="converter-checkbox">
                        <input
                          type="checkbox"
                          checked={includeParts}
                          onChange={(e) => setIncludeParts(e.target.checked)}
                        />
                        Include parts / engineered regions
                      </label>
                      {targetFormat === "gff3" && (
                        <>
                          <label className="converter-checkbox">
                            <input
                              type="checkbox"
                              checked={includeFastaInGff3}
                              onChange={(e) => setIncludeFastaInGff3(e.target.checked)}
                            />
                            Append <code>##FASTA</code> sequence block
                          </label>
                          <label className="converter-checkbox">
                            <input
                              type="checkbox"
                              checked={mapSoTerms}
                              onChange={(e) => setMapSoTerms(e.target.checked)}
                            />
                            Map feature types to Sequence Ontology (SO) terms
                          </label>
                        </>
                      )}
                      {targetFormat === "bed" && (
                        <label className="converter-checkbox">
                          <input
                            type="checkbox"
                            checked={includeBedHeader}
                            onChange={(e) => setIncludeBedHeader(e.target.checked)}
                          />
                          Include UCSC <code>track</code> header line
                        </label>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Right Column: Live Output Preview */}
            <div className="converter-right-col">
              <div className="converter-preview-header">
                <span className="converter-label" style={{ margin: 0 }}>
                  Output Preview {conversionResult ? `(.${conversionResult.extension})` : ""}
                </span>
                {conversionResult && (
                  <span className="converter-stats-badge">
                    {conversionResult.record_count} records · {conversionResult.line_count.toLocaleString()} lines ·{" "}
                    {(conversionResult.byte_size / 1024).toFixed(1)} KB
                  </span>
                )}
              </div>

              {fastaLossInfo.losesAnnotations && (
                <div className="vek-loss-banner" style={{ marginBottom: 8 }}>
                  <span>⚠️</span>
                  <div>
                    <strong>Annotation-Loss Warning:</strong>{" "}
                    <code>.{targetFormat}</code> stores sequence bases only. Exporting will omit{" "}
                    <b>{fastaLossInfo.totalAnnotations}</b> annotation(s) (
                    {fastaLossInfo.counts.features} features, {fastaLossInfo.counts.primers} primers). Select{" "}
                    <b>GenBank (.gb)</b> or <b>GFF3</b> to preserve them.
                  </div>
                </div>
              )}

              <pre className="converter-preview-box">
                {converting
                  ? "Converting..."
                  : activeSourceData
                  ? displayedPreview || "(Empty output)"
                  : "Open a sequence tab or click Browse… to preview converted output."}
              </pre>

              <div className="converter-preview-actions">
                <button
                  className="converter-btn-secondary"
                  onClick={handleCopy}
                  disabled={!conversionResult?.content}
                >
                  {copied ? "✅ Copied!" : "📋 Copy Output"}
                </button>
                <button
                  className="converter-btn-primary"
                  onClick={handleSaveSingle}
                  disabled={!conversionResult?.content}
                >
                  💾 Save Converted File…
                </button>
              </div>
            </div>
          </div>
        ) : (
          /* Batch File Converter Mode */
          <div className="converter-body-batch">
            <div className="converter-batch-controls">
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <button className="converter-btn-primary" onClick={handleAddBatchFiles} disabled={batchRunning}>
                  📂 Add Files from Disk…
                </button>
                <button
                  className="converter-btn-secondary"
                  onClick={handleAddOpenTabsToBatch}
                  disabled={batchRunning || tabs.length === 0}
                >
                  📑 Add Open Sequence Tabs
                </button>
                <button
                  className="converter-btn-secondary"
                  onClick={() => setBatchFiles([])}
                  disabled={batchRunning || batchFiles.length === 0}
                >
                  🗑️ Clear List
                </button>
              </div>

              <div className="converter-batch-target-row">
                <div style={{ flex: "0 0 220px" }}>
                  <label className="converter-label">Target Format</label>
                  <select
                    className="converter-select"
                    value={batchFormat}
                    onChange={(e) => setBatchFormat(e.target.value)}
                    disabled={batchRunning}
                  >
                    {BIO_FORMATS.filter((f) => f.supportsSequence).map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.fullName}
                      </option>
                    ))}
                  </select>
                </div>

                <div style={{ flex: 1 }}>
                  <label className="converter-label">Output Folder</label>
                  <div style={{ display: "flex", gap: 6 }}>
                    <input
                      type="text"
                      className="converter-input"
                      readOnly
                      placeholder="Select destination directory..."
                      value={outputDir}
                    />
                    <button
                      className="converter-btn-secondary"
                      onClick={handleChooseOutputDir}
                      disabled={batchRunning}
                    >
                      📁 Choose Folder…
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div className="converter-batch-table-wrap">
              {batchFiles.length === 0 ? (
                <div className="converter-batch-empty">
                  No files queued yet. Click <strong>Add Files from Disk…</strong> (supports GenBank, FASTA, GFF3, GFF2, GTF, BED, EMBL, SnapGene .dna, BioJSON) or add open tabs.
                </div>
              ) : (
                <table className="converter-batch-table">
                  <thead>
                    <tr>
                      <th>Source</th>
                      <th>Status</th>
                      <th>Details</th>
                      <th style={{ width: 60 }}>Remove</th>
                    </tr>
                  </thead>
                  <tbody>
                    {batchFiles.map((bf, idx) => (
                      <tr key={bf.path}>
                        <td title={bf.path}>{bf.name}</td>
                        <td>
                          <span className={`batch-status-badge status-${bf.status}`}>
                            {bf.status === "done"
                              ? "✅ Done"
                              : bf.status === "error"
                              ? "❌ Error"
                              : bf.status === "running"
                              ? "⏳ Working"
                              : "Ready"}
                          </span>
                        </td>
                        <td className="batch-msg-cell">{bf.message}</td>
                        <td>
                          <button
                            className="batch-remove-btn"
                            onClick={() => setBatchFiles((prev) => prev.filter((_, i) => i !== idx))}
                            disabled={batchRunning}
                            title="Remove"
                          >
                            ✕
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="converter-preview-actions" style={{ justifyContent: "flex-end" }}>
              <button
                className="converter-btn-primary"
                onClick={handleRunBatch}
                disabled={batchRunning || batchFiles.length === 0 || !outputDir}
              >
                {batchRunning ? "⏳ Converting Batch..." : `⚡ Convert ${batchFiles.length} File(s)`}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
