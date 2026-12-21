/**
 * theme.js
 * Manages VectorEditorKart UI theme mode ("system" | "light" | "dark"),
 * pre-paint synchronization, OS prefers-color-scheme tracking, and
 * Blueprint (.bp3-dark) + OVE CSS variable theme classes on <html> and <body>.
 */

export const THEME_STORAGE_KEY = "vek_theme_mode";
export const VALID_THEME_MODES = ["system", "light", "dark"];

export function normalizeThemeMode(mode) {
  return VALID_THEME_MODES.includes(mode) ? mode : "system";
}

export function readStoredThemeMode() {
  try {
    if (typeof localStorage !== "undefined") {
      return normalizeThemeMode(localStorage.getItem(THEME_STORAGE_KEY));
    }
  } catch {
    // Ignore storage read errors in restricted contexts
  }
  return "system";
}

export function saveThemeMode(mode) {
  const normalized = normalizeThemeMode(mode);
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(THEME_STORAGE_KEY, normalized);
    }
  } catch {
    // Ignore storage write errors
  }
  return normalized;
}

export function getSystemPrefersDark() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  try {
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  } catch {
    return false;
  }
}

export function resolveTheme(mode) {
  const normalized = normalizeThemeMode(mode);
  if (normalized === "light" || normalized === "dark") {
    return normalized;
  }
  return getSystemPrefersDark() ? "dark" : "light";
}

export function applyThemeToDom(mode) {
  const normalized = normalizeThemeMode(mode);
  const resolved = resolveTheme(normalized);
  const isDark = resolved === "dark";

  if (typeof document !== "undefined") {
    const root = document.documentElement;
    if (root) {
      root.dataset.themeMode = normalized;
      root.dataset.theme = resolved;
      root.classList.toggle("vek-dark", isDark);
      root.classList.toggle("vek-light", !isDark);
      root.classList.toggle("bp3-dark", isDark);
      root.style.colorScheme = resolved;
    }
    if (document.body) {
      document.body.dataset.theme = resolved;
      document.body.classList.toggle("vek-dark", isDark);
      document.body.classList.toggle("vek-light", !isDark);
      // Blueprint portals render directly under document.body, so body needs .bp3-dark
      document.body.classList.toggle("bp3-dark", isDark);
    }
  }

  return { mode: normalized, resolved, isDark };
}

export function subscribeSystemThemeChange(callback) {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  const handler = () => {
    callback?.(mq.matches ? "dark" : "light");
  };
  if (typeof mq.addEventListener === "function") {
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }
  if (typeof mq.addListener === "function") {
    mq.addListener(handler);
    return () => mq.removeListener(handler);
  }
  return () => {};
}

// Synchronously hydrate theme before first React mount to avoid light/dark flash
if (typeof document !== "undefined") {
  applyThemeToDom(readStoredThemeMode());
}
