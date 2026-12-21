/**
 * createTabStore.js
 * Legacy compatibility wrapper around the shared undo-capped appStore.
 * Prefer importing `appStore` from `src/state/appStore.js` directly.
 */
export {
  appStore,
  getEditorNameForTab,
  getTabStoreEntry,
  hasEditorSlice,
  registerTabStoreRef,
  closeTabEditorSlice,
  resetSharedForms,
} from "../state/appStore.js";

import { appStore } from "../state/appStore.js";

export function createTabStore() {
  return appStore;
}
