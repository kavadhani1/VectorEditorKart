/**
 * AccessionFetchDialog.jsx
 *
 * Fetches annotated sequences directly by public accession ID (SeqViz `accession` equivalent):
 *  - NCBI GenBank / RefSeq (nuccore efetch -> gbwithparts, FASTA fallback)
 *  - iGEM Registry of Standard Biological Parts (BBa_...)
 */
import React, { useState, useRef, useEffect, useCallback } from "react";
import { anyToJson } from "@teselagen/bio-parsers";
import { tidyUpSequenceData } from "@teselagen/sequence-utils";

const EXAMPLE_ACCESSIONS = [
  { registry: "ncbi", id: "L09137", label: "L09137 (pUC19 cloning vector)" },
  { registry: "ncbi", id: "U66896", label: "U66896 (pEGFP-N1 expression)" },
  { registry: "ncbi", id: "NC_001416", label: "NC_001416 (Bacteriophage Lambda)" },
  { registry: "ncbi", id: "NM_000546", label: "NM_000546 (Human TP53 mRNA)" },
  { registry: "igem", id: "BBa_J23100", label: "BBa_J23100 (Anderson constitutive promoter)" },
  { registry: "igem", id: "BBa_E0040", label: "BBa_E0040 (GFPmut3b coding sequence)" },
];

export default function AccessionFetchDialog({
  isOpen,
  onClose,
  onOpenSequenceInTab,
  embedded = false,
  hidden = false,
}) {
  const [registry, setRegistry] = useState("ncbi"); // "ncbi" | "igem"
  const [accession, setAccession] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [statusMsg, setStatusMsg] = useState("");
  const abortRef = useRef(null);

  const handleClose = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    onClose?.();
  }, [onClose]);

  useEffect(() => {
    if (!isOpen) {
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
      }
      return;
    }
    const onKeyDown = (e) => {
      if (!embedded && e.key === "Escape") {
        handleClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, embedded, handleClose]);

  if (!isOpen) return null;

  const handleCancelFetch = () => {
    if (abortRef.current) {
      abortRef.current.abort("user-cancelled");
      abortRef.current = null;
    }
  };

  const handleFetch = async (overrideReg = null, overrideId = null) => {
    const reg = overrideReg || registry;
    const acc = (overrideId || accession).trim();
    if (!acc) {
      setErrorMsg("Please enter an accession ID (e.g., L09137, NM_000546, or BBa_E0040).");
      return;
    }

    setLoading(true);
    setErrorMsg("");
    setStatusMsg(`Fetching ${acc} from ${reg === "ncbi" ? "NCBI GenBank" : "iGEM Registry"}...`);

    if (abortRef.current) {
      abortRef.current.abort("superseded");
    }
    const controller = new AbortController();
    abortRef.current = controller;
    let timedOut = false;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort("timeout");
    }, 12000);

    try {
      let seqData = null;

      if (reg === "ncbi") {
        const gbUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=nuccore&id=${encodeURIComponent(
          acc
        )}&rettype=gbwithparts&retmode=text`;
        const resp = await fetch(gbUrl, { signal: controller.signal });
        if (!resp.ok) {
          throw new Error(`NCBI responded with HTTP ${resp.status}`);
        }
        const text = await resp.text();
        if (!text || text.includes("<ERROR>") || text.trim().length < 20) {
          throw new Error(`No GenBank record found for accession "${acc}".`);
        }

        const parsed = await anyToJson(text, { fileName: `${acc}.gb` });
        if (parsed && parsed.length > 0 && parsed[0].parsedSequence) {
          seqData = tidyUpSequenceData(parsed[0].parsedSequence);
        } else {
          // FASTA fallback
          const faUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=nuccore&id=${encodeURIComponent(
            acc
          )}&rettype=fasta&retmode=text`;
          const faResp = await fetch(faUrl, { signal: controller.signal });
          if (!faResp.ok) {
            throw new Error(`NCBI FASTA fallback responded with HTTP ${faResp.status}`);
          }
          const faText = await faResp.text();
          const faParsed = await anyToJson(faText, { fileName: `${acc}.fasta` });
          if (faParsed && faParsed.length > 0 && faParsed[0].parsedSequence) {
            seqData = tidyUpSequenceData(faParsed[0].parsedSequence);
          }
        }
      } else {
        // iGEM Registry XML endpoint
        const xmlUrl = `https://parts.igem.org/cgi/xml/part.cgi?part=${encodeURIComponent(acc)}`;
        const resp = await fetch(xmlUrl, { signal: controller.signal });
        if (!resp.ok) {
          throw new Error(`iGEM Registry responded with HTTP ${resp.status}`);
        }
        const xmlText = await resp.text();
        const doc = new DOMParser().parseFromString(xmlText, "text/xml");
        const seqNode = doc.querySelector("seq_data");
        const descNode = doc.querySelector("part_short_desc");
        const typeNode = doc.querySelector("part_type");
        const rawSeq = seqNode?.textContent?.replace(/[^a-zA-Z]/g, "") || "";
        if (!rawSeq) {
          throw new Error(`No sequence data found in iGEM XML for "${acc}".`);
        }

        const features = [];
        doc.querySelectorAll("features feature").forEach((fn, idx) => {
          const title = fn.querySelector("title")?.textContent || `feat_${idx + 1}`;
          const ftype = fn.querySelector("type")?.textContent || typeNode?.textContent || "misc_feature";
          const startPos = Math.max(0, (parseInt(fn.querySelector("startpos")?.textContent || "1", 10) || 1) - 1);
          const endPos = Math.max(startPos, (parseInt(fn.querySelector("endpos")?.textContent || String(rawSeq.length), 10) || rawSeq.length) - 1);
          const dir = fn.querySelector("direction")?.textContent === "reverse" ? -1 : 1;
          features.push({ name: title, type: ftype, start: startPos, end: endPos, strand: dir });
        });

        seqData = tidyUpSequenceData({
          name: acc,
          sequence: rawSeq,
          circular: false,
          description: descNode?.textContent || "",
          features,
        });
      }

      if (!seqData || !seqData.sequence) {
        throw new Error(`Downloaded record for "${acc}" could not be parsed into a valid sequence.`);
      }

      onOpenSequenceInTab(seqData.name || acc, seqData);
      onClose();
    } catch (err) {
      if (err?.name === "AbortError" && !timedOut) {
        setStatusMsg("Fetch cancelled.");
        setErrorMsg("");
      } else {
        const sourceLabel = reg === "ncbi" ? "NCBI GenBank" : "iGEM Registry";
        const msg =
          err?.name === "AbortError"
            ? `${sourceLabel} request timed out after 12s.`
            : `${err?.message || err}`;
        const hint =
          reg === "igem"
            ? "Note: parts.igem.org may restrict CORS or be temporarily offline."
            : "Check your internet connection or verify the NCBI accession ID.";
        setErrorMsg(`Fetch failed (${msg}). ${hint}`);
        setStatusMsg("");
      }
    } finally {
      clearTimeout(timeoutId);
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setLoading(false);
    }
  };

  const innerBody = (
    <>
      {!embedded && (
        <div className="converter-header">
          <div>
            <h2 className="converter-title">🌐 Fetch Sequence by Accession ID</h2>
            <p className="converter-subtitle">
              Download annotated GenBank / RefSeq records from NCBI or BioBrick parts from the iGEM Registry
            </p>
          </div>
          <button className="converter-close-btn" onClick={handleClose} title="Close" aria-label="Close dialog">✕</button>
        </div>
      )}

      <div className="accession-body">
          <div className="library-mode-pills">
            <button
              type="button"
              className={`library-pill ${registry === "ncbi" ? "active" : ""}`}
              onClick={() => setRegistry("ncbi")}
            >
              🧬 NCBI GenBank / RefSeq
            </button>
            <button
              type="button"
              className={`library-pill ${registry === "igem" ? "active" : ""}`}
              onClick={() => setRegistry("igem")}
            >
              🧱 iGEM Registry (BioBricks)
            </button>
          </div>

          <div style={{ display: "flex", gap: 8 }}>
            <input
              type="text"
              className="converter-input"
              placeholder={
                registry === "ncbi"
                  ? "Enter NCBI Accession (e.g., L09137, U66896, NM_000546)..."
                  : "Enter iGEM Part ID (e.g., BBa_J23100, BBa_E0040)..."
              }
              value={accession}
              onChange={(e) => setAccession(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && !loading && handleFetch()}
              autoFocus
            />
            <button
              className="converter-btn-primary"
              onClick={() => handleFetch()}
              disabled={loading}
              style={{ whiteSpace: "nowrap" }}
            >
              {loading ? "⏳ Fetching..." : "⬇️ Fetch & Open"}
            </button>
            {loading && (
              <button
                type="button"
                className="converter-btn-secondary"
                onClick={handleCancelFetch}
                style={{ whiteSpace: "nowrap" }}
              >
                Cancel
              </button>
            )}
          </div>

          {statusMsg && !errorMsg && <div className="converter-success-banner">{statusMsg}</div>}
          {errorMsg && <div className="converter-error-banner">⚠️ {errorMsg}</div>}

          <div>
            <div className="converter-label" style={{ marginBottom: 6 }}>Quick Examples</div>
            <div className="accession-examples">
              {EXAMPLE_ACCESSIONS.map((ex) => (
                <button
                  key={ex.id}
                  type="button"
                  className="converter-btn-secondary"
                  disabled={loading}
                  onClick={() => {
                    setRegistry(ex.registry);
                    setAccession(ex.id);
                    handleFetch(ex.registry, ex.id);
                  }}
                >
                  {ex.label}
                </button>
              ))}
            </div>
          </div>
        </div>
    </>
  );

  if (embedded) {
    return (
      <div className="vek-embedded-panel" style={{ display: hidden ? "none" : "flex" }}>
        {innerBody}
      </div>
    );
  }

  return (
    <div
      className="converter-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Fetch sequence by accession ID"
      onClick={(e) => e.target === e.currentTarget && handleClose()}
    >
      <div className="accession-modal">{innerBody}</div>
    </div>
  );
}
