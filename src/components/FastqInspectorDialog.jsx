/**
 * FastqInspectorDialog.jsx
 *
 * High-speed FASTQ / .fastq.gz QC Dashboard, Read Explorer & Reference Mapper:
 *  - Desktop: Multi-core Rust streaming (`flate2` + `rayon`) via Tauri IPC
 *  - Browser preview fallback: DecompressionStream("gzip") + pure-JS inspector
 *  - HiDPI Canvas visualizations: Per-base Phred Quality Boxplot + Read Length/GC histograms + Ref Coverage
 */
import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  inspectFastqJs,
  queryFastqReadsJs,
  mapFastqReadsToRefJs,
} from "../utils/fastqInspector.js";

function hasTauriIpc() {
  return (
    typeof window !== "undefined" &&
    typeof window.__TAURI_INTERNALS__?.invoke === "function"
  );
}

function QualityBoxplotCanvas({ bins, isDark = false, isVisible = true }) {
  const canvasRef = useRef(null);
  const wrapRef = useRef(null);
  const [hoverBin, setHoverBin] = useState(null);
  const [resizeTick, setResizeTick] = useState(0);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setResizeTick((t) => t + 1));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!isVisible) return;
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap || !bins?.length) return;

    const width = Math.max(360, wrap.clientWidth);
    const height = 220;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const padL = 38;
    const padR = 14;
    const padT = 14;
    const padB = 28;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const maxQ = 44;

    const yOfQ = (q) => padT + plotH - (Math.min(maxQ, Math.max(0, q)) / maxQ) * plotH;

    // QC bands (<20 red, 20-28 amber, >=28 green)
    ctx.fillStyle = "rgba(220, 38, 38, 0.08)";
    ctx.fillRect(padL, yOfQ(20), plotW, yOfQ(0) - yOfQ(20));
    ctx.fillStyle = "rgba(217, 119, 6, 0.09)";
    ctx.fillRect(padL, yOfQ(28), plotW, yOfQ(20) - yOfQ(28));
    ctx.fillStyle = "rgba(22, 163, 74, 0.08)";
    ctx.fillRect(padL, yOfQ(maxQ), plotW, yOfQ(28) - yOfQ(maxQ));

    // Grid & Y labels
    ctx.font = "10px ui-monospace, monospace";
    ctx.textAlign = "right";
    for (const qVal of [0, 10, 20, 30, 40]) {
      const y = yOfQ(qVal);
      ctx.strokeStyle = qVal === 20 || qVal === 30 ? (isDark ? "#64748b" : "#94a3b8") : (isDark ? "#334155" : "#e2e8f0");
      ctx.lineWidth = qVal === 20 ? 1 : 0.7;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();
      ctx.fillStyle = isDark ? "#cbd5e1" : "#475569";
      ctx.fillText(`Q${qVal}`, padL - 5, y + 3);
    }

    const n = bins.length;
    const colW = plotW / n;
    const boxW = Math.max(2, Math.min(12, colW * 0.65));

    // Whiskers & IQR boxes
    let lastLabelX = -Infinity;
    for (let i = 0; i < n; i++) {
      const b = bins[i];
      const cx = padL + (i + 0.5) * colW;

      ctx.strokeStyle = "#64748b";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, yOfQ(b.p10));
      ctx.lineTo(cx, yOfQ(b.p90));
      ctx.stroke();

      const yTop = yOfQ(b.q75);
      const yBot = yOfQ(b.q25);
      ctx.fillStyle = b.median >= 28 ? "rgba(37, 99, 235, 0.45)" : b.median >= 20 ? "rgba(217, 119, 6, 0.55)" : "rgba(220, 38, 38, 0.55)";
      ctx.fillRect(cx - boxW / 2, yTop, boxW, Math.max(1.5, yBot - yTop));

      const isStep = i % Math.max(1, Math.ceil(n / 9)) === 0;
      const isLast = i === n - 1;
      if ((isStep && cx - lastLabelX >= 42) || (isLast && cx - lastLabelX >= 36)) {
        ctx.fillStyle = isDark ? "#cbd5e1" : "#475569";
        ctx.textAlign = isLast ? "right" : "center";
        ctx.fillText(b.label, isLast ? Math.min(width - 4, cx + boxW / 2) : cx, height - 8);
        lastLabelX = cx;
      }
    }

    // Mean Q trend line
    ctx.strokeStyle = isDark ? "#38bdf8" : "#1d4ed8";
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const cx = padL + (i + 0.5) * colW;
      const cy = yOfQ(bins[i].meanQ);
      if (i === 0) ctx.moveTo(cx, cy);
      else ctx.lineTo(cx, cy);
    }
    ctx.stroke();
  }, [bins, resizeTick, isDark, isVisible]);

  return (
    <div ref={wrapRef} className="sanger-canvas-wrap">
      <canvas
        ref={canvasRef}
        className="sanger-canvas"
        onMouseMove={(e) => {
          const canvas = canvasRef.current;
          if (!canvas || !bins?.length) return;
          const rect = canvas.getBoundingClientRect();
          const relX = e.clientX - rect.left - 38;
          const plotW = rect.width - 52;
          if (relX < 0 || relX > plotW) return setHoverBin(null);
          const idx = Math.min(bins.length - 1, Math.max(0, Math.floor((relX / plotW) * bins.length)));
          setHoverBin(bins[idx]);
        }}
        onMouseLeave={() => setHoverBin(null)}
      />
      <div className="sanger-legend-row">
        <span>Blue boxes = IQR (Q25–Q75) · Whiskers = p10–p90 · Line = Mean Q</span>
        {hoverBin && (
          <span className="sanger-hover-readout">
            Pos <b>{hoverBin.label}</b> · Mean <b>Q{hoverBin.meanQ}</b> (Med Q{hoverBin.median}) · A:{hoverBin.pctA}% C:{hoverBin.pctC}% G:{hoverBin.pctG}% T:{hoverBin.pctT}%
          </span>
        )}
      </div>
    </div>
  );
}

function BarHistogramCanvas({
  items,
  valueKey,
  labelKey,
  barColor = "#2563eb",
  height = 145,
  unitSuffix = "",
  isDark = false,
  isVisible = true,
}) {
  const canvasRef = useRef(null);
  const wrapRef = useRef(null);
  const [resizeTick, setResizeTick] = useState(0);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setResizeTick((t) => t + 1));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!isVisible) return;
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap || !items?.length) return;

    const width = Math.max(240, wrap.clientWidth);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const maxVal = Math.max(1, ...items.map((d) => Number(d[valueKey] || 0)));
    const padL = 10;
    const padR = 10;
    const padT = 16;
    const padB = 22;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const step = plotW / items.length;
    const barW = Math.max(2, step * 0.78);

    ctx.font = "9.5px ui-monospace, monospace";
    for (let i = 0; i < items.length; i++) {
      const val = Number(items[i][valueKey] || 0);
      const h = (val / maxVal) * plotH;
      const x = padL + i * step + (step - barW) / 2;
      const y = padT + plotH - h;
      ctx.fillStyle = barColor;
      ctx.fillRect(x, y, barW, h);

      if (i % Math.max(1, Math.ceil(items.length / 6)) === 0 || i === items.length - 1) {
        ctx.fillStyle = isDark ? "#cbd5e1" : "#475569";
        ctx.textAlign = "center";
        ctx.fillText(`${items[i][labelKey]}${unitSuffix}`, x + barW / 2, height - 6);
      }
    }
  }, [items, valueKey, labelKey, barColor, height, unitSuffix, resizeTick, isDark, isVisible]);

  return (
    <div ref={wrapRef} style={{ width: "100%" }}>
      <canvas ref={canvasRef} style={{ display: "block", width: "100%" }} />
    </div>
  );
}

export default function FastqInspectorDialog({
  isOpen,
  onClose,
  tabs = [],
  activeTabId = null,
  initialSource = null, // optional { fileName, fileObj?, path?, rawBytes? }
  onOpenSequenceInTab,
  embedded = false,
  hidden = false,
  resolvedTheme = "light",
}) {
  const isDark = resolvedTheme === "dark";
  const [subTab, setSubTab] = useState("qc"); // "qc" | "reads" | "map"
  const [sourceInfo, setSourceInfo] = useState(null); // { fileName, path?, rawFileOrBytes? }
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  // Read Explorer pagination/filter state
  const [searchText, setSearchText] = useState("");
  const [minMeanQ, setMinMeanQ] = useState("");
  const [minLen, setMinLen] = useState("");
  const [readPage, setReadPage] = useState(0);
  const [readPageData, setReadPageData] = useState(null);
  const [selectedRead, setSelectedRead] = useState(null);
  const [readsLoading, setReadsLoading] = useState(false);

  // Reference mapping state
  const [refTabId, setRefTabId] = useState("");
  const [mapResult, setMapResult] = useState(null);
  const [mapLoading, setMapLoading] = useState(false);

  const fileInputRef = useRef(null);

  const referenceTabs = useMemo(
    () => tabs.filter((t) => t?.sequenceData?.sequence && !t.sequenceData.isAlignment),
    [tabs]
  );

  useEffect(() => {
    if (referenceTabs.length === 0) {
      if (refTabId) setRefTabId("");
      return;
    }
    if (!refTabId || !referenceTabs.some((t) => t.id === refTabId)) {
      const preferred = referenceTabs.find((t) => t.id === activeTabId) || referenceTabs[0];
      setRefTabId(preferred.id);
    }
  }, [refTabId, referenceTabs, activeTabId]);

  const inspectLoadedSource = useCallback(async ({ fileName, path = null, rawSource = null }) => {
    setLoading(true);
    setErrorMsg("");
    setMapResult(null);
    setSelectedRead(null);
    setReadPage(0);
    setReadPageData(null);

    try {
      let res = null;
      if (path && hasTauriIpc()) {
        res = await invoke("fastq_inspect_path", { path });
        setSourceInfo({ fileName, path, rawSource: null });
      } else if (rawSource) {
        let normalizedSource = rawSource;
        if (
          typeof Blob !== "undefined" &&
          rawSource instanceof Blob &&
          !(rawSource instanceof Uint8Array) &&
          rawSource.size <= 30 * 1024 * 1024
        ) {
          normalizedSource = new Uint8Array(await rawSource.arrayBuffer());
        }
        if (hasTauriIpc() && normalizedSource instanceof Uint8Array && normalizedSource.byteLength <= 15 * 1024 * 1024) {
          try {
            res = await invoke("fastq_inspect_bytes", { bytes: Array.from(normalizedSource), fileName });
            setSourceInfo({ fileName, path: null, rawSource: normalizedSource });
          } catch (ipcErr) {
            console.warn("Rust FASTQ bytes fallback to JS:", ipcErr);
          }
        }
        if (!res) {
          res = await inspectFastqJs(normalizedSource, fileName);
          setSourceInfo({ fileName, path: null, rawSource: normalizedSource });
        }
      }
      if (res) {
        setReport(res);
        setReadPageData({
          matchedTotal: res.totalReads,
          offset: 0,
          limit: 25,
          items: (res.sampleReads || []).slice(0, 25),
        });
        if (res.sampleReads?.length > 0) {
          setSelectedRead(res.sampleReads[0]);
        }
      }
    } catch (err) {
      setErrorMsg(String(err?.message || err || "Failed to inspect FASTQ file."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen || !initialSource) return;
    inspectLoadedSource({
      fileName: initialSource.fileName || "reads.fastq",
      path: initialSource.path || null,
      rawSource: initialSource.fileObj || initialSource.rawBytes || null,
    });
  }, [isOpen, initialSource, inspectLoadedSource]);

  useEffect(() => {
    if (!isOpen || embedded) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape" && !loading && !mapLoading) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, embedded, loading, mapLoading, onClose]);

  const handlePickFastqFile = async () => {
    setErrorMsg("");
    if (hasTauriIpc()) {
      try {
        const picked = await invoke("fastq_pick_file");
        if (!picked) return;
        const name = picked.split(/[/\\]/).pop() || "reads.fastq";
        await inspectLoadedSource({ fileName: name, path: picked });
        return;
      } catch (err) {
        setErrorMsg(String(err?.message || err || "Failed to pick FASTQ file."));
        return;
      }
    }
    fileInputRef.current?.click();
  };

  const handleBrowserFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const u8 = new Uint8Array(await file.arrayBuffer());
    await inspectLoadedSource({ fileName: file.name, rawSource: u8 });
  };

  const runReadQuery = async (targetPage = 0) => {
    if (!sourceInfo) return;
    setReadsLoading(true);
    setErrorMsg("");
    const limit = 25;
    const offset = targetPage * limit;
    try {
      let res = null;
      if (
        hasTauriIpc() &&
        (sourceInfo.path || (sourceInfo.rawSource instanceof Uint8Array && sourceInfo.rawSource.byteLength <= 15 * 1024 * 1024))
      ) {
        try {
          res = await invoke("fastq_query_reads", {
            request: {
              path: sourceInfo.path || null,
              rawBytes: !sourceInfo.path && sourceInfo.rawSource instanceof Uint8Array ? Array.from(sourceInfo.rawSource) : null,
              search: searchText.trim() || null,
              minLen: minLen ? Number(minLen) : null,
              maxLen: null,
              minMeanQ: minMeanQ ? Number(minMeanQ) : null,
              offset,
              limit,
            },
          });
        } catch (ipcErr) {
          console.warn("Rust FASTQ query fallback to JS:", ipcErr);
        }
      }
      if (!res && sourceInfo.rawSource) {
        res = await queryFastqReadsJs(sourceInfo.rawSource, {
          search: searchText,
          minLen: Number(minLen) || 0,
          minMeanQ: Number(minMeanQ) || 0,
          offset,
          limit,
        });
      }
      if (res) {
        setReadPage(targetPage);
        setReadPageData(res);
        setSelectedRead(res.items?.[0] || null);
      }
    } catch (err) {
      setErrorMsg(String(err?.message || err || "FASTQ read query failed."));
    } finally {
      setReadsLoading(false);
    }
  };

  const handleRunReferenceMap = async () => {
    if (!sourceInfo || !refTabId) return;
    const refTab = tabs.find((t) => t.id === refTabId);
    const refSeq = refTab?.sequenceData?.sequence;
    if (!refSeq) return;

    setMapLoading(true);
    setErrorMsg("");
    try {
      let res = null;
      if (
        hasTauriIpc() &&
        (sourceInfo.path || (sourceInfo.rawSource instanceof Uint8Array && sourceInfo.rawSource.byteLength <= 15 * 1024 * 1024))
      ) {
        try {
          res = await invoke("fastq_map_to_reference", {
            request: {
              path: sourceInfo.path || null,
              rawBytes: !sourceInfo.path && sourceInfo.rawSource instanceof Uint8Array ? Array.from(sourceInfo.rawSource) : null,
              referenceSequence: refSeq,
              referenceName: refTab.sequenceData.name || refTab.name,
              maxReads: 2000,
            },
          });
        } catch (ipcErr) {
          console.warn("Rust FASTQ map fallback to JS:", ipcErr);
        }
      }
      if (!res && sourceInfo.rawSource) {
        res = await mapFastqReadsToRefJs(sourceInfo.rawSource, refSeq, {
          refName: refTab.sequenceData.name || refTab.name,
          maxReads: 1500,
        });
      }
      setMapResult(res);
    } catch (err) {
      setErrorMsg(String(err?.message || err || "Reference mapping failed."));
    } finally {
      setMapLoading(false);
    }
  };

  const handleOpenReadInTab = (read) => {
    if (!read || !onOpenSequenceInTab) return;
    onOpenSequenceInTab(read.id || "FASTQ Read", {
      name: read.id || "FASTQ Read",
      sequence: read.sequence,
      circular: false,
      features: [],
      description: read.description || "",
      qualNums: read.qualNums?.length ? read.qualNums : undefined,
    });
    onClose();
  };

  if (!isOpen) return null;

  const innerContent = (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept=".fastq,.fq,.gz,.fastq.gz,.fq.gz"
        style={{ display: "none" }}
        onChange={handleBrowserFile}
      />

      {!embedded ? (
        <div className="primer-dialog-header">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ fontSize: 22 }} aria-hidden="true">📊</span>
            <div>
              <h2 className="auto-annotate-title">FASTQ / .fastq.gz QC &amp; Read Inspector</h2>
              <div className="auto-annotate-subtitle">
                Streaming Multi-Core Read Metrics · Per-Base Phred Quality · Read Search · Reference Sanity Mapping
              </div>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button type="button" className="primer-btn-run" onClick={handlePickFastqFile} disabled={loading}>
              {loading ? "Inspecting…" : "📂 Load .fastq / .fastq.gz"}
            </button>
            <button className="primer-close-btn" onClick={() => !loading && !mapLoading && onClose()} aria-label="Close dialog">
              ✕
            </button>
          </div>
        </div>
      ) : (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "8px 18px", borderBottom: "1px solid var(--vek-border)", background: "var(--vek-bg-elevated)" }}>
          <span style={{ fontSize: 12, color: "var(--vek-text-muted)" }}>
            {sourceInfo?.fileName ? `Loaded: ${sourceInfo.fileName}` : "Load a .fastq or .fastq.gz dataset for streaming Phred QC & reference mapping"}
          </span>
          <button type="button" className="primer-btn-run" onClick={handlePickFastqFile} disabled={loading}>
            {loading ? "Inspecting…" : "📂 Load .fastq / .fastq.gz"}
          </button>
        </div>
      )}

        {/* Navigation */}
        <div className="primer-nav-tabs">
          <button className={`primer-nav-tab ${subTab === "qc" ? "active" : ""}`} onClick={() => setSubTab("qc")}>
            📊 QC Dashboard
          </button>
          <button className={`primer-nav-tab ${subTab === "reads" ? "active" : ""}`} onClick={() => setSubTab("reads")}>
            🔎 Read Browser ({report ? report.totalReads.toLocaleString() : 0})
          </button>
          <button className={`primer-nav-tab ${subTab === "map" ? "active" : ""}`} onClick={() => setSubTab("map")}>
            🧭 Reference Mapping Check
          </button>
        </div>

        {errorMsg && (
          <div className="auto-annotate-error" role="alert">
            {errorMsg}
          </div>
        )}

        {!report ? (
          <div className="sanger-empty-state">
            <p style={{ fontSize: 14, color: "#334155", marginBottom: 12 }}>
              Open any <b>.fastq</b>, <b>.fq</b>, or gzipped <b>.fastq.gz</b> sequencing file (Illumina amplicons, Nanopore whole-plasmid runs, or viral isolates) to compute length/N50 stats, Phred quality curves, GC distribution, overrepresented k-mers, and reference coverage.
            </p>
            <button type="button" className="primer-btn-run" onClick={handlePickFastqFile}>
              📂 Choose .fastq / .fastq.gz File
            </button>
          </div>
        ) : (
          <div className="sanger-body">
            {/* Summary Strip */}
            <div className="sanger-metrics-strip">
              <div className="sanger-metric">
                <span>File</span>
                <b>{report.fileName}</b>
              </div>
              <div className="sanger-metric">
                <span>Total Reads</span>
                <b>{report.totalReads.toLocaleString()}</b>
              </div>
              <div className="sanger-metric">
                <span>Total Bases</span>
                <b>{report.totalBases.toLocaleString()} bp</b>
              </div>
              <div className="sanger-metric">
                <span>Len (Min / Mean / N50 / Max)</span>
                <b>
                  {report.minLength} / {report.meanLength} / {report.n50} / {report.maxLength} bp
                </b>
              </div>
              <div className="sanger-metric">
                <span>Mean Q · Q20 / Q30</span>
                <b style={{ color: report.q20Pct >= 80 ? "#15803d" : "#b45309" }}>
                  Q{report.meanQ} · {report.q20Pct}% / {report.q30Pct}%
                </b>
              </div>
              <div className="sanger-metric">
                <span>GC% · N% · Time</span>
                <b>{report.gcPct}% · {report.nPct}% · {report.elapsedMs} ms</b>
              </div>
            </div>

            {subTab === "qc" && (
              <div className="fastq-qc-grid">
                <div className="fastq-chart-card full-span">
                  <div className="fastq-card-title">Per-Position Phred Quality Distribution (Q0–Q42)</div>
                  <QualityBoxplotCanvas bins={report.perBaseBins} isDark={isDark} isVisible={!hidden} />
                </div>

                <div className="fastq-chart-card">
                  <div className="fastq-card-title">Read Length Distribution</div>
                  <BarHistogramCanvas
                    items={report.lengthHistogram}
                    valueKey="count"
                    labelKey="label"
                    barColor="#0284c7"
                    isDark={isDark}
                    isVisible={!hidden}
                  />
                </div>

                <div className="fastq-chart-card">
                  <div className="fastq-card-title">Per-Read GC% Distribution</div>
                  <BarHistogramCanvas
                    items={report.gcHistogram}
                    valueKey="count"
                    labelKey="rangeLabel"
                    barColor="#059669"
                    isDark={isDark}
                    isVisible={!hidden}
                  />
                </div>

                <div className="fastq-chart-card full-span">
                  <div className="fastq-card-title">
                    Overrepresented 20-mer Prefixes (Adapter / Clonal Amplicon Screen)
                  </div>
                  {!report.overrepresented?.length ? (
                    <div style={{ fontSize: 12, color: "#64748b", padding: "8px 4px" }}>
                      No overrepresented 20-mers flagged cleanly above threshold.
                    </div>
                  ) : (
                    <table className="auto-annotate-table">
                      <thead>
                        <tr>
                          <th>20-mer Prefix Sequence</th>
                          <th>Read Count</th>
                          <th>% of Sampled Reads</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.overrepresented.map((ov, i) => (
                          <tr key={i}>
                            <td className="auto-annotate-mono"><b>{ov.sequence}</b></td>
                            <td className="auto-annotate-mono">{ov.count.toLocaleString()}</td>
                            <td className="auto-annotate-mono">{ov.pctOfReads}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            )}

            {subTab === "reads" && (
              <div className="sanger-panel-section">
                <div className="sanger-controls-bar">
                  <input
                    type="text"
                    className="auto-annotate-filter-input"
                    placeholder="Search read ID, description, or motif..."
                    value={searchText}
                    onChange={(e) => setSearchText(e.target.value)}
                  />
                  <label className="auto-annotate-field">
                    <span>Min Len:</span>
                    <input
                      type="number"
                      className="primer-input-num"
                      placeholder="bp"
                      value={minLen}
                      onChange={(e) => setMinLen(e.target.value)}
                      style={{ width: 65 }}
                    />
                  </label>
                  <label className="auto-annotate-field">
                    <span>Min Q:</span>
                    <input
                      type="number"
                      className="primer-input-num"
                      placeholder="Q"
                      value={minMeanQ}
                      onChange={(e) => setMinMeanQ(e.target.value)}
                      style={{ width: 58 }}
                    />
                  </label>
                  <button type="button" className="primer-btn-run" onClick={() => runReadQuery(0)} disabled={readsLoading}>
                    {readsLoading ? "Filtering…" : "Filter"}
                  </button>
                </div>

                <div className="auto-annotate-table-wrap" style={{ maxHeight: 245 }}>
                  <table className="auto-annotate-table">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Read ID</th>
                        <th>Length</th>
                        <th>Mean Q</th>
                        <th>Q20%</th>
                        <th>GC%</th>
                        <th>Sequence Preview</th>
                        <th style={{ width: 110 }}>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(readPageData?.items || []).map((r) => (
                        <tr
                          key={r.index}
                          className={selectedRead?.index === r.index ? "auto-annotate-row-selected" : ""}
                          onClick={() => setSelectedRead(r)}
                        >
                          <td className="auto-annotate-mono">{r.index + 1}</td>
                          <td>
                            <b>{r.id}</b>
                          </td>
                          <td className="auto-annotate-mono">{r.length} bp</td>
                          <td className="auto-annotate-mono">Q{r.meanQ}</td>
                          <td className="auto-annotate-mono">{r.q20Pct}%</td>
                          <td className="auto-annotate-mono">{r.gcPct}%</td>
                          <td className="auto-annotate-mono" style={{ maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis" }}>
                            {r.seqPreview}
                          </td>
                          <td onClick={(e) => e.stopPropagation()}>
                            <button type="button" className="auto-annotate-link-btn" onClick={() => handleOpenReadInTab(r)}>
                              Open in Editor
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Selected Read Per-Base Quality Inspector */}
                {selectedRead && (
                  <div className="fastq-selected-read-box">
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 6 }}>
                      <span>
                        Selected Read: <b>{selectedRead.id}</b> ({selectedRead.length} bp · Q{selectedRead.meanQ})
                      </span>
                      <button type="button" className="auto-annotate-link-btn" onClick={() => handleOpenReadInTab(selectedRead)}>
                        Open Read in New Tab
                      </button>
                    </div>
                    <div className="fastq-base-strip">
                      {selectedRead.sequence.slice(0, 180).split("").map((ch, idx) => {
                        const q = selectedRead.qualNums?.[idx] ?? 30;
                        const bg = q >= 30 ? "#dcfce7" : q >= 20 ? "#fef3c7" : "#fee2e2";
                        return (
                          <span
                            key={idx}
                            title={`Pos ${idx + 1}: ${ch} (Phred Q${q})`}
                            style={{ backgroundColor: bg, color: "#0f172a", padding: "1px 2px", borderRadius: 2 }}
                          >
                            {ch}
                          </span>
                        );
                      })}
                      {selectedRead.sequence.length > 180 && (
                        <span style={{ color: "#64748b", marginLeft: 4 }}>
                          …(+{selectedRead.sequence.length - 180} bases)
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {readPageData && (
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingTop: 8, fontSize: 12 }}>
                    <span>
                      Showing {readPageData.items.length} of {readPageData.matchedTotal.toLocaleString()} matching reads
                    </span>
                    <div style={{ display: "flex", gap: 8 }}>
                      <button
                        type="button"
                        className="auto-annotate-link-btn"
                        disabled={readPage === 0 || readsLoading}
                        onClick={() => runReadQuery(readPage - 1)}
                      >
                        ← Prev
                      </button>
                      <button
                        type="button"
                        className="auto-annotate-link-btn"
                        disabled={(readPage + 1) * 25 >= readPageData.matchedTotal || readsLoading}
                        onClick={() => runReadQuery(readPage + 1)}
                      >
                        Next →
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {subTab === "map" && (
              <div className="sanger-panel-section">
                <div className="sanger-controls-bar">
                  <label className="auto-annotate-field">
                    <span>Reference Plasmid / Genome:</span>
                    <select
                      className="primer-select"
                      value={refTabId}
                      onChange={(e) => setRefTabId(e.target.value)}
                      style={{ minWidth: 240 }}
                    >
                      {referenceTabs.length === 0 ? (
                        <option value="">(Open a reference sequence tab first)</option>
                      ) : (
                        referenceTabs.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.sequenceData?.name || t.name} ({(t.sequenceData?.sequence?.length || 0).toLocaleString()} bp)
                          </option>
                        ))
                      )}
                    </select>
                  </label>
                  <button
                    type="button"
                    className="primer-btn-run"
                    disabled={mapLoading || !refTabId}
                    onClick={handleRunReferenceMap}
                  >
                    {mapLoading ? "Mapping Sample Reads…" : "🧭 Map Reads to Reference"}
                  </button>
                </div>

                {mapResult && (
                  <div>
                    <div className="sanger-metrics-strip" style={{ marginBottom: 10 }}>
                      <div className="sanger-metric">
                        <span>Target</span>
                        <b>{mapResult.referenceName} ({mapResult.referenceLength.toLocaleString()} bp)</b>
                      </div>
                      <div className="sanger-metric">
                        <span>Sampled / Mapped</span>
                        <b style={{ color: "#15803d" }}>
                          {mapResult.mappedReads.toLocaleString()} / {mapResult.sampledReads.toLocaleString()} ({mapResult.mappedPct}%)
                        </b>
                      </div>
                      <div className="sanger-metric">
                        <span>Strand (+ / −)</span>
                        <b>+{mapResult.fwdCount} / −{mapResult.revCount}</b>
                      </div>
                      <div className="sanger-metric">
                        <span>Elapsed</span>
                        <b>{mapResult.elapsedMs} ms</b>
                      </div>
                    </div>

                    <div className="fastq-chart-card" style={{ marginBottom: 10 }}>
                      <div className="fastq-card-title">Reference Coverage Profile (Reads Spanning Bins Across Sequence)</div>
                      <BarHistogramCanvas
                        items={mapResult.coverageBins}
                        valueKey="readsCovering"
                        labelKey="posStart"
                        barColor="#7c3aed"
                        isDark={isDark}
                        isVisible={!hidden}
                      />
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Footer */}
        <div className="primer-dialog-footer" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="primer-btn-cancel" onClick={onClose}>
            Close
          </button>
        </div>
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
      aria-label="FASTQ Quality Control & Read Inspector"
      onClick={(e) => !loading && !mapLoading && e.target === e.currentTarget && onClose()}
    >
      <div className="primer-dialog-card fastq-dialog-card">{innerContent}</div>
    </div>
  );
}
