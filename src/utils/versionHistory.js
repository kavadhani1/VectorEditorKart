/**
 * versionHistory.js
 * Per-file SQLite checkpoint persistence with browser localStorage fallback.
 * Enforces max 50 revisions per document and prunes oldest entries when
 * cumulative payload exceeds 256 MB (or ~6 MB in browser localStorage).
 */
import { invoke } from "@tauri-apps/api/core";

const LS_PREFIX = "vek_checkpoints_v1:";
const MAX_CHECKPOINTS = 50;
const MAX_BROWSER_BYTES = 6 * 1024 * 1024;
const _lastRecordedSigByDoc = new Map();

function hasTauriIpc() {
  return (
    typeof window !== "undefined" &&
    typeof window.__TAURI_INTERNALS__?.invoke === "function"
  );
}

export function getDocumentHistoryKey(tab) {
  if (!tab) return "tab:default";
  if (tab.filePath && typeof tab.filePath === "string" && tab.filePath.trim()) {
    const clean = tab.filePath.trim().replace(/\\/g, "/");
    const normalized = /^[a-z]:\//i.test(clean) ? clean.toLowerCase() : clean;
    return `path:${normalized}`;
  }
  return `tab:${tab.id || tab.title || "default"}`;
}

function normalizeAnnCollection(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "object") return Object.values(raw);
  return [];
}

export function serializeSequenceSnapshot(sequenceData) {
  if (!sequenceData || typeof sequenceData !== "object") return null;
  const seq = String(sequenceData.sequence || "");
  const features = normalizeAnnCollection(sequenceData.features);
  const primers = normalizeAnnCollection(sequenceData.primers);
  const parts = normalizeAnnCollection(sequenceData.parts);
  const translations = normalizeAnnCollection(sequenceData.translations);
  const orfs = normalizeAnnCollection(sequenceData.orfs);

  const snapshot = {
    name: String(sequenceData.name || "Untitled"),
    sequence: seq,
    circular: sequenceData.circular !== false,
    description: sequenceData.description || "",
    isProtein: Boolean(sequenceData.isProtein),
    isRna: Boolean(sequenceData.isRna),
    isOligo: Boolean(sequenceData.isOligo),
    sequenceTypeFromLocus: sequenceData.sequenceTypeFromLocus || undefined,
    features,
    primers,
    parts,
    translations,
    orfs,
    qualities: Array.isArray(sequenceData.qualities) ? sequenceData.qualities : undefined,
    chromatogramData: sequenceData.chromatogramData || undefined,
    abifMetadata: sequenceData.abifMetadata || undefined,
  };

  const payloadJson = JSON.stringify(snapshot);
  return {
    payloadJson,
    sequenceLength: seq.length,
    featureCount: features.length + primers.length + parts.length,
  };
}

function computeFastSignature(str) {
  let hash = 2166136261;
  const step = str.length > 8192 ? Math.floor(str.length / 2048) : 1;
  for (let i = 0; i < str.length; i += step) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${str.length}:${hash >>> 0}`;
}

function readBrowserStore(docKey) {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(`${LS_PREFIX}${docKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeBrowserStore(docKey, items) {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(`${LS_PREFIX}${docKey}`, JSON.stringify(items));
  } catch {
    // If localStorage hits quota, retain only the newest item cleanly
    try {
      if (items.length > 0) {
        localStorage.setItem(`${LS_PREFIX}${docKey}`, JSON.stringify([items[0]]));
      }
    } catch {
      // Ignore storage failure
    }
  }
}

export async function recordCheckpoint({
  docKey,
  fileName = "Untitled",
  label = "Checkpoint",
  reason = "manual",
  sequenceData,
  force = false,
}) {
  if (!docKey || !sequenceData) return null;
  const serialized = serializeSequenceSnapshot(sequenceData);
  if (!serialized) return null;

  const sig = computeFastSignature(serialized.payloadJson);
  if (!force && reason !== "manual" && reason !== "pre-restore") {
    if (_lastRecordedSigByDoc.get(docKey) === sig) {
      return null;
    }
  }
  _lastRecordedSigByDoc.set(docKey, sig);

  if (hasTauriIpc()) {
    return await invoke("history_record_checkpoint", {
      docKey,
      fileName: String(fileName || "Untitled"),
      label: String(label || "Checkpoint"),
      reason: String(reason || "manual"),
      sequenceLength: serialized.sequenceLength,
      featureCount: serialized.featureCount,
      payloadJson: serialized.payloadJson,
    });
  }

  const now = Date.now();
  const prev = readBrowserStore(docKey);
  const id = (prev.reduce((mx, x) => Math.max(mx, Number(x.id) || 0), 0) || now) + 1;
  const entry = {
    id,
    docKey,
    fileName: String(fileName || "Untitled"),
    label: String(label || "Checkpoint"),
    reason: String(reason || "manual"),
    createdAtMs: now,
    byteSize: serialized.payloadJson.length,
    sequenceLength: serialized.sequenceLength,
    featureCount: serialized.featureCount,
    payloadJson: serialized.payloadJson,
  };

  const combined = [entry, ...prev];
  const kept = [];
  let runningBytes = 0;
  for (let i = 0; i < combined.length; i++) {
    const item = combined[i];
    if (i === 0) {
      kept.push(item);
      runningBytes += item.byteSize || 0;
      continue;
    }
    const nextBytes = runningBytes + (item.byteSize || 0);
    if (kept.length < MAX_CHECKPOINTS && nextBytes <= MAX_BROWSER_BYTES) {
      kept.push(item);
      runningBytes = nextBytes;
    } else {
      break;
    }
  }

  writeBrowserStore(docKey, kept);
  const { payloadJson: _drop, ...summary } = entry;
  return summary;
}

export async function migrateDocumentCheckpoints(oldDocKey, newDocKey) {
  if (!oldDocKey || !newDocKey || oldDocKey === newDocKey) return 0;
  if (hasTauriIpc()) {
    try {
      return await invoke("history_migrate_doc_key", { oldDocKey, newDocKey });
    } catch {
      return 0;
    }
  }
  const prevOld = readBrowserStore(oldDocKey);
  if (!prevOld.length) return 0;
  const prevNew = readBrowserStore(newDocKey);
  const merged = [...prevNew, ...prevOld]
    .map((x) => ({ ...x, docKey: newDocKey }))
    .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0) || (b.id || 0) - (a.id || 0))
    .slice(0, MAX_CHECKPOINTS);
  writeBrowserStore(newDocKey, merged);
  try {
    localStorage.removeItem(`${LS_PREFIX}${oldDocKey}`);
  } catch {
    // ignore cleanup error
  }
  return prevOld.length;
}

export async function listCheckpoints(docKey, limit = MAX_CHECKPOINTS) {
  if (!docKey) return [];
  if (hasTauriIpc()) {
    const res = await invoke("history_list_checkpoints", { docKey, limit });
    return Array.isArray(res) ? res : [];
  }
  return readBrowserStore(docKey)
    .slice(0, limit)
    .map(({ payloadJson: _drop, ...summary }) => summary);
}

export async function getCheckpoint(docKey, checkpointId) {
  if (!checkpointId && checkpointId !== 0) {
    throw new Error("Invalid checkpoint ID");
  }
  let record = null;
  if (hasTauriIpc()) {
    record = await invoke("history_get_checkpoint", { checkpointId: Number(checkpointId) });
  } else {
    const items = readBrowserStore(docKey);
    record = items.find((item) => Number(item.id) === Number(checkpointId)) || null;
  }
  if (!record || !record.payloadJson) {
    throw new Error("Checkpoint payload was not found");
  }
  const parsed = JSON.parse(record.payloadJson);
  return { summary: record, sequenceData: parsed };
}

export function formatByteSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}
