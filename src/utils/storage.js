/**
 * storage.js
 * Cleanup helper for legacy localStorage session key.
 */

const STORAGE_KEY = "ove_app_session";

/**
 * Clear legacy saved session key from localStorage.
 */
export function clearSession() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}
