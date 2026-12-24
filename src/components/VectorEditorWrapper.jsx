/**
 * VectorEditorWrapper.jsx
 *
 * Renders an isolated OVE <Editor> instance for each tab with its own
 * dedicated Redux store, plus SeqViz-inspired viewer controls:
 *  - Read-only by default for opened files, editable by default for new blank sequences
 *  - Layout Presets (Side-by-Side | Flipped)
 *  - Complement Strand & Base-Pair Colors (Classic / Colorblind Safe / GC Contrast / Custom)
 *  - Scroll-to-Rotate on the circular plasmid map
 *  - SeqViz Tools Drawer (Mismatch Search, CRISPR/Custom Enzymes, Map Highlights, Range Translation)
 */
import React, { useMemo, useEffect, useRef, useState, useCallback } from "react";
import { Provider } from "react-redux";
import { Editor, updateEditor, addAlignment, AlignmentView } from "@teselagen/ove";
import { tidyUpSequenceData } from "@teselagen/sequence-utils";
import {
  appStore,
  getEditorNameForTab,
  hasEditorSlice,
  registerTabStoreRef,
} from "../state/appStore.js";
import {
  promptAndSaveSequence,
  isSequenceTidied,
  markSequenceTidied,
  analyzeLargeSequenceInWorker,
} from "../utils/fileHandlers.js";
import { unpackVisibleCutsites } from "../utils/largeDnaUtils.js";
import { getDocumentHistoryKey } from "../utils/versionHistory.js";
import { BP_COLOR_PRESETS, iupacToRegexString, reverseComplement } from "../utils/dnaUtils.js";
import { ensurePerBpTrace } from "../utils/sangerUtils.js";
import { ErrorBoundary } from "./ErrorBoundary.jsx";
import AlignmentSummaryPane from "./AlignmentSummaryPane.jsx";
import WorkspaceDrawer from "./WorkspaceDrawer.jsx";

const customToolList = [
  "saveTool",
  "undoTool",
  "redoTool",
  "cutsiteTool",
  "featureTool",
  "partTool",
  "oligoTool",
  "orfTool",
  "editTool",
  "findTool",
  "visibilityTool",
];

const LARGE_CUTSITE_THRESHOLD = 100_000;

// Persist per-tab UI state across LRU tab hibernation unmounts
const TAB_UI_STATE = new Map();

export function clearTabUiState(tabId) {
  if (tabId) {
    TAB_UI_STATE.delete(tabId);
  }
}

function getSavedTabUiState(tabId) {
  return TAB_UI_STATE.get(tabId) || {};
}

function normalizeSeq(seq) {
  if (!seq) return { name: "Untitled", sequence: "", circular: true, features: [] };
  if (isSequenceTidied(seq)) {
    if (seq.chromatogramData && (!seq.chromatogramData.baseTraces || !seq.chromatogramData.baseTraces.length)) {
      return { ...seq, chromatogramData: ensurePerBpTrace(seq.chromatogramData) };
    }
    return seq;
  }
  try {
    const withTrace =
      seq.chromatogramData && (!seq.chromatogramData.baseTraces || !seq.chromatogramData.baseTraces.length)
        ? { ...seq, chromatogramData: ensurePerBpTrace(seq.chromatogramData) }
        : seq;
    return markSequenceTidied(tidyUpSequenceData(withTrace));
  } catch (e) {
    console.warn("tidyUpSequenceData warning:", e);
    return seq;
  }
}

function getLiveStoreSequence(store, editorName) {
  try {
    const state = store.getState();
    const editorState = state?.VectorEditor?.[editorName];
    if (editorState?.sequenceData?.sequence !== undefined) {
      return editorState.sequenceData;
    }
  } catch (e) {
    console.warn("Failed to get live store data:", e);
  }
  return null;
}

function loadSavedCustomEnzymes() {
  try {
    const raw = localStorage.getItem("vek_custom_enzymes");
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

const VectorEditorWrapper = React.memo(function VectorEditorWrapper({
  tab,
  onSequenceUpdate,
  onSaveRequest,
  historyRefreshSignal = 0,
  onRestoreCheckpointData,
  onOpenCheckpointInNewTab,
  onNewTab,
  onImportFile,
  onOpenSequenceInTab,
  onEditorReady,
}) {
  const isAlignment = !!tab.sequenceData?.isAlignment;
  const alignmentData = tab.sequenceData?.alignmentData;

  const editorName = useMemo(() => getEditorNameForTab(tab.id), [tab.id]);

  // All tabs share a single undo-capped Redux store (`appStore`), keyed by editorName.
  // If the tab already has an initialized slice (e.g. remounting after hibernation),
  // keep its live edits, visibility toggles, and undo stack intact.
  const preloadedOnInit = useRef(false);
  const store = appStore;
  useMemo(() => {
    registerTabStoreRef(tab.id, editorName);
    if (isAlignment && alignmentData) {
      const existingAlign = appStore.getState()?.VectorEditor?.__allEditorsOptions?.alignments?.[alignmentData.id];
      if (!existingAlign) {
        try {
          addAlignment(store, alignmentData);
          preloadedOnInit.current = true;
        } catch (err) {
          console.warn("Initial addAlignment error:", err);
        }
      } else {
        preloadedOnInit.current = true;
      }
    } else if (hasEditorSlice(tab.id)) {
      preloadedOnInit.current = true;
    } else if (tab.sequenceData) {
      const normalized = normalizeSeq(tab.sequenceData);
      const seqLen = normalized.sequence?.length || 0;
      const hasChrom = Boolean(normalized.chromatogramData?.baseTraces?.length);
      const vis = {};
      if (seqLen >= LARGE_CUTSITE_THRESHOLD) vis.cutsites = false;
      if (hasChrom) vis.chromatogram = true;
      const payload = {
        sequenceData: normalized,
        readOnly: !tab.isNewBlank,
        ...(Object.keys(vis).length > 0 ? { annotationVisibility: vis } : {}),
      };
      updateEditor(store, editorName, payload);
      preloadedOnInit.current = true;
    }
    return store;
  }, [tab.id]);

  const initialLoadDone = useRef(preloadedOnInit.current);

  // Responsive AlignmentView dimensions
  const alignContainerRef = useRef(null);
  const [alignDims, setAlignDims] = useState({ width: 900, height: 600 });
  const [summaryCollapsed, setSummaryCollapsed] = useState(false);

  // ── SeqViz-inspired Viewer Controls state (hydrated across LRU hibernation) ──
  const initialUi = useMemo(() => getSavedTabUiState(tab.id), [tab.id]);
  const [layoutMode, setLayoutMode] = useState(() => initialUi.layoutMode || "both"); // "both" | "both_flip"
  const [showComplement, setShowComplement] = useState(() =>
    initialUi.showComplement !== undefined ? initialUi.showComplement : true
  ); // OVE defaults reverseSequence: true
  const [showBpColors, setShowBpColors] = useState(() => Boolean(initialUi.showBpColors));
  const [bpPresetKey, setBpPresetKey] = useState(() => initialUi.bpPresetKey || "classic");
  const [customBpColors, setCustomBpColors] = useState(
    () => initialUi.customBpColors || BP_COLOR_PRESETS.classic.colors
  );
  const [toolsOpen, setToolsOpen] = useState(() => Boolean(initialUi.toolsOpen));
  const [drawerMode, setDrawerMode] = useState(() => initialUi.drawerMode || "tools"); // "tools" | "history"
  const [largeDnaIndex, setLargeDnaIndex] = useState(() => initialUi.largeDnaIndex || null);
  const [, setLiveSeqTick] = useState(0);

  // Overlays & Custom Enzymes
  const [highlights, setHighlights] = useState(() =>
    Array.isArray(initialUi.highlights) ? initialUi.highlights : []
  );
  const hadHighlightsRef = useRef(
    Array.isArray(initialUi.highlights) && initialUi.highlights.length > 0
  );
  const [customEnzymes, setCustomEnzymes] = useState(loadSavedCustomEnzymes);

  useEffect(() => {
    if (!tab?.id) return;
    TAB_UI_STATE.set(tab.id, {
      layoutMode,
      showComplement,
      showBpColors,
      bpPresetKey,
      customBpColors,
      toolsOpen,
      drawerMode,
      largeDnaIndex,
      highlights,
    });
  }, [
    tab?.id,
    layoutMode,
    showComplement,
    showBpColors,
    bpPresetKey,
    customBpColors,
    toolsOpen,
    drawerMode,
    largeDnaIndex,
    highlights,
  ]);

  const handleCustomEnzymesChange = useCallback((nextList) => {
    setCustomEnzymes(nextList);
    try {
      localStorage.setItem("vek_custom_enzymes", JSON.stringify(nextList));
    } catch {
      // ignore storage errors
    }
    window.dispatchEvent(new CustomEvent("vek-custom-enzymes-changed", { detail: nextList }));
  }, []);

  // Keep custom enzymes synchronized across already-open mounted tabs
  useEffect(() => {
    const onCustomEnzymesSync = (e) => {
      if (Array.isArray(e.detail)) {
        setCustomEnzymes(e.detail);
      } else {
        setCustomEnzymes(loadSavedCustomEnzymes());
      }
    };
    window.addEventListener("vek-custom-enzymes-changed", onCustomEnzymesSync);
    window.addEventListener("storage", onCustomEnzymesSync);
    return () => {
      window.removeEventListener("vek-custom-enzymes-changed", onCustomEnzymesSync);
      window.removeEventListener("storage", onCustomEnzymesSync);
    };
  }, []);

  // Build OVE-compatible additionalEnzymes map for non-range-restricted custom enzymes
  // Properly expands IUPAC codes (N, R, V, etc.) and sets reverseRegex so both strands match.
  const additionalEnzymesObj = useMemo(() => {
    const map = {};
    customEnzymes.forEach((e) => {
      if (!e.name || !e.site) return;
      const hasRange =
        (e.rangeStart !== null && e.rangeStart !== undefined && e.rangeStart !== "") ||
        (e.rangeEnd !== null && e.rangeEnd !== undefined && e.rangeEnd !== "");
      if (hasRange) return; // Range-restricted enzymes are scanned & shown in SeqVizToolsDrawer
      const fwdRegex = iupacToRegexString(e.site);
      const revRegex = iupacToRegexString(reverseComplement(e.site));
      map[e.name.toLowerCase()] = {
        name: e.name,
        site: e.site.toLowerCase(),
        forwardRegex: fwdRegex,
        reverseRegex: revRegex,
        topSnipOffset: Number(e.topSnipOffset) || 0,
        bottomSnipOffset: Number(e.bottomSnipOffset) || 0,
        cutsOutside: false,
        color: e.color || "#ec4899",
      };
    });
    return map;
  }, [customEnzymes]);

  // Sync temporaryAnnotations (highlights + mismatch search layers) into OVE Redux store
  const syncTempAnnotations = useCallback(
    (partial) => {
      if (!store || !editorName || isAlignment) return;
      const existingTemp = store.getState()?.VectorEditor?.[editorName]?.temporaryAnnotations || {};
      const nextTemp = { ...existingTemp, ...partial };
      store.dispatch({
        type: "TEMPORARY_ANNOTATIONS_UPDATE",
        payload: nextTemp,
        meta: { editorName, disregardUndo: true },
      });
    },
    [store, editorName, isAlignment]
  );

  // Sync highlights array -> OVE temporaryAnnotations.features
  useEffect(() => {
    if (isAlignment) return;
    if (highlights.length === 0 && !hadHighlightsRef.current) {
      return;
    }
    hadHighlightsRef.current = highlights.length > 0;
    const featMap = {};
    highlights.forEach((h, i) => {
      const id = h.id || `hl_${i}`;
      featMap[id] = {
        id,
        name: h.name || "Highlight",
        start: h.start,
        end: h.end,
        strand: h.strand ?? 1,
        forward: h.strand !== -1,
        color: h.color || "#f59e0b",
        type: "misc_feature",
      };
    });
    syncTempAnnotations({ features: featMap });
  }, [highlights, isAlignment, syncTempAnnotations]);

  // Listen for external highlight preview events (e.g., from Primer3 Designer)
  useEffect(() => {
    if (isAlignment) return;
    const handler = (e) => {
      if (e.detail?.tabId && e.detail.tabId !== tab.id) return;
      if (Array.isArray(e.detail?.highlights)) {
        setHighlights(e.detail.highlights);
        setToolsOpen(true);
      }
    };
    window.addEventListener("vek-set-highlights", handler);
    return () => window.removeEventListener("vek-set-highlights", handler);
  }, [tab.id, isAlignment]);

  const menuFilter = useCallback(
    (menu) => {
      if (!Array.isArray(menu)) return menu;
      return menu.map((topItem) => {
        if (!topItem || !Array.isArray(topItem.submenu)) {
          return topItem;
        }
        if (topItem.cmd === "file") {
          return {
            ...topItem,
            submenu: topItem.submenu.map((sub) => {
              if (sub && typeof sub === "object" && sub.cmd === "exportData") {
                return {
                  text: "Export / Save As (Safe)...",
                  onClick: () => {
                    const liveData = getLiveStoreSequence(store, editorName) || tab.sequenceData;
                    if (onSaveRequest && liveData) {
                      onSaveRequest(tab, liveData, { forceSaveAs: true });
                    }
                  },
                };
              }
              if (sub && typeof sub === "object" && sub.cmd === "importSequence") {
                return {
                  text: "Import Sequence...",
                  onClick: () => {
                    window.dispatchEvent(new CustomEvent("vek-open-file"));
                  },
                };
              }
              return sub;
            }),
          };
        }
        if (topItem.cmd !== "toolsCmd") {
          return topItem;
        }
        return {
          ...topItem,
          submenu: [
            {
              text: "Auto Annotate",
              showInSearchMenu: true,
              onClick: () => {
                window.dispatchEvent(
                  new CustomEvent("open-auto-annotate", {
                    detail: { tabId: tab.id },
                  })
                );
              },
            },
            {
              text: "4-Step Cloning Wizard...",
              showInSearchMenu: true,
              onClick: () => {
                window.dispatchEvent(
                  new CustomEvent("open-cloning-wizard", {
                    detail: { tabId: tab.id },
                  })
                );
              },
            },
            {
              text: "Zero-Cutter Enzymes (0-Cutters)...",
              showInSearchMenu: true,
              onClick: () => {
                window.dispatchEvent(
                  new CustomEvent("open-zero-cutters", {
                    detail: { tabId: tab.id },
                  })
                );
              },
            },
            {
              text: "Sanger Trace & AB1 Analyzer",
              showInSearchMenu: true,
              onClick: () => {
                window.dispatchEvent(
                  new CustomEvent("open-sanger-analyzer", {
                    detail: { tabId: tab.id },
                  })
                );
              },
            },
            {
              text: "FASTQ Read QC Inspector",
              showInSearchMenu: true,
              onClick: () => {
                window.dispatchEvent(
                  new CustomEvent("open-fastq-inspector", {
                    detail: { tabId: tab.id },
                  })
                );
              },
            },
          ],
        };
      });
    },
    [tab, store, editorName, onSaveRequest]
  );

  // Alignment ResizeObserver
  useEffect(() => {
    if (!isAlignment || !alignContainerRef.current) return;
    const measure = () => {
      if (alignContainerRef.current) {
        const { clientWidth, clientHeight } = alignContainerRef.current;
        if (clientWidth > 0 && clientHeight > 0) {
          setAlignDims({ width: clientWidth, height: clientHeight });
        }
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(alignContainerRef.current);
    return () => ro.disconnect();
  }, [isAlignment]);

  // Keep tab store reference registered (cleaned up in closeTabEditorSlice on true close)
  useEffect(() => {
    registerTabStoreRef(tab.id, editorName);
  }, [tab.id, editorName]);

  // Sync initial sequenceData once on mount if not preloaded, and notify parent on first painted frame.
  useEffect(() => {
    if (tab.sequenceData && !initialLoadDone.current) {
      if (!preloadedOnInit.current) {
        if (isAlignment && alignmentData) {
          try {
            addAlignment(store, alignmentData);
          } catch (err) {
            console.warn("addAlignment error in useEffect:", err);
          }
        } else {
          const normalized = normalizeSeq(tab.sequenceData);
          const seqLen = normalized.sequence?.length || 0;
          const hasChrom = Boolean(normalized.chromatogramData?.baseTraces?.length);
          const vis = {};
          if (seqLen >= LARGE_CUTSITE_THRESHOLD) vis.cutsites = false;
          if (hasChrom) vis.chromatogram = true;
          const payload = {
            sequenceData: normalized,
            readOnly: !tab.isNewBlank,
            ...(Object.keys(vis).length > 0 ? { annotationVisibility: vis } : {}),
          };
          updateEditor(store, editorName, payload);
        }
      }
      initialLoadDone.current = true;
    }

    if (onEditorReady) {
      const raf = requestAnimationFrame(() => onEditorReady(tab.id));
      return () => cancelAnimationFrame(raf);
    }
  }, [store, editorName, isAlignment, alignmentData, tab.isNewBlank, tab.id, onEditorReady]);

  // Apply Layout Mode (`both` | `both_flip`) to OVE panelsShown while preserving active map/right-panel tabs
  const applyLayoutMode = useCallback(
    (nextMode) => {
      const normalized = nextMode === "both_flip" ? "both_flip" : "both";
      setLayoutMode(normalized);
      if (!store || !editorName || isAlignment) return;
      const curPanels = store.getState()?.VectorEditor?.[editorName]?.panelsShown || [[], []];
      const allItems = curPanels.flat().filter(Boolean);

      const findPanel = (id, fallbackName, active) => {
        const prev = allItems.find((p) => p.id === id);
        return prev ? { ...prev, active } : { id, name: fallbackName, active };
      };

      const prevRailActive = allItems.some((p) => p.id === "rail" && p.active);
      const prevPropsActive = allItems.some((p) => p.id === "properties" && p.active);
      const extras = allItems.filter(
        (p) => !["circular", "rail", "sequence", "properties"].includes(p.id)
      );
      const extraActive = extras.some((p) => p.active);

      const mapGroup = [
        findPanel("circular", "Circular Map", !prevRailActive),
        findPanel("rail", "Linear Map", prevRailActive),
      ];
      const seqGroup = [
        findPanel("sequence", "Sequence Map", !prevPropsActive && !extraActive),
        findPanel("properties", "Properties", prevPropsActive && !extraActive),
        ...extras,
      ];

      const ordered = normalized === "both_flip" ? [seqGroup, mapGroup] : [mapGroup, seqGroup];

      store.dispatch({
        type: "PANELS_SHOWN_UPDATE",
        payload: ordered,
        meta: { editorName, disregardUndo: true },
      });
    },
    [store, editorName, isAlignment]
  );

  // Sync complement strand & DNA base colors into OVE annotationVisibility
  const handleToggleComplement = () => {
    const next = !showComplement;
    setShowComplement(next);
    updateEditor(store, editorName, {
      annotationVisibility: { reverseSequence: next },
    });
  };

  const handleToggleBpColors = () => {
    const next = !showBpColors;
    setShowBpColors(next);
    updateEditor(store, editorName, {
      annotationVisibility: { dnaColors: next, sequence: true },
    });
  };

  const handleSelectBpPreset = (key) => {
    setBpPresetKey(key);
    const preset = BP_COLOR_PRESETS[key];
    if (preset) {
      setCustomBpColors(preset.colors);
    }
    if (!showBpColors) {
      setShowBpColors(true);
      updateEditor(store, editorName, {
        annotationVisibility: { dnaColors: true, sequence: true },
      });
    }
  };

  // Convert Circular <-> Linear directly from Viewer Controls (handling origin-spanning annotations cleanly)
  const handleSetCircular = useCallback(
    (nextCircular) => {
      if (!store || !editorName || isAlignment) return;
      const ed = store.getState()?.VectorEditor?.[editorName];
      const seqData = ed?.sequenceData;
      if (!seqData || seqData.isProtein || seqData.isOligo || seqData.isRna) return;
      const isCurrentlyCircular = seqData.circular !== false;
      if (isCurrentlyCircular === Boolean(nextCircular)) return;

      const seqLen = seqData.sequence?.length || 0;
      const annKeys = ["features", "parts", "translations", "primers"];
      const hasOriginSpan =
        !nextCircular &&
        annKeys.some((k) => {
          const coll = seqData[k];
          const items = Array.isArray(coll) ? coll : coll && typeof coll === "object" ? Object.values(coll) : [];
          return items.some((a) => a && (a.start ?? 0) > (a.end ?? 0));
        });

      if (hasOriginSpan) {
        const proceed = window.confirm(
          "Careful! Origin-spanning annotations will be truncated at the sequence ends. Convert to Linear?"
        );
        if (!proceed) return;

        const maxIdx = Math.max(0, seqLen - 1);
        const truncateColl = (coll) => {
          if (Array.isArray(coll)) {
            return coll.map((a) => (a && (a.start ?? 0) > (a.end ?? 0) ? { ...a, end: maxIdx } : a));
          }
          if (coll && typeof coll === "object") {
            return Object.fromEntries(
              Object.entries(coll).map(([id, a]) => [
                id,
                a && (a.start ?? 0) > (a.end ?? 0) ? { ...a, end: maxIdx } : a,
              ])
            );
          }
          return coll;
        };

        const truncatedSeq = {
          ...seqData,
          features: truncateColl(seqData.features),
          parts: truncateColl(seqData.parts),
          translations: truncateColl(seqData.translations),
          primers: truncateColl(seqData.primers),
        };
        store.dispatch({
          type: "SEQUENCE_DATA_UPDATE",
          payload: truncatedSeq,
          meta: { editorName, batchUndoStart: true },
        });
      }

      store.dispatch({
        type: "UPDATE_CIRCULAR",
        payload: Boolean(nextCircular),
        meta: { editorName, ...(hasOriginSpan ? { batchUndoEnd: true } : {}) },
      });

      const curPanels = store.getState()?.VectorEditor?.[editorName]?.panelsShown || [];
      if (curPanels.length > 0) {
        const targetId = nextCircular ? "circular" : "rail";
        const otherId = nextCircular ? "rail" : "circular";
        const nextPanels = curPanels.map((group) => {
          const hasTarget = group.some((p) => p && p.id === targetId);
          const hasActiveOther = group.some((p) => p && p.id === otherId && p.active);
          if (!hasTarget || !hasActiveOther) return group;
          return group.map((p) => {
            if (!p) return p;
            if (p.id === targetId) return { ...p, active: true, lastActive: Date.now() };
            if (p.id === otherId) return { ...p, active: false };
            return p;
          });
        });
        store.dispatch({
          type: "PANELS_SHOWN_UPDATE",
          payload: nextPanels,
          meta: { editorName, disregardUndo: true },
        });
      }

      window.toastr?.success?.(`Converted sequence to ${nextCircular ? "Circular" : "Linear"}`);
    },
    [store, editorName, isAlignment]
  );

  // Subscribe selectively to OVE store for sequenceData & visibility sync (ignores hover/selection churn)
  useEffect(() => {
    if (!store || !editorName || isAlignment) return;
    let prevEd = store.getState()?.VectorEditor?.[editorName];
    let prevRev = prevEd?.annotationVisibility?.reverseSequence;
    let prevDnaColors = prevEd?.annotationVisibility?.dnaColors;
    let prevSeqRef = prevEd?.sequenceData;

    const unsub = store.subscribe(() => {
      const ed = store.getState()?.VectorEditor?.[editorName];
      if (!ed) return;
      const nextRev = ed.annotationVisibility?.reverseSequence;
      if (nextRev !== undefined && nextRev !== prevRev) {
        prevRev = nextRev;
        setShowComplement(Boolean(nextRev));
      }
      const nextDnaColors = ed.annotationVisibility?.dnaColors;
      if (nextDnaColors !== undefined && nextDnaColors !== prevDnaColors) {
        prevDnaColors = nextDnaColors;
        setShowBpColors(Boolean(nextDnaColors));
      }
      const nextSeqRef = ed.sequenceData;
      if (nextSeqRef && nextSeqRef !== prevSeqRef) {
        prevSeqRef = nextSeqRef;
        setLiveSeqTick((t) => t + 1);
        if (initialLoadDone.current && onSequenceUpdate) {
          onSequenceUpdate(tab.id, nextSeqRef);
        }
      }
    });
    return unsub;
  }, [store, editorName, isAlignment, tab.id, onSequenceUpdate]);

  // Right click overrides
  const rightClickOverrides = useMemo(
    () => ({
      selectionLayerRightClicked: (items, opts, props) => {
        const list = items || [];
        const hasAddFeature = list.some(
          (it) => it && (it.text === "Add new feature" || it.cmd === "newFeature")
        );
        const hasDesignPrimers = list.some(
          (it) => it && (it.text === "Design Primers (Primer3)..." || it.cmd === "designPrimers")
        );

        const prepended = [];
        if (!hasAddFeature) {
          prepended.push({
            text: "Add new feature",
            icon: "plus",
            cmd: "newFeature",
            onClick: () => {
              if (props && props.handleNewFeature) {
                props.handleNewFeature();
              }
            },
          });
        }
        if (!hasDesignPrimers) {
          prepended.push({
            text: "Design Primers (Primer3)...",
            icon: "search",
            cmd: "designPrimers",
            onClick: () => {
              const sel = opts?.selectionLayer || props?.selectionLayer || null;
              window.dispatchEvent(
                new CustomEvent("open-primer-designer", {
                  detail: { selection: sel, tabId: tab.id },
                })
              );
            },
          });
        }
        prepended.push({
          text: "Highlight Selected Region",
          icon: "highlight",
          onClick: () => {
            const sel = opts?.selectionLayer || props?.selectionLayer;
            if (sel && sel.start > -1 && sel.end > -1) {
              setHighlights((prev) => [
                ...prev,
                {
                  id: `hl_ctx_${Date.now()}`,
                  name: `Highlight (${sel.start + 1}..${sel.end + 1})`,
                  start: sel.start,
                  end: sel.end,
                  color: "#f59e0b",
                },
              ]);
              setToolsOpen(true);
            }
          },
        });
        if (prepended.length > 0) {
          return [...prepended, "--", ...list];
        }
        return list;
      },
    }),
    [tab, store, editorName, onSaveRequest]
  );

  const liveSeqForTools = getLiveStoreSequence(store, editorName) || tab.sequenceData;
  const liveSeqLength = liveSeqForTools?.sequence?.length || 0;

  // Off-thread packed Int32Array restriction + ORF indexer for large (>=100 kb) DNA sequences
  useEffect(() => {
    if (isAlignment || liveSeqLength < LARGE_CUTSITE_THRESHOLD || !liveSeqForTools?.sequence) {
      setLargeDnaIndex(null);
      return;
    }
    const controller = new AbortController();
    setLargeDnaIndex({ status: "indexing", siteCount: 0, orfsCount: 0, packed: null });
    analyzeLargeSequenceInWorker(
      liveSeqForTools.sequence,
      liveSeqForTools.circular !== false,
      { signal: controller.signal }
    )
      .then((res) => {
        if (controller.signal.aborted || !res?.packedCutsites) return;
        setLargeDnaIndex({
          status: "ready",
          siteCount: res.packedCutsites.siteCount || 0,
          orfsCount: res.orfs?.length || 0,
          packed: res.packedCutsites,
        });
      })
      .catch((err) => {
        if (err?.name !== "AbortError") {
          setLargeDnaIndex(null);
        }
      });
    return () => controller.abort();
  }, [isAlignment, liveSeqLength, liveSeqForTools?.sequence, liveSeqForTools?.circular]);

  const handlePreviewPackedRangeCuts = () => {
    if (!largeDnaIndex?.packed) return;
    const sel = store.getState()?.VectorEditor?.[editorName]?.selectionLayer;
    const start = sel && sel.start > -1 ? sel.start : 0;
    const end = sel && sel.end > -1 ? sel.end : Math.min(liveSeqLength - 1, start + 25_000);
    const hits = unpackVisibleCutsites(largeDnaIndex.packed, start, end, { maxResults: 80 });
    setHighlights(
      hits.slice(0, 40).map((h, i) => ({
        id: `pcs_${i}_${h.start}`,
        name: `${h.name} cut (${h.start + 1})`,
        start: h.start,
        end: h.end,
        color: "#0ea5e9",
      }))
    );
    window.toastr?.info?.(
      `Highlighted ${Math.min(hits.length, 40)} of ${hits.length} RE site(s) in ${(start + 1).toLocaleString()}..${(end + 1).toLocaleString()} bp from worker buffer.`
    );
  };

  return (
    <div
      data-tab-id={tab.id}
      style={{
        position: "absolute",
        inset: 0,
        overflow: "hidden",
        background: "var(--vek-bg-surface)",
        display: "flex",
        flexDirection: "column",
      }}
    >
      {/* Dynamic scoped CSS for Custom Base Colors (bpColors) */}
      {!isAlignment && showBpColors && (
        <style>{`
            [data-tab-id="${tab.id}"] svg.rowViewTextContainer path[fill="lightgreen" i],
            [data-tab-id="${tab.id}"] svg.rowViewTextContainer rect[fill="lightgreen" i],
            [data-tab-id="${tab.id}"] .veCircularView rect[fill="lightgreen" i] { fill: ${customBpColors.A} !important; }
            [data-tab-id="${tab.id}"] svg.rowViewTextContainer path[fill="#658fff" i],
            [data-tab-id="${tab.id}"] svg.rowViewTextContainer rect[fill="#658fff" i],
            [data-tab-id="${tab.id}"] .veCircularView rect[fill="#658fff" i] { fill: ${customBpColors.C} !important; }
            [data-tab-id="${tab.id}"] svg.rowViewTextContainer path[fill="yellow" i],
            [data-tab-id="${tab.id}"] svg.rowViewTextContainer rect[fill="yellow" i],
            [data-tab-id="${tab.id}"] .veCircularView rect[fill="yellow" i] { fill: ${customBpColors.G} !important; }
            [data-tab-id="${tab.id}"] svg.rowViewTextContainer path[fill="#EE6262" i],
            [data-tab-id="${tab.id}"] svg.rowViewTextContainer rect[fill="#EE6262" i],
            [data-tab-id="${tab.id}"] .veCircularView rect[fill="#EE6262" i] { fill: ${customBpColors.T} !important; }
        `}</style>
      )}

      <Provider store={store}>
        <ErrorBoundary>
          {isAlignment ? (
            <div style={{ display: "flex", flexDirection: "row", flex: 1, width: "100%", height: "100%", overflow: "hidden" }}>
              <div
                ref={alignContainerRef}
                style={{
                  flex: 1,
                  position: "relative",
                  height: "100%",
                  width: "100%",
                  display: "flex",
                  flexDirection: "column",
                  overflow: "hidden",
                }}
              >
                <AlignmentView
                  id={alignmentData?.id || "alignment_id"}
                  hasTemplate={true}
                  height="100%"
                  dimensions={alignDims}
                  style={{ width: "100%", height: "100%" }}
                />
              </div>
              <AlignmentSummaryPane
                summary={alignmentData?.summary}
                tracks={alignmentData?.alignmentTracks}
                alignmentTitle={alignmentData?.name}
                isCollapsed={summaryCollapsed}
                onToggleCollapse={() => setSummaryCollapsed((c) => !c)}
              />
            </div>
          ) : (
            <div style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0 }}>
              {/* SeqViz-inspired Viewer Controls Bar */}
              <div className="viewer-controls-bar">
                <div className="vc-group">
                  <span className="vc-label">Layout:</span>
                  {[
                    { id: "both", label: "Side-by-Side" },
                    { id: "both_flip", label: "Flipped" },
                  ].map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      className={`vc-btn ${layoutMode === m.id ? "active" : ""}`}
                      onClick={() => applyLayoutMode(m.id)}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                {!liveSeqForTools?.isProtein && !liveSeqForTools?.isOligo && !liveSeqForTools?.isRna && (
                  <>
                    <div className="vc-sep" />
                    <div className="vc-group" title="Convert sequence topology between Circular and Linear">
                      <span className="vc-label">Topology:</span>
                      {[
                        { val: true, label: "⭕ Circular" },
                        { val: false, label: "📏 Linear" },
                      ].map((opt) => (
                        <button
                          key={String(opt.val)}
                          type="button"
                          className={`vc-btn ${(liveSeqForTools?.circular !== false) === opt.val ? "active" : ""}`}
                          onClick={() => handleSetCircular(opt.val)}
                          title={opt.val ? "Convert sequence to Circular" : "Convert sequence to Linear"}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </>
                )}

                <div className="vc-sep" />

                <button
                  type="button"
                  className={`vc-btn ${showComplement ? "active" : ""}`}
                  onClick={handleToggleComplement}
                  title="Show/Hide Complementary Strand"
                >
                  🧬 Complement
                </button>

                <button
                  type="button"
                  className={`vc-btn ${showBpColors ? "active" : ""}`}
                  onClick={handleToggleBpColors}
                  title="Toggle Base-Pair Coloring (A/T/G/C)"
                >
                  🎨 Base Colors
                </button>

                {showBpColors && (
                  <select
                    className="vc-select"
                    value={bpPresetKey}
                    onChange={(e) => handleSelectBpPreset(e.target.value)}
                    title="Select bpColors Palette"
                  >
                    {Object.entries(BP_COLOR_PRESETS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                )}

                <span style={{ flex: 1 }} />

                {liveSeqForTools?.chromatogramData?.baseCalls?.length > 0 && (
                  <button
                    type="button"
                    className="vc-btn"
                    onClick={() =>
                      window.dispatchEvent(
                        new CustomEvent("open-sanger-analyzer", {
                          detail: { tabId: tab.id },
                        })
                      )
                    }
                    title="Inspect Sanger AB1 Chromatogram, Mott Quality Trim, Mixed Peaks & Reference Alignment"
                  >
                    📈 Sanger Analysis
                  </button>
                )}

                {largeDnaIndex && (
                  <button
                    type="button"
                    className="vek-large-dna-pill"
                    onClick={handlePreviewPackedRangeCuts}
                    title="Packed Int32Array Worker index active. Select a region and click to inspect RE cuts in that window without lag."
                  >
                    {largeDnaIndex.status === "indexing"
                      ? "⚡ Indexing Genome..."
                      : `⚡ ${largeDnaIndex.siteCount.toLocaleString()} RE sites · ${largeDnaIndex.orfsCount.toLocaleString()} ORFs`}
                  </button>
                )}

                <button
                  type="button"
                  className={`vc-btn ${toolsOpen && drawerMode === "history" ? "active" : ""}`}
                  onClick={() => {
                    if (toolsOpen && drawerMode === "history") {
                      setToolsOpen(false);
                    } else {
                      setDrawerMode("history");
                      setToolsOpen(true);
                    }
                  }}
                  title="Open Version History Checkpoints"
                >
                  🕒 History
                </button>

                <button
                  type="button"
                  className={`vc-btn vc-tools-btn ${toolsOpen && drawerMode === "tools" ? "active" : ""}`}
                  onClick={() => {
                    if (toolsOpen && drawerMode === "tools") {
                      setToolsOpen(false);
                    } else {
                      setDrawerMode("tools");
                      setToolsOpen(true);
                    }
                  }}
                  title="Open Mismatch Search, CRISPR/Custom Enzymes, Highlights, and Range Translation"
                >
                  ✨ Tools {highlights.length > 0 ? `(${highlights.length})` : ""}
                </button>
              </div>

              {/* Editor + Contextual Workspace Side Drawer */}
              <div
                className="editor-and-drawer-row"
              >
                <div style={{ flex: 1, position: "relative", minWidth: 0, display: "flex", flexDirection: "column" }}>
                  <Editor
                    editorName={editorName}
                    isFullscreen={false}
                    showMenuBar={true}
                    showCircularity={true}
                    alwaysAllowSave={true}
                    menuFilter={menuFilter}
                    toolList={customToolList}
                    additionalEnzymes={additionalEnzymesObj}
                    rightClickOverrides={rightClickOverrides}
                    onNew={onNewTab}
                    importSequenceFromFile={onImportFile}
                    onCreateNewFromSubsequence={(newSeq) => {
                      if (!newSeq || !onOpenSequenceInTab) return;
                      const nextName = newSeq.name || `${tab.name} (subseq)`;
                      onOpenSequenceInTab(nextName, {
                        ...newSeq,
                        name: nextName,
                        circular: false,
                      });
                    }}
                    onSave={async (arg1, arg2) => {
                      const seqFromArgs =
                        arg1 && arg1.sequence !== undefined
                          ? arg1
                          : arg2 && arg2.sequence !== undefined
                          ? arg2
                          : null;
                      const liveData =
                        getLiveStoreSequence(store, editorName) || seqFromArgs || tab.sequenceData;
                      if (!liveData) return;
                      if (onSaveRequest) {
                        await onSaveRequest(tab, liveData);
                        return;
                      }
                      const savedPath = await promptAndSaveSequence(liveData);
                      if (savedPath) {
                        onSequenceUpdate(tab.id, liveData, savedPath);
                      }
                    }}
                  />
                </div>

                <WorkspaceDrawer
                  isOpen={toolsOpen}
                  mode={drawerMode}
                  onChangeMode={setDrawerMode}
                  onClose={() => setToolsOpen(false)}
                  docKey={getDocumentHistoryKey(tab)}
                  fileName={tab.name}
                  refreshSignal={historyRefreshSignal}
                  onRestoreCheckpointData={(restoredSeq, summary) =>
                    onRestoreCheckpointData?.(tab.id, restoredSeq, summary)
                  }
                  onOpenCheckpointInNewTab={(restoredSeq, title) =>
                    onOpenCheckpointInNewTab?.(restoredSeq, title)
                  }
                  store={store}
                  editorName={editorName}
                  sequenceData={liveSeqForTools}
                  highlights={highlights}
                  onChangeHighlights={setHighlights}
                  customEnzymes={customEnzymes}
                  onChangeCustomEnzymes={handleCustomEnzymesChange}
                  onSyncTempAnnotations={syncTempAnnotations}
                />
              </div>
            </div>
          )}
        </ErrorBoundary>
      </Provider>
    </div>
  );
});

export default VectorEditorWrapper;
