/**
 * VersionHistoryPanel.jsx
 * Per-file SQLite/localStorage Version History Checkpoints UI.
 * Supports manual labeled checkpoints, non-destructive restore (auto-saves current
 * editor state first before restoring), and "Open in New Tab".
 */
import React, { useState, useEffect, useCallback } from "react";
import {
  recordCheckpoint,
  listCheckpoints,
  getCheckpoint,
  formatByteSize,
} from "../utils/versionHistory.js";
import WindowedList from "./WindowedList.jsx";

function formatTimestamp(ms) {
  if (!ms) return "";
  try {
    return new Date(ms).toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return String(ms);
  }
}

export default function VersionHistoryPanel({
  docKey,
  fileName = "Untitled",
  sequenceData,
  refreshSignal = 0,
  onRestoreCheckpointData,
  onOpenCheckpointInNewTab,
}) {
  const [label, setLabel] = useState("");
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const loadList = useCallback(async () => {
    if (!docKey) return;
    setLoading(true);
    setErrorMsg("");
    try {
      const list = await listCheckpoints(docKey, 50);
      setItems(list);
    } catch (err) {
      setErrorMsg(String(err?.message || err || "Failed to load checkpoints"));
    } finally {
      setLoading(false);
    }
  }, [docKey]);

  useEffect(() => {
    loadList();
  }, [loadList, refreshSignal]);

  const handleCreateManual = async () => {
    if (!sequenceData || !docKey) return;
    setSaving(true);
    setErrorMsg("");
    try {
      await recordCheckpoint({
        docKey,
        fileName,
        label: label.trim() || `Manual snapshot (${(sequenceData.sequence?.length || 0).toLocaleString()} bp)`,
        reason: "manual",
        sequenceData,
        force: true,
      });
      setLabel("");
      await loadList();
      window.toastr?.success?.("Saved version checkpoint.");
    } catch (err) {
      setErrorMsg(String(err?.message || err || "Failed to save checkpoint"));
    } finally {
      setSaving(false);
    }
  };

  const handleRestore = async (ckptId, openNewTab = false) => {
    if (restoring) return;
    setRestoring(true);
    setErrorMsg("");
    try {
      const { summary, sequenceData: restored } = await getCheckpoint(docKey, ckptId);
      if (openNewTab) {
        onOpenCheckpointInNewTab?.(restored, `${restored.name || fileName} (Rev ${summary.id})`);
        return;
      }
      // Non-destructive safeguard: checkpoint current live state BEFORE overwriting editor buffer
      if (sequenceData) {
        await recordCheckpoint({
          docKey,
          fileName,
          label: `Before restore to #${summary.id}`,
          reason: "pre-restore",
          sequenceData,
          force: true,
        });
      }
      onRestoreCheckpointData?.(restored, summary);
      await loadList();
    } catch (err) {
      setErrorMsg(String(err?.message || err || "Restore failed"));
    } finally {
      setRestoring(false);
    }
  };

  const renderCheckpointCard = (item) => (
    <div key={item.id} className="vek-history-card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
        <strong style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {item.label}
        </strong>
        <span
          style={{
            fontSize: 10,
            fontWeight: 700,
            padding: "1px 6px",
            borderRadius: 999,
            background: "var(--vek-accent-light)",
            color: "var(--vek-accent)",
            textTransform: "uppercase",
          }}
        >
          {item.reason}
        </span>
      </div>
      <div style={{ color: "var(--vek-text-muted)", fontSize: 10.5 }}>
        {formatTimestamp(item.createdAtMs)} · {(item.sequenceLength || 0).toLocaleString()} bp ·{" "}
        {item.featureCount || 0} ann · {formatByteSize(item.byteSize)}
      </div>
      <div style={{ display: "flex", gap: 6, marginTop: 2 }}>
        <button
          type="button"
          className="converter-btn-primary"
          style={{ flex: 1, padding: "3px 8px", fontSize: 11 }}
          disabled={restoring}
          onClick={() => handleRestore(item.id, false)}
        >
          {restoring ? "Restoring..." : "↩ Restore Here"}
        </button>
        <button
          type="button"
          className="converter-btn-secondary"
          style={{ padding: "3px 8px", fontSize: 11 }}
          disabled={restoring}
          onClick={() => handleRestore(item.id, true)}
          title="Open snapshot as a separate comparison tab"
        >
          ↗ New Tab
        </button>
      </div>
    </div>
  );

  return (
    <div className="seqviz-pane">
      <label className="converter-label">Save Checkpoint Snapshot (max 50 revisions)</label>
      <div style={{ display: "flex", gap: 6 }}>
        <input
          type="text"
          className="converter-input"
          placeholder="Optional label (e.g. Before Gibson digest)"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && handleCreateManual()}
        />
        <button
          type="button"
          className="converter-btn-primary"
          onClick={handleCreateManual}
          disabled={saving || !sequenceData}
          style={{ whiteSpace: "nowrap" }}
        >
          {saving ? "Saving..." : "+ Checkpoint"}
        </button>
      </div>

      {errorMsg && <div className="converter-error-banner">⚠️ {errorMsg}</div>}

      <div className="seqviz-list-info" style={{ display: "flex", justifyContent: "space-between" }}>
        <span>{loading ? "Loading history..." : `${items.length} checkpoint(s) stored`}</span>
        <button
          type="button"
          className="converter-btn-secondary"
          style={{ padding: "1px 6px", fontSize: 10.5 }}
          onClick={loadList}
        >
          ↻ Refresh
        </button>
      </div>

      {items.length === 0 ? (
        <div className="seqviz-empty">
          No checkpoints saved yet for this sequence. Click <b>+ Checkpoint</b> or save/auto-annotate to create one automatically.
        </div>
      ) : items.length > 20 ? (
        <WindowedList
          items={items}
          rowHeight={76}
          maxHeight={390}
          getKey={(it) => it.id}
          renderItem={renderCheckpointCard}
        />
      ) : (
        <div className="seqviz-results-list" style={{ gap: 6 }}>
          {items.map(renderCheckpointCard)}
        </div>
      )}
    </div>
  );
}
