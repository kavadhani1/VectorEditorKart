/**
 * initEnzymes.js
 * Initializes and registers the complete restriction enzyme database and
 * enzyme group management hooks on the global window object for OVE.
 */
import {
  defaultEnzymesByName,
  aliasedEnzymesByName,
} from "@teselagen/sequence-utils";

export function initRestrictionEnzymes() {
  if (typeof window === "undefined") return;

  // 1. Ensure default enzyme groups exist in localStorage
  try {
    const raw = localStorage.getItem("enzymeGroups");
    if (!raw || raw === "{}" || raw === "null") {
      const defaultGroups = {
        "Popular Enzymes": [
          "ecori",
          "bamhi",
          "hindiii",
          "bsai",
          "noti",
          "xhoi",
          "psti",
          "spei",
          "xbai",
          "smai",
          "ncoi",
          "ndei",
          "kpni",
          "saci",
          "sali",
          "pvui",
          "bglii",
          "ecorv",
          "clai",
        ],
        "Golden Gate & Type IIS": [
          "bsai",
          "bsmbi",
          "bpii",
          "bbsi",
          "sapi",
          "paqci",
          "aari",
          "bspqi",
        ],
      };
      localStorage.setItem("enzymeGroups", JSON.stringify(defaultGroups));
    }
  } catch (e) {
    console.warn("Could not initialize enzymeGroups in localStorage", e);
  }

  // 2. Global helper: getExistingEnzymeGroups
  window.getExistingEnzymeGroups = function () {
    try {
      const groups = JSON.parse(localStorage.getItem("enzymeGroups") || "{}");
      if (!groups || typeof groups !== "object") return {};
      Object.keys(groups).forEach((k) => {
        if (!Array.isArray(groups[k])) groups[k] = [];
      });
      return groups;
    } catch (_) {
      return {};
    }
  };

  // 3. Global helper: updateEnzymeGroup
  window.updateEnzymeGroup = function (groupName, enzymes) {
    try {
      const current = window.getExistingEnzymeGroups();
      current[groupName] = Array.isArray(enzymes) ? enzymes : [];
      localStorage.setItem("enzymeGroups", JSON.stringify(current));
    } catch (e) {
      console.warn("Failed to update enzyme group", e);
    }
  };

  // 4. Global helper: createNewEnzymeGroup
  window.createNewEnzymeGroup = function (newName) {
    try {
      const current = window.getExistingEnzymeGroups();
      current[newName] = [];
      localStorage.setItem("enzymeGroups", JSON.stringify(current));
    } catch (e) {
      console.warn("Failed to create enzyme group", e);
    }
  };

  // 5. Global helper: editEnzymeGroupName
  window.editEnzymeGroupName = function (oldName, newName) {
    try {
      const current = window.getExistingEnzymeGroups();
      if (current[oldName]) {
        current[newName] = current[oldName];
        delete current[oldName];
        localStorage.setItem("enzymeGroups", JSON.stringify(current));
      }
    } catch (e) {
      console.warn("Failed to rename enzyme group", e);
    }
  };

  // 6. Global helper: deleteEnzymeGroup
  window.deleteEnzymeGroup = function (nameToDelete) {
    try {
      const current = window.getExistingEnzymeGroups();
      delete current[nameToDelete];
      localStorage.setItem("enzymeGroups", JSON.stringify(current));
    } catch (e) {
      console.warn("Failed to delete enzyme group", e);
    }
  };

  // 7. Make enzyme registries globally accessible
  window.defaultEnzymesByName = defaultEnzymesByName;
  window.aliasedEnzymesByName = aliasedEnzymesByName;
}
