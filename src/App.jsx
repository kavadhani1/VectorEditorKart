/**
 * App.jsx
 * Main application shell:
 *  - Multi-tab sequence workspace with Chrome-style tabs
 *  - 100% Process & State isolation per tab
 *  - Keyboard shortcuts (Ctrl+T, Ctrl+W, Ctrl+Tab, Ctrl+O)
 *  - Drag-and-drop file parsing
 *  - Session auto-save
 *  - Welcome screen with sample plasmid library
 */
import {
  readStoredThemeMode,
  saveThemeMode,
  applyThemeToDom,
  subscribeSystemThemeChange,
} from "./utils/theme.js";
import React, { useState, useEffect, useCallback, useRef } from "react";
import { updateEditor } from "@teselagen/ove";
import { closeTabEditorSlice, resetSharedForms, getEditorNameForTab } from "./state/appStore.js";
import appIconUrl from "./assets/app-icon.png";
import { invoke } from "@tauri-apps/api/core";
import TabBar from "./components/TabBar.jsx";
import Toolbar, { getLiveSequenceData } from "./components/Toolbar.jsx";
import VectorEditorWrapper from "./components/VectorEditorWrapper.jsx";
import WelcomeScreen from "./components/WelcomeScreen.jsx";
import AppModals from "./components/AppModals.jsx";
import { ErrorBoundary } from "./components/ErrorBoundary.jsx";
import {
  openFilePicker,
  parseFile,
  parseFilePath,
  promptAndSaveSequence,
  saveSequenceToExistingPath,
  getSourceFileInfo,
  wouldLoseAnnotationsInFormat,
  getAttachedSourceMeta,
  nextAnimationPaint,
  isFastqGzFile,
  isFastqTextFile,
  shouldOpenInFastqInspector,
} from "./utils/fileHandlers.js";
import { normalizeSequenceForBackend } from "./utils/bioConverters.js";
import {
  getDocumentHistoryKey,
  recordCheckpoint,
  migrateDocumentCheckpoints,
} from "./utils/versionHistory.js";
import { clearSession } from "./utils/storage.js";
import { SAMPLE_PLASMIDS, sampleToSequenceData } from "./utils/samplePlasmids.js";
import {
  reverseComplement,
  shouldReverseComplement,
  deduplicateAutoAnnotations,
} from "./utils/dnaUtils.js";

// OVE & App stylesheets
import "@teselagen/ove/ove.css";
import "./App.css";

let _tabCounter = 1;
function nextId() {
  return `tab-${_tabCounter++}`;
}

function hashStr32(str, seed = 2166136261) {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  }
  return h >>> 0;
}

function hashAnnotationList(list) {
  let sum = 0;
  let xor = 0;
  let count = 0;
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!item) continue;
    count++;
    const strand = item.strand ?? (item.forward === false ? -1 : 1);
    const fwdBit = typeof item.forward === "boolean" ? (item.forward ? 1 : 0) : (strand === -1 ? 0 : 1);
    const sig = `${item.name || ""}:${item.start}:${item.end}:${strand}:${fwdBit}:${item.sequence || ""}`;
    const h = hashStr32(sig);
    sum = (sum + h) >>> 0;
    xor = (xor ^ h) >>> 0;
  }
  return `${count}:${sum.toString(36)}:${xor.toString(36)}`;
}

const FINGERPRINT_CACHE = new WeakMap();

export function getSequenceFingerprint(seq) {
  if (!seq) return "";
  const s = seq.sequence || "";
  const c = seq.circular !== false ? "1" : "0";
  const name = seq.name || "";
  const rawFeats = seq.features || [];
  const rawPrimers = seq.primers || [];
  const featLenHint = Array.isArray(rawFeats) ? rawFeats.length : -1;
  const primerLenHint = Array.isArray(rawPrimers) ? rawPrimers.length : -1;

  const cached = FINGERPRINT_CACHE.get(seq);
  if (
    cached &&
    cached.seqStr === s &&
    cached.name === name &&
    cached.c === c &&
    cached.featsRef === rawFeats &&
    cached.primersRef === rawPrimers &&
    (featLenHint === -1 || cached.featLenHint === featLenHint) &&
    (primerLenHint === -1 || cached.primerLenHint === primerLenHint)
  ) {
    return cached.fp;
  }

  const feats = Object.values(rawFeats).filter(Boolean);
  const primers = Object.values(rawPrimers).filter(Boolean);
  const seqHash = hashStr32(s).toString(36);
  const featHash = hashAnnotationList(feats);
  const primerHash = hashAnnotationList(primers);
  const fp = `${name}|${s.length}|${c}|${seqHash}|${featHash}|${primerHash}`;

  if (typeof seq === "object") {
    FINGERPRINT_CACHE.set(seq, {
      seqStr: s,
      name,
      c,
      featsRef: rawFeats,
      primersRef: rawPrimers,
      featLenHint: featLenHint === -1 ? feats.length : featLenHint,
      primerLenHint: primerLenHint === -1 ? primers.length : primerLenHint,
      fp,
    });
  }
  return fp;
}

function formatByteSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

export function isTabDirty(tab) {
  if (!tab || tab.sequenceData?.isAlignment) return false;
  const liveSeq = getLiveSequenceData(tab);
  if (!liveSeq) return false;

  if (tab.isNewBlank) {
    const hasContent =
      (liveSeq.sequence && liveSeq.sequence.trim().length > 0) ||
      Object.values(liveSeq.features || {}).filter(Boolean).length > 0 ||
      Object.values(liveSeq.primers || {}).filter(Boolean).length > 0;
    return Boolean(hasContent);
  }

  const currentFp = getSequenceFingerprint(liveSeq);
  return currentFp !== (tab.savedFingerprint || "");
}

function makeTab(name, sequenceData, optsOrIsNew = false) {
  const opts =
    typeof optsOrIsNew === "object" && optsOrIsNew !== null
      ? optsOrIsNew
      : { isNewBlank: Boolean(optsOrIsNew) };
  return {
    id: nextId(),
    name: name || "Untitled",
    sourceFileName: opts.sourceFileName || null,
    sequenceData,
    savedFingerprint: getSequenceFingerprint(sequenceData),
    isNewBlank: Boolean(opts.isNewBlank),
    filePath: opts.filePath || null,
    isSample: Boolean(opts.isSample),
  };
}

function makeBlankTab() {
  return makeTab(
    "Untitled",
    {
      name: "Untitled",
      sequence: "",
      circular: true,
      features: [],
      primers: [],
    },
    true
  );
}

// ── Main App ────────────────────────────────────────────────────────────────
export default function App() {
  const [tabs, setTabs] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [dragging, setDragging] = useState(false);
  const dragCounter = useRef(0);
  const [activeModal, setActiveModal] = useState(null); // null | { type, mode?, selection? }
  const [fastqInitialSource, setFastqInitialSource] = useState(null);
  const [closePrompt, setClosePrompt] = useState(null);
  const [safetyModal, setSafetyModal] = useState(null);
  const [isSaving, setIsSaving] = useState(false);
  const [loadingProgress, setLoadingProgress] = useState(null);
  const [themeMode, setThemeMode] = useState(() => readStoredThemeMode());
  const [resolvedTheme, setResolvedTheme] = useState(() => applyThemeToDom(readStoredThemeMode()).resolved);
  const [historyRefreshTick, setHistoryRefreshTick] = useState(0);
  const loadAbortRef = useRef(null);
  const pendingReadyRef = useRef(new Map());

  const tabsRef = useRef(tabs);
  useEffect(() => {
    tabsRef.current = tabs;
  }, [tabs]);

  // Keep SnapGene Light / Dark / System theme synchronized on <html> and <body>
  const handleChangeThemeMode = useCallback((nextMode) => {
    const saved = saveThemeMode(nextMode);
    setThemeMode(saved);
    const { resolved } = applyThemeToDom(saved);
    setResolvedTheme(resolved);
  }, []);

  useEffect(() => {
    const { resolved } = applyThemeToDom(themeMode);
    setResolvedTheme(resolved);
    if (themeMode !== "system") return;
    return subscribeSystemThemeChange(() => {
      const next = applyThemeToDom("system");
      setResolvedTheme(next.resolved);
    });
  }, [themeMode]);

  // Clean startup on mount - clear any previous session
  useEffect(() => {
    clearSession();
  }, []);

  // Track at most 2 recently used mounted editor tabs (LRU hibernation)
  const [recentTabIds, setRecentTabIds] = useState([]);

  // Set the active editor name globally, reset shared redux-form slices, and update LRU cache
  useEffect(() => {
    if (activeId) {
      window.ACTIVE_OVE_EDITOR_NAME = `editor_${activeId.replace(/[^a-zA-Z0-9]/g, "_")}`;
      resetSharedForms();
      setRecentTabIds((prev) => {
        const next = [activeId, ...prev.filter((id) => id !== activeId)].slice(0, 2);
        return next;
      });
    } else {
      window.ACTIVE_OVE_EDITOR_NAME = null;
    }
  }, [activeId]);

  useEffect(() => {
    const openIds = new Set(tabs.map((t) => t.id));
    setRecentTabIds((prev) => {
      const filtered = prev.filter((id) => openIds.has(id));
      if (activeId && openIds.has(activeId) && !filtered.includes(activeId)) {
        return [activeId, ...filtered].slice(0, 2);
      }
      return filtered.length === prev.length ? prev : filtered;
    });
  }, [tabs, activeId]);

  useEffect(() => {
    const onOpenAutoAnnotate = (e) => {
      const targetTabId = e?.detail?.tabId || activeId;
      const targetTab = tabsRef.current.find((t) => t.id === targetTabId);
      if (!targetTab || targetTab.sequenceData?.isAlignment || !targetTab.sequenceData?.sequence) {
        window.toastr?.warning?.("Switch to a non-empty single sequence tab before running Auto Annotate.");
        return;
      }
      if (targetTab.id !== activeId) setActiveId(targetTab.id);
      setActiveModal({ type: "autoAnnotate" });
    };
    const onOpenSanger = (e) => {
      const requestedTabId = e.detail?.tabId;
      if (requestedTabId && requestedTabId !== activeId) setActiveId(requestedTabId);
      setActiveModal({ type: "seqLab", mode: "sanger" });
    };
    const onOpenFastq = () => {
      setActiveModal({ type: "seqLab", mode: "fastq" });
    };
    const onOpenCloningWizard = (e) => {
      const requestedTabId = e?.detail?.tabId || activeId;
      const targetTab = tabsRef.current.find((t) => t.id === requestedTabId);
      if (!targetTab || targetTab.sequenceData?.isAlignment || !targetTab.sequenceData?.sequence) {
        window.toastr?.warning?.("Open a non-empty single sequence tab before launching the Cloning Wizard.");
        return;
      }
      if (targetTab.id !== activeId) setActiveId(targetTab.id);
      setActiveModal({ type: "cloningStudio", mode: "cloning", selection: null });
    };
    const onOpenZeroCutters = (e) => {
      const byEditor = e?.detail?.editorName
        ? tabsRef.current.find((t) => getEditorNameForTab(t.id) === e.detail.editorName)?.id
        : null;
      const requestedTabId = e?.detail?.tabId || byEditor || activeId;
      const targetTab = tabsRef.current.find((t) => t.id === requestedTabId);
      const entry = targetTab ? window._oveTabStores?.[targetTab.id] : null;
      const liveSeq =
        entry?.store?.getState()?.VectorEditor?.[entry?.editorName]?.sequenceData ||
        targetTab?.sequenceData;
      if (!targetTab || liveSeq?.isAlignment || !liveSeq?.sequence) {
        window.toastr?.warning?.("Open a non-empty DNA/RNA sequence tab before listing zero-cutter enzymes.");
        return;
      }
      if (liveSeq?.isProtein) {
        window.toastr?.warning?.("Zero-cutter restriction enzyme analysis applies only to DNA or RNA sequences.");
        return;
      }
      if (targetTab.id !== activeId) setActiveId(targetTab.id);
      setActiveModal({ type: "zeroCutters" });
    };
    window.addEventListener("open-auto-annotate", onOpenAutoAnnotate);
    window.addEventListener("open-sanger-analyzer", onOpenSanger);
    window.addEventListener("open-fastq-inspector", onOpenFastq);
    window.addEventListener("open-cloning-wizard", onOpenCloningWizard);
    window.addEventListener("open-zero-cutters", onOpenZeroCutters);
    return () => {
      window.removeEventListener("open-auto-annotate", onOpenAutoAnnotate);
      window.removeEventListener("open-sanger-analyzer", onOpenSanger);
      window.removeEventListener("open-fastq-inspector", onOpenFastq);
      window.removeEventListener("open-cloning-wizard", onOpenCloningWizard);
      window.removeEventListener("open-zero-cutters", onOpenZeroCutters);
    };
  }, [activeId]);

  const handleEditorReady = useCallback((tabId) => {
    const resolver = pendingReadyRef.current.get(tabId);
    if (resolver) {
      pendingReadyRef.current.delete(tabId);
      resolver();
    }
  }, []);

  const waitForTabRender = useCallback((tabId) => {
    return new Promise((resolve) => {
      const done = () => {
        pendingReadyRef.current.delete(tabId);
        resolve();
      };
      pendingReadyRef.current.set(tabId, done);
      setTimeout(done, 650);
    });
  }, []);

  const finishLoadingDialog = useCallback(async (tabId, seq) => {
    const seqLen = seq?.sequence?.length || 0;
    const featCount = Object.values(seq?.features || {}).filter(Boolean).length;
    setLoadingProgress((prev) =>
      prev
        ? {
            ...prev,
            stageIndex: 3,
            percent: 90,
            canCancel: false,
            subtitle: `${seqLen.toLocaleString()} bp · ${featCount.toLocaleString()} features`,
            detail:
              seqLen >= 100_000
                ? "Rendering large genome workspace (cut sites deferred for speed)..."
                : "Rendering sequence map...",
          }
        : null
    );
    await waitForTabRender(tabId);
    setLoadingProgress((prev) =>
      prev ? { ...prev, stageIndex: 4, percent: 100, canCancel: false, detail: "Workspace ready!" } : null
    );
    await new Promise((r) => setTimeout(r, 160));
    setLoadingProgress(null);
    if (seqLen >= 100_000 && window.toastr) {
      window.toastr.info(
        `Large sequence (${(seqLen / 1_000_000 >= 1 ? `${(seqLen / 1_000_000).toFixed(2)} Mb` : `${Math.round(seqLen / 1000)} kb`)}) loaded with cut sites hidden initially for responsiveness. Use the Cut Sites button in the toolbar to show them.`
      );
    }
  }, [waitForTabRender]);

  const handleCancelLoading = useCallback(() => {
    if (loadAbortRef.current) {
      loadAbortRef.current.abort();
      loadAbortRef.current = null;
    }
    setLoadingProgress(null);
    if (window.toastr) {
      window.toastr.info("Sequence loading cancelled.");
    }
  }, []);

  const openSequenceInNewTab = useCallback(async (name, seq) => {
    if (!seq) return;
    const seqLen = seq.sequence?.length || 0;
    const tab = makeTab(name || seq.name || "Sequence", seq);
    if (seqLen >= 10_000) {
      setLoadingProgress({
        title: `Loading ${tab.name}`,
        subtitle: `${seqLen.toLocaleString()} bp`,
        stageIndex: 2,
        percent: 72,
        detail: `Preparing editor tracks for ${seqLen.toLocaleString()} bp sequence...`,
        canCancel: false,
      });
      await nextAnimationPaint();
      setTabs((prev) => [...prev, tab]);
      setActiveId(tab.id);
      await finishLoadingDialog(tab.id, seq);
      return;
    }
    setTabs((prev) => [...prev, tab]);
    setActiveId(tab.id);
  }, [finishLoadingDialog]);

  const indexIntoSqliteQuietly = useCallback((seq, filePath = null, format = "gb", sourceKind = "disk") => {
    if (!seq || seq.isAlignment || !seq.sequence) return;
    setTimeout(() => {
      const norm = normalizeSequenceForBackend(seq);
      if (!norm) return;
      const fileName = filePath ? filePath.split(/[/\\]/).pop() : `${norm.name || "sequence"}.${format}`;
      invoke("db_upsert_sequence", {
        sequenceData: norm,
        filePath,
        fileName,
        format,
        sourceKind,
      }).catch(() => {});
    }, 150);
  }, []);

  const checkAndWarnMixedFasta = useCallback((seq, fallbackName) => {
    const comp = getAttachedSourceMeta(seq)?.fastaComposition;
    if (comp?.isMixed) {
      setSafetyModal({
        kind: "mixedFasta",
        fileName: seq?.name || fallbackName || "Multi-FASTA",
        totalRecords: comp.totalRecords,
        dnaCount: comp.dnaCount,
        proteinCount: comp.proteinCount,
      });
    }
  }, []);

  // ── Tab management ──────────────────────────────────────────────────────
  const openFile = useCallback(async () => {
    const controller = new AbortController();
    loadAbortRef.current = controller;

    try {
      const seq = await openFilePicker({
        signal: controller.signal,
        onFileSelected: (file) => {
          setLoadingProgress({
            title: `Loading ${file.name}`,
            subtitle: formatByteSize(file.size),
            stageIndex: 0,
            percent: 10,
            detail: "Reading sequence file...",
            canCancel: true,
          });
        },
        onProgress: (p) => {
          setLoadingProgress((prev) => (prev ? { ...prev, ...p } : prev));
        },
      });
      if (!seq || seq.__aborted || controller.signal.aborted) {
        setLoadingProgress(null);
        return;
      }
      if (seq.__openFastqInspector && seq.file) {
        setLoadingProgress(null);
        setFastqInitialSource({ fileName: seq.file.name, fileObj: seq.file });
        setActiveModal({ type: "seqLab", mode: "fastq" });
        return;
      }
      const seqLen = seq.sequence?.length || 0;
      setLoadingProgress((prev) =>
        prev
          ? {
              ...prev,
              stageIndex: 2,
              percent: 78,
              canCancel: false,
              subtitle: `${seqLen.toLocaleString()} bp`,
              detail: "Preparing editor tracks...",
            }
          : null
      );
      await nextAnimationPaint();
      const sourceFileName = getAttachedSourceMeta(seq)?.sourceFileName || seq.name || null;
      const tab = makeTab(seq.name || "Sequence", seq, { sourceFileName });
      setTabs((prev) => [...prev, tab]);
      setActiveId(tab.id);
      indexIntoSqliteQuietly(seq, null, "file", "tab");
      await finishLoadingDialog(tab.id, seq);
      checkAndWarnMixedFasta(seq, sourceFileName || seq.name);
    } finally {
      if (loadAbortRef.current === controller) {
        loadAbortRef.current = null;
      }
    }
  }, [indexIntoSqliteQuietly, finishLoadingDialog, checkAndWarnMixedFasta]);

  const newBlank = useCallback(() => {
    const tab = makeBlankTab();
    setTabs((prev) => [...prev, tab]);
    setActiveId(tab.id);
  }, []);

  const openSample = useCallback((sample) => {
    const seq = sampleToSequenceData(sample);
    const tab = makeTab(sample.displayName, seq, { isSample: true });
    setTabs((prev) => [...prev, tab]);
    setActiveId(tab.id);
  }, []);

  const importFileTab = useCallback(async (file) => {
    if (!file) return;
    if (await shouldOpenInFastqInspector(file)) {
      setFastqInitialSource({ fileName: file.name, fileObj: file });
      setActiveModal({ type: "seqLab", mode: "fastq" });
      return;
    }
    const controller = new AbortController();
    loadAbortRef.current = controller;
    setLoadingProgress({
      title: `Importing ${file.name}`,
      subtitle: formatByteSize(file.size),
      stageIndex: 0,
      percent: 10,
      detail: "Reading sequence file...",
      canCancel: true,
    });
    try {
      const seq = await parseFile(file, {
        signal: controller.signal,
        onProgress: (p) => setLoadingProgress((prev) => (prev ? { ...prev, ...p } : prev)),
      });
      if (seq && !controller.signal.aborted) {
        const seqLen = seq.sequence?.length || 0;
        setLoadingProgress((prev) =>
          prev
            ? {
                ...prev,
                stageIndex: 2,
                percent: 78,
                canCancel: false,
                subtitle: `${seqLen.toLocaleString()} bp`,
                detail: "Preparing editor tracks...",
              }
            : null
        );
        await nextAnimationPaint();
        const tab = makeTab(seq.name || file.name, seq, { sourceFileName: file.name });
        setTabs((prev) => [...prev, tab]);
        setActiveId(tab.id);
        await finishLoadingDialog(tab.id, seq);
        checkAndWarnMixedFasta(seq, file.name);
      } else {
        setLoadingProgress(null);
        if (window.toastr) {
          window.toastr.error(`Could not parse "${file.name}". Unsupported or malformed sequence file.`);
        }
      }
    } catch (err) {
      setLoadingProgress(null);
      if (err?.name !== "AbortError" && window.toastr) {
        window.toastr.error(`Could not parse "${file.name}". Unsupported or malformed sequence file.`);
      }
    } finally {
      if (loadAbortRef.current === controller) {
        loadAbortRef.current = null;
      }
    }
  }, [finishLoadingDialog, checkAndWarnMixedFasta]);

  const closeTab = useCallback(
    (id, force = false) => {
      const currentTabs = tabsRef.current;
      const targetTab = currentTabs.find((t) => t.id === id);
      if (!targetTab) return;

      if (!force && isTabDirty(targetTab)) {
        setClosePrompt({
          type: "tab",
          targetTabId: id,
          tabsToProcess: [targetTab],
          currentIndex: 0,
        });
        return;
      }

      const next = currentTabs.filter((t) => t.id !== id);
      const nextActiveId =
        activeId === id ? (next.length > 0 ? next[next.length - 1].id : null) : activeId;
      setTabs(next);
      if (activeId === id) {
        setActiveId(nextActiveId);
      }
      const alignId = targetTab.sequenceData?.alignmentData?.id || null;
      queueMicrotask(() => {
        import("./components/VectorEditorWrapper.jsx")
          .then((mod) => mod.clearTabUiState?.(id))
          .catch(() => {});
        closeTabEditorSlice(id, alignId);
      });
    },
    [activeId]
  );

  const updateSequence = useCallback((id, sequenceData, savedPath = null) => {
    setTabs((prev) =>
      prev.map((t) => {
        if (t.id !== id) return t;
        const newName = savedPath ? savedPath.split(/[/\\]/).pop() : (sequenceData.name || t.name);
        return {
          ...t,
          sequenceData,
          name: newName,
          ...(savedPath
            ? {
                savedFingerprint: getSequenceFingerprint(sequenceData),
                filePath: savedPath,
                sourceFileName: newName,
                isNewBlank: false,
                isSample: false,
              }
            : {}),
        };
      })
    );
  }, []);

  const promptFastaLossConfirmation = useCallback((lossInfo, fileName) => {
    return new Promise((resolve) => {
      setSafetyModal({
        kind: "fastaLoss",
        fileName: fileName || "sequence.fasta",
        totalAnnotations: lossInfo.totalAnnotations,
        counts: lossInfo.counts,
        onConfirmFasta: () => resolve("fasta"),
        onSaveAsGenbank: () => resolve("genbank"),
        onCancel: () => resolve("cancel"),
      });
    });
  }, []);

  const saveTabSequence = useCallback(async (tab, explicitLiveSeq = null, { forceSaveAs = false } = {}) => {
    const liveSeq = explicitLiveSeq || getLiveSequenceData(tab) || tab?.sequenceData;
    if (!tab || !liveSeq) return false;

    const srcInfo = getSourceFileInfo({
      fileName: tab.name,
      sourceFileName: tab.sourceFileName,
      filePath: tab.filePath,
      isSample: tab.isSample,
    });

    const confirmAnnotationLoss = async (lossPayload) => {
      return await promptFastaLossConfirmation(lossPayload, tab.sourceFileName || tab.name);
    };

    let savedPath = null;
    if (srcInfo.canSaveInPlace && !forceSaveAs) {
      const loss = wouldLoseAnnotationsInFormat(liveSeq, srcInfo.ext);
      if (loss.losesAnnotations) {
        const decision = await promptFastaLossConfirmation(loss, tab.sourceFileName || tab.name);
        if (decision === "cancel") return false;
        if (decision === "genbank") {
          savedPath = await promptAndSaveSequence(liveSeq, "gb", { lockKey: tab.id });
        } else {
          savedPath = await saveSequenceToExistingPath(tab.filePath, liveSeq, { lockKey: tab.id });
        }
      } else {
        savedPath = await saveSequenceToExistingPath(tab.filePath, liveSeq, { lockKey: tab.id });
      }
    } else {
      const preferred = forceSaveAs || srcInfo.isReadOnlyImport || srcInfo.isSample ? "gb" : null;
      if ((srcInfo.isReadOnlyImport || srcInfo.isSample) && !forceSaveAs) {
        window.toastr?.info?.(
          srcInfo.isSample
            ? "Built-in sample plasmid opened read-only — saving a new writable GenBank (.gb) copy."
            : `Imported .${srcInfo.ext} files are protected from in-place overwrite — saving a writable GenBank (.gb) copy.`
        );
      }
      savedPath = await promptAndSaveSequence(liveSeq, preferred, {
        lockKey: tab.id,
        confirmAnnotationLoss,
      });
    }

    if (savedPath) {
      const prevDocKey = getDocumentHistoryKey(tab);
      const fileName = savedPath.split(/[/\\]/).pop();
      const savedSeq = { ...liveSeq, name: liveSeq.name || fileName };
      const newFp = getSequenceFingerprint(savedSeq);
      const updatedTab = {
        ...tab,
        name: fileName || tab.name,
        sourceFileName: fileName || tab.sourceFileName,
        filePath: savedPath,
        savedFingerprint: newFp,
        isNewBlank: false,
        isSample: false,
        sequenceData: savedSeq,
      };
      const nextDocKey = getDocumentHistoryKey(updatedTab);
      setTabs((prev) => prev.map((t) => (t.id === tab.id ? updatedTab : t)));
      migrateDocumentCheckpoints(prevDocKey, nextDocKey)
        .then(() =>
          recordCheckpoint({
            docKey: nextDocKey,
            fileName: updatedTab.name,
            label: `Saved (${fileName})`,
            reason: "save",
            sequenceData: savedSeq,
          })
        )
        .then(() => setHistoryRefreshTick((x) => x + 1))
        .catch(() => {});
      return true;
    }
    return false;
  }, [promptFastaLossConfirmation]);

  const handleExitProgram = useCallback(async () => {
    try {
      await invoke("close_app");
    } catch {
      try {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        await getCurrentWindow().destroy();
      } catch (err) {
        console.error("Failed to exit window:", err);
      }
    }
  }, []);

  // Intercept window close when files have unsaved changes
  useEffect(() => {
    let unlisten = null;
    async function setupCloseHandler() {
      try {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        const appWindow = getCurrentWindow();
        unlisten = await appWindow.onCloseRequested(async (event) => {
          const dirtyTabs = tabsRef.current.filter((t) => isTabDirty(t));
          if (dirtyTabs.length > 0) {
            event.preventDefault();
            setClosePrompt({
              type: "program",
              tabsToProcess: dirtyTabs,
              currentIndex: 0,
            });
          }
        });
      } catch (err) {
        console.warn("Could not register window onCloseRequested:", err);
      }
    }
    setupCloseHandler();
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  // Save confirmation actions
  const handleConfirmSave = useCallback(async () => {
    if (!closePrompt) return;
    const currentTab = closePrompt.tabsToProcess[closePrompt.currentIndex];
    if (!currentTab) return;

    setIsSaving(true);
    try {
      const saved = await saveTabSequence(currentTab);
      if (!saved) {
        // User cancelled native file dialog, stay on current prompt or abort close
        setIsSaving(false);
        return;
      }

      const nextIndex = closePrompt.currentIndex + 1;
      if (nextIndex < closePrompt.tabsToProcess.length) {
        setClosePrompt((prev) => ({
          ...prev,
          currentIndex: nextIndex,
        }));
      } else {
        const pType = closePrompt.type;
        const targetId = closePrompt.targetTabId;
        setClosePrompt(null);
        if (pType === "program") {
          await handleExitProgram();
        } else if (pType === "tab" && targetId) {
          closeTab(targetId, true);
        }
      }
    } finally {
      setIsSaving(false);
    }
  }, [closePrompt, saveTabSequence, handleExitProgram, closeTab]);

  const handleConfirmDontSave = useCallback(async () => {
    if (!closePrompt) return;
    const nextIndex = closePrompt.currentIndex + 1;
    if (nextIndex < closePrompt.tabsToProcess.length) {
      setClosePrompt((prev) => ({
        ...prev,
        currentIndex: nextIndex,
      }));
    } else {
      const pType = closePrompt.type;
      const targetId = closePrompt.targetTabId;
      setClosePrompt(null);
      if (pType === "program") {
        await handleExitProgram();
      } else if (pType === "tab" && targetId) {
        closeTab(targetId, true);
      }
    }
  }, [closePrompt, handleExitProgram, closeTab]);

  const handleConfirmCancel = useCallback(() => {
    setClosePrompt(null);
  }, []);

  const handleConfirmSaveAll = useCallback(async () => {
    if (!closePrompt) return;
    setIsSaving(true);
    try {
      const remaining = closePrompt.tabsToProcess.slice(closePrompt.currentIndex);
      for (const t of remaining) {
        const saved = await saveTabSequence(t);
        if (!saved) {
          setIsSaving(false);
          return;
        }
      }
      const pType = closePrompt.type;
      setClosePrompt(null);
      if (pType === "program") {
        await handleExitProgram();
      }
    } finally {
      setIsSaving(false);
    }
  }, [closePrompt, saveTabSequence, handleExitProgram]);

  const handleConfirmDontSaveAll = useCallback(async () => {
    if (!closePrompt) return;
    const pType = closePrompt.type;
    setClosePrompt(null);
    if (pType === "program") {
      await handleExitProgram();
    }
  }, [closePrompt, handleExitProgram]);

  const handleRunAlignment = useCallback(async ({
    selectedTabs,
    referenceTabId,
    revCompMap,
    alignmentMode,
    algorithm,
    mafftStrategy,
    clustaloIterations,
    orientationMode,
    parameters,
  }) => {
    if (!selectedTabs || selectedTabs.length < 2) {
      throw new Error("Please select at least 2 sequences to align.");
    }

    // 1. Resolve reference sequence and guarantee it sits at index 0
    const refTab = selectedTabs.find((t) => t.id === referenceTabId) || selectedTabs[0];
    const orderedTabs = [refTab, ...selectedTabs.filter((t) => t.id !== refTab.id)];
    const refLiveSeq = getLiveSequenceData(refTab) || refTab.sequenceData;
    const refSeqStr = refLiveSeq?.sequence ? refLiveSeq.sequence.trim() : "";

    // 2. Build aligned sequences list with orientation
    const sequencesToAlign = [];
    for (let i = 0; i < orderedTabs.length; i++) {
      const tab = orderedTabs[i];
      const isRef = tab.id === refTab.id;
      const liveSeq = getLiveSequenceData(tab) || tab.sequenceData;
      let seqStr = liveSeq?.sequence ? liveSeq.sequence.trim() : "";
      if (!seqStr) continue;

      let isReversed = false;
      if (orientationMode === "manual") {
        isReversed = !!revCompMap[tab.id];
      } else if (orientationMode === "auto" && !isRef && refSeqStr) {
        isReversed = shouldReverseComplement(refSeqStr, seqStr);
      }

      if (isReversed) {
        seqStr = reverseComplement(seqStr);
      }

      sequencesToAlign.push({
        tabId: tab.id,
        originalTab: tab,
        name: tab.name || liveSeq.name || `Sequence_${i + 1}`,
        displayName: isReversed
          ? `${tab.name || liveSeq.name || "Seq"} (RevComp)`
          : (tab.name || liveSeq.name || "Seq"),
        sequence: seqStr,
        isReversed,
        originalSequenceData: liveSeq,
      });
    }

    if (sequencesToAlign.length < 2) {
      throw new Error("At least 2 sequences with valid bases are required for alignment.");
    }

    // 3. Prepare payload for Rust Alignment V2 pipeline (with pure JS BioMSA/pairwise fallback)
    const seqInfoToSend = sequencesToAlign.map((s, index) => ({
      name: `${index}_${s.name.replace(/[^a-zA-Z0-9_-]/g, "_")}`,
      sequence: s.sequence,
      id: s.tabId,
    }));

    const effMode = algorithm || alignmentMode || "muscle";
    const isPairwise =
      effMode === "pairwise_global" ||
      effMode === "pairwise_local" ||
      effMode === "pairwise_semiglobal";

    const v2Input = {
      sequencesToAlign: seqInfoToSend,
      isPairwiseAlignment: isPairwise,
      isAlignToRefSeq: isPairwise,
      alignmentMode: effMode,
      algorithm: effMode,
      mafftStrategy: mafftStrategy || "auto",
      clustaloIterations: Number(clustaloIterations) || 0,
      allowFallback: true,
      parameters: parameters || null,
    };

    let response = null;
    if (typeof window !== "undefined" && typeof window.__TAURI_INTERNALS__?.invoke === "function") {
      try {
        response = await invoke("run_alignment_pipeline_v2", { input: v2Input });
      } catch (ipcErr) {
        console.warn("Rust alignment_v2 IPC unavailable, running JS BioMSA engine:", ipcErr);
      }
    }
    if (!response) {
      const { runJsAlignmentFallback } = await import("./utils/msaEngine.js");
      response = runJsAlignmentFallback(v2Input);
    }

    if (response?.usedFallback && response?.fallbackReason && window.toastr) {
      window.toastr.info(response.fallbackReason);
    }

    const engineUsed = response?.engineUsed || effMode;
    const engineBadge =
      engineUsed === "mafft"
        ? `MAFFT (${mafftStrategy || "auto"})`
        : engineUsed === "clustalo"
        ? `Clustal Omega`
        : engineUsed.startsWith("biomsa")
        ? `BioMSA Progressive`
        : engineUsed === "pairwise_semiglobal" || engineUsed === "pairwise_semiglobal_js"
        ? `Semiglobal Pairwise`
        : engineUsed.startsWith("pairwise_local")
        ? `Local Pairwise`
        : engineUsed.startsWith("pairwise_global")
        ? `Global Pairwise`
        : `MUSCLE MSA`;

    if (!response) {
      throw new Error("No response received from alignment engine.");
    }

    const alignmentId = `align_${Date.now()}`;

    const hasReversedChrom = sequencesToAlign.some(
      (meta) => meta.isReversed && Array.isArray(meta.originalSequenceData?.chromatogramData?.baseTraces) && meta.originalSequenceData.chromatogramData.baseTraces.length > 0
    );
    const reverseComplementChromatogramFn = hasReversedChrom
      ? (await import("./utils/sangerUtils.js")).reverseComplementChromatogram
      : null;

    const getTrackChrom = (meta) => {
      const chrom = meta.originalSequenceData?.chromatogramData;
      if (!chrom || !Array.isArray(chrom.baseTraces) || chrom.baseTraces.length === 0) {
        return undefined;
      }
      return meta.isReversed && reverseComplementChromatogramFn
        ? reverseComplementChromatogramFn(chrom)
        : chrom;
    };

    // Handle Multiple Sequence Alignment tracks
    if (response.alignedSequences && response.alignedSequences.length > 0) {
      const alignmentTracks = response.alignedSequences.map((track, i) => {
        const meta = sequencesToAlign[i] || sequencesToAlign[0];
        const chromData = getTrackChrom(meta);
        return {
          sequenceData: {
            ...(meta.originalSequenceData || {}),
            name: meta.displayName,
            sequence: track.sequence.replace(/-/g, ""),
            circular: false,
          },
          alignmentData: {
            name: meta.displayName,
            sequence: track.sequence,
          },
          isReversed: meta.isReversed,
          ...(chromData ? { chromatogramData: chromData } : {}),
        };
      });

      const modeTitle = `${engineBadge} (${sequencesToAlign.length})`;

      const alignmentData = {
        id: alignmentId,
        name: modeTitle,
        alignmentType: engineBadge,
        alignmentTracks,
        summary: response.summary,
      };

      const newTab = makeTab(modeTitle, {
        name: modeTitle,
        sequence: alignmentTracks[0]?.alignmentData?.sequence?.replace(/-/g, "") || "",
        circular: false,
        features: [],
        isAlignment: true,
        alignmentData,
      });

      setTabs((prev) => [...prev, newTab]);
      setActiveId(newTab.id);
    } else if (response.pairwiseAlignments && response.pairwiseAlignments.length > 0) {
      // Pairwise alignment format
      const pairwiseAlignments = response.pairwiseAlignments.map((pair, pIdx) => {
        return pair.map((track, tIdx) => {
          const meta = tIdx === 0 ? sequencesToAlign[0] : (sequencesToAlign[pIdx + 1] || sequencesToAlign[0]);
          const chromData = getTrackChrom(meta);
          return {
            sequenceData: {
              ...(meta.originalSequenceData || {}),
              name: meta.displayName,
              sequence: track.sequence.replace(/-/g, ""),
              circular: false,
            },
            alignmentData: {
              name: meta.displayName,
              sequence: track.sequence,
            },
            isReversed: meta.isReversed,
            ...(chromData ? { chromatogramData: chromData } : {}),
          };
        });
      });

      const modeTitle = `${engineBadge} (${sequencesToAlign[0].name} vs ${sequencesToAlign.length - 1} seqs)`;
      const alignmentData = {
        id: alignmentId,
        name: modeTitle,
        alignmentType: engineBadge,
        pairwiseAlignments,
        summary: response.summary,
      };

      const newTab = makeTab(modeTitle, {
        name: modeTitle,
        sequence: pairwiseAlignments[0]?.[0]?.alignmentData?.sequence?.replace(/-/g, "") || "",
        circular: false,
        features: [],
        isAlignment: true,
        alignmentData,
      });

      setTabs((prev) => [...prev, newTab]);
      setActiveId(newTab.id);
    } else {
      throw new Error("Alignment engine did not produce any aligned tracks.");
    }
  }, []);

  // ── Primer3 & Cloning Studio ─────────────────────────────────────────────
  const handleOpenPrimerDesigner = useCallback((explicitSelection = null, studioMode = "primer") => {
    const currentTab = tabs.find((t) => t.id === activeId);
    if (!currentTab || currentTab.sequenceData?.isAlignment || !currentTab.sequenceData?.sequence) {
      const msg = currentTab?.sequenceData?.isAlignment
        ? "Switch to a single sequence tab (not an alignment tab) before designing primers."
        : "Please open or select a sequence before designing primers or cloning.";
      if (window.toastr) {
        window.toastr.warning(msg);
      }
      return;
    }
    const entry = window._oveTabStores?.[currentTab.id];
    const liveSelection = entry?.store?.getState()?.VectorEditor?.[entry?.editorName]?.selectionLayer;
    const sel = explicitSelection || (liveSelection?.start > -1 && liveSelection?.end > -1 ? liveSelection : null);
    setActiveModal({
      type: "cloningStudio",
      mode: studioMode,
      selection: sel,
    });
  }, [activeId, tabs]);

  useEffect(() => {
    const handleOpenEvent = (e) => {
      handleOpenPrimerDesigner(e.detail?.selection || null, "primer");
    };
    window.addEventListener("open-primer-designer", handleOpenEvent);
    return () => window.removeEventListener("open-primer-designer", handleOpenEvent);
  }, [handleOpenPrimerDesigner]);

  const handleAddPrimers = useCallback((newPrimers) => {
    const currentTab = tabs.find((t) => t.id === activeId);
    if (!currentTab || !newPrimers || newPrimers.length === 0) return;
    const entry = window._oveTabStores?.[currentTab.id];
    const liveSeq = entry?.store?.getState()?.VectorEditor?.[entry?.editorName]?.sequenceData || currentTab.sequenceData;
    if (!liveSeq) return;

    const existing = Array.isArray(liveSeq.primers)
      ? [...liveSeq.primers]
      : (liveSeq.primers ? Object.values(liveSeq.primers) : []);

    const updatedPrimers = [...existing, ...newPrimers];
    const updatedSeq = {
      ...liveSeq,
      primers: updatedPrimers,
    };

    if (entry?.store && entry?.editorName) {
      updateEditor(entry.store, entry.editorName, {
        sequenceData: updatedSeq,
      });
    }

    updateSequence(currentTab.id, updatedSeq);
  }, [activeId, tabs, updateSequence]);

  const handleApplySangerToTab = useCallback((tabId, slicedSeq) => {
    if (!tabId || !slicedSeq) return;
    const entry = window._oveTabStores?.[tabId];
    if (entry?.store && entry?.editorName) {
      updateEditor(entry.store, entry.editorName, {
        sequenceData: slicedSeq,
        annotationVisibility: { chromatogram: true },
      });
    }
    updateSequence(tabId, slicedSeq);
    if (window.toastr) {
      window.toastr.success(`Applied quality-trimmed Sanger trace (${slicedSeq.sequence?.length || 0} bp).`);
    }
  }, [updateSequence]);

  const handleApplyAutoAnnotations = useCallback((newFeatures, replaceExisting = false, meta = {}) => {
    const currentTab = tabs.find((t) => t.id === activeId);
    if (!currentTab || !newFeatures) return;
    const preSkipped = Number(meta?.skippedDuplicates || 0);
    if (newFeatures.length === 0 && !replaceExisting && preSkipped === 0) return;
    const entry = window._oveTabStores?.[currentTab.id];
    const liveSeq = entry?.store?.getState()?.VectorEditor?.[entry?.editorName]?.sequenceData || currentTab.sequenceData;
    if (!liveSeq) return;

    const existing = replaceExisting
      ? []
      : Array.isArray(liveSeq.features)
      ? [...liveSeq.features]
      : liveSeq.features
      ? Object.values(liveSeq.features)
      : [];

    const { unique: uniqueNewFeatures, skippedCount } = deduplicateAutoAnnotations(newFeatures, {
      existingFeatures: existing,
      parentSequence: liveSeq.sequence || "",
    });
    const totalSkipped = preSkipped + skippedCount;

    if (uniqueNewFeatures.length === 0 && !replaceExisting) {
      if (window.toastr && totalSkipped > 0) {
        window.toastr.info(
          `No duplicate annotations added — ${totalSkipped} identical ${totalSkipped === 1 ? "entry" : "entries"} already present.`
        );
      }
      return;
    }

    // Record checkpoint BEFORE applying auto-annotations so user can undo anytime
    recordCheckpoint({
      docKey: getDocumentHistoryKey(currentTab),
      fileName: currentTab.name,
      label: `Before Auto-Annotate (+${uniqueNewFeatures.length})`,
      reason: "auto-annotate",
      sequenceData: liveSeq,
      force: true,
    })
      .then(() => setHistoryRefreshTick((x) => x + 1))
      .catch(() => {});

    const updatedFeatures = [...existing, ...uniqueNewFeatures];
    const updatedSeq = {
      ...liveSeq,
      features: updatedFeatures,
    };

    if (entry?.store && entry?.editorName) {
      updateEditor(entry.store, entry.editorName, {
        sequenceData: updatedSeq,
      });
    }

    updateSequence(currentTab.id, updatedSeq);
    if (window.toastr) {
      const skipSuffix =
        totalSkipped > 0
          ? ` (${totalSkipped} identical duplicate${totalSkipped === 1 ? "" : "s"} skipped)`
          : "";
      window.toastr.success(
        `Added ${uniqueNewFeatures.length} annotated feature${uniqueNewFeatures.length === 1 ? "" : "s"} to ${liveSeq.name || "sequence"}${skipSuffix}.`
      );
    }
  }, [activeId, tabs, updateSequence]);

  const handleRestoreCheckpointData = useCallback((tabId, restoredSeq, summary) => {
    if (!tabId || !restoredSeq) return;
    const entry = window._oveTabStores?.[tabId];
    if (entry?.store && entry?.editorName) {
      updateEditor(entry.store, entry.editorName, {
        sequenceData: restoredSeq,
      });
    }
    // Non-destructive: keeps savedFingerprint intact so restored buffer clearly shows dirty state until saved
    updateSequence(tabId, restoredSeq);
    setHistoryRefreshTick((x) => x + 1);
    window.toastr?.success?.(`Restored "${summary?.label || "checkpoint"}" into editor (current state preserved in History).`);
  }, [updateSequence]);

  useEffect(() => {
    const onOpenFileCmd = () => openFile();
    window.addEventListener("vek-open-file", onOpenFileCmd);
    return () => window.removeEventListener("vek-open-file", onOpenFileCmd);
  }, [openFile]);

  // ── Coordinated Keyboard Navigation ─────────────────────────────────────
  useEffect(() => {
    const handleKeyDown = (e) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      const modalOpen = Boolean(activeModal || closePrompt || safetyModal || loadingProgress);

      if (key === "t") {
        if (modalOpen) return;
        e.preventDefault();
        e.stopPropagation();
        newBlank();
      } else if (key === "w") {
        if (modalOpen || !activeId) return;
        e.preventDefault();
        e.stopPropagation();
        closeTab(activeId);
      } else if (e.key === "Tab") {
        if (modalOpen) return;
        e.preventDefault();
        e.stopPropagation();
        if (tabs.length > 1) {
          const currentIndex = tabs.findIndex((t) => t.id === activeId);
          if (e.shiftKey) {
            const prevIndex = (currentIndex - 1 + tabs.length) % tabs.length;
            setActiveId(tabs[prevIndex].id);
          } else {
            const nextIndex = (currentIndex + 1) % tabs.length;
            setActiveId(tabs[nextIndex].id);
          }
        }
      } else if (key === "o") {
        if (modalOpen) return;
        e.preventDefault();
        e.stopPropagation();
        openFile();
      } else if (e.shiftKey && key === "e") {
        if (modalOpen) return;
        e.preventDefault();
        e.stopPropagation();
        setActiveModal({ type: "converter" });
      } else if (e.shiftKey && key === "f") {
        if (modalOpen) return;
        e.preventDefault();
        e.stopPropagation();
        setActiveModal({ type: "sourceHub", mode: "library" });
      } else if (e.shiftKey && key === "g") {
        if (modalOpen) return;
        e.preventDefault();
        e.stopPropagation();
        setActiveModal({ type: "sourceHub", mode: "fetch" });
      } else if (key === "s") {
        if (modalOpen) return;
        e.preventDefault();
        e.stopPropagation();
        const activeTab = tabsRef.current.find((t) => t.id === activeId);
        if (activeTab) {
          saveTabSequence(activeTab, null, { forceSaveAs: Boolean(e.shiftKey) });
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [newBlank, closeTab, openFile, saveTabSequence, activeId, tabs, activeModal, closePrompt, safetyModal, loadingProgress]);

  // ── Drag-and-drop (Tauri native OS drag & drop + HTML5 fallback) ────────
  const processedDrops = useRef(new Set());

  const loadSequenceBatchWithProgress = useCallback(
    async (items, { getName, getSubtitle, parseItem, onItemParsed }) => {
      if (!items || items.length === 0) return;
      const controller = new AbortController();
      loadAbortRef.current = controller;
      const newTabs = [];
      let lastSeq = null;

      try {
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          const itemName = getName(item);
          setLoadingProgress({
            title:
              items.length > 1
                ? `Loading (${i + 1}/${items.length}): ${itemName}`
                : `Loading ${itemName}`,
            subtitle: getSubtitle(item),
            stageIndex: 0,
            percent: Math.round(((i + 0.15) / items.length) * 80),
            detail: `Reading ${itemName}...`,
            canCancel: true,
          });
          try {
            const seq = await parseItem(item, {
              signal: controller.signal,
              onProgress: (p) =>
                setLoadingProgress((prev) =>
                  prev
                    ? {
                        ...prev,
                        stageIndex: p.stageIndex,
                        percent: Math.round(((i + (p.percent || 40) / 100) / items.length) * 80),
                        detail: p.detail,
                      }
                    : prev
                ),
            });
            if (seq && !controller.signal.aborted) {
              const filePath = typeof item === "string" ? item : null;
              const srcName = getAttachedSourceMeta(seq)?.sourceFileName || itemName || null;
              newTabs.push(makeTab(seq.name || itemName, seq, { filePath, sourceFileName: srcName }));
              lastSeq = seq;
              onItemParsed?.(item, itemName, seq);
            } else if (!controller.signal.aborted && window.toastr) {
              window.toastr.error(`Could not parse dropped file "${itemName}".`);
            }
          } catch (err) {
            if (err?.name === "AbortError") throw err;
            console.error("Error opening dropped sequence:", itemName, err);
          }
        }

        if (newTabs.length > 0) {
          const lastTab = newTabs[newTabs.length - 1];
          setLoadingProgress((prev) =>
            prev
              ? {
                  ...prev,
                  stageIndex: 2,
                  percent: 82,
                  canCancel: false,
                  subtitle: `${(lastSeq?.sequence?.length || 0).toLocaleString()} bp`,
                  detail: "Preparing editor tracks...",
                }
              : null
          );
          await nextAnimationPaint();
          setTabs((prev) => [...prev, ...newTabs]);
          setActiveId(lastTab.id);
          await finishLoadingDialog(lastTab.id, lastSeq);
          checkAndWarnMixedFasta(lastSeq, lastTab.name);
        } else {
          setLoadingProgress(null);
        }
      } catch (err) {
        if (err?.name !== "AbortError") {
          console.error("Error in batch sequence load:", err);
        }
        setLoadingProgress(null);
      } finally {
        if (loadAbortRef.current === controller) {
          loadAbortRef.current = null;
        }
      }
    },
    [finishLoadingDialog]
  );

  const handlePathsDropped = useCallback(async (paths) => {
    if (!paths || paths.length === 0) return;
    const key = paths.join("|");
    if (processedDrops.current.has(key)) return;
    processedDrops.current.add(key);
    setTimeout(() => processedDrops.current.delete(key), 1000);

    const fastqPaths = [];
    const seqPaths = [];
    for (const p of paths) {
      if (isFastqGzFile(p)) {
        fastqPaths.push(p);
      } else if (isFastqTextFile(p)) {
        try {
          const isMulti = await invoke("fastq_is_multiread", { path: p });
          if (isMulti) fastqPaths.push(p);
          else seqPaths.push(p);
        } catch {
          seqPaths.push(p);
        }
      } else {
        seqPaths.push(p);
      }
    }

    if (fastqPaths.length > 0) {
      const fp = fastqPaths[0];
      setFastqInitialSource({ fileName: fp.split(/[/\\]/).pop() || "reads.fastq", path: fp });
      setActiveModal({ type: "seqLab", mode: "fastq" });
      if (fastqPaths.length > 1 && window.toastr) {
        window.toastr.info(`Opened first FASTQ file in QC Inspector (${fastqPaths.length} FASTQ files dropped).`);
      }
    }

    if (seqPaths.length > 0) {
      await loadSequenceBatchWithProgress(seqPaths, {
        getName: (p) => p.split(/[/\\]/).pop() || "Sequence",
        getSubtitle: () => "From disk",
        parseItem: (p, opts) => parseFilePath(p, opts),
        onItemParsed: (p, fileName, seq) => {
          const ext = fileName.split(".").pop()?.toLowerCase() || "gb";
          indexIntoSqliteQuietly(seq, p, ext, "disk");
        },
      });
    }
  }, [loadSequenceBatchWithProgress, indexIntoSqliteQuietly]);

  useEffect(() => {
    let unlistenWebview = null;
    let unlistenGlobal = null;

    async function initDragDrop() {
      // 1. Webview-level onDragDropEvent (Tauri v2 official webview handler)
      try {
        const { getCurrentWebview } = await import("@tauri-apps/api/webview");
        const webview = getCurrentWebview();
        if (webview && typeof webview.onDragDropEvent === "function") {
          unlistenWebview = await webview.onDragDropEvent(async (event) => {
            if (event.payload.type === "enter" || event.payload.type === "over") {
              setDragging(true);
            } else if (event.payload.type === "leave") {
              setDragging(false);
            } else if (event.payload.type === "drop") {
              setDragging(false);
              await handlePathsDropped(event.payload.paths || []);
            }
          });
        }
      } catch (err) {
        console.warn("getCurrentWebview().onDragDropEvent setup skipped:", err);
      }

      // 2. Global event listener fallback
      try {
        const { listen } = await import("@tauri-apps/api/event");
        const uEnter = await listen("tauri://drag-enter", () => setDragging(true));
        const uOver = await listen("tauri://drag-over", () => setDragging(true));
        const uLeave = await listen("tauri://drag-leave", () => setDragging(false));
        const uDrop = await listen("tauri://drag-drop", async (event) => {
          setDragging(false);
          await handlePathsDropped(event.payload?.paths || []);
        });

        unlistenGlobal = () => {
          uEnter();
          uOver();
          uLeave();
          uDrop();
        };
      } catch (err) {
        console.warn("Global drag event listener fallback skipped:", err);
      }
    }

    initDragDrop();

    // Prevent default browser behavior on dragover/drop (e.g. navigating to file)
    const preventDefault = (e) => e.preventDefault();
    window.addEventListener("dragover", preventDefault, false);
    window.addEventListener("drop", preventDefault, false);

    return () => {
      if (unlistenWebview) unlistenWebview();
      if (unlistenGlobal) unlistenGlobal();
      window.removeEventListener("dragover", preventDefault, false);
      window.removeEventListener("drop", preventDefault, false);
    };
  }, [handlePathsDropped]);

  // Standard HTML5 drag-and-drop fallback
  const handleDragEnter = useCallback((e) => {
    e.preventDefault();
    dragCounter.current++;
    if (e.dataTransfer && e.dataTransfer.types && e.dataTransfer.types.includes("Files")) {
      setDragging(true);
    }
  }, []);

  const handleDragLeave = useCallback(() => {
    dragCounter.current--;
    if (dragCounter.current <= 0) {
      dragCounter.current = 0;
      setDragging(false);
    }
  }, []);

  const handleDragOver = useCallback((e) => {
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = "copy";
    }
  }, []);

  const handleDrop = useCallback(async (e) => {
    e.preventDefault();
    dragCounter.current = 0;
    setDragging(false);
    const files = Array.from(e.dataTransfer?.files || []);
    const fastqFiles = [];
    const seqFiles = [];
    for (const f of files) {
      if (await shouldOpenInFastqInspector(f)) {
        fastqFiles.push(f);
      } else {
        seqFiles.push(f);
      }
    }
    if (fastqFiles.length > 0) {
      setFastqInitialSource({ fileName: fastqFiles[0].name, fileObj: fastqFiles[0] });
      setActiveModal({ type: "seqLab", mode: "fastq" });
      if (fastqFiles.length > 1 && window.toastr) {
        window.toastr.info(`Opened first FASTQ file in QC Inspector (${fastqFiles.length} FASTQ files dropped).`);
      }
    }
    if (seqFiles.length > 0) {
      await loadSequenceBatchWithProgress(seqFiles, {
        getName: (f) => f.name || "Sequence",
        getSubtitle: (f) => formatByteSize(f.size),
        parseItem: (f, opts) => parseFile(f, opts),
      });
    }
  }, [loadSequenceBatchWithProgress]);

  // ── Derived state ───────────────────────────────────────────────────────
  const activeTab = tabs.find((t) => t.id === activeId) || null;

  return (
    <div
      className="app-shell"
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      {/* Titlebar & Chrome Tab Bar */}
      <div className="titlebar-and-tabs">
        <div className="titlebar-brand">
          <img
            className="titlebar-icon"
            src={appIconUrl}
            alt=""
            width="20"
            height="20"
            aria-hidden="true"
          />
          <span className="titlebar-title">VectorEditorKart</span>
        </div>

        {/* Chrome-Style Tab Strip */}
        <TabBar
          tabs={tabs.map((t) => ({ ...t, isDirty: isTabDirty(t) }))}
          activeId={activeId}
          onSelect={setActiveId}
          onClose={closeTab}
          onNew={newBlank}
        />
      </div>

      {/* Consolidated Toolbar */}
      <Toolbar
        activeTab={activeTab}
        isDirty={activeTab ? isTabDirty(activeTab) : false}
        themeMode={themeMode}
        onChangeThemeMode={handleChangeThemeMode}
        onOpen={openFile}
        onNew={newBlank}
        onOpenSample={openSample}
        onSave={(t) => saveTabSequence(t)}
        onAlign={() => setActiveModal({ type: "align" })}
        onDesignPrimers={() => handleOpenPrimerDesigner(null, "primer")}
        onOpenCloningWizard={() => handleOpenPrimerDesigner(null, "cloning")}
        onOpenZeroCutters={() =>
          window.dispatchEvent(new CustomEvent("open-zero-cutters", { detail: { tabId: activeId } }))
        }
        onOpenConverter={() => setActiveModal({ type: "converter" })}
        onOpenLibrarySearch={() => setActiveModal({ type: "sourceHub", mode: "library" })}
        onOpenAccessionFetch={() => setActiveModal({ type: "sourceHub", mode: "fetch" })}
        onOpenExternalTools={() => setActiveModal({ type: "externalTools" })}
        onOpenSanger={() => setActiveModal({ type: "seqLab", mode: "sanger" })}
        onOpenFastq={() => setActiveModal({ type: "seqLab", mode: "fastq" })}
      />

      {/* Editor area */}
      <div className="editor-area">
        {tabs.length === 0 ? (
          /* Welcome screen when no tabs are open */
          <WelcomeScreen
            onOpen={openFile}
            onNew={newBlank}
            onSample={openSample}
          />
        ) : (
          /* Mount active tab + 1 LRU background tab; hibernate others in shared appStore */
          tabs
            .filter((tab) => tab.id === activeId || recentTabIds.includes(tab.id))
            .map((tab) => (
            <div
              key={tab.id}
              style={{
                position: "absolute",
                inset: 0,
                visibility: tab.id === activeId ? "visible" : "hidden",
                pointerEvents: tab.id === activeId ? "auto" : "none",
                zIndex: tab.id === activeId ? 1 : 0,
              }}
            >
              <VectorEditorWrapper
                tab={tab}
                onSequenceUpdate={updateSequence}
                onSaveRequest={(t, live, saveOpts) => saveTabSequence(t, live, saveOpts)}
                historyRefreshSignal={historyRefreshTick}
                onRestoreCheckpointData={handleRestoreCheckpointData}
                onOpenCheckpointInNewTab={(seqData, title) => openSequenceInNewTab(title, seqData)}
                onNewTab={newBlank}
                onImportFile={importFileTab}
                onOpenSequenceInTab={openSequenceInNewTab}
                onEditorReady={handleEditorReady}
              />
            </div>
          ))
        )}
      </div>

      {/* Status bar */}
      <div className="statusbar">
        <span className="statusbar-item">
          📑 {tabs.length} open tab{tabs.length !== 1 ? "s" : ""}
        </span>
        {activeTab?.sequenceData && (
          <>
            <span className="statusbar-item">
              🔤 {(activeTab.sequenceData.sequence?.length || 0).toLocaleString()} bp
            </span>
            <span className="statusbar-item">
              🔖 {Object.values(activeTab.sequenceData.features || {}).length} features
            </span>
            <span className="statusbar-item">
              {activeTab.sequenceData.circular ? "⭕ Circular" : "📏 Linear"}
            </span>
          </>
        )}
        <span style={{ flex: 1 }} />
        <span className="statusbar-item" style={{ opacity: 0.5 }}>
          Isolated State ✓
        </span>
      </div>

      {/* Drop overlay */}
      {dragging && (
        <div className="drop-overlay">
          📂 Drop sequence files here
        </div>
      )}

      <ErrorBoundary>
        <AppModals
          activeModal={activeModal}
          onCloseModal={() => setActiveModal(null)}
          tabs={tabs}
          activeId={activeId}
          activeTab={activeTab}
          resolvedTheme={resolvedTheme}
          fastqInitialSource={fastqInitialSource}
          onClearFastqSource={() => setFastqInitialSource(null)}
          onRunAlignment={handleRunAlignment}
          onOpenFile={openFile}
          onOpenSample={openSample}
          onAddPrimers={handleAddPrimers}
          onOpenSequenceInTab={openSequenceInNewTab}
          onApplyAutoAnnotations={handleApplyAutoAnnotations}
          onApplySangerToTab={handleApplySangerToTab}
          onIndexQuietly={indexIntoSqliteQuietly}
          closePrompt={closePrompt}
          isSaving={isSaving}
          onConfirmSave={handleConfirmSave}
          onConfirmDontSave={handleConfirmDontSave}
          onConfirmCancel={handleConfirmCancel}
          onConfirmSaveAll={handleConfirmSaveAll}
          onConfirmDontSaveAll={handleConfirmDontSaveAll}
          safetyModal={safetyModal}
          onCloseSafetyModal={() => setSafetyModal(null)}
          loadingProgress={loadingProgress}
          onCancelLoading={handleCancelLoading}
        />
      </ErrorBoundary>
    </div>
  );
}
