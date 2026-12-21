import React, { useState, useMemo } from "react";

function computeStatsFromTracks(tracks) {
  if (!tracks || tracks.length === 0) return null;
  const numSequences = tracks.length;
  const alignmentLength = tracks[0].sequence ? tracks[0].sequence.length : 0;
  if (alignmentLength === 0) return null;

  let identicalSites = 0;
  let mismatchSites = 0;
  let totalGaps = 0;
  let pairwiseComparisons = 0;
  let pairwiseMatches = 0;

  for (let col = 0; col < alignmentLength; col++) {
    let firstChar = null;
    let allIdentical = true;
    let hasNonGap = false;
    let hasMismatch = false;

    for (let i = 0; i < numSequences; i++) {
      const c = (tracks[i].sequence && tracks[i].sequence[col]) || "-";
      if (c === "-") {
        totalGaps++;
        allIdentical = false;
      } else {
        hasNonGap = true;
        if (firstChar === null) {
          firstChar = c;
        } else if (c.toUpperCase() !== firstChar.toUpperCase()) {
          allIdentical = false;
          hasMismatch = true;
        }
      }
    }

    if (hasNonGap) {
      if (allIdentical) identicalSites++;
      else if (hasMismatch) mismatchSites++;
    }
  }

  for (let i = 0; i < numSequences; i++) {
    for (let j = i + 1; j < numSequences; j++) {
      const seqI = tracks[i].sequence || "";
      const seqJ = tracks[j].sequence || "";
      for (let col = 0; col < alignmentLength; col++) {
        const ci = seqI[col] || "-";
        const cj = seqJ[col] || "-";
        if (ci !== "-" && cj !== "-") {
          pairwiseComparisons++;
          if (ci.toUpperCase() === cj.toUpperCase()) {
            pairwiseMatches++;
          }
        }
      }
    }
  }

  const overallIdentityScore = pairwiseComparisons > 0
    ? (pairwiseMatches / pairwiseComparisons) * 100
    : 0;
  const totalMatrixSize = numSequences * alignmentLength;
  const gapPercentage = totalMatrixSize > 0 ? (totalGaps / totalMatrixSize) * 100 : 0;

  return {
    alignmentLength,
    numSequences,
    identicalSites,
    mismatchSites,
    totalGaps,
    gapPercentage,
    overallIdentityScore
  };
}

export default function AlignmentSummaryPane({ summary: initialSummary, tracks, alignmentTitle, isCollapsed, onToggleCollapse }) {
  const [copied, setCopied] = useState(false);

  const summary = useMemo(() => {
    if (initialSummary) return initialSummary;
    if (tracks && tracks.length > 0) return computeStatsFromTracks(tracks);
    return null;
  }, [initialSummary, tracks]);

  if (isCollapsed) {
    return (
      <div
        onClick={onToggleCollapse}
        style={{
          width: "28px",
          minWidth: "28px",
          height: "100%",
          background: "var(--vek-bg-subtle)",
          borderLeft: "1px solid var(--vek-border)",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          paddingTop: "12px",
          cursor: "pointer",
          userSelect: "none"
        }}
        title="Show Summary Report"
      >
        <span style={{ fontSize: "14px", color: "var(--vek-text-muted)", marginBottom: "8px" }}>📊</span>
        <div
          style={{
            writingMode: "vertical-rl",
            transform: "rotate(180deg)",
            fontSize: "11px",
            fontWeight: "600",
            color: "var(--vek-text-muted)",
            letterSpacing: "0.5px"
          }}
        >
          ALIGNMENT REPORT
        </div>
      </div>
    );
  }

  if (!summary) {
    return (
      <div style={{ width: "280px", minWidth: "280px", borderLeft: "1px solid var(--vek-border)", background: "var(--vek-bg-app)", padding: "16px", color: "var(--vek-text-muted)", fontSize: "12px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
          <strong>Summary Report</strong>
          {onToggleCollapse && (
            <button onClick={onToggleCollapse} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--vek-text-muted)" }}>✕</button>
          )}
        </div>
        No summary data available for this alignment.
      </div>
    );
  }

  const {
    alignmentLength = 0,
    numSequences = 0,
    identicalSites = 0,
    mismatchSites = 0,
    totalGaps = 0,
    gapPercentage = 0,
    overallIdentityScore = 0
  } = summary;

  const handleCopyReport = () => {
    const reportHeader = alignmentTitle ? `=== ${alignmentTitle} Report ===` : "=== Alignment Summary Report ===";
    const text = [
      reportHeader,
      `Sequences: ${numSequences}`,
      `Alignment Length: ${alignmentLength} bp`,
      `Avg. Pairwise Identity: ${Number(overallIdentityScore).toFixed(2)}%`,
      `Identical Sites: ${identicalSites} (${alignmentLength ? ((identicalSites / alignmentLength) * 100).toFixed(1) : 0}%)`,
      `Mismatch Sites: ${mismatchSites} (${alignmentLength ? ((mismatchSites / alignmentLength) * 100).toFixed(1) : 0}%)`,
      `Total Gaps: ${totalGaps} (${Number(gapPercentage).toFixed(2)}% of matrix)`,
      "=".repeat(reportHeader.length)
    ].join("\n");

    navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }).catch(() => {
      window.toastr?.error?.("Failed to copy alignment report to clipboard.");
    });
  };

  const cardStyle = {
    background: "var(--vek-bg-surface)",
    borderRadius: "4px",
    padding: "10px 12px",
    marginBottom: "10px",
    boxShadow: "0 1px 3px rgba(16, 22, 26, 0.08)",
    border: "1px solid var(--vek-border)"
  };

  const titleStyle = {
    fontSize: "10.5px",
    fontWeight: "700",
    color: "var(--vek-text-muted)",
    textTransform: "uppercase",
    letterSpacing: "0.4px",
    marginBottom: "4px"
  };

  const valueStyle = {
    fontSize: "18px",
    fontWeight: "600",
    color: "var(--vek-text-main)"
  };

  return (
    <div
      style={{
        width: "290px",
        minWidth: "290px",
        height: "100%",
        borderLeft: "1px solid var(--vek-border)",
        background: "var(--vek-bg-app)",
        padding: "12px 14px",
        overflowY: "auto",
        boxSizing: "border-box",
        display: "flex",
        flexDirection: "column",
        gap: "2px"
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
          <span style={{ fontSize: "14px" }}>📊</span>
          <span style={{ fontSize: "12.5px", fontWeight: "700", color: "var(--vek-text-main)" }}>Alignment Summary</span>
        </div>
        <div style={{ display: "flex", gap: "4px" }}>
          <button
            onClick={handleCopyReport}
            title="Copy report to clipboard"
            style={{
              padding: "2px 8px",
              fontSize: "11px",
              borderRadius: "3px",
              border: "1px solid var(--vek-border)",
              background: copied ? "var(--vek-success)" : "var(--vek-bg-surface)",
              color: copied ? "#ffffff" : "var(--vek-text-main)",
              cursor: "pointer",
              transition: "all 0.12s"
            }}
          >
            {copied ? "✓ Copied" : "📋 Copy"}
          </button>
          {onToggleCollapse && (
            <button
              onClick={onToggleCollapse}
              title="Collapse summary pane"
              style={{
                padding: "2px 6px",
                fontSize: "11px",
                borderRadius: "3px",
                border: "1px solid var(--vek-border)",
                background: "var(--vek-bg-surface)",
                color: "var(--vek-text-muted)",
                cursor: "pointer"
              }}
            >
              ❯
            </button>
          )}
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px", marginBottom: "10px" }}>
        <div style={{ ...cardStyle, marginBottom: 0 }}>
          <div style={titleStyle}>Sequences</div>
          <div style={valueStyle}>{numSequences}</div>
        </div>
        <div style={{ ...cardStyle, marginBottom: 0 }}>
          <div style={titleStyle}>Length</div>
          <div style={valueStyle}>{alignmentLength} <span style={{ fontSize: "11px", fontWeight: "normal", color: "var(--vek-text-muted)" }}>bp</span></div>
        </div>
      </div>

      <div style={cardStyle}>
        <div style={titleStyle}>Avg Pairwise Identity</div>
        <div style={{ ...valueStyle, color: Number(overallIdentityScore) >= 70 ? "var(--vek-success)" : Number(overallIdentityScore) >= 40 ? "var(--vek-warning)" : "var(--vek-danger)" }}>
          {Number(overallIdentityScore).toFixed(1)}%
        </div>
      </div>

      <div style={cardStyle}>
        <div style={titleStyle}>Conservation Sites</div>
        <div style={{ display: "flex", justifyContent: "space-between", marginTop: "4px", fontSize: "12px" }}>
          <span style={{ color: "var(--vek-success)", fontWeight: "600" }}>✓ Identical (100%):</span>
          <strong style={{ color: "var(--vek-text-main)" }}>{identicalSites} ({alignmentLength ? ((identicalSites / alignmentLength) * 100).toFixed(0) : 0}%)</strong>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", marginTop: "4px", fontSize: "12px" }}>
          <span style={{ color: "var(--vek-warning)", fontWeight: "600" }}>✕ Mismatches:</span>
          <strong style={{ color: "var(--vek-text-main)" }}>{mismatchSites} ({alignmentLength ? ((mismatchSites / alignmentLength) * 100).toFixed(0) : 0}%)</strong>
        </div>
      </div>

      <div style={cardStyle}>
        <div style={titleStyle}>Gap Statistics</div>
        <div style={{ display: "flex", justifyContent: "space-between", marginTop: "4px", fontSize: "12px" }}>
          <span style={{ color: "var(--vek-text-muted)" }}>Total Gap Positions:</span>
          <strong style={{ color: "var(--vek-text-main)" }}>{totalGaps}</strong>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", marginTop: "4px", fontSize: "12px" }}>
          <span style={{ color: "var(--vek-text-muted)" }}>Gap Density:</span>
          <strong style={{ color: "var(--vek-text-main)" }}>{Number(gapPercentage).toFixed(2)}%</strong>
        </div>
      </div>
    </div>
  );
}
