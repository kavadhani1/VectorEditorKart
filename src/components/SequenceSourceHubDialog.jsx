/**
 * SequenceSourceHubDialog.jsx
 * Consolidated Sequence Sources Hub:
 *   Mode 1: Local SQLite FTS5 & DNA Motif Library Search
 *   Mode 2: Online NCBI GenBank/RefSeq & iGEM BioBrick Fetch (with auto-index option)
 */
import React, { useState, useEffect, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { normalizeSequenceForBackend } from "../utils/bioConverters.js";
import LibrarySearchDialog from "./LibrarySearchDialog.jsx";
import AccessionFetchDialog from "./AccessionFetchDialog.jsx";

export default function SequenceSourceHubDialog({
  isOpen,
  initialMode = "library", // "library" | "fetch"
  onClose,
  tabs = [],
  onOpenSequenceInTab,
}) {
  const [mode, setMode] = useState(initialMode === "fetch" ? "fetch" : "library");
  const [autoIndexFetched, setAutoIndexFetched] = useState(true);

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode === "fetch" ? "fetch" : "library");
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

  const handleFetchedOpen = useCallback(
    async (name, seqData) => {
      onOpenSequenceInTab?.(name, seqData);
      if (
        autoIndexFetched &&
        seqData &&
        typeof window !== "undefined" &&
        typeof window.__TAURI_INTERNALS__?.invoke === "function"
      ) {
        try {
          await invoke("db_upsert_sequence", {
            sequenceData: normalizeSequenceForBackend(seqData),
            filePath: null,
            fileName: `${name || seqData.name || "fetched"}.gb`,
            format: "genbank",
            sourceKind: "fetched",
          });
        } catch (err) {
          console.warn("Optional auto-index after fetch skipped:", err);
        }
      }
    },
    [autoIndexFetched, onOpenSequenceInTab]
  );

  if (!isOpen) return null;

  return (
    <div
      className="converter-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Sequence Sources Library and Online Fetch"
      onClick={(e) => e.target === e.currentTarget && onClose?.()}
    >
      <div className="library-modal" style={{ width: 980, height: "86vh" }}>
        <div className="converter-header">
          <div>
            <h2 className="converter-title">🔍 Sequence Library &amp; Accession Fetch</h2>
            <p className="converter-subtitle">
              Search indexed local sequence collections (SQLite FTS5) or fetch annotated records from NCBI / iGEM
            </p>
          </div>
          <button className="converter-close-btn" onClick={onClose} title="Close" aria-label="Close dialog">
            ✕
          </button>
        </div>

        <div className="vek-hub-tabs" style={{ justifyContent: "space-between" }}>
          <div style={{ display: "flex", gap: 6 }}>
            <button
              type="button"
              className={`vek-hub-tab ${mode === "library" ? "active" : ""}`}
              onClick={() => setMode("library")}
            >
              🗄️ Local SQLite Library
            </button>
            <button
              type="button"
              className={`vek-hub-tab ${mode === "fetch" ? "active" : ""}`}
              onClick={() => setMode("fetch")}
            >
              🌐 Online Fetch (NCBI / iGEM)
            </button>
          </div>

          {mode === "fetch" && (
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--vek-text-muted)", cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={autoIndexFetched}
                onChange={(e) => setAutoIndexFetched(e.target.checked)}
              />
              Auto-index fetched sequences into SQLite Library
            </label>
          )}
        </div>

        <LibrarySearchDialog
          embedded={true}
          hidden={mode !== "library"}
          isOpen={isOpen}
          onClose={onClose}
          tabs={tabs}
          onOpenSequenceInTab={onOpenSequenceInTab}
        />

        <AccessionFetchDialog
          embedded={true}
          hidden={mode !== "fetch"}
          isOpen={isOpen}
          onClose={onClose}
          onOpenSequenceInTab={handleFetchedOpen}
        />
      </div>
    </div>
  );
}
