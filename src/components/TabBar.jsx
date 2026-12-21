/**
 * TabBar.jsx
 * Google Chrome-Style Tab Strip for Multi-Sequence Workspace.
 *
 * Visual Features:
 *  - Elevated, crisp active tab with curved top corners and drop shadow
 *  - High-contrast inactive tabs with hover effects and divider borders
 *  - Circular (⭕) and Linear (📏) DNA SVG badges
 *  - Truncated titles with sequence size tags
 *  - Responsive circular close button (×)
 *  - Dedicated '+' button to spawn new sequence tabs
 */
import React from "react";

// Circular DNA Vector Icon (Plasmid)
function CircularIcon({ isActive }) {
  return (
    <svg
      className="chrome-tab-favicon"
      viewBox="0 0 16 16"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <circle
        cx="8"
        cy="8"
        r="6"
        stroke={isActive ? "#2563eb" : "#60a5fa"}
        strokeWidth="2.4"
      />
      <circle
        cx="8"
        cy="8"
        r="2"
        fill={isActive ? "#1d4ed8" : "#93c5fd"}
      />
    </svg>
  );
}

// Linear DNA Fragment Icon
function LinearIcon({ isActive }) {
  return (
    <svg
      className="chrome-tab-favicon"
      viewBox="0 0 16 16"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <line
        x1="2"
        y1="5"
        x2="14"
        y2="5"
        stroke={isActive ? "#059669" : "#34d399"}
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <line
        x1="2"
        y1="11"
        x2="14"
        y2="11"
        stroke={isActive ? "#059669" : "#34d399"}
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <line x1="5" y1="5" x2="5" y2="11" stroke={isActive ? "#10b981" : "#6ee7b7"} strokeWidth="1.6" />
      <line x1="8" y1="5" x2="8" y2="11" stroke={isActive ? "#10b981" : "#6ee7b7"} strokeWidth="1.6" />
      <line x1="11" y1="5" x2="11" y2="11" stroke={isActive ? "#10b981" : "#6ee7b7"} strokeWidth="1.6" />
    </svg>
  );
}

function formatSize(len) {
  if (!len) return "";
  if (len >= 1000) return `${(len / 1000).toFixed(1)}k bp`;
  return `${len} bp`;
}

export default function TabBar({ tabs, activeId, onSelect, onClose, onNew }) {
  return (
    <div className="chrome-tab-strip">
      <div className="chrome-tabs-container">
        {tabs.map((tab) => {
          const isActive = tab.id === activeId;
          const isCircular = tab.sequenceData?.circular !== false;
          const seqLength = tab.sequenceData?.sequence?.length || 0;

          return (
            <div
              key={tab.id}
              className={`chrome-tab ${isActive ? "active" : "inactive"}`}
              onClick={() => onSelect(tab.id)}
              title={`${tab.name || "Untitled"}${
                seqLength ? ` • ${seqLength.toLocaleString()} bp` : ""
              }`}
            >
              {/* DNA Favicon */}
              {isCircular ? (
                <CircularIcon isActive={isActive} />
              ) : (
                <LinearIcon isActive={isActive} />
              )}

              {/* Tab Title */}
              <span className="chrome-tab-title">
                {tab.name || "Untitled"}
              </span>

              {/* Unsaved Edits Indicator Dot */}
              {tab.isDirty && (
                <span
                  title="Unsaved changes"
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: "50%",
                    backgroundColor: isActive ? "#2563eb" : "#64748b",
                    marginRight: 4,
                    flexShrink: 0,
                    boxShadow: "0 0 2px rgba(0,0,0,0.2)",
                  }}
                />
              )}

              {/* Tab Size Tag */}
              {seqLength > 0 && (
                <span className="chrome-tab-size">{formatSize(seqLength)}</span>
              )}

              {/* Close Button */}
              <button
                className="chrome-tab-close"
                aria-label={`Close ${tab.name || "Untitled"} tab`}
                onClick={(e) => {
                  e.stopPropagation();
                  onClose(tab.id);
                }}
                title="Close Tab (Ctrl+W)"
              >
                ×
              </button>
            </div>
          );
        })}

        {/* Floating '+' New Tab Button */}
        <button
          className="chrome-tab-new"
          aria-label="New blank tab"
          onClick={onNew}
          title="New Blank Tab (Ctrl+T)"
        >
          <svg viewBox="0 0 16 16" width="13" height="13" fill="currentColor">
            <path d="M8 2a.75.75 0 01.75.75v4.5h4.5a.75.75 0 010 1.5h-4.5v4.5a.75.75 0 01-1.5 0v-4.5h-4.5a.75.75 0 010-1.5h4.5v-4.5A.75.75 0 018 2z" />
          </svg>
        </button>
      </div>
    </div>
  );
}
