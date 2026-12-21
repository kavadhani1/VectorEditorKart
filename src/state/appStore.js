/**
 * appStore.js
 * Single shared Redux store for all open editor tabs (OVE's vectorEditorReducer
 * is already keyed by editorName, and alignments are keyed by alignment.id).
 *
 * Key memory optimizations:
 *  1. One store instance instead of N separate stores across N open tabs.
 *  2. Caps OVE's unbounded sequenceDataHistory.past/future arrays:
 *       - 30 snapshots for sequences < 100 kb
 *       -  5 snapshots for sequences >= 100 kb
 *  3. Explicit VEK_REMOVE_EDITOR_SLICE action deletes closed-tab state immediately.
 *  4. resetSharedForms() destroys stale redux-form slices on tab switch to avoid crosstalk.
 */
import { createStore, combineReducers, applyMiddleware, compose } from "redux";
import { vectorEditorReducer, vectorEditorMiddleware } from "@teselagen/ove";
import thunk from "redux-thunk";
import { reducer as form } from "redux-form";

const LARGE_SEQ_THRESHOLD = 100_000;
const SMALL_UNDO_CAP = 30;
const LARGE_UNDO_CAP = 5;

const REMOVE_EDITOR_SLICE = "VEK_REMOVE_EDITOR_SLICE";
const UNDO_ACTIONS = new Set([
  "ADD_TO_UNDO_STACK",
  "VE_UNDO_META",
  "VE_REDO_META",
]);

export function getEditorNameForTab(tabId) {
  return `editor_${String(tabId).replace(/[^a-zA-Z0-9]/g, "_")}`;
}

export function createCappedVectorEditorReducer() {
  const baseReducer = vectorEditorReducer();

  return (state, action) => {
    if (action?.type === REMOVE_EDITOR_SLICE && state) {
      const next = { ...state };
      if (action.editorName && action.editorName in next) {
        delete next[action.editorName];
      }
      if (action.alignmentId && next.__allEditorsOptions?.alignments?.[action.alignmentId]) {
        const nextAlignments = { ...next.__allEditorsOptions.alignments };
        delete nextAlignments[action.alignmentId];
        next.__allEditorsOptions = {
          ...next.__allEditorsOptions,
          alignments: nextAlignments,
        };
      }
      return next;
    }

    const nextState = baseReducer(state, action);

    if (action && UNDO_ACTIONS.has(action.type)) {
      const edName = action.meta?.editorName;
      const ed = edName ? nextState?.[edName] : null;
      const hist = ed?.sequenceDataHistory;
      if (hist) {
        const seqLen = ed.sequenceData?.sequence?.length || 0;
        const maxEntries = seqLen >= LARGE_SEQ_THRESHOLD ? LARGE_UNDO_CAP : SMALL_UNDO_CAP;
        const past = Array.isArray(hist.past) ? hist.past : [];
        const future = Array.isArray(hist.future) ? hist.future : [];

        if (past.length > maxEntries || future.length > maxEntries) {
          return {
            ...nextState,
            [edName]: {
              ...ed,
              sequenceDataHistory: {
                ...hist,
                past: past.length > maxEntries ? past.slice(-maxEntries) : past,
                future: future.length > maxEntries ? future.slice(-maxEntries) : future,
              },
            },
          };
        }
      }
    }

    return nextState;
  };
}

function buildRootStore() {
  const composeEnhancers =
    (typeof window !== "undefined" && window.__REDUX_DEVTOOLS_EXTENSION_COMPOSE__) || compose;

  return createStore(
    combineReducers({
      form,
      VectorEditor: createCappedVectorEditorReducer(),
    }),
    undefined,
    composeEnhancers(applyMiddleware(thunk, vectorEditorMiddleware))
  );
}

export const appStore = buildRootStore();

export function registerTabStoreRef(tabId, editorName = getEditorNameForTab(tabId)) {
  if (typeof window === "undefined") return;
  if (!window._oveTabStores) window._oveTabStores = {};
  window._oveTabStores[tabId] = { store: appStore, editorName };
}

export function getTabStoreEntry(tabId) {
  if (!tabId) return null;
  const editorName = getEditorNameForTab(tabId);
  return { store: appStore, editorName };
}

export function hasEditorSlice(tabId) {
  const editorName = getEditorNameForTab(tabId);
  return Boolean(appStore.getState()?.VectorEditor?.[editorName]);
}

export function closeTabEditorSlice(tabId, alignmentId = null) {
  const editorName = getEditorNameForTab(tabId);
  appStore.dispatch({
    type: REMOVE_EDITOR_SLICE,
    editorName,
    alignmentId,
  });
  if (typeof window !== "undefined" && window._oveTabStores) {
    delete window._oveTabStores[tabId];
  }
}

export function resetSharedForms() {
  const formState = appStore.getState()?.form;
  if (!formState) return;
  const formNames = Object.keys(formState);
  if (formNames.length === 0) return;
  appStore.dispatch({
    type: "@@redux-form/DESTROY",
    meta: { form: formNames },
  });
}
