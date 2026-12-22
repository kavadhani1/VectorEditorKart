/**
 * AutoAnnotateDialog.jsx
 *
 * Scans the active plasmid/DNA sequence against the bundled offline pLannotate
 * (SnapGene + FPbase 6-frame protein) and REPP feature libraries via Rust Tauri IPC,
 * then inserts selected annotations directly into OVE's sequence features track.
 */
import React, { useState, useEffect, useMemo, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import WindowedList from "./WindowedList.jsx";
import ExternalToolsDialog from "./ExternalToolsDialog.jsx";
import {
  normalizeAnnotationStrand,
  extractAnnotationSequence,
  deduplicateAutoAnnotations,
} from "../utils/dnaUtils.js";

function hasTauriIpc() {
  return (
    typeof window !== "undefined" &&
    typeof window.__TAURI_INTERNALS__?.invoke === "function"
  );
}

function formatCoords1Based(start, end) {
  const s = Number(start) + 1;
  const e = Number(end) + 1;
  if (end < start) {
    return `${s.toLocaleString()}..${e.toLocaleString()} (origin wrap)`;
  }
  return `${s.toLocaleString()}..${e.toLocaleString()}`;
}

function getExistingFeaturesList(sequenceData) {
  if (!sequenceData?.features) return [];
  if (Array.isArray(sequenceData.features)) return sequenceData.features;
  return Object.values(sequenceData.features);
}

function isSameLocusFeature(hit, existingList, parentSequence = "") {
  const hitStrand = normalizeAnnotationStrand(hit);
  const hitSeq = String(hit.sequence || extractAnnotationSequence(parentSequence, hit) || "")
    .replace(/\s+/g, "")
    .toUpperCase();
  const hitName = String(hit.name || "").trim().toLowerCase();
  const hitAppliedName = `${hitName}${hit.fragment ? " (fragment)" : ""}`;

  return existingList.some((ex) => {
    if (!ex) return false;
    const sameCoords =
      Number(ex.start) === Number(hit.start) &&
      Number(ex.end) === Number(hit.end) &&
      normalizeAnnotationStrand(ex) === hitStrand;
    if (!sameCoords) return false;

    if (parentSequence && hitSeq) {
      const exSeq = String(ex.matchedSequence || ex.sequence || extractAnnotationSequence(parentSequence, ex) || "")
        .replace(/\s+/g, "")
        .toUpperCase();
      if (exSeq && exSeq !== hitSeq) return false;
    }

    const exName = String(ex.name || "").trim().toLowerCase();
    if (exName === hitName || exName === hitAppliedName) return true;
    return (hit.aliases || []).some((a) => String(a).trim().toLowerCase() === exName);
  });
}

function identityBadgeStyle(pct) {
  if (pct >= 98) return { background: "#dcfce7", color: "#15803d", borderColor: "#86efac" };
  if (pct >= 90) return { background: "#dbeafe", color: "#1d4ed8", borderColor: "#93c5fd" };
  return { background: "#fef3c7", color: "#b45309", borderColor: "#fcd34d" };
}

export default function AutoAnnotateDialog({
  isOpen,
  onClose,
  sequenceData,
  onApplyFeatures,
}) {
  const [dbStats, setDbStats] = useState(null);
  const [minIdentity, setMinIdentity] = useState(85);
  const [minCoverage, setMinCoverage] = useState(50);
  const [minLength, setMinLength] = useState(15);
  const [includeProteins, setIncludeProteins] = useState(true);
  const [includeFragments, setIncludeFragments] = useState(true);
  const [includeShortMotifs, setIncludeShortMotifs] = useState(false);
  const [resolveOverlaps, setResolveOverlaps] = useState(true);

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [scanResult, setScanResult] = useState(null);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [filterText, setFilterText] = useState("");
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [showDbUploadDialog, setShowDbUploadDialog] = useState(false);

  const existingFeatures = useMemo(() => getExistingFeaturesList(sequenceData), [sequenceData]);
  const seqLength = sequenceData?.sequence?.length || 0;
  const isCircular = sequenceData?.circular !== false;

  const hitKey = useCallback(
    (h, idx) => `${h.id}__${h.start}_${h.end}_${h.strand}_${idx}`,
    []
  );

  const runScan = useCallback(async (overrides = {}) => {
    if (!sequenceData?.sequence) return;
    setLoading(true);
    setErrorMsg("");
    const requestPayload = {
      sequence: sequenceData.sequence,
      circular: isCircular,
      minIdentity: Number(overrides.minIdentity ?? minIdentity) || 85,
      minCoverage: Number(overrides.minCoverage ?? minCoverage) || 50,
      minLength: Number(overrides.minLength ?? minLength) || 15,
      includeShortMotifs: Boolean(overrides.includeShortMotifs ?? includeShortMotifs),
      includeProteins: Boolean(overrides.includeProteins ?? includeProteins),
      includeFragments: Boolean(overrides.includeFragments ?? includeFragments),
      resolveOverlaps: Boolean(overrides.resolveOverlaps ?? resolveOverlaps),
    };

    try {
      let res = null;
      if (hasTauriIpc()) {
        try {
          res = await invoke("auto_annotate_sequence", { request: requestPayload });
        } catch (ipcErr) {
          const msg = String(ipcErr?.message || ipcErr || "");
          if (msg.includes("DATABASE_NOT_INSTALLED")) {
            setErrorMsg(
              "Auto-Annotate feature database is not installed yet. Click 'Upload Annotation Data…' to import a local JSON file or load from a URL."
            );
            setShowDbUploadDialog(true);
            setLoading(false);
            return;
          }
          console.warn("Rust auto-annotate IPC unavailable, using JS fallback:", ipcErr);
        }
      }
      if (!res) {
        const { autoAnnotateSequenceJs } = await import("../utils/autoAnnotateFallback.js");
        res = await autoAnnotateSequenceJs(requestPayload);
      }
      setScanResult(res);

      const initialSelected = new Set();
      (res.hits || []).forEach((hit, idx) => {
        if (!isSameLocusFeature(hit, existingFeatures, sequenceData?.sequence || "") || replaceExisting) {
          initialSelected.add(hitKey(hit, idx));
        }
      });
      setSelectedIds(initialSelected);
    } catch (err) {
      setErrorMsg(String(err?.message || err || "Auto-annotate scan failed."));
    } finally {
      setLoading(false);
    }
  }, [
    sequenceData,
    isCircular,
    minIdentity,
    minCoverage,
    minLength,
    includeShortMotifs,
    includeProteins,
    includeFragments,
    resolveOverlaps,
    existingFeatures,
    replaceExisting,
    hitKey,
  ]);

  // Fetch DB stats and run initial scan whenever modal opens on a sequence.
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    (async () => {
      let dbReady = true;
      try {
        if (hasTauriIpc()) {
          const stats = await invoke("get_auto_annotate_stats");
          if (!cancelled && stats) setDbStats(stats);
        } else {
          const { getAutoAnnotateStatsJs } = await import("../utils/autoAnnotateFallback.js");
          const stats = await getAutoAnnotateStatsJs();
          if (!cancelled && stats) setDbStats(stats);
        }
      } catch (err) {
        const msg = String(err?.message || err || "");
        if (hasTauriIpc() && msg.includes("DATABASE_NOT_INSTALLED")) {
          dbReady = false;
          if (!cancelled) {
            setDbStats(null);
            setShowDbUploadDialog(true);
          }
          return;
        }
        try {
          const { getAutoAnnotateStatsJs } = await import("../utils/autoAnnotateFallback.js");
          const jsStats = await getAutoAnnotateStatsJs();
          if (!cancelled && jsStats) setDbStats(jsStats);
        } catch {
          // Non-fatal stats banner omission
        }
      }
      if (!cancelled && dbReady && sequenceData?.sequence) {
        runScan();
      }
    })();
    return () => {
      cancelled = true;
    };
    // Only auto-trigger when opening dialog or switching sequence identity
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, sequenceData?.name, seqLength]);

  // Escape key dismissal
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape" && !loading) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, loading, onClose]);

  const indexedHits = useMemo(() => {
    const raw = scanResult?.hits || [];
    const parentSeq = sequenceData?.sequence || "";
    return raw.map((hit, idx) => ({
      hit,
      key: hitKey(hit, idx),
      alreadyExists: isSameLocusFeature(hit, existingFeatures, parentSeq),
    }));
  }, [scanResult, existingFeatures, hitKey, sequenceData?.sequence]);

  const filteredHits = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return indexedHits;
    return indexedHits.filter(({ hit }) => {
      return (
        hit.name.toLowerCase().includes(q) ||
        hit.featureType.toLowerCase().includes(q) ||
        hit.source.toLowerCase().includes(q) ||
        (hit.blurb || "").toLowerCase().includes(q) ||
        (hit.aliases || []).some((a) => a.toLowerCase().includes(q))
      );
    });
  }, [indexedHits, filterText]);

  const toggleOne = (key) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleSelectAll = () => {
    setSelectedIds(new Set(filteredHits.map((x) => x.key)));
  };

  const handleSelectNone = () => {
    setSelectedIds(new Set());
  };

  const handleSelectHighConfidence = () => {
    const next = new Set();
    filteredHits.forEach(({ hit, key }) => {
      if (hit.percentIdentity >= 95 && (!hit.fragment || hit.percentCoverage >= 80)) {
        next.add(key);
      }
    });
    setSelectedIds(next);
  };

  const selectedPlan = useMemo(() => {
    const chosenCandidates = indexedHits
      .filter((item) => selectedIds.has(item.key))
      .map(({ hit, key }, idx) => {
        const suffix = hit.fragment ? " (fragment)" : "";
        const aliasText =
          hit.aliases && hit.aliases.length > 0 ? ` | Aliases: ${hit.aliases.join(", ")}` : "";
        return {
          _hitKey: key,
          id: `auto_${Date.now()}_${idx}_${hit.start}_${hit.end}`,
          name: `${hit.name}${suffix}`,
          start: hit.start,
          end: hit.end,
          strand: hit.strand,
          forward: hit.strand >= 0,
          type: hit.featureType || "misc_feature",
          color: hit.color || "#38bdf8",
          annotationType: "feature",
          notes: `[${hit.source} · ${hit.matchKind}] ${hit.percentIdentity}% id, ${hit.percentCoverage}% cov${aliasText}${hit.blurb ? ` — ${hit.blurb}` : ""}`,
          matchedSequence: hit.sequence || "",
        };
      });

    return deduplicateAutoAnnotations(chosenCandidates, {
      existingFeatures: replaceExisting ? [] : existingFeatures,
      parentSequence: sequenceData?.sequence || "",
    });
  }, [indexedHits, selectedIds, replaceExisting, existingFeatures, sequenceData?.sequence]);

  const duplicateSelectedKeys = useMemo(
    () => new Set(selectedPlan.duplicates.map((item) => item._hitKey)),
    [selectedPlan.duplicates]
  );

  const handleApply = () => {
    const chosen = selectedPlan.unique.map(({ _hitKey, matchedSequence, ...feature }) => feature);

    if (onApplyFeatures) {
      onApplyFeatures(chosen, replaceExisting, {
        skippedDuplicates: selectedPlan.skippedCount,
      });
    }
    onClose();
  };

  if (!isOpen) return null;

  const selectedCount = selectedIds.size;
  const uniqueSelectedCount = selectedPlan.unique.length;
  const skippedDuplicateCount = selectedPlan.skippedCount;
  const totalHits = indexedHits.length;

  return (
    <div
      className="primer-dialog-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Auto Annotate Sequence"
      onClick={(e) => !loading && e.target === e.currentTarget && onClose()}
    >
      <div className="primer-dialog-card auto-annotate-card">
        {/* Header */}
        <div className="primer-dialog-header">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ fontSize: 22 }} aria-hidden="true">🏷️</span>
            <div>
              <h2 className="auto-annotate-title">Auto Annotate Sequence</h2>
              <div className="auto-annotate-subtitle">
                pLannotate (SnapGene + FPbase) &amp; REPP Feature Database
                {dbStats && (
                  <span className="auto-annotate-db-pill">
                    {dbStats.dnaCount.toLocaleString()} DNA · {dbStats.proteinCount.toLocaleString()} FPbase proteins
                  </span>
                )}
              </div>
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

        {/* Sequence Summary + Parameters */}
        <div className="auto-annotate-controls">
          <div className="auto-annotate-seq-bar">
            <span>
              <b>{sequenceData?.name || "Untitled Sequence"}</b> · {seqLength.toLocaleString()} bp ·{" "}
              {isCircular ? "Circular" : "Linear"} · {existingFeatures.length} existing features
            </span>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              {scanResult && (
                <span className="auto-annotate-timing">
                  Matched {totalHits} features in {scanResult.elapsedMs} ms
                </span>
              )}
              <button
                type="button"
                className="converter-btn-secondary"
                style={{ fontSize: 11.5, padding: "3px 9px" }}
                onClick={() => setShowDbUploadDialog(true)}
                title="Upload, replace, or merge an auto_annotate_features.json annotation database"
              >
                ⬆ Upload Annotation Data…
              </button>
            </div>
          </div>

          <div className="auto-annotate-params-row">
            <label className="auto-annotate-field">
              <span>Min Identity (%)</span>
              <input
                type="number"
                min={60}
                max={100}
                step={1}
                className="primer-input-num"
                value={minIdentity}
                onChange={(e) => setMinIdentity(e.target.value)}
                style={{ width: 62 }}
              />
            </label>

            <label className="auto-annotate-field">
              <span>Min Coverage (%)</span>
              <input
                type="number"
                min={10}
                max={100}
                step={5}
                className="primer-input-num"
                value={minCoverage}
                onChange={(e) => setMinCoverage(e.target.value)}
                style={{ width: 62 }}
              />
            </label>

            <label className="auto-annotate-field">
              <span>Min Length (bp)</span>
              <input
                type="number"
                min={6}
                max={500}
                step={1}
                className="primer-input-num"
                value={minLength}
                onChange={(e) => setMinLength(e.target.value)}
                style={{ width: 62 }}
              />
            </label>

            <label className="auto-annotate-check" title="Translate in 6 reading frames against FPbase fluorescent proteins">
              <input
                type="checkbox"
                checked={includeProteins}
                onChange={(e) => setIncludeProteins(e.target.checked)}
              />
              <span>FPbase 6-frame proteins</span>
            </label>

            <label className="auto-annotate-check" title="Detect partial feature fragments (>=45 bp, >=90% id)">
              <input
                type="checkbox"
                checked={includeFragments}
                onChange={(e) => setIncludeFragments(e.target.checked)}
              />
              <span>Partial fragments</span>
            </label>

            <label className="auto-annotate-check" title="Include short primers/motifs down to 6 bp (exact match)">
              <input
                type="checkbox"
                checked={includeShortMotifs}
                onChange={(e) => setIncludeShortMotifs(e.target.checked)}
              />
              <span>Short motifs (≥6 bp)</span>
            </label>

            <label className="auto-annotate-check" title="Keep highest-scoring hit per locus (pLannotate 15% overlap wiggle)">
              <input
                type="checkbox"
                checked={resolveOverlaps}
                onChange={(e) => setResolveOverlaps(e.target.checked)}
              />
              <span>Resolve overlaps</span>
            </label>

            <button
              className="primer-btn-run"
              onClick={() => runScan()}
              disabled={loading || !sequenceData?.sequence}
              style={{ marginLeft: "auto" }}
            >
              {loading ? "Scanning Database…" : "🔍 Scan Sequence"}
            </button>
          </div>
        </div>

        {/* Error banner */}
        {errorMsg && (
          <div className="auto-annotate-error" role="alert">
            {errorMsg}
          </div>
        )}

        {/* Filter & Selection Toolbar */}
        <div className="auto-annotate-toolbar">
          <input
            type="text"
            className="auto-annotate-filter-input"
            placeholder="Filter matches by name, type, source, or description…"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
          />
          <div className="auto-annotate-bulk-actions">
            <button type="button" className="auto-annotate-link-btn" onClick={handleSelectAll}>
              Select All ({filteredHits.length})
            </button>
            <button type="button" className="auto-annotate-link-btn" onClick={handleSelectHighConfidence}>
              ≥95% High-Conf
            </button>
            <button type="button" className="auto-annotate-link-btn" onClick={handleSelectNone}>
              Clear
            </button>
          </div>
        </div>

        {/* Results Table */}
        <div className="auto-annotate-table-wrap">
          {loading ? (
            <div className="auto-annotate-empty">
              Matching DNA motifs and 6-frame translated fluorescent proteins against 2,861 library entries…
            </div>
          ) : filteredHits.length === 0 ? (
            <div className="auto-annotate-empty">
              {totalHits === 0
                ? "No matching features met the current thresholds. Try lowering Min Identity or Min Coverage and rescanning."
                : "No matches match your text filter."}
            </div>
          ) : filteredHits.length > 80 ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  fontSize: 11.5,
                  color: "var(--vek-text-muted)",
                  padding: "4px 6px",
                }}
              >
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={filteredHits.every((x) => selectedIds.has(x.key))}
                    onChange={(e) => (e.target.checked ? handleSelectAll() : handleSelectNone())}
                  />
                  <span>Virtual Scroll ({filteredHits.length.toLocaleString()} matches)</span>
                </label>
              </div>
              <WindowedList
                items={filteredHits}
                rowHeight={56}
                maxHeight={330}
                getKey={(entry) => entry.key}
                renderItem={({ hit, key, alreadyExists }) => {
                  const checked = selectedIds.has(key);
                  const idStyle = identityBadgeStyle(hit.percentIdentity);
                  return (
                    <div
                      onClick={() => toggleOne(key)}
                      style={{
                        display: "grid",
                        gridTemplateColumns: "28px minmax(180px, 1.5fr) 90px 125px 72px 72px 86px",
                        alignItems: "center",
                        gap: 8,
                        padding: "6px 8px",
                        borderRadius: 6,
                        border: "1px solid var(--vek-border)",
                        background: checked ? "var(--vek-accent-light)" : "var(--vek-bg-surface)",
                        cursor: "pointer",
                        fontSize: 12,
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => toggleOne(key)}
                        aria-label={`Select ${hit.name}`}
                      />
                      <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                        <span className="auto-annotate-color-dot" style={{ backgroundColor: hit.color || "#38bdf8" }} />
                        <b style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{hit.name}</b>
                        {alreadyExists && !replaceExisting && (
                          <span className="auto-annotate-tag existing">existing</span>
                        )}
                        {checked && duplicateSelectedKeys.has(key) && !(alreadyExists && !replaceExisting) && (
                          <span
                            className="auto-annotate-tag existing"
                            title="Identical in name, coordinates, and sequence to another selected entry — only one annotation will be added"
                          >
                            duplicate
                          </span>
                        )}
                      </div>
                      <span className="auto-annotate-type-pill">{hit.featureType}</span>
                      <span className="auto-annotate-mono">{formatCoords1Based(hit.start, hit.end)}</span>
                      <span className="auto-annotate-mono">{hit.matchLength.toLocaleString()} bp</span>
                      <span className="auto-annotate-pct-pill" style={idStyle}>
                        {hit.percentIdentity.toFixed(1)}%
                      </span>
                      <span style={{ fontSize: 11, color: "var(--vek-text-muted)", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {hit.source}
                      </span>
                    </div>
                  );
                }}
              />
            </div>
          ) : (
            <table className="auto-annotate-table">
              <thead>
                <tr>
                  <th style={{ width: 34, textAlign: "center" }}>
                    <input
                      type="checkbox"
                      aria-label="Toggle all visible matches"
                      checked={
                        filteredHits.length > 0 &&
                        filteredHits.every((x) => selectedIds.has(x.key))
                      }
                      onChange={(e) => (e.target.checked ? handleSelectAll() : handleSelectNone())}
                    />
                  </th>
                  <th>Feature</th>
                  <th>Type</th>
                  <th>Position (1-based)</th>
                  <th>Length</th>
                  <th>Strand</th>
                  <th>Identity</th>
                  <th>Coverage</th>
                  <th>Source</th>
                </tr>
              </thead>
              <tbody>
                {filteredHits.map(({ hit, key, alreadyExists }) => {
                  const checked = selectedIds.has(key);
                  const idStyle = identityBadgeStyle(hit.percentIdentity);
                  return (
                    <tr
                      key={key}
                      className={checked ? "auto-annotate-row-selected" : ""}
                      onClick={() => toggleOne(key)}
                    >
                      <td style={{ textAlign: "center" }} onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleOne(key)}
                          aria-label={`Select ${hit.name}`}
                        />
                      </td>
                      <td>
                        <div className="auto-annotate-name-cell">
                          <span
                            className="auto-annotate-color-dot"
                            style={{ backgroundColor: hit.color || "#38bdf8" }}
                          />
                          <div>
                            <div className="auto-annotate-name-line">
                              <b>{hit.name}</b>
                              {hit.fragment && (
                                <span className="auto-annotate-tag fragment" title="Partial match (<95% reference coverage)">
                                  fragment
                                </span>
                              )}
                              {alreadyExists && !replaceExisting && (
                                <span className="auto-annotate-tag existing" title="Matching annotation already exists at these coordinates">
                                  already annotated
                                </span>
                              )}
                              {checked && duplicateSelectedKeys.has(key) && !(alreadyExists && !replaceExisting) && (
                                <span
                                  className="auto-annotate-tag existing"
                                  title="Identical in name, coordinates, and sequence to another selected entry — only one annotation will be added"
                                >
                                  duplicate (skipped)
                                </span>
                              )}
                            </div>
                            {hit.blurb && (
                              <div className="auto-annotate-blurb" title={hit.blurb}>
                                {hit.blurb}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td>
                        <span className="auto-annotate-type-pill">{hit.featureType}</span>
                      </td>
                      <td className="auto-annotate-mono">
                        {formatCoords1Based(hit.start, hit.end)}
                      </td>
                      <td className="auto-annotate-mono">{hit.matchLength.toLocaleString()} bp</td>
                      <td>
                        <span className={`auto-annotate-strand ${hit.strand >= 0 ? "fwd" : "rev"}`}>
                          {hit.strand >= 0 ? "+ (fwd)" : "− (rev)"}
                        </span>
                      </td>
                      <td>
                        <span className="auto-annotate-pct-pill" style={idStyle}>
                          {hit.percentIdentity.toFixed(1)}%
                        </span>
                      </td>
                      <td className="auto-annotate-mono">{hit.percentCoverage.toFixed(1)}%</td>
                      <td>
                        <div className="auto-annotate-source-cell">
                          <span>{hit.source}</span>
                          {hit.matchKind.startsWith("Protein") && (
                            <span className="auto-annotate-tag protein">6-frame AA</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer */}
        <div className="primer-dialog-footer" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
          <label className="auto-annotate-check" style={{ fontSize: 12.5 }}>
            <input
              type="checkbox"
              checked={replaceExisting}
              onChange={(e) => setReplaceExisting(e.target.checked)}
            />
            <span>Replace existing sequence features ({existingFeatures.length}) instead of merging</span>
          </label>

          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <button className="primer-btn-cancel" onClick={onClose} disabled={loading}>
              Cancel
            </button>
            <button
              className="primer-btn-add"
              disabled={loading || selectedCount === 0}
              onClick={handleApply}
            >
              {skippedDuplicateCount > 0
                ? `✓ Add ${uniqueSelectedCount} Feature${uniqueSelectedCount === 1 ? "" : "s"} (${skippedDuplicateCount} duplicate${skippedDuplicateCount === 1 ? "" : "s"} skipped)`
                : `✓ Add ${uniqueSelectedCount} Selected Feature${uniqueSelectedCount === 1 ? "" : "s"}`}
            </button>
          </div>
        </div>
      </div>
      {showDbUploadDialog && (
        <ExternalToolsDialog
          isOpen={true}
          focusToolId="feature_db"
          isUploadUpdate={Boolean(dbStats)}
          onClose={() => setShowDbUploadDialog(false)}
          onInstalled={async () => {
            setShowDbUploadDialog(false);
            setErrorMsg("");
            try {
              if (hasTauriIpc()) {
                const stats = await invoke("get_auto_annotate_stats");
                if (stats) setDbStats(stats);
              }
            } catch {
              // ignore
            }
            if (sequenceData?.sequence) {
              runScan();
            }
          }}
        />
      )}
    </div>
  );
}
