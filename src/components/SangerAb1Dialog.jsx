/**
 * SangerAb1Dialog.jsx
 *
 * Interactive Sanger (.ab1) Chromatogram Viewer & Analysis Suite:
 *  - Hardware-accelerated HiDPI HTML5 Canvas 4-channel trace viewer (A/C/G/T)
 *    with overlaid Phred quality bars, shaded Mott trim boundaries, and zoom/scrub
 *  - Modified Mott quality trimming (Q cutoff slider + live trimmed preview/apply)
 *  - Mixed / heterozygous secondary peak caller (ratio threshold + IUPAC codes)
 *  - Trace-to-reference alignment (+ / - circular-aware banded SW, fast on plasmids & 3+ Mb genomes)
 *  - Full ABIF metadata & per-channel SNR inspection
 */
import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  parseAb1Buffer,
  ensurePerBpTrace,
  computeQualityTrim,
  detectMixedPeaks,
  alignSangerToReference,
  sliceSequenceWithChromatogram,
} from "../utils/sangerUtils.js";

function hasTauriIpc() {
  return (
    typeof window !== "undefined" &&
    typeof window.__TAURI_INTERNALS__?.invoke === "function"
  );
}

function getChannelColors(isDark) {
  return {
    A: isDark ? "#4ade80" : "#16a34a",
    C: isDark ? "#60a5fa" : "#2563eb",
    G: isDark ? "#cbd5e1" : "#334155",
    T: isDark ? "#f87171" : "#dc2626",
  };
}

function ChromatogramCanvas({
  chromData,
  trimReport,
  mixedPeaks,
  scrollBp,
  pxPerBp,
  yScale,
  focusBp,
  onSelectBp,
  isDark = false,
  isVisible = true,
}) {
  const canvasRef = useRef(null);
  const containerRef = useRef(null);
  const [hoverInfo, setHoverInfo] = useState(null);
  const [resizeTick, setResizeTick] = useState(0);
  const channelColors = useMemo(() => getChannelColors(isDark), [isDark]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setResizeTick((t) => t + 1));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const mixedSet = useMemo(() => {
    const map = new Map();
    (mixedPeaks || []).forEach((p) => map.set(p.index, p));
    return map;
  }, [mixedPeaks]);

  useEffect(() => {
    if (!isVisible) return;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container || !chromData?.aTrace?.length) return;

    const width = Math.max(320, container.clientWidth);
    const height = 240;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const { aTrace, cTrace, gTrace, tTrace, basePos = [], baseCalls = [], qualNums = [] } = chromData;
    const numBases = baseCalls.length || basePos.length;
    if (numBases === 0) return;

    const visibleBases = Math.max(10, width / pxPerBp);
    const startBp = Math.max(0, Math.min(numBases - 1, Math.floor(scrollBp)));
    const endBp = Math.min(numBases - 1, Math.ceil(startBp + visibleBases));

    const firstSample = Math.max(0, (basePos[startBp] ?? 0) - 10);
    const lastSample = Math.min(aTrace.length - 1, (basePos[endBp] ?? aTrace.length - 1) + 10);
    const sampleSpan = Math.max(1, lastSample - firstSample);

    const topPad = 42;
    const bottomPad = 24;
    const plotHeight = height - topPad - bottomPad;

    // Determine visible peak ceiling for scaling
    let maxVal = 200;
    for (let s = firstSample; s <= lastSample; s++) {
      const m = Math.max(aTrace[s] || 0, cTrace[s] || 0, gTrace[s] || 0, tTrace[s] || 0);
      if (m > maxVal) maxVal = m;
    }
    const scaledMax = Math.max(100, maxVal / Math.max(0.25, yScale));

    const sampleToX = (sampleIdx) => {
      // Piecewise map basePos onto exact base columns for even base readability
      const bIdx = Math.min(numBases - 1, Math.max(0, findNearestBaseIndex(basePos, sampleIdx)));
      const anchorS = basePos[bIdx] ?? sampleIdx;
      const spacing = bIdx < numBases - 1 ? Math.max(1, (basePos[bIdx + 1] - anchorS)) : 12;
      const frac = (sampleIdx - anchorS) / spacing;
      return (bIdx - scrollBp + 0.5 + frac) * pxPerBp;
    };

    // Simple smooth linear mapping across sample window anchored at startBp..endBp
    const linearX = (sampleIdx) => {
      const s0 = basePos[startBp] ?? 0;
      const s1 = basePos[endBp] ?? aTrace.length - 1;
      const span = Math.max(1, s1 - s0);
      return ((sampleIdx - s0) / span) * (Math.max(1, endBp - startBp) * pxPerBp) + pxPerBp * 0.5;
    };

    // Use piecewise basePos mapping cleanly when visible
    const xOfBase = (idx) => (idx - scrollBp + 0.5) * pxPerBp;
    const xOfSample = (s) => {
      if (numBases < 2) return linearX(s);
      // Binary search surrounding bases for exact trace alignment under called letters
      let lo = 0;
      let hi = numBases - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if ((basePos[mid] ?? 0) <= s) lo = mid;
        else hi = mid - 1;
      }
      const p0 = basePos[lo] ?? 0;
      const p1 = lo < numBases - 1 ? (basePos[lo + 1] ?? p0 + 12) : p0 + 12;
      const span = Math.max(1, p1 - p0);
      const frac = (s - p0) / span;
      return (lo - scrollBp + 0.5 + frac) * pxPerBp;
    };

    // 1. Background trim shading & per-base Phred bars
    for (let i = startBp; i <= endBp; i++) {
      const cx = xOfBase(i);
      const colX = cx - pxPerBp * 0.5;
      const q = Number(qualNums[i] ?? 20);
      const isTrimmedOut =
        trimReport && (i < trimReport.trimStart || i >= trimReport.trimEnd);

      if (isTrimmedOut) {
        ctx.fillStyle = "rgba(148, 163, 184, 0.16)";
        ctx.fillRect(colX, 0, pxPerBp, height);
      }

      if (focusBp === i) {
        ctx.fillStyle = "rgba(59, 130, 246, 0.14)";
        ctx.fillRect(colX, 0, pxPerBp, height);
      }

      // Phred quality bar under base letter
      const qH = Math.min(28, (Math.min(50, q) / 50) * 28);
      ctx.fillStyle =
        q >= 30 ? "rgba(34, 197, 94, 0.25)" : q >= 20 ? "rgba(245, 158, 11, 0.28)" : "rgba(239, 68, 68, 0.3)";
      ctx.fillRect(colX + 1, topPad - 2 - qH, Math.max(1, pxPerBp - 2), qH);

      // Base letter & coordinate ruler
      const base = String(baseCalls[i] || "N").toUpperCase();
      ctx.font = "bold 12px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.textAlign = "center";
      ctx.fillStyle = mixedSet.has(i) ? (isDark ? "#fbbf24" : "#d97706") : channelColors[base] || (isDark ? "#94a3b8" : "#64748b");
      ctx.fillText(base, cx, 26);

      if (mixedSet.has(i)) {
        ctx.fillStyle = "#f59e0b";
        ctx.beginPath();
        ctx.arc(cx, 34, 2.8, 0, Math.PI * 2);
        ctx.fill();
      }

      if ((i + 1) % 10 === 0 || i === 0) {
        ctx.fillStyle = isDark ? "#94a3b8" : "#64748b";
        ctx.font = "10px ui-monospace, monospace";
        ctx.fillText(String(i + 1), cx, 12);
      }
    }

    // Divider line
    ctx.strokeStyle = isDark ? "#334155" : "#e2e8f0";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, topPad);
    ctx.lineTo(width, topPad);
    ctx.stroke();

    // 2. Draw 4 channel curves
    const channels = [
      { arr: aTrace, color: channelColors.A },
      { arr: cTrace, color: channelColors.C },
      { arr: gTrace, color: channelColors.G },
      { arr: tTrace, color: channelColors.T },
    ];
    for (const ch of channels) {
      if (!ch.arr?.length) continue;
      ctx.strokeStyle = ch.color;
      ctx.lineWidth = 1.45;
      ctx.beginPath();
      for (let s = firstSample; s <= lastSample; s++) {
        const px = sampleSpan > 0 ? xOfSample(s) : 0;
        const val = Math.max(0, ch.arr[s] || 0);
        const py = topPad + plotHeight - Math.min(plotHeight, (val / scaledMax) * (plotHeight - 6));
        if (s === firstSample) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }

    // Bottom baseline & Q cutoff indicator caption
    ctx.strokeStyle = isDark ? "#475569" : "#cbd5e1";
    ctx.beginPath();
    ctx.moveTo(0, topPad + plotHeight);
    ctx.lineTo(width, topPad + plotHeight);
    ctx.stroke();
  }, [chromData, trimReport, mixedSet, scrollBp, pxPerBp, yScale, focusBp, resizeTick, isDark, isVisible, channelColors]);

  const handleMouseMove = (e) => {
    const canvas = canvasRef.current;
    if (!canvas || !chromData?.basePos?.length) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const idx = Math.floor(scrollBp + x / pxPerBp);
    const n = chromData.baseCalls?.length || 0;
    if (idx >= 0 && idx < n) {
      const s = chromData.basePos[idx] || 0;
      setHoverInfo({
        idx,
        base: chromData.baseCalls[idx] || "N",
        q: chromData.qualNums?.[idx] ?? 0,
        A: chromData.aTrace?.[s] ?? 0,
        C: chromData.cTrace?.[s] ?? 0,
        G: chromData.gTrace?.[s] ?? 0,
        T: chromData.tTrace?.[s] ?? 0,
      });
    } else {
      setHoverInfo(null);
    }
  };

  return (
    <div ref={containerRef} className="sanger-canvas-wrap">
      <canvas
        ref={canvasRef}
        className="sanger-canvas"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverInfo(null)}
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const idx = Math.floor(scrollBp + (e.clientX - rect.left) / pxPerBp);
          if (idx >= 0 && idx < (chromData?.baseCalls?.length || 0)) {
            onSelectBp?.(idx);
          }
        }}
      />
      <div className="sanger-legend-row">
        <span>
          <b style={{ color: channelColors.A }}>● A</b>{" "}
          <b style={{ color: channelColors.C }}>● C</b>{" "}
          <b style={{ color: channelColors.G }}>● G</b>{" "}
          <b style={{ color: channelColors.T }}>● T</b>{" "}
          <span style={{ color: "var(--vek-warning)", marginLeft: 8 }}>● Mixed peak</span>
          <span style={{ color: "var(--vek-text-muted)", marginLeft: 8 }}>Gray shade = trimmed</span>
        </span>
        {hoverInfo && (
          <span className="sanger-hover-readout">
            Pos <b>{hoverInfo.idx + 1}</b> · Base <b>{hoverInfo.base}</b> · Q<b>{hoverInfo.q}</b> · Signal [A:{hoverInfo.A} C:{hoverInfo.C} G:{hoverInfo.G} T:{hoverInfo.T}]
          </span>
        )}
      </div>
    </div>
  );
}

function findNearestBaseIndex(basePos, sample) {
  if (!basePos.length) return 0;
  let lo = 0;
  let hi = basePos.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (basePos[mid] <= sample) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export default function SangerAb1Dialog({
  isOpen,
  onClose,
  tabs = [],
  activeTabId = null,
  onApplyToTab,
  onOpenNewTab,
  embedded = false,
  hidden = false,
  resolvedTheme = "light",
}) {
  const isDark = resolvedTheme === "dark";
  const [subTab, setSubTab] = useState("trace"); // "trace" | "mixed" | "align" | "metadata"
  const [traceState, setTraceState] = useState(null); // { name, sequence, chromData, metadata, sourceTabId }
  const [fileName, setFileName] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  // Analysis parameters
  const [qCutoff, setQCutoff] = useState(20);
  const [minMixedRatioPct, setMinMixedRatioPct] = useState(25);
  const [scrollBp, setScrollBp] = useState(0);
  const [pxPerBp, setPxPerBp] = useState(14);
  const [yScale, setYScale] = useState(1.0);
  const [focusBp, setFocusBp] = useState(null);

  // Reference alignment state
  const [refTabId, setRefTabId] = useState("");
  const [alignResult, setAlignResult] = useState(null);
  const [alignLoading, setAlignLoading] = useState(false);

  const fileInputRef = useRef(null);
  const wasOpenRef = useRef(false);

  // Candidate open tabs that can act as reference sequences (non-alignment sequences)
  const referenceTabs = useMemo(
    () =>
      tabs.filter(
        (t) => t?.sequenceData?.sequence && !t.sequenceData.isAlignment && t.id !== traceState?.sourceTabId
      ),
    [tabs, traceState?.sourceTabId]
  );

  // When opening, auto-load active tab if it holds chromatogramData; otherwise default reference tab
  useEffect(() => {
    const justOpened = isOpen && !wasOpenRef.current;
    wasOpenRef.current = isOpen;
    if (!justOpened) return;
    setErrorMsg("");
    const activeTab = tabs.find((t) => t.id === activeTabId);
    if (activeTab?.sequenceData?.chromatogramData?.baseCalls?.length) {
      const chrom = ensurePerBpTrace(activeTab.sequenceData.chromatogramData);
      setTraceState({
        name: activeTab.sequenceData.name || activeTab.name || "Sanger Trace",
        sequence: activeTab.sequenceData.sequence || chrom.baseCalls.join(""),
        chromData: chrom,
        metadata: activeTab.sequenceData.abifMetadata || chrom.abifMetadata || null,
        sourceTabId: activeTab.id,
      });
      setFileName(activeTab.name || "trace.ab1");
      setScrollBp(0);
      setAlignResult(null);
    } else if (activeTab?.sequenceData?.sequence && !activeTab.sequenceData.isAlignment) {
      setRefTabId(activeTab.id);
    }
  }, [isOpen, activeTabId, tabs]);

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

  // Escape key dismissal
  useEffect(() => {
    if (!isOpen || embedded) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape" && !loading && !alignLoading) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, embedded, loading, alignLoading, onClose]);

  const trimReport = useMemo(() => {
    if (!traceState?.sequence) return null;
    return computeQualityTrim(
      traceState.chromData?.qualNums || [],
      traceState.sequence,
      qCutoff
    );
  }, [traceState, qCutoff]);

  const mixedReport = useMemo(() => {
    if (!traceState?.chromData) return { minRatio: minMixedRatioPct / 100, thresholdSignal: 0, peaks: [] };
    return detectMixedPeaks(traceState.chromData, { minRatio: minMixedRatioPct / 100 });
  }, [traceState, minMixedRatioPct]);

  const loadAb1FromResult = useCallback((parsed, nameLabel) => {
    const chrom = ensurePerBpTrace(parsed.chromatogramData);
    setTraceState({
      name: parsed.name || nameLabel,
      sequence: parsed.sequence || chrom?.baseCalls?.join("") || "",
      chromData: chrom,
      metadata: parsed.abifMetadata || null,
      sourceTabId: null,
    });
    setFileName(nameLabel);
    setScrollBp(0);
    setFocusBp(null);
    setAlignResult(null);
  }, []);

  const handleOpenAb1File = async () => {
    setErrorMsg("");
    if (hasTauriIpc()) {
      try {
        const picked = await invoke("sanger_pick_ab1_file");
        if (!picked) return;
        setLoading(true);
        const res = await invoke("sanger_analyze_ab1_path", {
          path: picked,
          qCutoff: Number(qCutoff) || 20,
          minSecondaryRatio: (Number(minMixedRatioPct) || 25) / 100,
        });
        loadAb1FromResult(res, picked.split(/[/\\]/).pop() || res.name);
        return;
      } catch (err) {
        setErrorMsg(String(err?.message || err || "Failed to load .ab1 file."));
        return;
      } finally {
        setLoading(false);
      }
    }
    fileInputRef.current?.click();
  };

  const handleBrowserFileChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setLoading(true);
    setErrorMsg("");
    try {
      const buf = await file.arrayBuffer();
      const u8 = new Uint8Array(buf);
      if (hasTauriIpc()) {
        try {
          const res = await invoke("sanger_analyze_ab1_bytes", {
            bytes: Array.from(u8),
            fileName: file.name,
            qCutoff: Number(qCutoff) || 20,
            minSecondaryRatio: (Number(minMixedRatioPct) || 25) / 100,
          });
          loadAb1FromResult(res, file.name);
          return;
        } catch (ipcErr) {
          console.warn("Rust AB1 analyze fallback to JS:", ipcErr);
        }
      }
      const parsed = parseAb1Buffer(buf, file.name);
      loadAb1FromResult(parsed, file.name);
    } catch (err) {
      setErrorMsg(String(err?.message || err || "Failed to parse .ab1 file."));
    } finally {
      setLoading(false);
    }
  };

  const handleRunAlignment = async () => {
    if (!traceState?.sequence || !refTabId) return;
    const refTab = tabs.find((t) => t.id === refTabId);
    const refSeq = refTab?.sequenceData?.sequence;
    if (!refSeq) return;

    setAlignLoading(true);
    setErrorMsg("");
    const useSeq =
      trimReport && trimReport.trimmedLength >= 20
        ? traceState.sequence.slice(trimReport.trimStart, trimReport.trimEnd)
        : traceState.sequence;
    const useQuals =
      trimReport && trimReport.trimmedLength >= 20
        ? (traceState.chromData?.qualNums || []).slice(trimReport.trimStart, trimReport.trimEnd)
        : traceState.chromData?.qualNums || [];
    const offsetInOrig = trimReport && trimReport.trimmedLength >= 20 ? trimReport.trimStart : 0;

    try {
      let res = null;
      if (hasTauriIpc()) {
        try {
          res = await invoke("sanger_align_to_reference", {
            request: {
              readSequence: useSeq,
              qualNums: useQuals,
              referenceSequence: refSeq,
              referenceName: refTab.sequenceData.name || refTab.name,
              referenceCircular: refTab.sequenceData.circular !== false,
            },
          });
        } catch (ipcErr) {
          const msg = String(ipcErr?.message || ipcErr || "");
          if (/no homologous|at least 10 bp|too short/i.test(msg)) {
            setErrorMsg(msg);
            setAlignResult(null);
            return;
          }
          console.warn("Rust Sanger alignment fallback to JS:", ipcErr);
        }
      }
      if (!res) {
        res = alignSangerToReference(useSeq, useQuals, traceState.chromData, refSeq, {
          refName: refTab.sequenceData.name || refTab.name,
          refCircular: refTab.sequenceData.circular !== false,
        });
      }
      if (!res) {
        setErrorMsg("No significant homology found between this Sanger read and the selected reference.");
        setAlignResult(null);
      } else {
        // Map read coordinates back to full pre-trim chromatogram coordinates
        const adjustedVariants = (res.variants || []).map((v) => ({
          ...v,
          origReadIdx0: v.readPos1Based != null ? v.readPos1Based - 1 + offsetInOrig : null,
        }));
        setAlignResult({ ...res, variants: adjustedVariants, trimOffset: offsetInOrig });
      }
    } catch (err) {
      setErrorMsg(String(err?.message || err || "Sanger reference alignment failed."));
    } finally {
      setAlignLoading(false);
    }
  };

  const handleApplyTrim = (openAsNew) => {
    if (!traceState || !trimReport || trimReport.trimmedLength <= 0) return;
    const baseSeqData = {
      name: traceState.name,
      sequence: traceState.sequence,
      circular: false,
      features: [],
      chromatogramData: traceState.chromData,
      abifMetadata: traceState.metadata,
    };
    const sliced = sliceSequenceWithChromatogram(
      baseSeqData,
      trimReport.trimStart,
      trimReport.trimEnd
    );
    sliced.name = `${traceState.name}_Q${qCutoff}_trimmed`;

    if (openAsNew || !traceState.sourceTabId) {
      onOpenNewTab?.(sliced.name, sliced);
      onClose();
    } else {
      onApplyToTab?.(traceState.sourceTabId, sliced);
      setTraceState((prev) =>
        prev ? { ...prev, sequence: sliced.sequence, chromData: sliced.chromatogramData, name: sliced.name } : prev
      );
      setScrollBp(0);
    }
  };

  const handleOpenRawInTab = () => {
    if (!traceState) return;
    onOpenNewTab?.(traceState.name, {
      name: traceState.name,
      sequence: traceState.sequence,
      circular: false,
      features: [],
      chromatogramData: traceState.chromData,
      abifMetadata: traceState.metadata,
    });
    onClose();
  };

  const jumpToBp = (idx0) => {
    if (idx0 == null) return;
    const clamped = Math.max(0, Math.min((traceState?.sequence?.length || 1) - 1, idx0));
    setFocusBp(clamped);
    setScrollBp(Math.max(0, clamped - 15));
    setSubTab("trace");
  };

  if (!isOpen) return null;

  const totalLen = traceState?.sequence?.length || 0;

  const innerContent = (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept=".ab1,.abi"
        style={{ display: "none" }}
        onChange={handleBrowserFileChange}
      />

      {!embedded ? (
        <div className="primer-dialog-header">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ fontSize: 22 }} aria-hidden="true">📈</span>
            <div>
              <h2 className="auto-annotate-title">Sanger (.ab1) Trace Viewer &amp; Analysis</h2>
              <div className="auto-annotate-subtitle">
                ABIF 4-Channel Chromatogram · Mott Q-Trimming · Mixed Peak Calling · Reference Alignment
              </div>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button type="button" className="primer-btn-run" onClick={handleOpenAb1File} disabled={loading}>
              {loading ? "Loading…" : "📂 Load .ab1 File"}
            </button>
            <button
              className="primer-close-btn"
              onClick={() => !loading && !alignLoading && onClose()}
              aria-label="Close dialog"
            >
              ✕
            </button>
          </div>
        </div>
      ) : (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "8px 18px", borderBottom: "1px solid var(--vek-border)", background: "var(--vek-bg-elevated)" }}>
          <span style={{ fontSize: 12, color: "var(--vek-text-muted)" }}>
            {traceState?.name ? `Loaded: ${traceState.name} (${totalLen} bp)` : "Load a Sanger .ab1 / .abi file to inspect trace, trim quality, and align"}
          </span>
          <button type="button" className="primer-btn-run" onClick={handleOpenAb1File} disabled={loading}>
            {loading ? "Loading…" : "📂 Load .ab1 File"}
          </button>
        </div>
      )}

        {/* Navigation Tabs */}
        <div className="primer-nav-tabs">
          <button className={`primer-nav-tab ${subTab === "trace" ? "active" : ""}`} onClick={() => setSubTab("trace")}>
            📈 Chromatogram &amp; Q-Trim
          </button>
          <button className={`primer-nav-tab ${subTab === "mixed" ? "active" : ""}`} onClick={() => setSubTab("mixed")}>
            ⚡ Mixed Peaks ({mixedReport.peaks.length})
          </button>
          <button className={`primer-nav-tab ${subTab === "align" ? "active" : ""}`} onClick={() => setSubTab("align")}>
            🔗 Reference Alignment
          </button>
          <button className={`primer-nav-tab ${subTab === "metadata" ? "active" : ""}`} onClick={() => setSubTab("metadata")}>
            🧾 ABIF Metadata
          </button>
        </div>

        {errorMsg && (
          <div className="auto-annotate-error" role="alert">
            {errorMsg}
          </div>
        )}

        {!traceState ? (
          <div className="sanger-empty-state">
            <p style={{ fontSize: 14, color: "var(--vek-text-main)", marginBottom: 12 }}>
              Load an <b>.ab1</b> Sanger sequencing chromatogram (or open a tab containing chromatogram trace data) to inspect peaks, trim low-quality ends, call mixed bases, and align to your vector or bacterial genome.
            </p>
            <button type="button" className="primer-btn-run" onClick={handleOpenAb1File}>
              📂 Choose .ab1 Chromatogram
            </button>
          </div>
        ) : (
          <div className="sanger-body">
            {/* Summary Strip */}
            <div className="sanger-metrics-strip">
              <div className="sanger-metric">
                <span>Sample</span>
                <b>{traceState.name}</b>
              </div>
              <div className="sanger-metric">
                <span>Raw Length</span>
                <b>{totalLen.toLocaleString()} bp</b>
              </div>
              <div className="sanger-metric">
                <span>Q{qCutoff} Trimmed</span>
                <b style={{ color: "var(--vek-success)" }}>
                  {trimReport?.trimmedLength?.toLocaleString()} bp ({trimReport ? trimReport.trimStart + 1 : 1}..{trimReport?.trimEnd || 0})
                </b>
              </div>
              <div className="sanger-metric">
                <span>Mean Q (Raw / Trim)</span>
                <b>{trimReport?.meanQRaw} / {trimReport?.meanQTrimmed}</b>
              </div>
              <div className="sanger-metric">
                <span>Q20 / Q30</span>
                <b>{trimReport?.q20Pct}% / {trimReport?.q30Pct}%</b>
              </div>
              <div className="sanger-metric">
                <span>Mixed Sites (≥{minMixedRatioPct}%)</span>
                <b style={{ color: mixedReport.peaks.length > 0 ? "var(--vek-warning)" : "var(--vek-text-main)" }}>
                  {mixedReport.peaks.length}
                </b>
              </div>
            </div>

            {subTab === "trace" && (
              <>
                {/* Canvas Toolbar */}
                <div className="sanger-controls-bar">
                  <label className="auto-annotate-field">
                    <span>Trim Cutoff Q:</span>
                    <input
                      type="number"
                      min={5}
                      max={45}
                      className="primer-input-num"
                      value={qCutoff}
                      onChange={(e) => setQCutoff(Math.max(5, Math.min(45, Number(e.target.value) || 20)))}
                      style={{ width: 54 }}
                    />
                  </label>
                  <label className="auto-annotate-field">
                    <span>X Zoom:</span>
                    <input
                      type="range"
                      min={6}
                      max={28}
                      step={1}
                      value={pxPerBp}
                      onChange={(e) => setPxPerBp(Number(e.target.value))}
                    />
                  </label>
                  <label className="auto-annotate-field">
                    <span>Peak Height:</span>
                    <input
                      type="range"
                      min={0.4}
                      max={3.0}
                      step={0.1}
                      value={yScale}
                      onChange={(e) => setYScale(Number(e.target.value))}
                    />
                  </label>
                  <label className="auto-annotate-field">
                    <span>Jump bp:</span>
                    <input
                      type="number"
                      min={1}
                      max={Math.max(1, totalLen)}
                      placeholder="Pos"
                      className="primer-input-num"
                      style={{ width: 66 }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          jumpToBp((parseInt(e.currentTarget.value, 10) || 1) - 1);
                        }
                      }}
                    />
                  </label>
                  <div style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
                    {!traceState.sourceTabId && (
                      <button type="button" className="auto-annotate-link-btn" onClick={handleOpenRawInTab}>
                        Open Raw in Editor
                      </button>
                    )}
                    <button
                      type="button"
                      className="primer-btn-add"
                      disabled={!trimReport || trimReport.trimmedLength === 0}
                      onClick={() => handleApplyTrim(true)}
                      style={{ padding: "5px 10px", fontSize: 12 }}
                    >
                      ✂️ Open Trimmed ({trimReport?.trimmedLength || 0} bp)
                    </button>
                  </div>
                </div>

                {/* Chromatogram Canvas */}
                <ChromatogramCanvas
                  chromData={traceState.chromData}
                  trimReport={trimReport}
                  mixedPeaks={mixedReport.peaks}
                  scrollBp={scrollBp}
                  pxPerBp={pxPerBp}
                  yScale={yScale}
                  focusBp={focusBp}
                  onSelectBp={(idx) => setFocusBp(idx)}
                  isDark={isDark}
                  isVisible={!hidden}
                />

                {/* Horizontal Trace Scroller */}
                <div className="sanger-scrubber-row">
                  <span style={{ fontSize: 11.5, color: "#475569", whiteSpace: "nowrap" }}>
                    Scroll position: bp {Math.round(scrollBp) + 1} / {totalLen}
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(0, totalLen - 15)}
                    value={scrollBp}
                    onChange={(e) => setScrollBp(Number(e.target.value))}
                    style={{ flex: 1 }}
                  />
                </div>
              </>
            )}

            {subTab === "mixed" && (
              <div className="sanger-panel-section">
                <div className="sanger-controls-bar">
                  <label className="auto-annotate-field">
                    <span>Min Secondary / Primary Peak Ratio (%):</span>
                    <input
                      type="number"
                      min={10}
                      max={80}
                      step={5}
                      className="primer-input-num"
                      value={minMixedRatioPct}
                      onChange={(e) => setMinMixedRatioPct(Math.max(10, Math.min(80, Number(e.target.value) || 25)))}
                      style={{ width: 60 }}
                    />
                  </label>
                  <span style={{ fontSize: 12, color: "#64748b" }}>
                    Primary peak signal floor: ≥{mixedReport.thresholdSignal} RFU · Click any row to inspect trace peak
                  </span>
                </div>

                <div className="auto-annotate-table-wrap" style={{ maxHeight: 310 }}>
                  {mixedReport.peaks.length === 0 ? (
                    <div className="auto-annotate-empty">
                      No mixed/heterozygous secondary peaks detected above {minMixedRatioPct}%.
                    </div>
                  ) : (
                    <table className="auto-annotate-table">
                      <thead>
                        <tr>
                          <th>Position (1-based)</th>
                          <th>Called Base</th>
                          <th>Primary Peak</th>
                          <th>Secondary Peak</th>
                          <th>Ratio</th>
                          <th>IUPAC Call</th>
                          <th>Phred Q</th>
                        </tr>
                      </thead>
                      <tbody>
                        {mixedReport.peaks.map((pk) => (
                          <tr key={pk.index} onClick={() => jumpToBp(pk.index)}>
                            <td className="auto-annotate-mono"><b>{pk.pos1Based}</b></td>
                            <td className="auto-annotate-mono">{pk.calledBase}</td>
                            <td className="auto-annotate-mono">{pk.primaryBase} ({pk.primaryHeight})</td>
                            <td className="auto-annotate-mono">{pk.secondaryBase} ({pk.secondaryHeight})</td>
                            <td>
                              <span className="auto-annotate-pct-pill" style={{ background: "#fef3c7", color: "#b45309", borderColor: "#fcd34d" }}>
                                {pk.secondaryRatio}%
                              </span>
                            </td>
                            <td className="auto-annotate-mono"><b>{pk.iupacCode}</b></td>
                            <td className="auto-annotate-mono">Q{pk.phredQ}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            )}

            {subTab === "align" && (
              <div className="sanger-panel-section">
                <div className="sanger-controls-bar">
                  <label className="auto-annotate-field">
                    <span>Reference Sequence:</span>
                    <select
                      className="primer-select"
                      value={refTabId}
                      onChange={(e) => setRefTabId(e.target.value)}
                      style={{ minWidth: 240 }}
                    >
                      {referenceTabs.length === 0 ? (
                        <option value="">(Open a plasmid or genome tab first)</option>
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
                    disabled={alignLoading || !refTabId}
                    onClick={handleRunAlignment}
                  >
                    {alignLoading ? "Aligning…" : "🔗 Align Trace to Reference"}
                  </button>
                </div>

                {alignResult && (
                  <div className="sanger-align-results">
                    <div className="sanger-metrics-strip" style={{ borderRadius: 6, marginBottom: 10 }}>
                      <div className="sanger-metric">
                        <span>Target</span>
                        <b>{alignResult.referenceName}</b>
                      </div>
                      <div className="sanger-metric">
                        <span>Aligned Locus</span>
                        <b>{(alignResult.refStart0 + 1).toLocaleString()}..{(alignResult.refEnd0 + 1).toLocaleString()}</b>
                      </div>
                      <div className="sanger-metric">
                        <span>Orientation</span>
                        <b>{alignResult.strand >= 0 ? "+ (Forward)" : "− (Rev-Comp)"}</b>
                      </div>
                      <div className="sanger-metric">
                        <span>Identity</span>
                        <b style={{ color: alignResult.percentIdentity >= 98 ? "#15803d" : "#b45309" }}>
                          {alignResult.percentIdentity}% ({alignResult.matches}/{alignResult.alignedLength})
                        </b>
                      </div>
                      <div className="sanger-metric">
                        <span>Mismatches / Gaps</span>
                        <b>{alignResult.mismatches} / {alignResult.gaps}</b>
                      </div>
                    </div>

                    <div className="auto-annotate-table-wrap" style={{ maxHeight: 220, marginBottom: 10 }}>
                      {alignResult.variants.length === 0 ? (
                        <div className="auto-annotate-empty" style={{ padding: 20 }}>
                          100% match across the aligned locus — no SNPs or indels found.
                        </div>
                      ) : (
                        <table className="auto-annotate-table">
                          <thead>
                            <tr>
                              <th>Variant</th>
                              <th>Ref Pos</th>
                              <th>Trace Pos</th>
                              <th>Ref Base</th>
                              <th>Trace Call</th>
                              <th>Trace Q</th>
                            </tr>
                          </thead>
                          <tbody>
                            {alignResult.variants.map((v, idx) => (
                              <tr key={idx} onClick={() => v.origReadIdx0 != null && jumpToBp(v.origReadIdx0)}>
                                <td>
                                  <span className="auto-annotate-tag fragment">{v.type}</span>
                                </td>
                                <td className="auto-annotate-mono">{v.refPos1Based?.toLocaleString() || "—"}</td>
                                <td className="auto-annotate-mono">{v.origReadIdx0 != null ? v.origReadIdx0 + 1 : "—"}</td>
                                <td className="auto-annotate-mono"><b>{v.refBase}</b></td>
                                <td className="auto-annotate-mono"><b>{v.readBase}</b></td>
                                <td className="auto-annotate-mono">{v.phredQ != null ? `Q${v.phredQ}` : "—"}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>

                    <pre className="sanger-align-pre">
                      {`Ref : ${alignResult.alignedRef.slice(0, 120)}${alignResult.alignedRef.length > 120 ? "..." : ""}\n      ${alignResult.alignedMid.slice(0, 120)}\nRead: ${alignResult.alignedRead.slice(0, 120)}${alignResult.alignedRead.length > 120 ? "..." : ""}`}
                    </pre>
                  </div>
                )}
              </div>
            )}

            {subTab === "metadata" && (
              <div className="sanger-panel-section" style={{ padding: 14 }}>
                <div className="sanger-meta-grid">
                  <div><span>Sample Name:</span><b>{traceState.metadata?.sampleName || traceState.name}</b></div>
                  <div><span>Channel Order (FWO_):</span><b>{traceState.metadata?.channelOrder || "GATC"}</b></div>
                  <div><span>ABIF Version:</span><b>{traceState.metadata?.abifVersion || "1.01"}</b></div>
                  <div><span>Instrument / Model:</span><b>{[traceState.metadata?.instrument, traceState.metadata?.model].filter(Boolean).join(" · ") || "N/A"}</b></div>
                  <div><span>Dye / Matrix:</span><b>{traceState.metadata?.dyeSet || "N/A"}</b></div>
                  <div><span>Run Timestamp:</span><b>{[traceState.metadata?.runDate, traceState.metadata?.runTime].filter(Boolean).join(" ") || "N/A"}</b></div>
                  <div><span>Lane / Avg Spacing:</span><b>{traceState.metadata?.lane ?? "—"} / {traceState.metadata?.avgSpacing ?? "—"} samples</b></div>
                  <div>
                    <span>Channel S/N%:</span>
                    <b>
                      {traceState.metadata?.snr
                        ? `A:${traceState.metadata.snr.A ?? "—"} C:${traceState.metadata.snr.C ?? "—"} G:${traceState.metadata.snr.G ?? "—"} T:${traceState.metadata.snr.T ?? "—"}`
                        : "N/A"}
                    </b>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Footer */}
        <div className="primer-dialog-footer" style={{ justifyContent: "flex-end", gap: 10 }}>
          {traceState?.sourceTabId && trimReport && trimReport.trimmedLength > 0 && (
            <button
              type="button"
              className="primer-btn-add"
              onClick={() => handleApplyTrim(false)}
            >
              ✓ Apply Q{qCutoff} Trim to Active Tab
            </button>
          )}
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
      aria-label="Sanger AB1 Chromatogram Viewer & Analyzer"
      onClick={(e) => !loading && !alignLoading && e.target === e.currentTarget && onClose()}
    >
      <div className="primer-dialog-card sanger-dialog-card">{innerContent}</div>
    </div>
  );
}
