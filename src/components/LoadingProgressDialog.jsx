/**
 * LoadingProgressDialog.jsx
 *
 * Smooth animated progress dialog displayed when opening, dropping, importing,
 * or mounting larger plasmid sequences (>10 kb) or small genomes (~1 MB+).
 * Uses GPU-composited CSS animations (transform/opacity) alongside multi-stage
 * background parsing updates so the indicator remains responsive while loading.
 */
import React, { useEffect, useState } from "react";

const STAGES = [
  { key: "read", label: "Reading sequence source" },
  { key: "parse", label: "Parsing sequence & annotations" },
  { key: "prepare", label: "Preparing editor tracks" },
  { key: "render", label: "Rendering map & sequence view" },
];

export default function LoadingProgressDialog({
  isOpen,
  title = "Loading sequence",
  subtitle = "",
  stageIndex = 0, // 0..3
  percent = 10,
  detail = "",
  canCancel = false,
  onCancel,
}) {
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    if (!isOpen) {
      setElapsedMs(0);
      return;
    }
    const started = performance.now();
    const timer = setInterval(() => {
      setElapsedMs(performance.now() - started);
    }, 100);
    return () => clearInterval(timer);
  }, [isOpen]);

  if (!isOpen) return null;

  const clampedPct = Math.max(0, Math.min(100, Math.round(percent)));
  const elapsedSec = (elapsedMs / 1000).toFixed(1);

  return (
    <div
      className="primer-dialog-backdrop seq-load-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="primer-dialog-card seq-load-card">
        <div className="seq-load-header">
          <div className="seq-load-orbit" aria-hidden="true">
            <svg width="52" height="52" viewBox="0 0 64 64" fill="none">
              <circle
                cx="32"
                cy="32"
                r="26"
                stroke="#dbeafe"
                strokeWidth="4"
              />
              <circle
                className="seq-load-ring-outer"
                cx="32"
                cy="32"
                r="26"
                stroke="#2563eb"
                strokeWidth="4"
                strokeLinecap="round"
                strokeDasharray="48 120"
              />
              <circle
                className="seq-load-ring-inner"
                cx="32"
                cy="32"
                r="16"
                stroke="#10b981"
                strokeWidth="3.5"
                strokeLinecap="round"
                strokeDasharray="28 75"
              />
              <circle
                className="seq-load-core"
                cx="32"
                cy="32"
                r="5.5"
                fill="#2563eb"
              />
            </svg>
          </div>

          <div className="seq-load-heading">
            <h3 className="seq-load-title" title={title}>
              {title}
            </h3>
            {subtitle && <div className="seq-load-subtitle">{subtitle}</div>}
          </div>

          <div className="seq-load-pct-badge">{clampedPct}%</div>
        </div>

        {/* Determinate + shimmer progress bar */}
        <div className="seq-load-bar-track" role="progressbar" aria-valuenow={clampedPct} aria-valuemin={0} aria-valuemax={100}>
          <div
            className="seq-load-bar-fill"
            style={{ width: `${clampedPct}%` }}
          />
        </div>

        {detail && <div className="seq-load-detail">{detail}</div>}

        {/* Stage Checklist */}
        <div className="seq-load-stages">
          {STAGES.map((st, idx) => {
            const status =
              idx < stageIndex ? "done" : idx === stageIndex ? "active" : "pending";
            return (
              <div key={st.key} className={`seq-load-stage ${status}`}>
                <span className="seq-load-stage-dot" aria-hidden="true">
                  {status === "done" ? "✓" : status === "active" ? "•" : ""}
                </span>
                <span>{st.label}</span>
              </div>
            );
          })}
        </div>

        <div className="seq-load-footer">
          <span className="seq-load-timer">{elapsedSec}s elapsed</span>
          {canCancel && onCancel && (
            <button
              type="button"
              className="primer-btn-cancel"
              onClick={onCancel}
            >
              Cancel
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
