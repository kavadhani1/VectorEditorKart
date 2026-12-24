/**
 * fileHandlers.js
 * Utilities for reading/writing biological sequence files
 * using @teselagen/bio-parsers and @teselagen/sequence-utils.
 */
import { anyToJson, jsonToFasta } from "@teselagen/bio-parsers";
import { tidyUpSequenceData } from "@teselagen/sequence-utils";
import { invoke } from "@tauri-apps/api/core";
import { convertBioData, parseExtendedBioFile, serializeGenbankSafe, sniffFileName, isExtendedFormat } from "./bioConverters.js";
import { parseAb1Buffer } from "./sangerUtils.js";

export function isFastqGzFile(fileName) {
  return /\.(fastq|fq)\.gz$/i.test(String(fileName || "").trim());
}

export const READONLY_IMPORT_EXTENSIONS = new Set([
  "ab1",
  "abi",
  "dna",
  "prot",
  "gff",
  "gff3",
  "gtf",
  "bed",
  "aln",
  "clustal",
  "phy",
  "sto",
]);

export const WRITABLE_EXTENSIONS = new Set(["gb", "gbk", "gbff", "genbank", "fasta", "fa", "fna", "faa", "embl", "json", "fastq", "fq"]);

export function normalizeSequenceText(rawText) {
  if (typeof rawText !== "string") return "";
  const noBom = rawText.replace(/^\uFEFF+/, "");
  return noBom.includes("\r") ? noBom.replace(/\r\n|\r/g, "\n") : noBom;
}

export function analyzeFastaComposition(text) {
  const normalized = normalizeSequenceText(text || "").trimStart();
  if (!normalized.startsWith(">")) {
    return { isFasta: false, totalRecords: 0, dnaCount: 0, proteinCount: 0, isMixed: false, records: [] };
  }
  const lines = normalized.split("\n");
  const records = [];
  let curName = "";
  let curSeq = "";

  const flush = () => {
    if (!curName && !curSeq) return;
    const clean = curSeq.replace(/[\s\-*]/g, "").toUpperCase();
    if (!clean.length) {
      records.push({ name: curName || "Unnamed", kind: "empty", length: 0 });
    } else {
      // Amino-acid exclusive residues (never DNA IUPAC or rare RNA): E, F, I, L, P, Q, X, Z
      const protSpecific = (clean.match(/[EFILPQXZ]/g) || []).length;
      const acgtun = (clean.match(/[ACGTUN]/g) || []).length;
      const kind = protSpecific > 0 || acgtun / clean.length < 0.75 ? "protein" : "dna";
      records.push({ name: curName || "Unnamed", kind, length: clean.length });
    }
    curName = "";
    curSeq = "";
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (line.startsWith(">")) {
      flush();
      curName = line.slice(1).trim().split(/\s+/)[0] || `Record_${records.length + 1}`;
    } else {
      curSeq += line;
    }
  }
  flush();

  const dnaCount = records.filter((r) => r.kind === "dna").length;
  const proteinCount = records.filter((r) => r.kind === "protein").length;
  return {
    isFasta: true,
    totalRecords: records.length,
    dnaCount,
    proteinCount,
    isMixed: dnaCount > 0 && proteinCount > 0,
    records,
  };
}

export function getSourceFileInfo({ fileName = "", sourceFileName = "", filePath = null, isSample = false } = {}) {
  const pathName = filePath ? String(filePath).split(/[/\\]/).pop() : "";
  // Prefer actual disk/uploaded filename before parsed locus title so extensions (.ab1, .fasta, .dna) aren't lost
  const preferredExtSource = sourceFileName || pathName || fileName || "sequence";
  const extMatch = String(preferredExtSource).toLowerCase().match(/\.([a-z0-9]+)$/);
  const ext = extMatch ? extMatch[1] : "";
  const isReadOnlyImport = READONLY_IMPORT_EXTENSIONS.has(ext);
  const canSaveInPlace = Boolean(filePath) && !isSample && !isReadOnlyImport && WRITABLE_EXTENSIONS.has(ext);
  const baseStem = String(fileName || preferredExtSource).replace(/\.[^/.]+$/, "") || "sequence";
  return {
    ext,
    sourceFormat: ext || "unknown",
    isSample: Boolean(isSample),
    isReadOnlyImport,
    canSaveInPlace,
    requiresSaveAs: !canSaveInPlace,
    isFasta: ext === "fasta" || ext === "fa" || ext === "fna" || ext === "faa",
    suggestedSaveName: `${baseStem}.gb`,
  };
}

export function wouldLoseAnnotationsInFormat(sequenceData, formatOrExt = "") {
  const fmt = String(formatOrExt || "").toLowerCase().replace(/^\./, "");
  const isLossy = ["fasta", "fa", "fna", "faa", "txt", "seq"].includes(fmt);
  if (!isLossy || !sequenceData) {
    return { losesAnnotations: false, totalAnnotations: 0, counts: { features: 0, primers: 0, parts: 0, translations: 0 } };
  }
  const countColl = (c) => (Array.isArray(c) ? c.length : c && typeof c === "object" ? Object.keys(c).length : 0);
  const features = countColl(sequenceData.features);
  const primers = countColl(sequenceData.primers);
  const parts = countColl(sequenceData.parts);
  const translations = countColl(sequenceData.translations);
  const totalAnnotations = features + primers + parts + translations;
  return {
    losesAnnotations: totalAnnotations > 0,
    totalAnnotations,
    counts: { features, primers, parts, translations },
  };
}

function attachSourceMeta(seq, meta) {
  if (seq && typeof seq === "object") {
    try {
      Object.defineProperty(seq, "__vekMeta", {
        value: meta,
        enumerable: false,
        configurable: true,
        writable: true,
      });
    } catch {
      // Ignore non-extensible object
    }
  }
  return seq;
}

export function getAttachedSourceMeta(seq) {
  return seq?.__vekMeta || null;
}

export async function analyzeLargeSequenceInWorker(sequence, circular = true, opts = {}) {
  return runSequenceWorker(
    {
      mode: "analyze_large",
      sequence: String(sequence || ""),
      circular: Boolean(circular),
      minOrfBp: opts.minOrfBp || 300,
    },
    opts
  );
}

export function isFastqTextFile(fileName) {
  return /\.(fastq|fq)$/i.test(String(fileName || "").trim());
}

export function hasMultipleFastqRecordsText(text) {
  if (!text || typeof text !== "string") return false;
  const lines = text.split(/\r?\n/);
  let records = 0;
  let state = 0; // 0: seek @, 1: seq, 2: qual
  let seqLen = 0;
  let qualLen = 0;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) continue;
    if (state === 0) {
      if (t.startsWith("@")) {
        records++;
        if (records >= 2) return true;
        seqLen = 0;
        qualLen = 0;
        state = 1;
      }
    } else if (state === 1) {
      if (t.startsWith("+")) {
        state = 2;
      } else {
        seqLen += t.length;
      }
    } else {
      qualLen += t.length;
      if (qualLen >= seqLen) {
        state = 0;
      }
    }
  }
  return records >= 2;
}

export async function shouldOpenInFastqInspector(file) {
  if (!file || !file.name) return false;
  if (isFastqGzFile(file.name)) return true;
  if (!isFastqTextFile(file.name)) return false;
  if (typeof file.size === "number" && file.size > 512 * 1024) return true;
  try {
    const headBlob = typeof file.slice === "function" ? file.slice(0, 131072) : file;
    const headText = await headBlob.text();
    return hasMultipleFastqRecordsText(headText);
  } catch {
    return false;
  }
}

const TIDIED_SEQ_CACHE = new WeakSet();

export function markSequenceTidied(seq) {
  if (seq && typeof seq === "object") {
    TIDIED_SEQ_CACHE.add(seq);
  }
  return seq;
}

export function isSequenceTidied(seq) {
  return Boolean(seq && typeof seq === "object" && TIDIED_SEQ_CACHE.has(seq));
}

export function nextAnimationPaint() {
  if (typeof requestAnimationFrame === "function") {
    return new Promise((resolve) => {
      requestAnimationFrame(() => setTimeout(resolve, 0));
    });
  }
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function hasTauriIpc() {
  return (
    typeof window !== "undefined" &&
    typeof window.__TAURI_INTERNALS__?.invoke === "function"
  );
}

let _workerMsgCounter = 1;
let _sharedWorker = null;
let _workerIdleTimer = null;
const _pendingWorkerJobs = new Map();
const WORKER_IDLE_TIMEOUT_MS = 30_000;

function terminateSharedWorker(rejectError = null) {
  if (_workerIdleTimer) {
    clearTimeout(_workerIdleTimer);
    _workerIdleTimer = null;
  }
  if (_sharedWorker) {
    try {
      _sharedWorker.terminate();
    } catch {
      // Ignore terminate cleanup error
    }
    _sharedWorker = null;
  }
  if (_pendingWorkerJobs.size > 0) {
    const err = rejectError || new DOMException("Worker terminated", "AbortError");
    const jobs = Array.from(_pendingWorkerJobs.values());
    _pendingWorkerJobs.clear();
    for (const job of jobs) {
      try {
        job.cleanup?.();
      } catch {
        // Ignore cleanup errors
      }
      job.reject(err);
    }
  }
}

function scheduleWorkerIdleTerminate() {
  if (_workerIdleTimer) clearTimeout(_workerIdleTimer);
  if (_pendingWorkerJobs.size > 0) return;
  _workerIdleTimer = setTimeout(() => {
    if (_pendingWorkerJobs.size === 0) {
      terminateSharedWorker(null);
    }
  }, WORKER_IDLE_TIMEOUT_MS);
}

function getSharedSequenceWorker() {
  if (_workerIdleTimer) {
    clearTimeout(_workerIdleTimer);
    _workerIdleTimer = null;
  }
  if (_sharedWorker) return _sharedWorker;
  const worker = new Worker(
    new URL("../workers/sequenceParser.worker.js", import.meta.url),
    { type: "module" }
  );
  worker.onmessage = (event) => {
    const msg = event.data;
    if (!msg || typeof msg.id !== "number") return;
    const job = _pendingWorkerJobs.get(msg.id);
    if (!job) return;
    if (msg.type === "progress") {
      job.onProgress?.({
        stageIndex: 1,
        percent: msg.percent ?? 45,
        detail: msg.detail || "Parsing sequence...",
      });
    } else if (msg.type === "done") {
      _pendingWorkerJobs.delete(msg.id);
      job.cleanup();
      scheduleWorkerIdleTerminate();
      job.resolve(msg.sequenceData || null);
    } else if (msg.type === "error") {
      _pendingWorkerJobs.delete(msg.id);
      job.cleanup();
      scheduleWorkerIdleTerminate();
      job.reject(new Error(msg.error || "Worker parse error"));
    }
  };
  worker.onerror = (err) => {
    terminateSharedWorker(new Error(err?.message || "Worker execution error"));
  };
  _sharedWorker = worker;
  return worker;
}

function runSequenceWorker(payload, { onProgress, signal, transfer = [] } = {}) {
  if (typeof Worker === "undefined") {
    return Promise.reject(new Error("Web Worker unavailable"));
  }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }

    let worker;
    try {
      worker = getSharedSequenceWorker();
    } catch (err) {
      reject(err);
      return;
    }

    const msgId = _workerMsgCounter++;
    let settled = false;

    const cleanup = () => {
      settled = true;
      if (signal && onAbort) {
        signal.removeEventListener("abort", onAbort);
      }
    };

    const onAbort = () => {
      if (settled) return;
      _pendingWorkerJobs.delete(msgId);
      cleanup();
      // Terminate shared worker on active cancel so heavy parsing halts immediately
      terminateSharedWorker(new DOMException("Worker terminated", "AbortError"));
      reject(new DOMException("Aborted", "AbortError"));
    };

    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }

    _pendingWorkerJobs.set(msgId, { onProgress, resolve, reject, cleanup });
    try {
      worker.postMessage({ id: msgId, ...payload }, transfer);
    } catch (err) {
      _pendingWorkerJobs.delete(msgId);
      cleanup();
      scheduleWorkerIdleTerminate();
      reject(err);
    }
  });
}

/**
 * Parse a File object (from drag-drop or <input type="file">) into
 * an OVE-compatible sequenceData object, offloading parsing to a Web Worker
 * when available so UI loading animations remain smooth.
 * Returns null if parsing fails; rethrows AbortError if cancelled.
 */
export async function parseFile(file, opts = {}) {
  const { onProgress, signal } = opts || {};
  try {
    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    const lower = (file.name || "").toLowerCase();
    const isAb1 = lower.endsWith(".ab1") || lower.endsWith(".abi");
    const isBinary =
      lower.endsWith(".dna") ||
      isAb1 ||
      lower.endsWith(".prot");

    onProgress?.({
      stageIndex: 0,
      percent: 15,
      detail: `Reading ${file.name || "file"}...`,
    });
    await nextAnimationPaint();
    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    if (isBinary) {
      const buffer = await file.arrayBuffer();
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const binMeta = {
        sourceFileName: file.name,
        sourceInfo: getSourceFileInfo({ sourceFileName: file.name, fileName: file.name }),
      };
      onProgress?.({
        stageIndex: 1,
        percent: 35,
        detail: `Parsing binary file ${file.name}...`,
      });
      await nextAnimationPaint();

      try {
        // Slice buffer before transfer so fallback still has original File bytes if needed
        const transferable = buffer.slice(0);
        const workerSeq = await runSequenceWorker(
          { mode: "parse", fileName: file.name, isBinary: true, buffer: transferable },
          { onProgress, signal, transfer: [transferable] }
        );
        if (workerSeq) return attachSourceMeta(markSequenceTidied(workerSeq), binMeta);
      } catch (wErr) {
        if (wErr?.name === "AbortError") throw wErr;
        console.warn("Binary worker parse fallback to main thread:", wErr);
      }

      if (isAb1) {
        try {
          const abSeq = parseAb1Buffer(buffer, file.name);
          if (abSeq) return attachSourceMeta(markSequenceTidied(tidyUpSequenceData(abSeq)), binMeta);
        } catch (abErr) {
          console.warn("Main-thread AB1 parser fallback:", abErr);
        }
      }

      const parsedResult = await anyToJson(file, { fileName: file.name });
      if (parsedResult && parsedResult.length > 0 && parsedResult[0].parsedSequence) {
        const seq = parsedResult[0].parsedSequence;
        if (!seq.name) seq.name = file.name.replace(/\.[^/.]+$/, "");
        return attachSourceMeta(markSequenceTidied(tidyUpSequenceData(seq)), binMeta);
      }
      return null;
    }

    const rawText = await file.text();
    const text = normalizeSequenceText(rawText);
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const fastaComposition = analyzeFastaComposition(text);
    const sourceMeta = {
      sourceFileName: file.name,
      sourceInfo: getSourceFileInfo({ sourceFileName: file.name, fileName: file.name }),
      fastaComposition,
      hadBomOrCr: rawText !== text,
    };

    onProgress?.({
      stageIndex: 1,
      percent: 30,
      detail: `Parsing ${file.name}...`,
    });
    await nextAnimationPaint();

    // In Tauri desktop runtime, prefer Rust native parser for extended formats
    if (hasTauriIpc() && isExtendedFormat(file.name, text)) {
      onProgress?.({
        stageIndex: 1,
        percent: 50,
        detail: `Parsing ${file.name} in native backend...`,
      });
      const extParsed = await parseExtendedBioFile(file.name, text);
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      if (extParsed) return attachSourceMeta(markSequenceTidied(extParsed), sourceMeta);
    }

    try {
      const workerSeq = await runSequenceWorker(
        { mode: "parse", fileName: file.name, isBinary: false, text },
        { onProgress, signal }
      );
      if (workerSeq) return attachSourceMeta(markSequenceTidied(workerSeq), sourceMeta);
    } catch (wErr) {
      if (wErr?.name === "AbortError") throw wErr;
      console.warn("Worker sequence parse fallback to main thread:", wErr);
    }

    if (isExtendedFormat(file.name, text)) {
      const extParsed = await parseExtendedBioFile(file.name, text);
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      if (extParsed) return attachSourceMeta(markSequenceTidied(extParsed), sourceMeta);
    }
    const effectiveFileName = sniffFileName(file.name, text);
    const parsedResult = await anyToJson(text, { fileName: effectiveFileName });
    if (parsedResult && parsedResult.length > 0 && parsedResult[0].parsedSequence) {
      const seq = parsedResult[0].parsedSequence;
      if (!seq.name) {
        seq.name = file.name.replace(/\.[^/.]+$/, "");
      }
      return attachSourceMeta(markSequenceTidied(tidyUpSequenceData(seq)), sourceMeta);
    }
  } catch (e) {
    if (e?.name === "AbortError") throw e;
    console.error("Failed to parse file:", file?.name, e);
  }
  return null;
}

/**
 * Parse a file from its local filesystem path (e.g. from Tauri OS Drag & Drop).
 * Reads the file content using native Rust commands (supporting both text and binary).
 */
export async function parseFilePath(filePath, opts = {}) {
  const { onProgress, signal } = opts || {};
  if (!filePath) return null;
  const fileName = filePath.split(/[/\\]/).pop() || "sequence";
  const lower = fileName.toLowerCase();
  const isBinary =
    lower.endsWith(".dna") ||
    lower.endsWith(".ab1") ||
    lower.endsWith(".abi") ||
    lower.endsWith(".prot");

  try {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    onProgress?.({
      stageIndex: 0,
      percent: 12,
      detail: `Reading ${fileName} from disk...`,
    });

    let fileObj;
    if (isBinary) {
      const bytes = await invoke("read_file_binary", { path: filePath });
      fileObj = new File([new Uint8Array(bytes)], fileName);
    } else {
      let text = "";
      try {
        text = await invoke("read_file_direct", { path: filePath });
      } catch (err) {
        const bytes = await invoke("read_file_binary", { path: filePath });
        text = new TextDecoder("utf-8", { fatal: false }).decode(new Uint8Array(bytes));
      }
      fileObj = new File([text], fileName, { type: "text/plain" });
    }
    return await parseFile(fileObj, { onProgress, signal });
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    console.error("Failed to parse file at path:", filePath, err);
    return null;
  }
}

/**
 * Prompt user directly with native Windows Save File Dialog.
 * The dialog provides filters for GenBank (*.gb, *.genbank), FASTA (*.fasta, *.fa),
 * and JSON (*.json). The user selects folder, filename, and type in the dialog.
 * Saves formatted content to the chosen path.
 */
const _activeSaveLocks = new Set();

async function serializeForPath(chosenPath, seqToSave, options = {}) {
  const isAlignment = !!seqToSave?.isAlignment;
  const lowerPath = String(chosenPath || "").toLowerCase();
  const ext = lowerPath.includes(".") ? lowerPath.split(".").pop() : "";

  if (ext === "gb" || ext === "gbk" || ext === "gbff" || ext === "genbank") {
    return isAlignment
      ? (await convertBioData(seqToSave, "fasta", options)).content
      : serializeGenbankSafe(seqToSave);
  }
  if (ext === "fasta" || ext === "fa" || ext === "fna" || ext === "faa") {
    return isAlignment
      ? (await convertBioData(seqToSave, "fasta", options)).content
      : jsonToFasta(seqToSave);
  }
  if (["gff3", "gff", "gtf", "bed", "embl", "fastq", "fq", "tsv", "csv", "json", "aln", "phy", "sto"].includes(ext)) {
    const fmtMap = { aln: "clustal", phy: "phylip", sto: "stockholm", fq: "fastq" };
    const res = await convertBioData(seqToSave, fmtMap[ext] || ext, options);
    return res.content;
  }
  return isAlignment
    ? (await convertBioData(seqToSave, "clustal", options)).content
    : serializeGenbankSafe(seqToSave);
}

function ensureWritableExtension(pathStr, fallbackExt = "gb") {
  const raw = String(pathStr || "").trim();
  if (!raw) return raw;
  const lastSlash = Math.max(raw.lastIndexOf("/"), raw.lastIndexOf("\\"));
  const dot = raw.lastIndexOf(".");
  if (dot <= lastSlash) {
    return `${raw}.${fallbackExt}`;
  }
  const ext = raw.slice(dot + 1).toLowerCase();
  if (READONLY_IMPORT_EXTENSIONS.has(ext) && !["gff3", "gff", "gtf", "bed", "aln", "phy", "sto"].includes(ext)) {
    return `${raw.slice(0, dot)}.${fallbackExt}`;
  }
  return raw;
}

/**
 * In-place overwrite save for verified writable paths (GenBank/FASTA/EMBL/JSON).
 * Rejects read-only import formats (.ab1, .dna, .gff, .bed, etc.) so callers route to Save As.
 */
export async function saveSequenceToExistingPath(filePath, sequenceData, options = {}) {
  if (!filePath || !sequenceData) return null;
  const info = getSourceFileInfo({ filePath, isSample: Boolean(options.isSample) });
  if (!info.canSaveInPlace) {
    return await promptAndSaveSequence(sequenceData, "gb", options);
  }
  const lockKey = String(options.lockKey || filePath);
  if (_activeSaveLocks.has(lockKey)) {
    return null;
  }
  _activeSaveLocks.add(lockKey);
  try {
    const isAlignment = !!sequenceData.isAlignment;
    const seqToSave = isAlignment ? sequenceData : tidyUpSequenceData({ ...sequenceData });
    const content = await serializeForPath(filePath, seqToSave, options);
    await invoke("save_file_direct", { path: filePath, content });
    return filePath;
  } finally {
    _activeSaveLocks.delete(lockKey);
  }
}

/**
 * Prompt user directly with native Windows Save File Dialog.
 * Enforces safe writable file extensions and coordinates per-tab save locks.
 */
export async function promptAndSaveSequence(sequenceData, preferredFormat = null, options = {}) {
  if (!sequenceData) return null;
  const lockKey = String(options.lockKey || sequenceData.name || "save-as");
  if (_activeSaveLocks.has(lockKey)) {
    return null;
  }
  _activeSaveLocks.add(lockKey);

  const convOpts = options.conversionOptions || options;
  const isAlignment = !!sequenceData.isAlignment;
  const seqToSave = isAlignment ? sequenceData : tidyUpSequenceData({ ...sequenceData });
  const defaultExt = preferredFormat || (isAlignment ? "aln" : "gb");
  const baseName = (seqToSave.name || "sequence").replace(/\.[^/.]+$/, "");
  const defaultName = `${baseName}.${defaultExt}`;

  try {
    if (!hasTauriIpc()) {
      const res = await convertBioData(seqToSave, defaultExt, convOpts);
      const blob = new Blob([res.content], { type: "text/plain" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = defaultName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      return null;
    }

    const pickedPath = await invoke("prompt_save_path", { defaultName });
    if (!pickedPath) {
      return null;
    }
    let chosenPath = ensureWritableExtension(pickedPath, defaultExt);
    if (options.confirmAnnotationLoss) {
      const extMatch = chosenPath.toLowerCase().match(/\.([a-z0-9]+)$/);
      const loss = wouldLoseAnnotationsInFormat(seqToSave, extMatch ? extMatch[1] : "");
      if (loss.losesAnnotations) {
        const decision = await options.confirmAnnotationLoss({ chosenPath, ...loss });
        if (decision === "genbank") {
          const pickedGb = await invoke("prompt_save_path", { defaultName: `${baseName}.gb` });
          if (!pickedGb) return null;
          chosenPath = ensureWritableExtension(pickedGb, "gb");
        } else if (!decision || decision === "cancel") {
          return null;
        }
      }
    }

    const content = await serializeForPath(chosenPath, seqToSave, convOpts);
    await invoke("save_file_direct", { path: chosenPath, content });
    console.log("Successfully saved sequence to:", chosenPath);
    return chosenPath;
  } catch (err) {
    console.error("Failed to save sequence file:", err);
    if (typeof window !== "undefined" && window.toastr) {
      window.toastr.error(`Save failed: ${err?.message || err}`);
    }
    return null;
  } finally {
    _activeSaveLocks.delete(lockKey);
  }
}

/**
 * Legacy/fallback saveSequence by format name.
 */
export async function saveSequence(sequenceData, format = "genbank") {
  return promptAndSaveSequence(sequenceData);
}

/**
 * Trigger an <input type="file"> click to open the system file picker.
 * Returns a parsed sequenceData object, or null on cancel/error.
 */
export function openFilePicker(opts = {}) {
  const { onFileSelected, onProgress, signal } = opts || {};
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept =
      ".gb,.genbank,.gbk,.gbff,.gp,.fasta,.fa,.fna,.faa,.fastq,.fq,.fastq.gz,.fq.gz,.dna,.json,.sbol,.xml,.ab1,.abi,.seq,.ape,.vbee,.gff,.gff3,.gtf,.bed,.embl,.emb,.aln,.clustal,.phy,.sto";
    input.style.display = "none";
    document.body.appendChild(input);

    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      if (document.body.contains(input)) {
        document.body.removeChild(input);
      }
      resolve(val);
    };

    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return finish(null);
      try {
        if (await shouldOpenInFastqInspector(file)) {
          finish({ __openFastqInspector: true, file });
          return;
        }
        onFileSelected?.(file);
        const parsed = await parseFile(file, { onProgress, signal });
        if (!parsed && typeof window !== "undefined" && window.toastr) {
          window.toastr.error(`Could not parse "${file.name}". Unsupported or malformed sequence file.`);
        }
        finish(parsed);
      } catch (err) {
        if (err?.name === "AbortError") {
          finish({ __aborted: true });
          return;
        }
        if (typeof window !== "undefined" && window.toastr) {
          window.toastr.error(`Could not parse "${file.name}". Unsupported or malformed sequence file.`);
        }
        finish(null);
      }
    };

    // Clean up and resolve null if user cancels without selecting
    window.addEventListener(
      "focus",
      () => {
        setTimeout(() => {
          if (!settled) {
            finish(null);
          }
        }, 1000);
      },
      { once: true }
    );

    input.click();
  });
}
