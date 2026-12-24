/**
 * ZeroCuttersDialog.jsx
 *
 * ApE-inspired Zero-Cutter Restriction Enzyme Selector dialog.
 * Scans all 267+ REBASE & custom restriction enzymes against the active DNA/RNA sequence,
 * lists every non-cutting enzyme (0 cut sites), and displays recognition sequence,
 * caret cut-site notation, 2-strand cleavage preview, overhang type, and export/group actions.
 */
import React, { useState, useEffect, useMemo, useCallback } from "react";
import WindowedList from "./WindowedList.jsx";
import {
  findZeroCutterEnzymes,
  formatZeroCuttersReport,
} from "../utils/enzymeUtils.js";

function getEnzymeGroupsSafely() {
  if (typeof window === "undefined" || typeof window.getExistingEnzymeGroups !== "function") {
    return {};
  }
  try {
    return window.getExistingEnzymeGroups() || {};
  } catch {
    return {};
  }
}

function getOverhangBadgeStyle(kind) {
  if (kind === "5'") return { background: "#dcfce7", color: "#15803d", borderColor: "#86efac" };
  if (kind === "3'") return { background: "#dbeafe", color: "#1d4ed8", borderColor: "#93c5fd" };
  return { background: "#f1f5f9", color: "#334155", borderColor: "#cbd5e1" };
}

export default function ZeroCuttersDialog({ isOpen, onClose, sequenceData }) {
  const [searchText, setSearchText] = useState("");
  const [overhangFilter, setOverhangFilter] = useState("all"); // "all" | "5'" | "3'" | "blunt" | "type2s"
  const [siteFilter, setSiteFilter] = useState("all"); // "all" | "ge8" | "6" | "le5" | "acgt"
  const [groupFilter, setGroupFilter] = useState("__all__");
  const [includeAliases, setIncludeAliases] = useState(false);

  const [loading, setLoading] = useState(false);
  const [scanProgress, setScanProgress] = useState(null);
  const [scanData, setScanData] = useState(null);
  const [errorMsg, setErrorMsg] = useState("");

  const [selectedNames, setSelectedNames] = useState(new Set());
  const [showGroupInput, setShowGroupInput] = useState(false);
  const [groupNameInput, setGroupNameInput] = useState("");
  const [groupsRefreshTick, setGroupsRefreshTick] = useState(0);

  const seqString = sequenceData?.sequence || "";
  const seqLength = seqString.length;
  const isCircular = sequenceData?.circular !== false;
  const isProtein = Boolean(sequenceData?.isProtein);

  const enzymeGroups = useMemo(
    () => (isOpen ? getEnzymeGroupsSafely() : {}),
    [isOpen, groupsRefreshTick]
  );

  // Run zero-cutter scan whenever dialog opens or enzyme pool / sequence changes
  useEffect(() => {
    if (!isOpen) return;
    if (isProtein || !seqString) {
      setScanData({ zeroCutters: [], totalEnzymesScanned: 0, cuttingCount: 0, elapsedMs: 0 });
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setErrorMsg("");
    setScanProgress(null);

    findZeroCutterEnzymes(seqString, isCircular, {
      includeAliases,
      signal: controller.signal,
      onProgress: (done, total) => {
        if (!controller.signal.aborted) {
          setScanProgress({ done, total });
        }
      },
    })
      .then((res) => {
        if (controller.signal.aborted) return;
        setScanData(res);
        setSelectedNames(new Set());
        setLoading(false);
        setScanProgress(null);
      })
      .catch((err) => {
        if (err?.name === "AbortError") return;
        setErrorMsg(String(err?.message || err || "Failed to scan restriction enzymes."));
        setLoading(false);
      });

    return () => controller.abort();
  }, [isOpen, seqString, isCircular, isProtein, includeAliases]);

  // Escape key closes dialog
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape" && !loading) {
        onClose?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, loading, onClose]);

  const groupMemberSet = useMemo(() => {
    if (groupFilter === "__all__") return null;
    const list = enzymeGroups[groupFilter];
    if (!Array.isArray(list)) return null;
    return new Set(list.map((n) => String(n).trim().toLowerCase()));
  }, [groupFilter, enzymeGroups]);

  const filteredZeroCutters = useMemo(() => {
    const all = scanData?.zeroCutters || [];
    const q = searchText.trim().toLowerCase();

    return all.filter((item) => {
      if (groupMemberSet) {
        const nameLow = item.name.toLowerCase();
        const aliasHit = item.aliases.some((a) => groupMemberSet.has(a.toLowerCase()));
        if (!groupMemberSet.has(nameLow) && !aliasHit) return false;
      }
      if (overhangFilter === "5'" && item.overhangKind !== "5'") return false;
      if (overhangFilter === "3'" && item.overhangKind !== "3'") return false;
      if (overhangFilter === "blunt" && item.overhangKind !== "blunt") return false;
      if (overhangFilter === "type2s" && !item.isType2S) return false;

      if (siteFilter === "ge8" && item.siteLength < 8) return false;
      if (siteFilter === "6" && item.siteLength !== 6) return false;
      if (siteFilter === "le5" && item.siteLength > 5) return false;
      if (siteFilter === "acgt" && item.isDegenerate) return false;

      if (q) {
        const matchesQuery =
          item.name.toLowerCase().includes(q) ||
          item.recognitionSeq.toLowerCase().includes(q) ||
          item.cutNotation.toLowerCase().includes(q) ||
          item.overhangLabel.toLowerCase().includes(q) ||
          item.aliases.some((a) => a.toLowerCase().includes(q));
        if (!matchesQuery) return false;
      }
      return true;
    });
  }, [scanData, searchText, overhangFilter, siteFilter, groupMemberSet]);

  const toggleOne = useCallback((name) => {
    setSelectedNames((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }, []);

  const handleSelectAllVisible = () => {
    setSelectedNames(new Set(filteredZeroCutters.map((x) => x.name)));
  };

  const handleClearSelection = () => {
    setSelectedNames(new Set());
  };

  const activeItemsForAction = useMemo(() => {
    if (selectedNames.size === 0) return filteredZeroCutters;
    return filteredZeroCutters.filter((item) => selectedNames.has(item.name));
  }, [filteredZeroCutters, selectedNames]);

  const handleCopy = async (mode) => {
    if (!activeItemsForAction.length) return;
    const text = formatZeroCuttersReport(activeItemsForAction, mode);
    try {
      await navigator.clipboard.writeText(text);
      window.toastr?.success?.(
        `Copied ${activeItemsForAction.length} zero-cutter enzyme${activeItemsForAction.length === 1 ? "" : "s"} (${mode === "names" ? "names" : "table"}).`
      );
    } catch {
      window.toastr?.warning?.("Clipboard unavailable; select and copy manually.");
    }
  };

  const handleSaveGroup = (e) => {
    e?.preventDefault?.();
    const cleaned = groupNameInput.trim();
    if (!cleaned) {
      window.toastr?.warning?.("Enter a group name first.");
      return;
    }
    if (!activeItemsForAction.length) {
      window.toastr?.warning?.("No zero-cutter enzymes to save.");
      return;
    }
    try {
      if (typeof window.createNewEnzymeGroup === "function") {
        window.createNewEnzymeGroup(cleaned);
      }
      if (typeof window.updateEnzymeGroup === "function") {
        window.updateEnzymeGroup(
          cleaned,
          activeItemsForAction.map((x) => x.name.toLowerCase())
        );
      }
      window.toastr?.success?.(
        `Saved ${activeItemsForAction.length} zero-cutters to enzyme group "${cleaned}".`
      );
      setShowGroupInput(false);
      setGroupNameInput("");
      setGroupsRefreshTick((t) => t + 1);
    } catch (err) {
      window.toastr?.error?.(String(err?.message || err || "Failed to save enzyme group."));
    }
  };

  if (!isOpen) return null;

  const totalZeroCount = scanData?.zeroCutters?.length || 0;
  const totalScanned = scanData?.totalEnzymesScanned || 0;
  const visibleCount = filteredZeroCutters.length;

  return (
    <div
      className="primer-dialog-backdrop auto-annotate-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Zero-Cutter Restriction Enzymes"
      onClick={(e) => !loading && e.target === e.currentTarget && onClose?.()}
    >
      <div className="primer-dialog-card auto-annotate-card zero-cutters-card">
        {/* Header */}
        <div className="primer-dialog-header">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ fontSize: 22 }} aria-hidden="true">✂️</span>
            <div>
              <h2 className="auto-annotate-title">Zero-Cutter Restriction Enzymes (0 Cuts)</h2>
              <div className="auto-annotate-subtitle">
                Enzymes that do not cleave this sequence — recognition sequences &amp; cut sites
                {!loading && totalScanned > 0 && (
                  <span className="auto-annotate-db-pill">
                    {totalZeroCount.toLocaleString()} zero-cutters of {totalScanned.toLocaleString()} enzymes
                  </span>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            className="primer-close-btn"
            onClick={() => !loading && onClose?.()}
            disabled={loading}
            title="Close dialog"
            aria-label="Close dialog"
          >
            ✕
          </button>
        </div>

        {/* Sequence Bar & Filters */}
        <div className="auto-annotate-controls">
          <div className="auto-annotate-seq-bar">
            <span>
              <b>{sequenceData?.name || "Untitled Sequence"}</b> · {seqLength.toLocaleString()} bp ·{" "}
              {isCircular ? "Circular" : "Linear"} · {scanData?.cuttingCount ?? 0} enzymes cut ≥1×
            </span>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              {scanData && !loading && (
                <span className="auto-annotate-timing">
                  Showing {visibleCount.toLocaleString()} zero-cutters ({scanData.elapsedMs} ms)
                </span>
              )}
              <label
                className="auto-annotate-check"
                title="Expand scan beyond 267 commercial REBASE enzymes to include 3,700+ isoschizomers"
              >
                <input
                  type="checkbox"
                  checked={includeAliases}
                  onChange={(e) => setIncludeAliases(e.target.checked)}
                />
                <span>Include all REBASE isoschizomers</span>
              </label>
            </div>
          </div>

          <div className="auto-annotate-params-row" style={{ gap: 8 }}>
            <div style={{ display: "flex", gap: 5, flexWrap: "wrap", alignItems: "center" }}>
              {[
                { id: "all", label: "All Ends" },
                { id: "5'", label: "5′ Overhang" },
                { id: "3'", label: "3′ Overhang" },
                { id: "blunt", label: "Blunt" },
                { id: "type2s", label: "Type IIS" },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`library-pill ${overhangFilter === opt.id ? "active" : ""}`}
                  onClick={() => setOverhangFilter(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <label className="auto-annotate-field" style={{ marginLeft: "auto" }}>
              <span>Site:</span>
              <select
                className="converter-select"
                style={{ padding: "3px 8px", fontSize: 12, width: "auto" }}
                value={siteFilter}
                onChange={(e) => setSiteFilter(e.target.value)}
              >
                <option value="all">Any length</option>
                <option value="ge8">≥ 8 bp (Rare cutters)</option>
                <option value="6">6 bp</option>
                <option value="le5">≤ 5 bp</option>
                <option value="acgt">Non-degenerate (ACGT only)</option>
              </select>
            </label>

            <label className="auto-annotate-field">
              <span>Group:</span>
              <select
                className="converter-select"
                style={{ padding: "3px 8px", fontSize: 12, width: "auto", maxWidth: 190 }}
                value={groupFilter}
                onChange={(e) => setGroupFilter(e.target.value)}
              >
                <option value="__all__">All scanned enzymes</option>
                {Object.keys(enzymeGroups)
                  .sort()
                  .map((g) => (
                    <option key={g} value={g}>
                      {g} ({enzymeGroups[g].length})
                    </option>
                  ))}
              </select>
            </label>
          </div>
        </div>

        {/* Search & Bulk Select Toolbar */}
        <div className="auto-annotate-toolbar">
          <input
            type="text"
            className="auto-annotate-filter-input"
            placeholder="Search by enzyme name (e.g. NotI), recognition sequence (GCGGCCGC), cut pattern, or overhang…"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
          />
          <div className="auto-annotate-bulk-actions">
            <button type="button" className="auto-annotate-link-btn" onClick={handleSelectAllVisible}>
              Select All ({visibleCount})
            </button>
            <button type="button" className="auto-annotate-link-btn" onClick={handleClearSelection}>
              Clear ({selectedNames.size})
            </button>
          </div>
        </div>

        {/* Error / Protein Warning */}
        {(errorMsg || isProtein || seqLength === 0) && (
          <div className="auto-annotate-error" role="alert">
            {errorMsg ||
              (isProtein
                ? "Zero-cutter restriction enzyme analysis applies only to DNA or RNA sequences."
                : "Current sequence is empty. Open or enter a DNA sequence first.")}
          </div>
        )}

        {/* Zero-Cutter Enzyme List */}
        <div className="auto-annotate-table-wrap">
          {loading ? (
            <div className="auto-annotate-empty">
              {scanProgress
                ? `Scanning restriction enzymes (${scanProgress.done} / ${scanProgress.total})…`
                : "Scanning restriction enzymes…"}
            </div>
          ) : visibleCount === 0 ? (
            <div className="auto-annotate-empty">
              {totalZeroCount === 0
                ? "All scanned restriction enzymes cut this sequence at least once."
                : "No zero-cutter enzymes match your current search or filter settings."}
            </div>
          ) : visibleCount > 90 ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div
                style={{
                  fontSize: 11.5,
                  color: "var(--vek-text-muted)",
                  padding: "4px 6px",
                  display: "flex",
                  justifyContent: "space-between",
                }}
              >
                <span>Showing {visibleCount.toLocaleString()} zero-cutter enzymes</span>
                <span>Click recognition sequence to copy · Cuts = 0</span>
              </div>
              <WindowedList
                items={filteredZeroCutters}
                rowHeight={72}
                maxHeight={360}
                getKey={(item) => item.name}
                renderItem={(item) => {
                  const checked = selectedNames.has(item.name);
                  const badgeStyle = getOverhangBadgeStyle(item.overhangKind);
                  return (
                    <div
                      className={`zero-cutters-vrow ${checked ? "selected" : ""}`}
                      onClick={() => toggleOne(item.name)}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => toggleOne(item.name)}
                        aria-label={`Select ${item.name}`}
                      />
                      <div style={{ minWidth: 0 }}>
                        <div className="auto-annotate-name-line">
                          <b>{item.name}</b>
                          {item.isType2S && <span className="auto-annotate-tag protein">Type IIS</span>}
                          {item.isCustom && <span className="auto-annotate-tag fragment">Custom</span>}
                        </div>
                        {item.aliases.length > 0 && (
                          <div className="auto-annotate-blurb" title={item.aliases.join(", ")}>
                            Aliases: {item.aliases.slice(0, 4).join(", ")}
                            {item.aliases.length > 4 ? ` (+${item.aliases.length - 4})` : ""}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        className="zero-cutters-seq-chip"
                        onClick={(e) => {
                          e.stopPropagation();
                          navigator.clipboard?.writeText?.(item.recognitionSeq).catch(() => {});
                          window.toastr?.success?.(`Copied ${item.name} site: ${item.recognitionSeq}`);
                        }}
                        title={`Click to copy 5'-${item.recognitionSeq}-3' (${item.siteLength} bp)`}
                      >
                        5&apos;-{item.recognitionSeq}-3&apos;
                      </button>
                      <div className="zero-cutters-cut-cell">
                        <div className="zero-cutters-caret">{item.cutNotation}</div>
                        <div className="zero-cutters-strand-preview">{item.topLine}</div>
                        <div className="zero-cutters-strand-preview">{item.bottomLine}</div>
                      </div>
                      <span className="auto-annotate-pct-pill" style={badgeStyle}>
                        {item.overhangLabel}
                      </span>
                      <span className="auto-annotate-mono" style={{ textAlign: "center", fontWeight: 700 }}>
                        0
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
                      aria-label="Toggle all visible zero-cutters"
                      checked={
                        visibleCount > 0 &&
                        filteredZeroCutters.every((x) => selectedNames.has(x.name))
                      }
                      onChange={(e) =>
                        e.target.checked ? handleSelectAllVisible() : handleClearSelection()
                      }
                    />
                  </th>
                  <th>Enzyme</th>
                  <th>Recognition Sequence (5&apos;→3&apos;)</th>
                  <th>Cut Site &amp; Cleavage Diagram</th>
                  <th>Overhang / Ends</th>
                  <th style={{ width: 54, textAlign: "center" }}>Cuts</th>
                </tr>
              </thead>
              <tbody>
                {filteredZeroCutters.map((item) => {
                  const checked = selectedNames.has(item.name);
                  const badgeStyle = getOverhangBadgeStyle(item.overhangKind);
                  return (
                    <tr
                      key={item.name}
                      className={checked ? "auto-annotate-row-selected" : ""}
                      onClick={() => toggleOne(item.name)}
                    >
                      <td style={{ textAlign: "center" }} onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleOne(item.name)}
                          aria-label={`Select ${item.name}`}
                        />
                      </td>
                      <td>
                        <div className="auto-annotate-name-line">
                          <b>{item.name}</b>
                          {item.isType2S && <span className="auto-annotate-tag protein">Type IIS</span>}
                          {item.isCustom && <span className="auto-annotate-tag fragment">Custom</span>}
                        </div>
                        {item.aliases.length > 0 && (
                          <div className="auto-annotate-blurb" title={item.aliases.join(", ")}>
                            Isoschizomers: {item.aliases.slice(0, 4).join(", ")}
                            {item.aliases.length > 4 ? ` (+${item.aliases.length - 4})` : ""}
                          </div>
                        )}
                      </td>
                      <td>
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <button
                            type="button"
                            className="zero-cutters-seq-chip"
                            onClick={(e) => {
                              e.stopPropagation();
                              navigator.clipboard?.writeText?.(item.recognitionSeq).catch(() => {});
                              window.toastr?.success?.(`Copied ${item.name} site: ${item.recognitionSeq}`);
                            }}
                            title={`Click to copy ${item.recognitionSeq}`}
                          >
                            {item.recognitionSeq}
                          </button>
                          <span className="auto-annotate-type-pill">{item.siteLength} bp</span>
                        </div>
                      </td>
                      <td>
                        <div className="zero-cutters-cut-cell">
                          <div className="zero-cutters-caret" title={item.cutCoordinatesLabel}>
                            {item.cutNotation}
                          </div>
                          <div className="zero-cutters-strand-preview">{item.topLine}</div>
                          <div className="zero-cutters-strand-preview">{item.bottomLine}</div>
                        </div>
                      </td>
                      <td>
                        <span className="auto-annotate-pct-pill" style={badgeStyle}>
                          {item.overhangLabel}
                        </span>
                      </td>
                      <td className="auto-annotate-mono" style={{ textAlign: "center", fontWeight: 700 }}>
                        0
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer */}
        <div
          className="primer-dialog-footer"
          style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              className="converter-btn-secondary"
              disabled={!activeItemsForAction.length}
              onClick={() => handleCopy("names")}
              title="Copy selected (or all visible) zero-cutter enzyme names"
            >
              📋 Copy Names ({activeItemsForAction.length})
            </button>
            <button
              type="button"
              className="converter-btn-secondary"
              disabled={!activeItemsForAction.length}
              onClick={() => handleCopy("tsv")}
              title="Copy Enzyme, Recognition Sequence, Cut Site, and Overhang table as TSV"
            >
              📄 Copy Table (TSV)
            </button>

            {showGroupInput ? (
              <form
                onSubmit={handleSaveGroup}
                style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
              >
                <input
                  type="text"
                  className="auto-annotate-filter-input"
                  style={{ minWidth: 150, padding: "4px 8px", fontSize: 12 }}
                  placeholder="Group name (e.g. pUC19 0-cut)"
                  value={groupNameInput}
                  onChange={(e) => setGroupNameInput(e.target.value)}
                  autoFocus
                />
                <button type="submit" className="primer-btn-add" style={{ padding: "5px 10px" }}>
                  Save
                </button>
                <button
                  type="button"
                  className="primer-btn-cancel"
                  style={{ padding: "5px 8px" }}
                  onClick={() => setShowGroupInput(false)}
                >
                  ✕
                </button>
              </form>
            ) : (
              <button
                type="button"
                className="converter-btn-secondary"
                disabled={!activeItemsForAction.length}
                onClick={() => {
                  setGroupNameInput(`${sequenceData?.name || "Seq"} 0-Cutters`);
                  setShowGroupInput(true);
                }}
                title="Save selected (or visible) zero-cutters as a reusable OVE Enzyme Group"
              >
                📁 Save as Enzyme Group
              </button>
            )}
          </div>

          <button type="button" className="primer-btn-cancel" onClick={onClose} disabled={loading}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
