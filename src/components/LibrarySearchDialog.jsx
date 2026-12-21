/**
 * LibrarySearchDialog.jsx
 *
 * Local SQLite (winsqlite3 FTS5 + DNA motif) Sequence & Annotation Library Search:
 *  - Indexes folders of GenBank, FASTA, GFF3, GFF2, GTF, BED, EMBL, and BioJSON files
 *  - Indexes open workspace tabs & built-in sample plasmids on demand
 *  - Instant FTS5 + annotation + exact/reverse-complement DNA motif search
 *  - One-click "Open in New Tab" straight from SQLite search results
 */
import React, { useState, useEffect, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { tidyUpSequenceData } from "@teselagen/sequence-utils";
import { getLiveSequenceData } from "../utils/dnaUtils.js";
import { normalizeSequenceForBackend } from "../utils/bioConverters.js";
import { SAMPLE_PLASMIDS, sampleToSequenceData } from "../utils/samplePlasmids.js";

function hasTauriIpc() {
  return (
    typeof window !== "undefined" &&
    typeof window.__TAURI_INTERNALS__?.invoke === "function"
  );
}

export default function LibrarySearchDialog({
  isOpen,
  onClose,
  tabs = [],
  onOpenSequenceInTab,
  embedded = false,
  hidden = false,
}) {
  const [queryText, setQueryText] = useState("");
  const [mode, setMode] = useState("smart"); // "smart" | "fts" | "motif"
  const [topology, setTopology] = useState(""); // "" | "circular" | "linear"
  const [annotationKind, setAnnotationKind] = useState("all"); // "all" | "feature" | "primer" | "part"
  const [searchRevComp, setSearchRevComp] = useState(true);
  const [maxMismatches, setMaxMismatches] = useState(0);

  const [stats, setStats] = useState(null);
  const [hits, setHits] = useState([]);
  const [selectedHitId, setSelectedHitId] = useState(null);
  const [loading, setLoading] = useState(false);
  const [indexing, setIndexing] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);

  const refreshStats = useCallback(async () => {
    if (!hasTauriIpc()) {
      const sampleCount = SAMPLE_PLASMIDS.length;
      const openCount = tabs.filter((t) => !t.sequenceData?.isAlignment && t.sequenceData?.sequence).length;
      setStats({
        sequence_count: sampleCount + openCount,
        annotation_count: 0,
        primer_count: 0,
        total_bp: SAMPLE_PLASMIDS.reduce((s, p) => s + (p.size || 0), 0),
        db_size_bytes: 0,
        db_path: "Browser Preview (In-Memory)",
        folders: [],
      });
      return;
    }
    try {
      const s = await invoke("db_get_stats");
      setStats(s);
    } catch (err) {
      setErrorMsg(`SQLite stats error: ${err}`);
    }
  }, [tabs]);

  const runSearch = useCallback(async () => {
    if (!isOpen) return;
    setLoading(true);
    setErrorMsg("");
    try {
      if (!hasTauriIpc()) {
        const q = queryText.trim().toLowerCase();
        const combined = [];
        let fakeId = 1;
        for (const t of tabs) {
          const live = getLiveSequenceData(t) || t.sequenceData;
          if (!live || live.isAlignment || !live.sequence) continue;
          const seqUpper = live.sequence.toUpperCase();
          const name = t.name || live.name || "Tab";
          if (!q || name.toLowerCase().includes(q) || seqUpper.includes(q.toUpperCase())) {
            combined.push({
              id: `tab:${t.id}`,
              _localSeq: live,
              name,
              file_name: t.sourceFileName || name,
              file_path: t.filePath || "",
              description: live.description || "Open workspace tab",
              length_bp: live.sequence.length,
              circular: live.circular !== false,
              gc_percent: ((seqUpper.match(/[GC]/g) || []).length / Math.max(1, seqUpper.length)) * 100,
              source_kind: "open tab",
              format: "memory",
              feature_count: Array.isArray(live.features) ? live.features.length : Object.keys(live.features || {}).length,
              primer_count: Array.isArray(live.primers) ? live.primers.length : Object.keys(live.primers || {}).length,
              matched_annotations: [],
              motif_matches: [],
            });
          }
        }
        for (const p of SAMPLE_PLASMIDS) {
          const sd = sampleToSequenceData(p);
          if (!q || p.displayName.toLowerCase().includes(q) || p.description.toLowerCase().includes(q) || sd.sequence.toUpperCase().includes(q.toUpperCase())) {
            combined.push({
              id: `sample:${p.id}:${fakeId++}`,
              _localSeq: sd,
              name: p.displayName,
              file_name: `${p.id}.gb`,
              file_path: `sample://${p.id}`,
              description: p.description,
              length_bp: sd.sequence.length,
              circular: sd.circular !== false,
              gc_percent: ((sd.sequence.toUpperCase().match(/[GC]/g) || []).length / Math.max(1, sd.sequence.length)) * 100,
              source_kind: "sample",
              format: "gb",
              feature_count: sd.features?.length || 0,
              primer_count: sd.primers?.length || 0,
              matched_annotations: (sd.features || []).slice(0, 6).map((f) => ({
                kind: "feature",
                name: f.name,
                feat_type: f.type || "misc_feature",
                start_1bp: (f.start ?? 0) + 1,
                end_1bp: (f.end ?? 0) + 1,
                strand: f.forward === false ? -1 : 1,
              })),
              motif_matches: [],
            });
          }
        }
        setHits(combined);
        setSelectedHitId((prevId) => (combined.some((h) => h.id === prevId) ? prevId : combined[0]?.id || null));
        setStatusMsg("Browser Preview mode: searching open workspace tabs & built-in sample plasmids (run Desktop app for full SQLite folder indexing).");
        return;
      }

      const res = await invoke("db_search", {
        query: {
          text: queryText,
          mode,
          topology: topology || null,
          annotation_kind: annotationKind === "all" ? null : annotationKind,
          search_rev_comp: searchRevComp,
          max_mismatches: maxMismatches,
          limit: 60,
        },
      });
      setHits(res || []);
      setSelectedHitId((prevId) => {
        if (res && res.length > 0 && !res.some((h) => h.id === prevId)) {
          return res[0].id;
        }
        if (!res || res.length === 0) return null;
        return prevId;
      });
    } catch (err) {
      setErrorMsg(`Search error: ${err}`);
    } finally {
      setLoading(false);
    }
  }, [isOpen, queryText, mode, topology, annotationKind, searchRevComp, maxMismatches, tabs]);

  useEffect(() => {
    if (isOpen) {
      refreshStats();
      setStatusMsg("");
      setErrorMsg("");
      setConfirmClear(false);
    }
  }, [isOpen, refreshStats]);

  useEffect(() => {
    if (!isOpen || embedded) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape" && !indexing) {
        onClose?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, embedded, indexing, onClose]);

  // Debounced instant search
  useEffect(() => {
    if (!isOpen) return;
    const t = setTimeout(() => {
      runSearch();
    }, 150);
    return () => clearTimeout(t);
  }, [isOpen, queryText, mode, topology, annotationKind, searchRevComp, maxMismatches, runSearch]);

  const handlePickAndIndexFolder = async () => {
    setIndexing(true);
    setErrorMsg("");
    setStatusMsg("");
    try {
      const summary = await invoke("db_pick_and_index_folder");
      if (summary) {
        setStatusMsg(
          `Indexed ${summary.indexed_files} file(s) from "${summary.folder_path}" (${summary.skipped_unchanged} unchanged, ${summary.failed_files.length} skipped)`
        );
        await refreshStats();
        await runSearch();
      }
    } catch (err) {
      setErrorMsg(`Indexing failed: ${err}`);
    } finally {
      setIndexing(false);
    }
  };

  const handleRescanFolder = async (folderPath) => {
    setIndexing(true);
    setErrorMsg("");
    try {
      const summary = await invoke("db_index_folder", { folderPath });
      setStatusMsg(
        `Re-scanned: ${summary.indexed_files} updated, ${summary.skipped_unchanged} unchanged`
      );
      await refreshStats();
      await runSearch();
    } catch (err) {
      setErrorMsg(`Re-scan error: ${err}`);
    } finally {
      setIndexing(false);
    }
  };

  const handleRemoveFolder = async (folderPath) => {
    try {
      await invoke("db_remove_folder", { folderPath });
      setStatusMsg(`Removed folder "${folderPath}" from index`);
      await refreshStats();
      await runSearch();
    } catch (err) {
      setErrorMsg(`Remove folder failed: ${err}`);
    }
  };

  const handleIndexOpenTabs = async () => {
    const valid = tabs.filter(
      (t) => !t.sequenceData?.isAlignment && (getLiveSequenceData(t)?.sequence || "").length > 0
    );
    if (valid.length === 0) {
      setStatusMsg("No open sequence tabs to index.");
      return;
    }
    setIndexing(true);
    setErrorMsg("");
    try {
      for (const tab of valid) {
        const live = getLiveSequenceData(tab) || tab.sequenceData;
        const norm = normalizeSequenceForBackend({ ...live, name: tab.name || live.name });
        await invoke("db_upsert_sequence", {
          sequenceData: norm,
          filePath: null,
          fileName: `${tab.name || "Untitled"}.gb`,
          format: "tab",
          sourceKind: "tab",
        });
      }
      setStatusMsg(`Indexed ${valid.length} open sequence tab(s) into SQLite library.`);
      await refreshStats();
      await runSearch();
    } catch (err) {
      setErrorMsg(`Failed indexing open tabs: ${err}`);
    } finally {
      setIndexing(false);
    }
  };

  const handleIndexSamplePlasmids = async () => {
    setIndexing(true);
    setErrorMsg("");
    try {
      for (const p of SAMPLE_PLASMIDS) {
        const seqData = sampleToSequenceData(p);
        const norm = normalizeSequenceForBackend({ ...seqData, description: p.description });
        await invoke("db_upsert_sequence", {
          sequenceData: norm,
          filePath: `sample://${p.id}`,
          fileName: `${p.id}.gb`,
          format: "gb",
          sourceKind: "sample",
        });
      }
      setStatusMsg(`Indexed ${SAMPLE_PLASMIDS.length} built-in sample plasmids into SQLite library.`);
      await refreshStats();
      await runSearch();
    } catch (err) {
      setErrorMsg(`Failed indexing samples: ${err}`);
    } finally {
      setIndexing(false);
    }
  };

  const handleClearLibrary = async () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setConfirmClear(false);
    try {
      await invoke("db_clear_library");
      setStatusMsg("Cleared SQLite library index.");
      await refreshStats();
      setHits([]);
      setSelectedHitId(null);
    } catch (err) {
      setErrorMsg(`Failed clearing library: ${err}`);
    }
  };

  const handleOpenSelected = async (hit) => {
    if (!hit) return;
    try {
      if (hit._localSeq) {
        const cleaned = tidyUpSequenceData({ ...hit._localSeq });
        onOpenSequenceInTab?.(cleaned.name || hit.name, cleaned);
        onClose();
        return;
      }
      const seq = await invoke("db_get_sequence_by_id", { id: hit.id });
      const cleaned = tidyUpSequenceData({
        name: seq.name || hit.name,
        sequence: seq.sequence || "",
        circular: !!seq.circular,
        features: seq.features || [],
        primers: seq.primers || [],
        parts: seq.parts || [],
        description: seq.description || "",
      });
      if (onOpenSequenceInTab) {
        onOpenSequenceInTab(cleaned.name || hit.name, cleaned);
      }
      onClose();
    } catch (err) {
      setErrorMsg(`Failed loading sequence from SQLite: ${err}`);
    }
  };

  if (!isOpen) return null;

  const selectedHit = hits.find((h) => h.id === selectedHitId) || null;

  const contentBody = (
    <>
      {!embedded && (
        <div className="converter-header">
          <div>
            <h2 className="converter-title">🗄️ Local SQLite Sequence &amp; Annotation Search</h2>
            <p className="converter-subtitle">
              FTS5 full-text &amp; DNA motif search across indexed folders, annotations, primers, and sequences
            </p>
          </div>
          <button className="converter-close-btn" onClick={onClose} title="Close" aria-label="Close dialog">✕</button>
        </div>
      )}

      {/* Index & Folder Management Bar */}
        <div className="library-toolbar">
          <div className="library-actions-row">
            <button
              className="converter-btn-primary"
              onClick={handlePickAndIndexFolder}
              disabled={indexing}
            >
              {indexing ? "⏳ Indexing..." : "📁 + Index Folder…"}
            </button>
            <button
              className="converter-btn-secondary"
              onClick={handleIndexOpenTabs}
              disabled={indexing || tabs.length === 0}
              title="Add currently open tabs into SQLite index"
            >
              📑 Index Open Tabs
            </button>
            <button
              className="converter-btn-secondary"
              onClick={handleIndexSamplePlasmids}
              disabled={indexing}
              title="Index built-in pUC19, pET-28a(+), pBR322, pBluescript, pGEX-4T-1, pACYC184"
            >
              📚 Index Sample Vectors
            </button>
            {confirmClear ? (
              <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                <button
                  className="converter-btn-secondary"
                  onClick={handleClearLibrary}
                  disabled={indexing}
                  style={{ borderColor: "#fca5a5", color: "#b91c1c", background: "#fef2f2" }}
                  title="Confirm clearing entire SQLite library index"
                >
                  Confirm Clear Index?
                </button>
                <button
                  className="converter-btn-secondary"
                  onClick={() => setConfirmClear(false)}
                  disabled={indexing}
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                className="converter-btn-secondary"
                onClick={handleClearLibrary}
                disabled={indexing || !stats?.sequence_count}
                title="Clear local SQLite index"
              >
                🗑️ Clear
              </button>
            )}
          </div>

          {stats && (
            <div className="library-stats-bar">
              <span><strong>{stats.sequence_count}</strong> sequences</span>
              <span>·</span>
              <span><strong>{stats.annotation_count}</strong> features</span>
              <span>·</span>
              <span><strong>{stats.primer_count}</strong> primers</span>
              <span>·</span>
              <span><strong>{stats.total_bp.toLocaleString()}</strong> bp total</span>
              <span>·</span>
              <span title={stats.db_path}>
                SQLite: {(stats.db_size_bytes / 1024).toFixed(1)} KB
              </span>
            </div>
          )}

          {stats?.folders && stats.folders.length > 0 && (
            <div className="library-folder-chips">
              {stats.folders.map((f) => (
                <span key={f.path} className="library-folder-chip" title={f.path}>
                  📁 {f.path.split(/[/\\]/).pop() || f.path} ({f.file_count})
                  <button
                    type="button"
                    className="chip-icon-btn"
                    onClick={() => handleRescanFolder(f.path)}
                    title="Re-scan folder for changes"
                  >
                    ↻
                  </button>
                  <button
                    type="button"
                    className="chip-icon-btn"
                    onClick={() => handleRemoveFolder(f.path)}
                    title="Remove folder from SQLite index"
                  >
                    ✕
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Search Controls */}
        <div className="library-search-bar">
          <div className="library-search-input-wrap">
            <span className="library-search-icon">🔍</span>
            <input
              type="text"
              className="library-search-input"
              placeholder="Search sequence name, gene/feature (AmpR, lacZ, T7), primer, notes, or DNA motif (GAATTC)..."
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              autoFocus
            />
            {queryText && (
              <button
                className="library-clear-input"
                onClick={() => setQueryText("")}
                title="Clear search"
              >
                ✕
              </button>
            )}
          </div>

          <div className="library-filter-row">
            <div className="library-mode-pills">
              {[
                { id: "smart", label: "Smart (FTS5 + Motif)" },
                { id: "fts", label: "Text / Annotations" },
                { id: "motif", label: "Exact DNA Motif" },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={`library-pill ${mode === m.id ? "active" : ""}`}
                  onClick={() => setMode(m.id)}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <select
              className="library-mini-select"
              value={topology}
              onChange={(e) => setTopology(e.target.value)}
              title="Filter by topology"
            >
              <option value="">All Topologies</option>
              <option value="circular">⭕ Circular Only</option>
              <option value="linear">📏 Linear Only</option>
            </select>

            <select
              className="library-mini-select"
              value={annotationKind}
              onChange={(e) => setAnnotationKind(e.target.value)}
              title="Require annotation category"
            >
              <option value="all">All Annotations</option>
              <option value="feature">Has Features</option>
              <option value="primer">Has Primers</option>
              <option value="part">Has Parts</option>
            </select>

            <select
              className="library-mini-select"
              value={maxMismatches}
              onChange={(e) => setMaxMismatches(Number(e.target.value))}
              disabled={mode === "fts"}
              style={{ opacity: mode === "fts" ? 0.55 : 1, cursor: mode === "fts" ? "not-allowed" : "pointer" }}
              title={mode === "fts" ? "Mismatch search only applies in Smart or DNA Motif mode" : "Allowed mismatches for DNA motif search"}
            >
              <option value={0}>0 Mismatches</option>
              <option value={1}>≤ 1 Mismatch</option>
              <option value={2}>≤ 2 Mismatches</option>
              <option value={3}>≤ 3 Mismatches</option>
            </select>

            <label
              className="converter-checkbox"
              style={{ marginLeft: "auto", opacity: mode === "fts" ? 0.55 : 1, cursor: mode === "fts" ? "not-allowed" : "pointer" }}
              title={mode === "fts" ? "Reverse-complement search only applies in Smart or DNA Motif mode" : "Also search reverse-complement strand for DNA motifs"}
            >
              <input
                type="checkbox"
                checked={searchRevComp}
                disabled={mode === "fts"}
                onChange={(e) => setSearchRevComp(e.target.checked)}
              />
              Motif Rev-Comp
            </label>
          </div>
        </div>

        {statusMsg && <div className="converter-success-banner">ℹ️ {statusMsg}</div>}
        {errorMsg && <div className="converter-error-banner">⚠️ {errorMsg}</div>}

        {/* Results Split Pane */}
        <div className="library-results-split">
          {/* Left: Hits list */}
          <div className="library-hits-list">
            {loading && hits.length === 0 ? (
              <div className="library-empty-state">Searching SQLite index...</div>
            ) : hits.length === 0 ? (
              <div className="library-empty-state">
                {stats?.sequence_count === 0 ? (
                  <>
                    Your local SQLite library is empty.<br />
                    Click <strong>📁 + Index Folder…</strong> to scan plasmids/sequences on disk, or click <strong>📚 Index Sample Vectors</strong> to try it right now.
                  </>
                ) : (
                  <>No matching sequences found for &ldquo;{queryText}&rdquo;.</>
                )}
              </div>
            ) : (
              hits.map((hit) => (
                <div
                  key={hit.id}
                  className={`library-hit-card ${hit.id === selectedHitId ? "selected" : ""}`}
                  onClick={() => setSelectedHitId(hit.id)}
                  onDoubleClick={() => handleOpenSelected(hit)}
                >
                  <div className="hit-card-top">
                    <span className="hit-name">{hit.name}</span>
                    <span className="hit-format-badge">.{hit.format}</span>
                  </div>
                  <div className="hit-meta">
                    <span>{hit.circular ? "⭕ Circular" : "📏 Linear"}</span>
                    <span>· {hit.length_bp.toLocaleString()} bp</span>
                    <span>· {hit.gc_percent.toFixed(1)}% GC</span>
                    <span>· {hit.feature_count} feats</span>
                    {hit.primer_count > 0 && <span>· {hit.primer_count} primers</span>}
                  </div>
                  {hit.matched_annotations.length > 0 && (
                    <div className="hit-badges-row">
                      {hit.matched_annotations.slice(0, 4).map((a, idx) => (
                        <span key={idx} className={`hit-ann-pill kind-${a.kind}`}>
                          {a.name} ({a.start_1bp}..{a.end_1bp})
                        </span>
                      ))}
                    </div>
                  )}
                  {hit.motif_matches.length > 0 && (
                    <div className="hit-badges-row">
                      {hit.motif_matches.slice(0, 5).map((m, idx) => (
                        <span key={idx} className="hit-motif-pill">
                          {m.strand} @ {m.position_1bp}{m.mismatches > 0 ? ` (${m.mismatches}mm)` : ""}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          {/* Right: Inspector */}
          <div className="library-inspector">
            {selectedHit ? (
              <>
                <div className="inspector-header">
                  <div>
                    <h3 className="inspector-title">{selectedHit.name}</h3>
                    <div className="inspector-subtitle">
                      {selectedHit.file_path || selectedHit.file_name}
                    </div>
                  </div>
                  <button
                    className="converter-btn-primary"
                    onClick={() => handleOpenSelected(selectedHit)}
                  >
                    📂 Open in New Tab
                  </button>
                </div>

                {selectedHit.description && (
                  <p className="inspector-desc">{selectedHit.description}</p>
                )}

                <div className="inspector-metrics">
                  <div><span>Length:</span> <strong>{selectedHit.length_bp.toLocaleString()} bp</strong></div>
                  <div><span>Topology:</span> <strong>{selectedHit.circular ? "Circular" : "Linear"}</strong></div>
                  <div><span>GC Content:</span> <strong>{selectedHit.gc_percent.toFixed(1)}%</strong></div>
                  <div><span>Source:</span> <strong>{selectedHit.source_kind} (.{selectedHit.format})</strong></div>
                </div>

                {selectedHit.motif_matches.length > 0 && (
                  <div className="inspector-section">
                    <div className="converter-label">DNA Motif Positions ({selectedHit.motif_matches.length})</div>
                    <div className="hit-badges-row" style={{ marginTop: 6 }}>
                      {selectedHit.motif_matches.map((m, i) => (
                        <span key={i} className="hit-motif-pill">
                          Strand {m.strand} at {m.position_1bp.toLocaleString()} bp
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                <div className="inspector-section" style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
                  <div className="converter-label">
                    Indexed Annotations ({selectedHit.feature_count} features, {selectedHit.primer_count} primers)
                  </div>
                  <div className="inspector-ann-table-wrap">
                    <table className="converter-batch-table">
                      <thead>
                        <tr>
                          <th>Kind</th>
                          <th>Name</th>
                          <th>Type</th>
                          <th>Coords (1-bp)</th>
                          <th>Strand</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedHit.matched_annotations.map((a, idx) => (
                          <tr key={idx}>
                            <td>{a.kind}</td>
                            <td><strong>{a.name}</strong></td>
                            <td>{a.feat_type}</td>
                            <td>{a.start_1bp}..{a.end_1bp}</td>
                            <td>{a.strand >= 0 ? "+" : "-"}</td>
                          </tr>
                        ))}
                        {selectedHit.matched_annotations.length === 0 && (
                          <tr>
                            <td colSpan={5} style={{ textAlign: "center", color: "var(--ove-text-muted)" }}>
                              No annotations recorded
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            ) : (
              <div className="library-empty-state">
                Select a sequence result on the left to inspect its annotations, motif positions, and open it in the editor.
              </div>
            )}
          </div>
        </div>
    </>
  );

  if (embedded) {
    return (
      <div className="vek-embedded-panel" style={{ display: hidden ? "none" : "flex" }}>
        {contentBody}
      </div>
    );
  }

  return (
    <div
      className="converter-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Local SQLite sequence and annotation search"
      onClick={(e) => e.target === e.currentTarget && !indexing && onClose()}
    >
      <div className="library-modal">{contentBody}</div>
    </div>
  );
}
