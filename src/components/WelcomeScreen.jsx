import React from "react";
import appIconUrl from "../assets/app-icon.png";
import { SAMPLE_PLASMIDS } from "../utils/samplePlasmids.js";

export default function WelcomeScreen({ onOpen, onNew, onSample }) {
  return (
    <div className="welcome-screen">
      <img
        className="welcome-logo"
        src={appIconUrl}
        alt="VectorEditorKart"
        width="80"
        height="80"
      />

      <h1 className="welcome-title">VectorEditorKart</h1>
      <p className="welcome-subtitle">
        Isolated multi-tab plasmid and DNA sequence workspace.<br />
        Open any GenBank, GFF/GFF3, GTF, BED, EMBL, FASTA, SnapGene, ClustalW, or JSON file.
      </p>

      <div className="welcome-actions">
        <button className="welcome-btn primary" onClick={onOpen}>
          📂 Open File…
        </button>
        <button className="welcome-btn" onClick={onNew}>
          ✨ New Blank Sequence
        </button>
      </div>

      <div style={{ marginTop: 10 }}>
        <p
          style={{
            fontSize: 12,
            color: "var(--text-secondary)",
            marginBottom: 10,
            textAlign: "center",
          }}
        >
          Or start from a common vector:
        </p>
        <div className="plasmid-grid">
          {SAMPLE_PLASMIDS.map((p) => (
            <div key={p.id} className="plasmid-tile" onClick={() => onSample(p)}>
              <span className="plasmid-tile-icon">{p.icon}</span>
              <span className="plasmid-tile-name">{p.displayName}</span>
              <span className="plasmid-tile-info">{p.size.toLocaleString()} bp</span>
              <span className="plasmid-tile-info" style={{ fontSize: 10 }}>
                {p.description}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
