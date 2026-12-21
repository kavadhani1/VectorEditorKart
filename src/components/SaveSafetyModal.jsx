/**
 * SaveSafetyModal.jsx
 * Focused safety confirmation dialog for:
 *  - Mixed DNA + protein multi-FASTA file warnings upon load
 *  - FASTA annotation-loss warning gate before overwriting or exporting as .fasta
 *  - Read-only import save redirection notice (forcing Save As -> .gb)
 */
import React, { useEffect } from "react";

export default function SaveSafetyModal({
  promptState, // null | { kind: "fastaLoss" | "mixedFasta", ... }
  onClose,
}) {
  useEffect(() => {
    if (!promptState) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        promptState.onCancel?.();
        onClose?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [promptState, onClose]);

  if (!promptState) return null;

  return (
    <div
      className="primer-dialog-backdrop"
      style={{ zIndex: "var(--z-confirm)" }}
      role="dialog"
      aria-modal="true"
      aria-label="Sequence Save Safety Notice"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          promptState.onCancel?.();
          onClose?.();
        }
      }}
    >
      <div className="save-confirm-card" style={{ maxWidth: 470, background: "var(--vek-bg-surface)", color: "var(--vek-text-main)", border: "1px solid var(--vek-border)", borderRadius: 10, padding: "20px 22px", boxShadow: "var(--vek-shadow-lg)" }}>
        {promptState.kind === "fastaLoss" && (
          <>
            <h3 style={{ margin: "0 0 8px", fontSize: 16, display: "flex", alignItems: "center", gap: 8 }}>
              <span>⚠️</span> Annotation Loss Warning (.fasta)
            </h3>
            <p style={{ margin: "0 0 12px", fontSize: 13, lineHeight: 1.5, color: "var(--vek-text-muted)" }}>
              Saving <strong>{promptState.fileName}</strong> in FASTA format will write only the raw sequence bases and{" "}
              <strong style={{ color: "var(--vek-warning)" }}>
                drop {promptState.totalAnnotations} annotation(s)
              </strong>{" "}
              ({promptState.counts?.features || 0} features, {promptState.counts?.primers || 0} primers,{" "}
              {promptState.counts?.parts || 0} parts).
            </p>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, flexWrap: "wrap", marginTop: 14 }}>
              <button
                type="button"
                className="primer-btn-cancel"
                onClick={() => {
                  promptState.onCancel?.();
                  onClose?.();
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="converter-btn-secondary"
                onClick={() => {
                  promptState.onConfirmFasta?.();
                  onClose?.();
                }}
              >
                Save FASTA Anyway
              </button>
              <button
                type="button"
                className="primer-btn-add"
                onClick={() => {
                  promptState.onSaveAsGenbank?.();
                  onClose?.();
                }}
              >
                💾 Save As GenBank (.gb) Instead
              </button>
            </div>
          </>
        )}

        {promptState.kind === "mixedFasta" && (
          <>
            <h3 style={{ margin: "0 0 8px", fontSize: 16, display: "flex", alignItems: "center", gap: 8 }}>
              <span>🧬</span> Mixed Multi-FASTA Composition Detected
            </h3>
            <p style={{ margin: "0 0 12px", fontSize: 13, lineHeight: 1.5, color: "var(--vek-text-muted)" }}>
              <strong>{promptState.fileName}</strong> contains <b>{promptState.totalRecords}</b> FASTA records with both{" "}
              <b>{promptState.dnaCount} DNA/RNA</b> and <b>{promptState.proteinCount} Protein</b> sequences. VectorEditorKart opened the first sequence in the tab — check your FASTA composition if downstream DNA analysis or cloning expects nucleotide-only records.
            </p>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
              <button
                type="button"
                className="primer-btn-add"
                onClick={() => onClose?.()}
              >
                Understood
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
