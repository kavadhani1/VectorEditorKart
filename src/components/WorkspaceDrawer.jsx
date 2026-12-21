/**
 * WorkspaceDrawer.jsx
 * Right-hand contextual Sequence Workspace Drawer combining SeqViz Tools
 * (Mismatch, CRISPR/Enzymes, Highlights, Translation) and Version History Checkpoints
 * under a single zero-duplication unified drawer shell.
 */
import React, { useState, useEffect } from "react";
import SeqVizToolsDrawer from "./SeqVizToolsDrawer.jsx";
import VersionHistoryPanel from "./VersionHistoryPanel.jsx";

export default function WorkspaceDrawer({
  isOpen,
  mode = "tools", // "tools" | "history"
  onChangeMode,
  onClose,
  docKey,
  fileName,
  sequenceData,
  refreshSignal = 0,
  onRestoreCheckpointData,
  onOpenCheckpointInNewTab,
  ...seqVizProps
}) {
  const [drawerMode, setDrawerMode] = useState(mode === "history" ? "history" : "tools");

  useEffect(() => {
    if (mode === "history" || mode === "tools") {
      setDrawerMode(mode);
    }
  }, [mode]);

  if (!isOpen) return null;

  const setActiveDrawerMode = (next) => {
    setDrawerMode(next);
    onChangeMode?.(next);
  };

  return (
    <div className="seqviz-drawer">
      <div className="seqviz-drawer-header">
        <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
          <button
            type="button"
            className={`vc-btn ${drawerMode === "tools" ? "active" : ""}`}
            style={{ padding: "2px 8px", fontSize: 11.5 }}
            onClick={() => setActiveDrawerMode("tools")}
          >
            ✨ Tools
          </button>
          <button
            type="button"
            className={`vc-btn ${drawerMode === "history" ? "active" : ""}`}
            style={{ padding: "2px 8px", fontSize: 11.5 }}
            onClick={() => setActiveDrawerMode("history")}
          >
            🕒 History
          </button>
        </div>
        <button className="converter-close-btn" onClick={onClose} title="Close Drawer">
          ✕
        </button>
      </div>

      {drawerMode === "history" ? (
        <div className="seqviz-drawer-body">
          <VersionHistoryPanel
            docKey={docKey}
            fileName={fileName}
            sequenceData={sequenceData}
            refreshSignal={refreshSignal}
            onRestoreCheckpointData={onRestoreCheckpointData}
            onOpenCheckpointInNewTab={onOpenCheckpointInNewTab}
          />
        </div>
      ) : (
        <div className="vek-drawer-host" style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
          <SeqVizToolsDrawer
            isOpen={true}
            onClose={onClose}
            sequenceData={sequenceData}
            {...seqVizProps}
          />
        </div>
      )}
    </div>
  );
}
