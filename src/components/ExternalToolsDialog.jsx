/**
 * ExternalToolsDialog.jsx
 * Reusable manager & contextual first-use install prompt for optional third-party
 * tools and user-supplied annotation databases kept outside the AGPL-3.0 bundle:
 *   - Official Online Import (MUSCLE v5.3 SHA-256 verified, Primer3 v2.6.1 archive)
 *   - Local File / Folder Import (works completely offline)
 *   - User-Entered Web Address (URL) with gray source-repository suggestion
 *   - Replace / Merge toggle exclusively for Auto-Annotate feature_db uploads
 */
import React, { useEffect, useState, useCallback, useMemo } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

function hasTauriIpc() {
  return (
    typeof window !== "undefined" &&
    typeof window.__TAURI_INTERNALS__?.invoke === "function"
  );
}

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const DEFAULT_FALLBACK_ITEMS = [
  {
    id: "primer3",
    name: "Primer3 (primer3_core.exe)",
    version: "v2.6.1",
    license: "GPL-2.0-or-later (includes MinGW runtime DLLs)",
    homepageUrl: "https://github.com/primer3-org/primer3",
    suggestedRepoUrl: "https://github.com/primer3-org/primer3",
    approxSizeLabel: "~5 MB zip",
    canAutoDownload: false,
    installed: false,
    diskBytes: 0,
    note: "Desktop app required to install Primer3 locally. Enter a direct release archive (.zip) URL or locate a local Primer3 folder.",
  },
  {
    id: "muscle",
    name: "MUSCLE v5 Multiple Sequence Aligner",
    version: "v5.3",
    license: "GPL-3.0",
    homepageUrl: "https://github.com/rcedgar/muscle",
    suggestedRepoUrl: "https://github.com/rcedgar/muscle",
    approxSizeLabel: "~1.3 MB exe",
    canAutoDownload: false,
    installed: false,
    diskBytes: 0,
    note: "Optional external aligner. Built-in progressive BioMSA works in both Desktop and Browser modes.",
  },
  {
    id: "feature_db",
    name: "Auto-Annotate Feature Database",
    version: "user-supplied",
    license: "Upstream dataset terms (SnapGene / FPbase / REPP)",
    homepageUrl: "https://github.com/mmcguffi/pLannotate",
    suggestedRepoUrl: "https://github.com/mmcguffi/pLannotate",
    approxSizeLabel: "JSON / CSV / FASTA / GenBank",
    canAutoDownload: false,
    installed: false,
    diskBytes: 0,
    note: "Not bundled under AGPL-3.0 due to upstream dataset terms. Upload or import .json, .csv, .tsv, .fasta/.faa, .gb/.gbk/.ape, .embl, .gff3/.gtf, or .bed files anytime.",
  },
];

export default function ExternalToolsDialog({
  isOpen,
  onClose,
  focusToolId = null,
  title = null,
  subtitle = null,
  onInstalled = null,
  onContinueFallback = null,
  fallbackLabel = null,
  isUploadUpdate = false,
}) {
  const [statuses, setStatuses] = useState([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [progressMap, setProgressMap] = useState({});
  const [customUrls, setCustomUrls] = useState({});
  const [featureImportMode, setFeatureImportMode] = useState("replace"); // "replace" | "merge"
  const [statusMessage, setStatusMessage] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const isDesktop = hasTauriIpc();

  const refreshStatus = useCallback(async () => {
    if (!isDesktop) {
      setStatuses(DEFAULT_FALLBACK_ITEMS);
      return;
    }
    setLoading(true);
    setErrorMsg("");
    try {
      const list = await invoke("tools_get_status");
      setStatuses(Array.isArray(list) ? list : []);
    } catch (err) {
      setErrorMsg(String(err?.message || err || "Failed to query tool status."));
    } finally {
      setLoading(false);
    }
  }, [isDesktop]);

  useEffect(() => {
    if (!isOpen) return;
    setStatusMessage("");
    setErrorMsg("");
    refreshStatus();
  }, [isOpen, refreshStatus]);

  useEffect(() => {
    if (!isOpen || !isDesktop) return;
    let unlisten = null;
    listen("tool-download-progress", (event) => {
      const p = event?.payload;
      if (!p?.id) return;
      setProgressMap((prev) => ({ ...prev, [p.id]: p }));
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (typeof unlisten === "function") unlisten();
    };
  }, [isOpen, isDesktop]);

  const cancelledRef = React.useRef(false);

  useEffect(() => {
    if (!isOpen) return;
    cancelledRef.current = false;
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        cancelledRef.current = true;
        setBusyId(null);
        onClose?.();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isOpen, onClose]);

  const visibleStatuses = useMemo(() => {
    if (!focusToolId) return statuses;
    return statuses.filter((item) => item.id === focusToolId);
  }, [statuses, focusToolId]);

  if (!isOpen) return null;

  const notifyInstalledIfNeeded = async (res) => {
    await refreshStatus();
    if (onInstalled && res?.installed) {
      onInstalled(res);
    }
  };

  const handleDownloadOfficial = async (id) => {
    cancelledRef.current = false;
    setBusyId(id);
    setErrorMsg("");
    setStatusMessage("");
    try {
      const res = await invoke("tools_download_component", { id });
      if (cancelledRef.current) return;
      setStatusMessage(
        `${res.message}${res.sha256 ? ` (SHA-256: ${res.sha256.slice(0, 16)}…${res.checksumVerified ? ", verified" : ""})` : ""}`
      );
      await notifyInstalledIfNeeded(res);
    } catch (err) {
      if (!cancelledRef.current) {
        setErrorMsg(String(err?.message || err || "Download failed."));
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDownloadCustomUrl = async (id) => {
    const url = (customUrls[id] || "").trim();
    if (!url) {
      setErrorMsg("Enter a direct download URL (https://…) before clicking Download from URL.");
      return;
    }
    cancelledRef.current = false;
    setBusyId(id);
    setErrorMsg("");
    setStatusMessage("");
    try {
      const res = await invoke("tools_download_from_url", {
        id,
        url,
        importMode: id === "feature_db" ? featureImportMode : null,
      });
      if (cancelledRef.current) return;
      setStatusMessage(
        `${res.message}${res.sha256 ? ` (SHA-256: ${res.sha256.slice(0, 16)}…${res.checksumVerified ? ", verified" : ""})` : ""}`
      );
      await notifyInstalledIfNeeded(res);
    } catch (err) {
      if (!cancelledRef.current) {
        setErrorMsg(String(err?.message || err || "Download from URL failed."));
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleImportLocal = async (id) => {
    setErrorMsg("");
    setStatusMessage("");
    try {
      const selected = await invoke("tools_pick_local_source", { id });
      if (!selected) return;
      setBusyId(id);
      const res = await invoke("tools_import_local", {
        id,
        path: selected,
        importMode: id === "feature_db" ? featureImportMode : null,
      });
      setStatusMessage(res.message || "Imported successfully.");
      await notifyInstalledIfNeeded(res);
    } catch (err) {
      setErrorMsg(String(err?.message || err || "Import failed."));
    } finally {
      setBusyId(null);
    }
  };

  const handleRemove = async (id) => {
    setBusyId(id);
    setErrorMsg("");
    setStatusMessage("");
    try {
      await invoke("tools_remove_component", { id });
      setStatusMessage(`Removed managed ${id} component.`);
      await refreshStatus();
    } catch (err) {
      setErrorMsg(String(err?.message || err || "Removal failed."));
    } finally {
      setBusyId(null);
    }
  };

  const headerTitle =
    title ||
    (focusToolId === "primer3"
      ? "Install Primer3 to Design Primers"
      : focusToolId === "muscle"
      ? "Install MUSCLE v5 Aligner"
      : focusToolId === "feature_db"
      ? isUploadUpdate
        ? "Upload Annotation Data"
        : "Install Auto-Annotate Feature Database"
      : "External Tools & Databases");

  const headerSubtitle =
    subtitle ||
    (focusToolId
      ? focusToolId === "feature_db"
        ? "Upload, replace, or merge annotation data (.csv, .tsv, .fasta, .gb, .gff3, .bed, .json) from a local file or a web address."
        : "This optional third-party tool is not bundled. Install it once via official release, local file/folder, or a custom URL — once installed, you will not be prompted again."
      : "Optional third-party binaries and datasets kept outside the AGPL-3.0 bundle — install on demand via official release, local file/folder, or a custom URL.");

  return (
    <div
      className="converter-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={headerTitle}
      style={{ zIndex: 10050 }}
      onClick={(e) => {
        if (!busyId && e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="converter-modal" style={{ maxWidth: 780, width: "92vw", maxHeight: "88vh" }}>
        <div className="converter-header">
          <div>
            <h2 className="converter-title">🧰 {headerTitle}</h2>
            <p className="converter-subtitle">{headerSubtitle}</p>
          </div>
          <button
            type="button"
            className="converter-close-btn"
            onClick={() => !busyId && onClose?.()}
            disabled={Boolean(busyId)}
            title="Close"
          >
            ✕
          </button>
        </div>

        <div
          style={{
            padding: "14px 18px",
            overflowY: "auto",
            display: "flex",
            flexDirection: "column",
            gap: 12,
          }}
        >
          {errorMsg && <div className="converter-error-banner">{errorMsg}</div>}
          {statusMessage && <div className="converter-success-banner">{statusMessage}</div>}

          {loading && visibleStatuses.length === 0 ? (
            <div style={{ padding: 24, textAlign: "center", opacity: 0.75 }}>
              Checking installed tools…
            </div>
          ) : (
            visibleStatuses.map((item) => {
              const prog = progressMap[item.id];
              const isBusy = busyId === item.id;
              const repoHint = item.suggestedRepoUrl || item.homepageUrl;
              const isFeatureDb = item.id === "feature_db";
              const urlPlaceholder =
                item.id === "primer3"
                  ? `${repoHint}  (paste direct .zip release URL)`
                  : item.id === "muscle"
                  ? `${repoHint}  (paste direct .exe or .zip URL)`
                  : `${repoHint}  (paste direct .json, .csv, .tsv, .fasta, .gb, or .gff3 URL)`;

              return (
                <div
                  key={item.id}
                  style={{
                    border: "1px solid var(--ove-border)",
                    borderRadius: 8,
                    padding: "13px 15px",
                    background: "var(--vek-bg-surface)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 10,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 13.5, color: "var(--ove-text-main)" }}>
                        {item.name}{" "}
                        <span
                          style={{
                            fontWeight: 500,
                            fontSize: 11.5,
                            color: "var(--ove-text-muted)",
                          }}
                        >
                          ({item.version})
                        </span>
                      </div>
                      <div
                        style={{
                          fontSize: 11.5,
                          color: "var(--ove-text-muted)",
                          marginTop: 2,
                        }}
                      >
                        License: <b>{item.license}</b> · Size: {item.approxSizeLabel}
                        {" · "}
                        <a
                          href={item.homepageUrl}
                          target="_blank"
                          rel="noreferrer"
                          style={{ color: "var(--ove-accent)" }}
                        >
                          Source Repo ↗
                        </a>
                      </div>
                    </div>
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        padding: "3px 9px",
                        borderRadius: 999,
                        border: "1px solid var(--ove-border)",
                        background: item.installed
                          ? "rgba(16, 185, 129, 0.16)"
                          : "rgba(148, 163, 184, 0.18)",
                        color: item.installed
                          ? "var(--vek-success, #059669)"
                          : "var(--ove-text-muted)",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {item.installed
                        ? `✓ Installed (${formatBytes(item.diskBytes)})`
                        : "Not Installed"}
                    </span>
                  </div>

                  <div style={{ fontSize: 12, color: "var(--ove-text-muted)", lineHeight: 1.45 }}>
                    {item.note}
                  </div>

                  {item.installPath && (
                    <div
                      style={{
                        fontSize: 11,
                        fontFamily: "monospace",
                        color: "var(--ove-text-muted)",
                        wordBreak: "break-all",
                      }}
                    >
                      Path: {item.installPath}
                    </div>
                  )}

                  {isFeatureDb && isDesktop && (
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 14,
                        fontSize: 12,
                        color: "var(--ove-text-main)",
                      }}
                    >
                      <span style={{ fontWeight: 600 }}>Upload Mode:</span>
                      <label style={{ display: "inline-flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                        <input
                          type="radio"
                          name="vek-feature-db-mode"
                          value="replace"
                          checked={featureImportMode === "replace"}
                          onChange={() => setFeatureImportMode("replace")}
                        />
                        Replace existing database
                      </label>
                      <label style={{ display: "inline-flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                        <input
                          type="radio"
                          name="vek-feature-db-mode"
                          value="merge"
                          checked={featureImportMode === "merge"}
                          onChange={() => setFeatureImportMode("merge")}
                        />
                        Merge / append new features
                      </label>
                    </div>
                  )}

                  {/* Option 1 & 2: Official Online Import & Local File/Folder */}
                  {isDesktop && (
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      {item.canAutoDownload && (
                        <button
                          type="button"
                          className="converter-btn-primary"
                          disabled={Boolean(busyId)}
                          onClick={() => handleDownloadOfficial(item.id)}
                        >
                          {isBusy
                            ? "Working…"
                            : item.installed
                            ? "Re-download Official Release"
                            : "Online Import (Official Release)"}
                        </button>
                      )}
                      <button
                        type="button"
                        className={item.canAutoDownload ? "converter-btn-secondary" : "converter-btn-primary"}
                        disabled={Boolean(busyId)}
                        onClick={() => handleImportLocal(item.id)}
                      >
                        {isFeatureDb
                          ? "Upload Local File (.csv / .json / .gb / .fasta)…"
                          : item.id === "primer3"
                          ? "Locate Local Folder…"
                          : "Locate Local File…"}
                      </button>
                      {item.installed && !focusToolId && (
                        <button
                          type="button"
                          className="converter-btn-secondary"
                          disabled={Boolean(busyId)}
                          onClick={() => handleRemove(item.id)}
                        >
                          Remove Managed
                        </button>
                      )}
                    </div>
                  )}

                  {/* Option 3: Custom User-Entered Web Address with Gray Source Repo Suggestion */}
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 4,
                      paddingTop: 6,
                      borderTop: "1px dashed var(--ove-border)",
                    }}
                  >
                    <label
                      htmlFor={`tool-url-${item.id}`}
                      style={{
                        fontSize: 11.5,
                        fontWeight: 600,
                        color: "var(--ove-text-main)",
                      }}
                    >
                      Or enter a direct download URL:
                    </label>
                    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                      <input
                        id={`tool-url-${item.id}`}
                        type="url"
                        className="converter-input"
                        value={customUrls[item.id] || ""}
                        onChange={(e) =>
                          setCustomUrls((prev) => ({ ...prev, [item.id]: e.target.value }))
                        }
                        placeholder={urlPlaceholder}
                        disabled={Boolean(busyId) || !isDesktop}
                        style={{ flex: 1, fontSize: 12 }}
                      />
                      <button
                        type="button"
                        className="converter-btn-secondary"
                        disabled={Boolean(busyId) || !isDesktop || !(customUrls[item.id] || "").trim()}
                        onClick={() => handleDownloadCustomUrl(item.id)}
                      >
                        {isBusy ? "Downloading…" : "Import from URL"}
                      </button>
                    </div>
                    <div
                      style={{
                        fontSize: 11,
                        color: "#8a9ba8",
                      }}
                    >
                      Suggested source repository: {repoHint}
                    </div>
                  </div>

                  {isBusy && prog && (
                    <div style={{ fontSize: 11.5, color: "var(--ove-accent)" }}>
                      {prog.message}
                      {typeof prog.percent === "number" ? ` (${prog.percent}%)` : ""}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div
          className="converter-footer"
          style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 8 }}
        >
          {onContinueFallback && fallbackLabel && (
            <button
              type="button"
              className="converter-btn-secondary"
              disabled={Boolean(busyId)}
              onClick={onContinueFallback}
              style={{ marginRight: "auto" }}
            >
              {fallbackLabel}
            </button>
          )}
          <button
            type="button"
            className="converter-btn-secondary"
            onClick={refreshStatus}
            disabled={loading || Boolean(busyId)}
          >
            ↻ Refresh Status
          </button>
          <button
            type="button"
            className="converter-btn-secondary"
            onClick={() => {
              cancelledRef.current = true;
              setBusyId(null);
              onClose?.();
            }}
          >
            {busyId ? "Cancel & Close" : "Close"}
          </button>
        </div>
      </div>
    </div>
  );
}
