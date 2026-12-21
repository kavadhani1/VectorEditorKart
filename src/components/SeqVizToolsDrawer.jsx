/**
 * SeqVizToolsDrawer.jsx
 *
 * Interactive per-tab SeqViz-inspired tools panel:
 *  - Mismatch-tolerant IUPAC DNA search (0–3 mismatches + RevComp) with map highlights
 *  - Custom / CRISPR enzyme sites (SpCas9 NGG, Cas12a, custom IUPAC + range bounds)
 *  - Non-destructive multi-region highlights layer (with Primer3 & Search integration)
 *  - Targeted range amino-acid translation (+1/+2/+3/-1/-2/-3) & map overlay
 */
import React, { useState, useMemo, useEffect, useRef } from "react";
import {
  findApproxMatchesInSeq,
  translateDnaRange,
  CUSTOM_ENZYME_PRESETS,
} from "../utils/dnaUtils.js";

export default function SeqVizToolsDrawer({
  isOpen,
  onClose,
  store,
  editorName,
  sequenceData,
  highlights,
  onChangeHighlights,
  customEnzymes,
  onChangeCustomEnzymes,
  onSyncTempAnnotations,
}) {
  const [activeTab, setActiveTab] = useState("mismatch"); // "mismatch" | "enzymes" | "highlights" | "translate"

  const seq = sequenceData?.sequence || "";
  const seqLen = seq.length;
  const circular = sequenceData?.circular !== false;

  // ── 1. Mismatch Search state ────────────────────────────────────────────
  const [mmQuery, setMmQuery] = useState("");
  const [mmAllowed, setMmAllowed] = useState(1);
  const [mmRevComp, setMmRevComp] = useState(true);

  const mmHits = useMemo(() => {
    if (!mmQuery.trim() || seqLen === 0) return [];
    return findApproxMatchesInSeq(seq, mmQuery, {
      circular,
      maxMismatches: mmAllowed,
      searchRevComp: mmRevComp,
      maxHits: 80,
    });
  }, [seq, seqLen, circular, mmQuery, mmAllowed, mmRevComp]);

  // Sync mismatch hits to OVE temporary searchLayers only when drawer has an active query
  // (avoids overwriting OVE findTool highlights on mount or while drawer is closed)
  const syncedSearchRef = useRef(false);
  useEffect(() => {
    if (!onSyncTempAnnotations) return;
    const hasQuery = mmQuery.trim().length > 0;
    if (isOpen && hasQuery) {
      const searchLayers = mmHits.map((h, i) => ({
        id: `vek_mm_${i}`,
        start: h.start,
        end: h.end,
        forward: h.forward,
        color: h.mismatches === 0 ? "#22c55e" : "#f59e0b",
        mismatchPositions: h.mismatchPositions,
      }));
      syncedSearchRef.current = true;
      onSyncTempAnnotations({ searchLayers });
    } else if (syncedSearchRef.current) {
      syncedSearchRef.current = false;
      onSyncTempAnnotations({ searchLayers: [] });
    }
  }, [isOpen, mmQuery, mmHits, onSyncTempAnnotations]);

  const jumpToRange = (start, end, forward = true) => {
    if (!store || !editorName) return;
    store.dispatch({
      type: "SELECTION_LAYER_UPDATE",
      payload: { start, end, forward },
      meta: { editorName, disregardUndo: true },
    });
  };

  // ── 2. Custom / CRISPR Enzymes state ────────────────────────────────────
  const [enzName, setEnzName] = useState("");
  const [enzSite, setEnzSite] = useState("");
  const [enzFcut, setEnzFcut] = useState(0);
  const [enzRcut, setEnzRcut] = useState(0);
  const [enzColor, setEnzColor] = useState("#ec4899");
  const [enzRangeStart, setEnzRangeStart] = useState("");
  const [enzRangeEnd, setEnzRangeEnd] = useState("");

  const customEnzymeHits = useMemo(() => {
    if (!seq || customEnzymes.length === 0) return [];
    const results = [];
    customEnzymes.forEach((enz) => {
      const hasStart = enz.rangeStart !== null && enz.rangeStart !== undefined && enz.rangeStart !== "";
      const hasEnd = enz.rangeEnd !== null && enz.rangeEnd !== undefined && enz.rangeEnd !== "";
      const rStart = hasStart || hasEnd ? Math.max(0, Number(hasStart ? enz.rangeStart : 1) - 1) : null;
      const rEnd = hasStart || hasEnd ? Math.max(0, Number(hasEnd ? enz.rangeEnd : Math.max(1, seqLen)) - 1) : null;
      const hits = findApproxMatchesInSeq(seq, enz.site, {
        circular,
        maxMismatches: 0,
        searchRevComp: true,
        rangeStart: rStart,
        rangeEnd: rEnd,
        maxHits: 40,
      });
      hits.forEach((h) => {
        results.push({ ...h, enzyme: enz });
      });
    });
    results.sort((a, b) => a.start - b.start);
    return results;
  }, [seq, circular, customEnzymes]);

  const handleAddCustomEnzyme = (preset = null) => {
    const name = (preset?.name || enzName).trim();
    const site = (preset?.site || enzSite).replace(/[^A-Za-z]/g, "").toUpperCase();
    if (!name || !site) {
      window.toastr?.warning?.("Enter both an enzyme name and a DNA recognition site.");
      return;
    }

    const newEnz = {
      id: `cenz_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name,
      site,
      topSnipOffset: preset ? preset.topSnipOffset : Number(enzFcut) || 0,
      bottomSnipOffset: preset ? preset.bottomSnipOffset : Number(enzRcut) || 0,
      color: preset?.color || enzColor,
      rangeStart: !preset && enzRangeStart ? Number(enzRangeStart) : null,
      rangeEnd: !preset && enzRangeEnd ? Number(enzRangeEnd) : null,
    };

    if (customEnzymes.some((e) => e.name === newEnz.name && e.site === newEnz.site)) {
      window.toastr?.info?.(`Custom enzyme "${newEnz.name}" (${newEnz.site}) is already added.`);
      return;
    }
    onChangeCustomEnzymes([...customEnzymes, newEnz]);
    if (!preset) {
      setEnzName("");
      setEnzSite("");
      setEnzFcut(0);
      setEnzRcut(0);
      setEnzRangeStart("");
      setEnzRangeEnd("");
    }
  };

  // ── 3. Non-Destructive Highlights state ─────────────────────────────────
  const [hlName, setHlName] = useState("ROI");
  const [hlStart, setHlStart] = useState("1");
  const [hlEnd, setHlEnd] = useState("100");
  const [hlColor, setHlColor] = useState("#f59e0b");

  const handleUseSelectionForHighlight = () => {
    const sel = store?.getState()?.VectorEditor?.[editorName]?.selectionLayer;
    if (sel && sel.start > -1 && sel.end > -1) {
      setHlStart(String(sel.start + 1));
      setHlEnd(String(sel.end + 1));
    } else {
      window.toastr?.warning?.("Select a sequence region in the editor first.");
    }
  };

  const handleAddHighlight = () => {
    if (seqLen === 0) return;
    let s = Math.max(0, Math.min(seqLen - 1, (parseInt(hlStart, 10) || 1) - 1));
    let e = Math.max(0, Math.min(seqLen - 1, (parseInt(hlEnd, 10) || 1) - 1));
    if (!circular && s > e) {
      [s, e] = [e, s];
    }
    onChangeHighlights([
      ...highlights,
      {
        id: `hl_${Date.now()}`,
        name: hlName.trim() || `Highlight ${highlights.length + 1}`,
        start: s,
        end: e,
        color: hlColor,
      },
    ]);
  };

  // ── 4. Targeted Range Translation state ─────────────────────────────────
  const [trStart, setTrStart] = useState("1");
  const [trEnd, setTrEnd] = useState(String(Math.min(300, Math.max(1, seqLen))));
  const [trFrame, setTrFrame] = useState(1);
  const [trCopied, setTrCopied] = useState(false);

  // Sync trEnd when sequence grows from empty (e.g. typing in a blank sequence)
  useEffect(() => {
    if (seqLen > 0) {
      setTrEnd((prev) => (prev === "1" || parseInt(prev, 10) > seqLen ? String(Math.min(300, seqLen)) : prev));
    }
  }, [seqLen]);

  const handleUseSelectionForTranslate = () => {
    const sel = store?.getState()?.VectorEditor?.[editorName]?.selectionLayer;
    if (sel && sel.start > -1 && sel.end > -1) {
      setTrStart(String(sel.start + 1));
      setTrEnd(String(sel.end + 1));
    } else {
      window.toastr?.warning?.("Select a sequence region in the editor first.");
    }
  };

  const translationResult = useMemo(() => {
    if (seqLen === 0) return { dna: "", protein: "", mwDa: 0, codons: 0 };
    const s0 = Math.max(0, (parseInt(trStart, 10) || 1) - 1);
    const e0 = Math.max(0, Math.min(seqLen - 1, (parseInt(trEnd, 10) || seqLen) - 1));
    return translateDnaRange(seq, s0, e0, { frame: trFrame, circular });
  }, [seq, seqLen, trStart, trEnd, trFrame, circular]);

  const handlePinTranslationHighlight = () => {
    const s0 = Math.max(0, (parseInt(trStart, 10) || 1) - 1);
    const e0 = Math.max(0, Math.min(seqLen - 1, (parseInt(trEnd, 10) || seqLen) - 1));
    const previewAa = translationResult.protein.slice(0, 12);
    onChangeHighlights([
      ...highlights,
      {
        id: `tr_hl_${Date.now()}`,
        name: `AA (${trFrame > 0 ? `+${trFrame}` : trFrame}): ${previewAa}${translationResult.protein.length > 12 ? "…" : ""} (${translationResult.codons} aa)`,
        start: s0,
        end: e0,
        strand: trFrame > 0 ? 1 : -1,
        color: "#8b5cf6",
      },
    ]);
  };

  if (!isOpen) return null;

  return (
    <div className="seqviz-drawer">
      <div className="seqviz-drawer-header">
        <span style={{ fontWeight: 700, fontSize: 12.5 }}>✨ SeqViz Sequence Tools</span>
        <button className="converter-close-btn" onClick={onClose} title="Close Drawer">✕</button>
      </div>

      {/* Sub-navigation */}
      <div className="seqviz-tabs">
        <button
          className={`seqviz-tab ${activeTab === "mismatch" ? "active" : ""}`}
          onClick={() => setActiveTab("mismatch")}
        >
          🔍 Mismatch
        </button>
        <button
          className={`seqviz-tab ${activeTab === "enzymes" ? "active" : ""}`}
          onClick={() => setActiveTab("enzymes")}
        >
          ✂️ CRISPR/Enz
        </button>
        <button
          className={`seqviz-tab ${activeTab === "highlights" ? "active" : ""}`}
          onClick={() => setActiveTab("highlights")}
        >
          🖍️ Highlights ({highlights.length})
        </button>
        <button
          className={`seqviz-tab ${activeTab === "translate" ? "active" : ""}`}
          onClick={() => setActiveTab("translate")}
        >
          🧬 Translate
        </button>
      </div>

      <div className="seqviz-drawer-body">
        {activeTab === "mismatch" && (
          <div className="seqviz-panel">
            <label className="converter-label">IUPAC &amp; Mismatch Search</label>
            <input
              type="text"
              className="converter-input"
              placeholder="Pattern (e.g., GAATTC, NNGG, primer oligo)..."
              value={mmQuery}
              onChange={(e) => setMmQuery(e.target.value)}
            />
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <select
                className="library-mini-select"
                value={mmAllowed}
                onChange={(e) => setMmAllowed(Number(e.target.value))}
              >
                <option value={0}>0 Mismatches</option>
                <option value={1}>≤ 1 Mismatch</option>
                <option value={2}>≤ 2 Mismatches</option>
                <option value={3}>≤ 3 Mismatches</option>
              </select>
              <label className="converter-checkbox">
                <input
                  type="checkbox"
                  checked={mmRevComp}
                  onChange={(e) => setMmRevComp(e.target.checked)}
                />
                RevComp
              </label>
            </div>

            <div className="seqviz-list-info">
              {mmQuery.trim()
                ? `${mmHits.length} hit(s) highlighted on map`
                : "Enter a motif (supports IUPAC codes R,Y,S,W,K,M,N). Matches highlight live on the map."}
            </div>

            <div className="seqviz-results-list">
              {mmHits.map((h, idx) => (
                <div
                  key={idx}
                  className="seqviz-result-item"
                  onClick={() => jumpToRange(h.start, h.end, h.forward)}
                >
                  <div>
                    <strong>{h.start + 1}..{h.end + 1}</strong> ({h.forward ? "+" : "-"})
                  </div>
                  <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <code style={{ fontSize: 11 }}>{h.matchedSeq}</code>
                    <span className={`mm-badge ${h.mismatches === 0 ? "exact" : "approx"}`}>
                      {h.mismatches} mm
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeTab === "enzymes" && (
          <div className="seqviz-panel">
            <label className="converter-label">Quick Presets (CRISPR / Nickases)</label>
            <div className="converter-format-pills">
              {CUSTOM_ENZYME_PRESETS.map((p) => (
                <button
                  key={p.name}
                  type="button"
                  className="converter-btn-secondary"
                  style={{ fontSize: 11, padding: "4px 8px" }}
                  onClick={() => handleAddCustomEnzyme(p)}
                >
                  + {p.name} ({p.site})
                </button>
              ))}
            </div>

            <label className="converter-label" style={{ marginTop: 6 }}>Add Custom / Range Enzyme</label>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
              <input
                type="text"
                className="converter-input"
                placeholder="Name (e.g. Cas9)"
                value={enzName}
                onChange={(e) => setEnzName(e.target.value)}
              />
              <input
                type="text"
                className="converter-input"
                placeholder="Site (e.g. NGG)"
                value={enzSite}
                onChange={(e) => setEnzSite(e.target.value)}
              />
              <input
                type="number"
                className="converter-input"
                placeholder="Range Start (opt)"
                value={enzRangeStart}
                onChange={(e) => setEnzRangeStart(e.target.value)}
              />
              <input
                type="number"
                className="converter-input"
                placeholder="Range End (opt)"
                value={enzRangeEnd}
                onChange={(e) => setEnzRangeEnd(e.target.value)}
              />
              <input
                type="number"
                className="converter-input"
                placeholder="Top Cut Offset"
                title="Top strand cut offset relative to recognition site start"
                value={enzFcut}
                onChange={(e) => setEnzFcut(e.target.value)}
              />
              <input
                type="number"
                className="converter-input"
                placeholder="Bottom Cut Offset"
                title="Bottom strand cut offset relative to recognition site start"
                value={enzRcut}
                onChange={(e) => setEnzRcut(e.target.value)}
              />
            </div>
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input
                type="color"
                value={enzColor}
                onChange={(e) => setEnzColor(e.target.value)}
                title="Highlight color"
                style={{ width: 28, height: 26, border: "none", padding: 0 }}
              />
              <button
                type="button"
                className="converter-btn-primary"
                style={{ flex: 1 }}
                onClick={() => handleAddCustomEnzyme(null)}
              >
                + Add Custom Enzyme
              </button>
            </div>

            <div className="converter-label" style={{ marginTop: 6 }}>
              Active Custom Enzymes ({customEnzymes.length})
            </div>
            <div className="seqviz-results-list" style={{ maxHeight: 140 }}>
              {customEnzymes.map((e) => (
                <div key={e.id} className="seqviz-result-item">
                  <span>
                    <strong style={{ color: e.color }}>{e.name}</strong> · <code>{e.site}</code>
                    {e.rangeStart != null && e.rangeEnd != null
                      ? ` [${e.rangeStart}..${e.rangeEnd}]`
                      : e.rangeStart != null
                      ? ` [${e.rangeStart}..end]`
                      : e.rangeEnd != null
                      ? ` [1..${e.rangeEnd}]`
                      : ""}
                  </span>
                  <button
                    className="batch-remove-btn"
                    onClick={() =>
                      onChangeCustomEnzymes(customEnzymes.filter((x) => x.id !== e.id))
                    }
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>

            {customEnzymeHits.length > 0 && (
              <>
                <div className="converter-label" style={{ marginTop: 4 }}>
                  Detected Sites ({customEnzymeHits.length})
                </div>
                <div className="seqviz-results-list">
                  {customEnzymeHits.map((h, i) => (
                    <div
                      key={i}
                      className="seqviz-result-item"
                      onClick={() => jumpToRange(h.start, h.end, h.forward)}
                    >
                      <span>{h.enzyme.name} ({h.forward ? "+" : "-"})</span>
                      <code>{h.start + 1}..{h.end + 1}</code>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {activeTab === "highlights" && (
          <div className="seqviz-panel">
            <label className="converter-label">Add Temporary Map Highlight</label>
            <input
              type="text"
              className="converter-input"
              placeholder="Label (e.g. Amplicon, Target ROI)"
              value={hlName}
              onChange={(e) => setHlName(e.target.value)}
            />
            <div style={{ display: "flex", gap: 6 }}>
              <input
                type="number"
                className="converter-input"
                placeholder="Start (1-bp)"
                value={hlStart}
                onChange={(e) => setHlStart(e.target.value)}
              />
              <input
                type="number"
                className="converter-input"
                placeholder="End (1-bp)"
                value={hlEnd}
                onChange={(e) => setHlEnd(e.target.value)}
              />
              <input
                type="color"
                value={hlColor}
                onChange={(e) => setHlColor(e.target.value)}
                style={{ width: 32, height: 30, border: "none", padding: 0 }}
              />
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <button className="converter-btn-secondary" onClick={handleUseSelectionForHighlight}>
                📐 Use Selection
              </button>
              <button className="converter-btn-primary" style={{ flex: 1 }} onClick={handleAddHighlight}>
                + Add Highlight
              </button>
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 6 }}>
              <span className="converter-label">Active Overlays ({highlights.length})</span>
              {highlights.length > 0 && (
                <button
                  className="batch-remove-btn"
                  style={{ fontSize: 11 }}
                  onClick={() => onChangeHighlights([])}
                >
                  Clear All
                </button>
              )}
            </div>
            <div className="seqviz-results-list">
              {highlights.map((h) => (
                <div
                  key={h.id}
                  className="seqviz-result-item"
                  onClick={() => jumpToRange(h.start, h.end, h.strand !== -1)}
                >
                  <span>
                    <span
                      style={{
                        display: "inline-block",
                        width: 9,
                        height: 9,
                        borderRadius: 2,
                        background: h.color || "#f59e0b",
                        marginRight: 6,
                      }}
                    />
                    <strong>{h.name}</strong> ({h.start + 1}..{h.end + 1})
                  </span>
                  <button
                    className="batch-remove-btn"
                    onClick={(ev) => {
                      ev.stopPropagation();
                      onChangeHighlights(highlights.filter((x) => x.id !== h.id));
                    }}
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeTab === "translate" && (
          <div className="seqviz-panel">
            <label className="converter-label">Targeted Range Translation</label>
            <div style={{ display: "flex", gap: 6 }}>
              <input
                type="number"
                className="converter-input"
                placeholder="Start (1-bp)"
                value={trStart}
                onChange={(e) => setTrStart(e.target.value)}
              />
              <input
                type="number"
                className="converter-input"
                placeholder="End (1-bp)"
                value={trEnd}
                onChange={(e) => setTrEnd(e.target.value)}
              />
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <select
                className="converter-select"
                value={trFrame}
                onChange={(e) => setTrFrame(Number(e.target.value))}
              >
                <option value={1}>Frame +1 (Forward)</option>
                <option value={2}>Frame +2 (Forward)</option>
                <option value={3}>Frame +3 (Forward)</option>
                <option value={-1}>Frame -1 (Reverse)</option>
                <option value={-2}>Frame -2 (Reverse)</option>
                <option value={-3}>Frame -3 (Reverse)</option>
              </select>
              <button className="converter-btn-secondary" onClick={handleUseSelectionForTranslate}>
                📐 Selection
              </button>
            </div>

            <div className="seqviz-list-info">
              <strong>{translationResult.codons} aa</strong> · {(translationResult.mwDa / 1000).toFixed(2)} kDa
            </div>

            <pre className="seqviz-aa-box">
              {translationResult.protein || "(Select valid nucleotide range >= 3 bp)"}
            </pre>

            <div style={{ display: "flex", gap: 6 }}>
              <button
                className="converter-btn-secondary"
                disabled={!translationResult.protein}
                onClick={() => {
                  if (!navigator.clipboard?.writeText) {
                    window.toastr?.warning?.("Clipboard API unavailable.");
                    return;
                  }
                  navigator.clipboard
                    .writeText(translationResult.protein)
                    .then(() => {
                      setTrCopied(true);
                      setTimeout(() => setTrCopied(false), 1500);
                    })
                    .catch(() => {
                      window.toastr?.error?.("Failed to copy translation to clipboard.");
                    });
                }}
              >
                {trCopied ? "✅ Copied" : "📋 Copy AA"}
              </button>
              <button
                className="converter-btn-primary"
                style={{ flex: 1 }}
                disabled={!translationResult.protein}
                onClick={handlePinTranslationHighlight}
              >
                📌 Pin Overlay on Map
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
