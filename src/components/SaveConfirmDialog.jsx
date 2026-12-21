/**
 * SaveConfirmDialog.jsx
 *
 * Modal dialog that prompts the user to save unsaved edits before
 * closing the application or closing an individual tab.
 */
import React, { useEffect } from "react";

export default function SaveConfirmDialog({
  isOpen,
  fileName,
  queueLength = 1,
  onSave,
  onDontSave,
  onCancel,
  onSaveAll,
  onDontSaveAll,
  isSaving = false,
}) {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape" && !isSaving) {
        onCancel?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, isSaving, onCancel]);

  if (!isOpen) return null;

  return (
    <div
      className="save-dialog-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Save changes confirmation"
      onClick={(e) => {
        if (!isSaving && e.target === e.currentTarget) {
          onCancel?.();
        }
      }}
    >
      <div className="save-dialog-card">
        {/* Header with warning icon */}
        <div className="save-dialog-header">
          <div className="save-dialog-icon-circle">
            <span style={{ fontSize: 22 }}>💾</span>
          </div>
          <div>
            <h3 className="save-dialog-title">
              Do you want to save changes to &ldquo;{fileName || "Untitled"}&rdquo;?
            </h3>
            <p className="save-dialog-subtitle">
              Your changes will be permanently lost if you don&apos;t save them.
              {queueLength > 1 && (
                <span style={{ display: "block", marginTop: 4, fontWeight: 600, color: "#d97706" }}>
                  ({queueLength} files have unsaved changes)
                </span>
              )}
            </p>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="save-dialog-footer">
          <button
            type="button"
            className="save-dialog-btn cancel"
            onClick={onCancel}
            disabled={isSaving}
          >
            Cancel
          </button>

          <button
            type="button"
            className="save-dialog-btn discard"
            onClick={onDontSave}
            disabled={isSaving}
            title="Discard changes and continue"
          >
            Don&apos;t Save
          </button>

          {queueLength > 1 && onDontSaveAll && (
            <button
              type="button"
              className="save-dialog-btn discard"
              onClick={onDontSaveAll}
              disabled={isSaving}
              title="Discard all remaining files"
            >
              Discard All
            </button>
          )}

          {queueLength > 1 && onSaveAll && (
            <button
              type="button"
              className="save-dialog-btn secondary"
              onClick={onSaveAll}
              disabled={isSaving}
              title="Save all remaining files"
            >
              Save All
            </button>
          )}

          <button
            type="button"
            className="save-dialog-btn primary"
            onClick={onSave}
            disabled={isSaving}
          >
            {isSaving ? "Saving..." : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
