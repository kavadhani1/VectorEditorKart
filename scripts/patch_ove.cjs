/**
 * scripts/patch_ove.cjs
 *
 * Master patch script for @teselagen/ove distribution module (index.es.js).
 * Runs automatically before every Vite build ("prebuild").
 */
const fs = require("fs");
const path = require("path");

const targetFile = path.resolve(__dirname, "../node_modules/@teselagen/ove/index.es.js");

if (!fs.existsSync(targetFile)) {
  console.log("[patch_ove] @teselagen/ove/index.es.js not found, skipping.");
  process.exit(0);
}

let content = fs.readFileSync(targetFile, "utf8");
let modified = false;

// 1. Safe sort for myEnzymes
if (content.includes('enzymes: map$3(myEnzymes).sort((e) => e.name)')) {
  content = content.replace(
    'enzymes: map$3(myEnzymes).sort((e) => e.name)',
    'enzymes: map$3(myEnzymes).filter(e => e && e.name).sort((a,b) => (a.name || "").localeCompare(b.name || ""))'
  );
  modified = true;
}

// 2. Safe sort for hiddenEnzymes
if (content.includes('enzymes: map$3(hiddenEnzymes).sort((e) => e.name)')) {
  content = content.replace(
    'enzymes: map$3(hiddenEnzymes).sort((e) => e.name)',
    'enzymes: map$3(hiddenEnzymes).filter(e => e && e.name).sort((a,b) => (a.name || "").localeCompare(b.name || ""))'
  );
  modified = true;
}

// 3. Safe cutsites in refreshEnzymeGroups
const cutsitesOriginal = `      this.cutsitesByEnzymeName = getCutsitesFromSequence(
        sequenceData2.sequence,
        sequenceData2.circular,
        map$3(this.getAllEnzymesByName())
      );`;
const cutsitesPatched = `      try {
        if (sequenceData2 && sequenceData2.sequence) {
          this.cutsitesByEnzymeName = getCutsitesFromSequence(
            sequenceData2.sequence,
            sequenceData2.circular !== false,
            map$3(this.getAllEnzymesByName())
          );
        } else {
          this.cutsitesByEnzymeName = {};
        }
      } catch (err) {
        this.cutsitesByEnzymeName = {};
      }`;

if (content.includes(cutsitesOriginal)) {
  content = content.replace(cutsitesOriginal, cutsitesPatched);
  modified = true;
}

// 4. Safe enzymeList mapping
const enzymeListOriginal = `    const enzymeList = flatMap(fullSelectedEnzGroup.enzymes, (enz, i) => {
      const name2 = \`\${enz.name} (\${this.cutsitesByEnzymeName && this.cutsitesByEnzymeName[enz.name] && this.cutsitesByEnzymeName[enz.name].length || 0})\`;`;
const enzymeListPatched = `    const enzymeList = flatMap((fullSelectedEnzGroup && fullSelectedEnzGroup.enzymes) || [], (enz, i) => {
      if (!enz || !enz.name) return [];
      const cutsCount = (this.cutsitesByEnzymeName && this.cutsitesByEnzymeName[enz.name] && this.cutsitesByEnzymeName[enz.name].length) || 0;
      const name2 = \`\${enz.name} (\${cutsCount})\`;`;

if (content.includes(enzymeListOriginal)) {
  content = content.replace(enzymeListOriginal, enzymeListPatched);
  modified = true;
}

// 5. Safe getEnzymesForNames
const getEnzymesOriginal = `function getEnzymesForNames(names2, allEnzymesByName) {
  return names2.map((n2) => {
    return n2 && allEnzymesByName[n2.toLowerCase()] || { name: "Not Found!" };
  });
}`;
const getEnzymesPatched = `function getEnzymesForNames(names2, allEnzymesByName) {
  if (!Array.isArray(names2)) return [];
  return names2.map((n2) => {
    if (!n2) return null;
    const lower = typeof n2 === "string" ? n2.toLowerCase() : "";
    return (allEnzymesByName && allEnzymesByName[lower]) || { name: typeof n2 === "string" ? n2 : "Not Found!" };
  }).filter(Boolean);
}`;

if (content.includes(getEnzymesOriginal)) {
  content = content.replace(getEnzymesOriginal, getEnzymesPatched);
  modified = true;
}

// 6. Safe HoverView lookup
const hoverOriginal = `        sequence: allEnzymesByName[hoveredEnzyme.toLowerCase()].site,
        reverseSnipPosition: allEnzymesByName[hoveredEnzyme.toLowerCase()].bottomSnipOffset,
        forwardSnipPosition: allEnzymesByName[hoveredEnzyme.toLowerCase()].topSnipOffset`;
const hoverPatched = `        sequence: (allEnzymesByName && allEnzymesByName[hoveredEnzyme.toLowerCase()] && allEnzymesByName[hoveredEnzyme.toLowerCase()].site) || "",
        reverseSnipPosition: (allEnzymesByName && allEnzymesByName[hoveredEnzyme.toLowerCase()] && allEnzymesByName[hoveredEnzyme.toLowerCase()].bottomSnipOffset) || 0,
        forwardSnipPosition: (allEnzymesByName && allEnzymesByName[hoveredEnzyme.toLowerCase()] && allEnzymesByName[hoveredEnzyme.toLowerCase()].topSnipOffset) || 0`;

if (content.includes(hoverOriginal)) {
  content = content.replace(hoverOriginal, hoverPatched);
  modified = true;
}

// 7. Safe CreateCustomEnzyme chop indices
const chopOriginal = `  createYourOwnEnzyme2.chop_top_index = Number(
    createYourOwnEnzyme2.chop_top_index
  );
  createYourOwnEnzyme2.chop_bottom_index = Number(
    createYourOwnEnzyme2.chop_bottom_index
  );
  const {
    sequence: sequence2 = "",
    chop_top_index = 0,
    chop_bottom_index = 0,
    name: name2 = ""
  } = createYourOwnEnzyme2;`;
const chopPatched = `  const currentEnz = __spreadValues({
    chop_top_index: 0,
    chop_bottom_index: 0,
    sequence: "",
    name: ""
  }, createYourOwnEnzyme2 || {});
  currentEnz.chop_top_index = Number(currentEnz.chop_top_index || 0);
  currentEnz.chop_bottom_index = Number(currentEnz.chop_bottom_index || 0);
  const {
    sequence: sequence2 = "",
    chop_top_index = 0,
    chop_bottom_index = 0,
    name: name2 = ""
  } = currentEnz;`;

if (content.includes(chopOriginal)) {
  content = content.replace(chopOriginal, chopPatched);
  modified = true;
}

// 8. Safe validate in CreateCustomEnzyme
const valOriginal = `function validate(values3) {
  const errors = {};
  if (!values3.name || values3.name.trim() === "") {`;
const valPatched = `function validate(values3 = {}) {
  const errors = {};
  if (!values3 || !values3.name || values3.name.trim() === "") {`;

if (content.includes(valOriginal)) {
  content = content.replace(valOriginal, valPatched);
  modified = true;
}

// 9. Protect ReactList from React 18 maximum update depth (error #185)
const maxSyncOriginal = `var MAX_SYNC_UPDATES = 100;`;
const maxSyncPatched = `var MAX_SYNC_UPDATES = 15;`;
if (content.includes(maxSyncOriginal)) {
  content = content.replace(maxSyncOriginal, maxSyncPatched);
  modified = true;
}

const compDidUpdateOriginal = `            if (++this.updateCounter > MAX_SYNC_UPDATES) {
              this.unstable = true;
              return console.error(UNSTABLE_MESSAGE);
            }
            if (!this.updateCounterTimeoutId) {
              this.updateCounterTimeoutId = setTimeout(function() {
                _this2.updateCounter = 0;
                delete _this2.updateCounterTimeoutId;
              }, 0);
            }
            this.updateFrame();`;

const compDidUpdatePatched = `            if (++this.updateCounter > 15) {
              this.unstable = true;
              if (!this.updateCounterTimeoutId) {
                this.updateCounterTimeoutId = setTimeout(function() {
                  _this2.updateCounter = 0;
                  _this2.unstable = false;
                  delete _this2.updateCounterTimeoutId;
                  try { _this2.updateFrame(); } catch (e) {}
                }, 80);
              }
              return;
            }
            if (!this.updateCounterTimeoutId) {
              this.updateCounterTimeoutId = setTimeout(function() {
                _this2.updateCounter = 0;
                _this2.unstable = false;
                delete _this2.updateCounterTimeoutId;
              }, 40);
            }
            this.updateFrame();`;

if (content.includes(compDidUpdateOriginal)) {
  content = content.replace(compDidUpdateOriginal, compDidUpdatePatched);
  modified = true;
}

// 10. Selection right-click menu: Add "Add new feature" directly to context menu
const getSelMenuOriginal = `      __publicField(this, "getSelectionMenuOptions", /* @__PURE__ */ __name((annotation) => {
        const items = [
          ...this.getCopyOptions(annotation),
          createNewAnnotationMenu,`;

const getSelMenuPatched = `      __publicField(this, "getSelectionMenuOptions", /* @__PURE__ */ __name((annotation) => {
        const items = [
          { text: "Add new feature", cmd: "newFeature", icon: "plus" },
          "--",
          ...this.getCopyOptions(annotation),
          createNewAnnotationMenu,`;

if (content.includes(getSelMenuOriginal)) {
  content = content.replace(getSelMenuOriginal, getSelMenuPatched);
  modified = true;
}

// 11. Enhanced Translation Menu: Full sequence at top, Selected Sequence, Features, and target-aware direct frame options
const fullSeqMenuPattern = /(?:\/\* _ove helpers \*\/[\s\S]*?)?const fullSequenceTranslationMenu = \{[\s\S]*?\n\};\nconst viewSubmenu = \[/;

const fullSeqMenuReplacement = `/* _ove helpers */
function _oveGetFeats(props) {
  if (!props) return [];
  const raw = (props.sequenceData && props.sequenceData.features) || props.features || [];
  const arr = Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : []);
  return arr.filter(Boolean);
}
function _oveGetTrans(props) {
  if (!props) return [];
  const raw = (props.sequenceData && props.sequenceData.translations) || props.translations || [];
  const arr = Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : []);
  return arr.filter(Boolean);
}
function _oveGetTarget(props) {
  const ed = (props && props.editorName) || "default";
  if (typeof window !== "undefined" && window._oveActiveTranslationTarget && window._oveActiveTranslationTarget[ed]) {
    return window._oveActiveTranslationTarget[ed];
  }
  if (props && props.selectionLayer && props.selectionLayer.start > -1) {
    return "selectedSequence";
  }
  return "fullSequence";
}
function _oveSetTarget(props, target) {
  const ed = (props && props.editorName) || "default";
  if (typeof window !== "undefined") {
    window._oveActiveTranslationTarget = window._oveActiveTranslationTarget || {};
    window._oveActiveTranslationTarget[ed] = target;
  }
}
if (typeof window !== "undefined") {
  window._oveGetFeats = _oveGetFeats;
  window._oveGetTrans = _oveGetTrans;
  window._oveGetTarget = _oveGetTarget;
  window._oveSetTarget = _oveSetTarget;
}

const fullSequenceTranslationMenu = {
  text: "Full Sequence Translation",
  cmd: "fullSequenceTranslations",
  submenu: [
    {
      shouldDismissPopover: false,
      cmd: "fullSequenceTranslationHolder",
      text: "Full Sequence",
      submenu: [
        { shouldDismissPopover: false, cmd: "fullSeq_allFrames", text: "All Frames" },
        { shouldDismissPopover: false, cmd: "fullSeq_frame1", text: "Frame 1" },
        { shouldDismissPopover: false, cmd: "fullSeq_frame2", text: "Frame 2" },
        { shouldDismissPopover: false, cmd: "fullSeq_frame3", text: "Frame 3" },
        { shouldDismissPopover: false, cmd: "fullSeq_allRevFrames", text: "All Reverse Frames" },
        { shouldDismissPopover: false, cmd: "fullSeq_frameRev1", text: "Frame -1" },
        { shouldDismissPopover: false, cmd: "fullSeq_frameRev2", text: "Frame -2" },
        { shouldDismissPopover: false, cmd: "fullSeq_frameRev3", text: "Frame -3" }
      ]
    },
    {
      shouldDismissPopover: false,
      cmd: "selectedSequenceTranslationHolder",
      text: "Selected Sequence",
      submenu: [
        { shouldDismissPopover: false, cmd: "selSeq_allFrames", text: "All Frames" },
        { shouldDismissPopover: false, cmd: "selSeq_frame1", text: "Frame 1" },
        { shouldDismissPopover: false, cmd: "selSeq_frame2", text: "Frame 2" },
        { shouldDismissPopover: false, cmd: "selSeq_frame3", text: "Frame 3" },
        { shouldDismissPopover: false, cmd: "selSeq_allRevFrames", text: "All Reverse Frames" },
        { shouldDismissPopover: false, cmd: "selSeq_frameRev1", text: "Frame -1" },
        { shouldDismissPopover: false, cmd: "selSeq_frameRev2", text: "Frame -2" },
        { shouldDismissPopover: false, cmd: "selSeq_frameRev3", text: "Frame -3" }
      ]
    },
    {
      shouldDismissPopover: false,
      cmd: "featuresTranslationHolder",
      text: "Features",
      submenu: [
        { shouldDismissPopover: false, cmd: "feat_allFrames", text: "All Frames (CDS Features)" },
        { shouldDismissPopover: false, cmd: "feat_frame1", text: "Frame 1" },
        { shouldDismissPopover: false, cmd: "feat_frame2", text: "Frame 2" },
        { shouldDismissPopover: false, cmd: "feat_frame3", text: "Frame 3" },
        { shouldDismissPopover: false, cmd: "feat_allRevFrames", text: "All Reverse Frames" },
        { shouldDismissPopover: false, cmd: "feat_frameRev1", text: "Frame -1" },
        { shouldDismissPopover: false, cmd: "feat_frameRev2", text: "Frame -2" },
        { shouldDismissPopover: false, cmd: "feat_frameRev3", text: "Frame -3" }
      ]
    }
  ]
};
const viewSubmenu = [`;

if (fullSeqMenuPattern.test(content)) {
  content = content.replace(fullSeqMenuPattern, fullSeqMenuReplacement);
  modified = true;
}

// 11b. Dynamic translation framework in command definitions
const dynamicCommandsPattern = /(?:[ ]*\/\/\s*Dynamic Translation Framework Helpers[\s\S]*?sequenceAAReverse_frame3:\s*\{[\s\S]*?\n {2}\},(?=\s*\n\s*newTranslation:\s*getNewTranslationHandler)|[ ]*fullSequenceTranslations:\s*\{[\s\S]*?sequenceAAReverse_frame3:\s*\{[\s\S]*?\n {2}\},(?=\s*\n\s*newTranslation:\s*getNewTranslationHandler))/;

const dynamicCommandsReplacement = `  // Dynamic Translation Framework Helpers
  ...(() => {
    if (typeof window !== "undefined") {
      window._oveActiveTranslationTarget = window._oveActiveTranslationTarget || {};
    }
    return {};
  })(),

  fullSequenceTranslations: {
    isHidden: isProtein,
    handler: noop$8
  },
  fullSequenceTranslationHolder: {
    name: "Full Sequence",
    isActive: /* @__PURE__ */ __name((props) => {
      const getTgt = (typeof _oveGetTarget === "function" ? _oveGetTarget : (p) => {
        const ed = (p && p.editorName) || "default";
        if (typeof window !== "undefined" && window._oveActiveTranslationTarget && window._oveActiveTranslationTarget[ed]) return window._oveActiveTranslationTarget[ed];
        return (p && p.selectionLayer && p.selectionLayer.start > -1) ? "selectedSequence" : "fullSequence";
      });
      return getTgt(props) === "fullSequence";
    }, "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      const setTgt = (typeof _oveSetTarget === "function" ? _oveSetTarget : (p, t) => {
        const ed = (p && p.editorName) || "default";
        if (typeof window !== "undefined") {
          window._oveActiveTranslationTarget = window._oveActiveTranslationTarget || {};
          window._oveActiveTranslationTarget[ed] = t;
        }
      });
      setTgt(props, "fullSequence");
    }, "handler")
  },
  selectedSequenceTranslationHolder: {
    name: "Selected Sequence",
    isActive: /* @__PURE__ */ __name((props) => {
      const getTgt = (typeof _oveGetTarget === "function" ? _oveGetTarget : (p) => {
        const ed = (p && p.editorName) || "default";
        if (typeof window !== "undefined" && window._oveActiveTranslationTarget && window._oveActiveTranslationTarget[ed]) return window._oveActiveTranslationTarget[ed];
        return (p && p.selectionLayer && p.selectionLayer.start > -1) ? "selectedSequence" : "fullSequence";
      });
      return getTgt(props) === "selectedSequence";
    }, "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      const setTgt = (typeof _oveSetTarget === "function" ? _oveSetTarget : (p, t) => {
        const ed = (p && p.editorName) || "default";
        if (typeof window !== "undefined") {
          window._oveActiveTranslationTarget = window._oveActiveTranslationTarget || {};
          window._oveActiveTranslationTarget[ed] = t;
        }
      });
      setTgt(props, "selectedSequence");
    }, "handler")
  },
  featuresTranslationHolder: {
    name: "Features",
    isActive: /* @__PURE__ */ __name((props) => {
      const getTgt = (typeof _oveGetTarget === "function" ? _oveGetTarget : (p) => {
        const ed = (p && p.editorName) || "default";
        if (typeof window !== "undefined" && window._oveActiveTranslationTarget && window._oveActiveTranslationTarget[ed]) return window._oveActiveTranslationTarget[ed];
        return (p && p.selectionLayer && p.selectionLayer.start > -1) ? "selectedSequence" : "fullSequence";
      });
      return getTgt(props) === "features";
    }, "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      const setTgt = (typeof _oveSetTarget === "function" ? _oveSetTarget : (p, t) => {
        const ed = (p && p.editorName) || "default";
        if (typeof window !== "undefined") {
          window._oveActiveTranslationTarget = window._oveActiveTranslationTarget || {};
          window._oveActiveTranslationTarget[ed] = t;
        }
      });
      setTgt(props, "features");
      if (!props.annotationVisibility.cdsFeatureTranslations) {
        props.annotationVisibilityShow("translations");
        props.annotationVisibilityShow("features");
      }
      props.annotationVisibilityToggle("cdsFeatureTranslations");
    }, "handler")
  },

  // Full Sequence Dedicated Submenu Commands
  fullSeq_allFrames: {
    name: "All Frames",
    isActive: /* @__PURE__ */ __name((props) => !!(props.frameTranslations && props.frameTranslations["1"] && props.frameTranslations["2"] && props.frameTranslations["3"]), "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      if (props.frameTranslations["1"] && props.frameTranslations["2"] && props.frameTranslations["3"]) {
        props.frameTranslationToggleOff("1");
        props.frameTranslationToggleOff("2");
        props.frameTranslationToggleOff("3");
      } else {
        props.annotationVisibilityShow("translations");
        props.frameTranslationToggleOn("1");
        props.frameTranslationToggleOn("2");
        props.frameTranslationToggleOn("3");
      }
    }, "handler")
  },
  fullSeq_allRevFrames: {
    name: "All Reverse Frames",
    isActive: /* @__PURE__ */ __name((props) => !!(props.frameTranslations && props.frameTranslations["-1"] && props.frameTranslations["-2"] && props.frameTranslations["-3"]), "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      if (props.frameTranslations["-1"] && props.frameTranslations["-2"] && props.frameTranslations["-3"]) {
        props.frameTranslationToggleOff("-1");
        props.frameTranslationToggleOff("-2");
        props.frameTranslationToggleOff("-3");
      } else {
        props.annotationVisibilityShow("translations");
        props.frameTranslationToggleOn("-1");
        props.frameTranslationToggleOn("-2");
        props.frameTranslationToggleOn("-3");
      }
    }, "handler")
  },
  fullSeq_frame1: {
    name: "Frame 1",
    isActive: /* @__PURE__ */ __name((props) => !!(props.frameTranslations && props.frameTranslations["1"]), "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      if (!props.frameTranslations["1"]) props.annotationVisibilityShow("translations");
      props.frameTranslationToggle("1");
    }, "handler")
  },
  fullSeq_frame2: {
    name: "Frame 2",
    isActive: /* @__PURE__ */ __name((props) => !!(props.frameTranslations && props.frameTranslations["2"]), "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      if (!props.frameTranslations["2"]) props.annotationVisibilityShow("translations");
      props.frameTranslationToggle("2");
    }, "handler")
  },
  fullSeq_frame3: {
    name: "Frame 3",
    isActive: /* @__PURE__ */ __name((props) => !!(props.frameTranslations && props.frameTranslations["3"]), "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      if (!props.frameTranslations["3"]) props.annotationVisibilityShow("translations");
      props.frameTranslationToggle("3");
    }, "handler")
  },
  fullSeq_frameRev1: {
    name: "Frame -1",
    isActive: /* @__PURE__ */ __name((props) => !!(props.frameTranslations && props.frameTranslations["-1"]), "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      if (!props.frameTranslations["-1"]) props.annotationVisibilityShow("translations");
      props.frameTranslationToggle("-1");
    }, "handler")
  },
  fullSeq_frameRev2: {
    name: "Frame -2",
    isActive: /* @__PURE__ */ __name((props) => !!(props.frameTranslations && props.frameTranslations["-2"]), "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      if (!props.frameTranslations["-2"]) props.annotationVisibilityShow("translations");
      props.frameTranslationToggle("-2");
    }, "handler")
  },
  fullSeq_frameRev3: {
    name: "Frame -3",
    isActive: /* @__PURE__ */ __name((props) => !!(props.frameTranslations && props.frameTranslations["-3"]), "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      if (!props.frameTranslations["-3"]) props.annotationVisibilityShow("translations");
      props.frameTranslationToggle("-3");
    }, "handler")
  },

  // Selected Sequence Submenu Commands
  selSeq_allFrames: {
    name: "All Frames",
    isActive: /* @__PURE__ */ __name((props) => {
      const sel = props && props.selectionLayer;
      if (!sel || sel.start === -1) return false;
      const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const list = getT(props);
      const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
      return [1, 2, 3].every((f) => {
        const off = f - 1;
        const s = (sel.start + off) % seqLen;
        return list.some((t) => t && t.start === s && t.end === sel.end && t.forward !== false);
      });
    }, "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      const sel = props && props.selectionLayer;
      if (!sel || sel.start === -1) {
        if (typeof window !== "undefined" && window.toastr) window.toastr.warning("Please select a sequence region first");
        return;
      }
      const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
      const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const list = getT(props);
      const allOn = [1, 2, 3].every((f) => {
        const off = f - 1;
        const s = (sel.start + off) % seqLen;
        return list.some((t) => t && t.start === s && t.end === sel.end && t.forward !== false);
      });
      if (allOn) {
        const ids = [1, 2, 3].map((f) => "sel_f_" + f + "_" + sel.start + "_" + sel.end);
        props.deleteTranslation && props.deleteTranslation(ids);
      } else {
        [1, 2, 3].forEach((f) => {
          const off = f - 1;
          const s = (sel.start + off) % seqLen;
          props.upsertTranslation && props.upsertTranslation({
            id: "sel_f_" + f + "_" + sel.start + "_" + sel.end,
            start: s,
            end: sel.end,
            forward: true,
            name: "Selection Frame " + f
          });
        });
        props.annotationVisibilityShow && props.annotationVisibilityShow("translations");
      }
    }, "handler")
  },
  selSeq_allRevFrames: {
    name: "All Reverse Frames",
    isActive: /* @__PURE__ */ __name((props) => {
      const sel = props && props.selectionLayer;
      if (!sel || sel.start === -1) return false;
      const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const list = getT(props);
      const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
      return [-1, -2, -3].every((f) => {
        const off = Math.abs(f) - 1;
        const e = (sel.end - off + seqLen) % seqLen;
        return list.some((t) => t && t.start === sel.start && t.end === e && t.forward === false);
      });
    }, "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      const sel = props && props.selectionLayer;
      if (!sel || sel.start === -1) {
        if (typeof window !== "undefined" && window.toastr) window.toastr.warning("Please select a sequence region first");
        return;
      }
      const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
      const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const list = getT(props);
      const allOn = [-1, -2, -3].every((f) => {
        const off = Math.abs(f) - 1;
        const e = (sel.end - off + seqLen) % seqLen;
        return list.some((t) => t && t.start === sel.start && t.end === e && t.forward === false);
      });
      if (allOn) {
        const ids = [-1, -2, -3].map((f) => "sel_f_" + f + "_" + sel.start + "_" + sel.end);
        props.deleteTranslation && props.deleteTranslation(ids);
      } else {
        [-1, -2, -3].forEach((f) => {
          const off = Math.abs(f) - 1;
          const e = (sel.end - off + seqLen) % seqLen;
          props.upsertTranslation && props.upsertTranslation({
            id: "sel_f_" + f + "_" + sel.start + "_" + sel.end,
            start: sel.start,
            end: e,
            forward: false,
            name: "Selection Frame " + f
          });
        });
        props.annotationVisibilityShow && props.annotationVisibilityShow("translations");
      }
    }, "handler")
  },
  selSeq_frame1: {
    name: "Frame 1",
    isActive: /* @__PURE__ */ __name((props) => {
      const sel = props && props.selectionLayer;
      if (!sel || sel.start === -1) return false;
      const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const list = getT(props);
      return list.some((t) => t && t.start === sel.start && t.end === sel.end && t.forward !== false);
    }, "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      const sel = props && props.selectionLayer;
      if (!sel || sel.start === -1) {
        if (typeof window !== "undefined" && window.toastr) window.toastr.warning("Please select a sequence region first");
        return;
      }
      const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const list = getT(props);
      const existing = list.find((t) => t && t.start === sel.start && t.end === sel.end && t.forward !== false);
      if (existing) {
        props.deleteTranslation && props.deleteTranslation(existing.id || existing);
      } else {
        props.upsertTranslation && props.upsertTranslation({
          id: "sel_f_1_" + sel.start + "_" + sel.end,
          start: sel.start,
          end: sel.end,
          forward: true,
          name: "Selection Frame 1"
        });
        props.annotationVisibilityShow && props.annotationVisibilityShow("translations");
      }
    }, "handler")
  },
  selSeq_frame2: {
    name: "Frame 2",
    isActive: /* @__PURE__ */ __name((props) => {
      const sel = props && props.selectionLayer;
      if (!sel || sel.start === -1) return false;
      const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
      const s = (sel.start + 1) % seqLen;
      const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const list = getT(props);
      return list.some((t) => t && t.start === s && t.end === sel.end && t.forward !== false);
    }, "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      const sel = props && props.selectionLayer;
      if (!sel || sel.start === -1) {
        if (typeof window !== "undefined" && window.toastr) window.toastr.warning("Please select a sequence region first");
        return;
      }
      const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
      const s = (sel.start + 1) % seqLen;
      const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const list = getT(props);
      const existing = list.find((t) => t && t.start === s && t.end === sel.end && t.forward !== false);
      if (existing) {
        props.deleteTranslation && props.deleteTranslation(existing.id || existing);
      } else {
        props.upsertTranslation && props.upsertTranslation({
          id: "sel_f_2_" + sel.start + "_" + sel.end,
          start: s,
          end: sel.end,
          forward: true,
          name: "Selection Frame 2"
        });
        props.annotationVisibilityShow && props.annotationVisibilityShow("translations");
      }
    }, "handler")
  },
  selSeq_frame3: {
    name: "Frame 3",
    isActive: /* @__PURE__ */ __name((props) => {
      const sel = props && props.selectionLayer;
      if (!sel || sel.start === -1) return false;
      const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
      const s = (sel.start + 2) % seqLen;
      const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const list = getT(props);
      return list.some((t) => t && t.start === s && t.end === sel.end && t.forward !== false);
    }, "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      const sel = props && props.selectionLayer;
      if (!sel || sel.start === -1) {
        if (typeof window !== "undefined" && window.toastr) window.toastr.warning("Please select a sequence region first");
        return;
      }
      const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
      const s = (sel.start + 2) % seqLen;
      const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const list = getT(props);
      const existing = list.find((t) => t && t.start === s && t.end === sel.end && t.forward !== false);
      if (existing) {
        props.deleteTranslation && props.deleteTranslation(existing.id || existing);
      } else {
        props.upsertTranslation && props.upsertTranslation({
          id: "sel_f_3_" + sel.start + "_" + sel.end,
          start: s,
          end: sel.end,
          forward: true,
          name: "Selection Frame 3"
        });
        props.annotationVisibilityShow && props.annotationVisibilityShow("translations");
      }
    }, "handler")
  },
  selSeq_frameRev1: {
    name: "Frame -1",
    isActive: /* @__PURE__ */ __name((props) => {
      const sel = props && props.selectionLayer;
      if (!sel || sel.start === -1) return false;
      const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const list = getT(props);
      return list.some((t) => t && t.start === sel.start && t.end === sel.end && t.forward === false);
    }, "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      const sel = props && props.selectionLayer;
      if (!sel || sel.start === -1) {
        if (typeof window !== "undefined" && window.toastr) window.toastr.warning("Please select a sequence region first");
        return;
      }
      const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const list = getT(props);
      const existing = list.find((t) => t && t.start === sel.start && t.end === sel.end && t.forward === false);
      if (existing) {
        props.deleteTranslation && props.deleteTranslation(existing.id || existing);
      } else {
        props.upsertTranslation && props.upsertTranslation({
          id: "sel_f_-1_" + sel.start + "_" + sel.end,
          start: sel.start,
          end: sel.end,
          forward: false,
          name: "Selection Frame -1"
        });
        props.annotationVisibilityShow && props.annotationVisibilityShow("translations");
      }
    }, "handler")
  },
  selSeq_frameRev2: {
    name: "Frame -2",
    isActive: /* @__PURE__ */ __name((props) => {
      const sel = props && props.selectionLayer;
      if (!sel || sel.start === -1) return false;
      const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
      const e = (sel.end - 1 + seqLen) % seqLen;
      const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const list = getT(props);
      return list.some((t) => t && t.start === sel.start && t.end === e && t.forward === false);
    }, "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      const sel = props && props.selectionLayer;
      if (!sel || sel.start === -1) {
        if (typeof window !== "undefined" && window.toastr) window.toastr.warning("Please select a sequence region first");
        return;
      }
      const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
      const e = (sel.end - 1 + seqLen) % seqLen;
      const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const list = getT(props);
      const existing = list.find((t) => t && t.start === sel.start && t.end === e && t.forward === false);
      if (existing) {
        props.deleteTranslation && props.deleteTranslation(existing.id || existing);
      } else {
        props.upsertTranslation && props.upsertTranslation({
          id: "sel_f_-2_" + sel.start + "_" + sel.end,
          start: sel.start,
          end: e,
          forward: false,
          name: "Selection Frame -2"
        });
        props.annotationVisibilityShow && props.annotationVisibilityShow("translations");
      }
    }, "handler")
  },
  selSeq_frameRev3: {
    name: "Frame -3",
    isActive: /* @__PURE__ */ __name((props) => {
      const sel = props && props.selectionLayer;
      if (!sel || sel.start === -1) return false;
      const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
      const e = (sel.end - 2 + seqLen) % seqLen;
      const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const list = getT(props);
      return list.some((t) => t && t.start === sel.start && t.end === e && t.forward === false);
    }, "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      const sel = props && props.selectionLayer;
      if (!sel || sel.start === -1) {
        if (typeof window !== "undefined" && window.toastr) window.toastr.warning("Please select a sequence region first");
        return;
      }
      const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
      const e = (sel.end - 2 + seqLen) % seqLen;
      const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const list = getT(props);
      const existing = list.find((t) => t && t.start === sel.start && t.end === e && t.forward === false);
      if (existing) {
        props.deleteTranslation && props.deleteTranslation(existing.id || existing);
      } else {
        props.upsertTranslation && props.upsertTranslation({
          id: "sel_f_-3_" + sel.start + "_" + sel.end,
          start: sel.start,
          end: e,
          forward: false,
          name: "Selection Frame -3"
        });
        props.annotationVisibilityShow && props.annotationVisibilityShow("translations");
      }
    }, "handler")
  },

  // Features Submenu Commands
  feat_allFrames: {
    name: "All Frames (CDS Features)",
    isActive: /* @__PURE__ */ __name((props) => !!(props.annotationVisibility && props.annotationVisibility.cdsFeatureTranslations), "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      if (!props.annotationVisibility.cdsFeatureTranslations) {
        props.annotationVisibilityShow("translations");
        props.annotationVisibilityShow("features");
      }
      props.annotationVisibilityToggle("cdsFeatureTranslations");
    }, "handler")
  },
  feat_allRevFrames: {
    name: "All Reverse Frames",
    isActive: /* @__PURE__ */ __name((props) => {
      const getF = (typeof _oveGetFeats === "function" ? _oveGetFeats : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.features) || (p && p.features) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const feats = getF(props);
      if (!feats.length) return false;
      const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const list = getT(props);
      return [-1, -2, -3].every((f) => feats.some((feat) => feat && list.some((t) => t && t.id === "feat_f_" + f + "_" + (feat.id || feat.name))));
    }, "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      const getF = (typeof _oveGetFeats === "function" ? _oveGetFeats : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.features) || (p && p.features) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const feats = getF(props).filter((f) => f && (f.type === "CDS" || f.type === "gene" || f.translation));
      if (!feats.length) {
        if (typeof window !== "undefined" && window.toastr) window.toastr.warning("No coding features found");
        return;
      }
      const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
      const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const list = getT(props);
      const allOn = [-1, -2, -3].every((f) => feats.some((feat) => feat && list.some((t) => t && t.id === "feat_f_" + f + "_" + (feat.id || feat.name))));
      if (allOn) {
        const ids = [];
        [-1, -2, -3].forEach((f) => feats.forEach((feat) => ids.push("feat_f_" + f + "_" + (feat.id || feat.name))));
        props.deleteTranslation && props.deleteTranslation(ids);
      } else {
        [-1, -2, -3].forEach((f) => {
          const off = Math.abs(f) - 1;
          feats.forEach((feat) => {
            const e = (feat.end - off + seqLen) % seqLen;
            props.upsertTranslation && props.upsertTranslation({
              id: "feat_f_" + f + "_" + (feat.id || feat.name),
              start: feat.start,
              end: e,
              forward: false,
              name: (feat.name || "CDS") + " (Frame " + f + ")"
            });
          });
        });
        props.annotationVisibilityShow && props.annotationVisibilityShow("translations");
        props.annotationVisibilityShow && props.annotationVisibilityShow("features");
      }
    }, "handler")
  },
  feat_frame1: {
    name: "Frame 1",
    isActive: /* @__PURE__ */ __name((props) => {
      const getF = (typeof _oveGetFeats === "function" ? _oveGetFeats : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.features) || (p && p.features) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const feats = getF(props);
      if (!feats.length) return false;
      const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const list = getT(props);
      return feats.some((feat) => feat && list.some((t) => t && t.id === "feat_f_1_" + (feat.id || feat.name)));
    }, "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      const getF = (typeof _oveGetFeats === "function" ? _oveGetFeats : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.features) || (p && p.features) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const feats = getF(props).filter((f) => f && (f.type === "CDS" || f.type === "gene" || f.translation));
      if (!feats.length) {
        if (typeof window !== "undefined" && window.toastr) window.toastr.warning("No coding features found");
        return;
      }
      const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const list = getT(props);
      const anyOn = feats.some((feat) => feat && list.some((t) => t && t.id === "feat_f_1_" + (feat.id || feat.name)));
      if (anyOn) {
        const ids = feats.map((feat) => "feat_f_1_" + (feat.id || feat.name));
        props.deleteTranslation && props.deleteTranslation(ids);
      } else {
        feats.forEach((feat) => {
          props.upsertTranslation && props.upsertTranslation({
            id: "feat_f_1_" + (feat.id || feat.name),
            start: feat.start,
            end: feat.end,
            forward: feat.forward !== false,
            name: (feat.name || "CDS") + " (Frame 1)"
          });
        });
        props.annotationVisibilityShow && props.annotationVisibilityShow("translations");
        props.annotationVisibilityShow && props.annotationVisibilityShow("features");
      }
    }, "handler")
  },
  feat_frame2: {
    name: "Frame 2",
    isActive: /* @__PURE__ */ __name((props) => {
      const getF = (typeof _oveGetFeats === "function" ? _oveGetFeats : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.features) || (p && p.features) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const feats = getF(props);
      if (!feats.length) return false;
      const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const list = getT(props);
      return feats.some((feat) => feat && list.some((t) => t && t.id === "feat_f_2_" + (feat.id || feat.name)));
    }, "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      const getF = (typeof _oveGetFeats === "function" ? _oveGetFeats : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.features) || (p && p.features) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const feats = getF(props).filter((f) => f && (f.type === "CDS" || f.type === "gene" || f.translation));
      if (!feats.length) {
        if (typeof window !== "undefined" && window.toastr) window.toastr.warning("No coding features found");
        return;
      }
      const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
      const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const list = getT(props);
      const anyOn = feats.some((feat) => feat && list.some((t) => t && t.id === "feat_f_2_" + (feat.id || feat.name)));
      if (anyOn) {
        const ids = feats.map((feat) => "feat_f_2_" + (feat.id || feat.name));
        props.deleteTranslation && props.deleteTranslation(ids);
      } else {
        feats.forEach((feat) => {
          const s = (feat.start + 1) % seqLen;
          props.upsertTranslation && props.upsertTranslation({
            id: "feat_f_2_" + (feat.id || feat.name),
            start: s,
            end: feat.end,
            forward: feat.forward !== false,
            name: (feat.name || "CDS") + " (Frame 2)"
          });
        });
        props.annotationVisibilityShow && props.annotationVisibilityShow("translations");
        props.annotationVisibilityShow && props.annotationVisibilityShow("features");
      }
    }, "handler")
  },
  feat_frame3: {
    name: "Frame 3",
    isActive: /* @__PURE__ */ __name((props) => {
      const getF = (typeof _oveGetFeats === "function" ? _oveGetFeats : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.features) || (p && p.features) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const feats = getF(props);
      if (!feats.length) return false;
      const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const list = getT(props);
      return feats.some((feat) => feat && list.some((t) => t && t.id === "feat_f_3_" + (feat.id || feat.name)));
    }, "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      const getF = (typeof _oveGetFeats === "function" ? _oveGetFeats : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.features) || (p && p.features) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const feats = getF(props).filter((f) => f && (f.type === "CDS" || f.type === "gene" || f.translation));
      if (!feats.length) {
        if (typeof window !== "undefined" && window.toastr) window.toastr.warning("No coding features found");
        return;
      }
      const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
      const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const list = getT(props);
      const anyOn = feats.some((feat) => feat && list.some((t) => t && t.id === "feat_f_3_" + (feat.id || feat.name)));
      if (anyOn) {
        const ids = feats.map((feat) => "feat_f_3_" + (feat.id || feat.name));
        props.deleteTranslation && props.deleteTranslation(ids);
      } else {
        feats.forEach((feat) => {
          const s = (feat.start + 2) % seqLen;
          props.upsertTranslation && props.upsertTranslation({
            id: "feat_f_3_" + (feat.id || feat.name),
            start: s,
            end: feat.end,
            forward: feat.forward !== false,
            name: (feat.name || "CDS") + " (Frame 3)"
          });
        });
        props.annotationVisibilityShow && props.annotationVisibilityShow("translations");
        props.annotationVisibilityShow && props.annotationVisibilityShow("features");
      }
    }, "handler")
  },
  feat_frameRev1: {
    name: "Frame -1",
    isActive: /* @__PURE__ */ __name((props) => {
      const getF = (typeof _oveGetFeats === "function" ? _oveGetFeats : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.features) || (p && p.features) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const feats = getF(props);
      if (!feats.length) return false;
      const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const list = getT(props);
      return feats.some((feat) => feat && list.some((t) => t && t.id === "feat_f_-1_" + (feat.id || feat.name)));
    }, "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      const getF = (typeof _oveGetFeats === "function" ? _oveGetFeats : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.features) || (p && p.features) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const feats = getF(props).filter((f) => f && (f.type === "CDS" || f.type === "gene" || f.translation));
      if (!feats.length) {
        if (typeof window !== "undefined" && window.toastr) window.toastr.warning("No coding features found");
        return;
      }
      const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const list = getT(props);
      const anyOn = feats.some((feat) => feat && list.some((t) => t && t.id === "feat_f_-1_" + (feat.id || feat.name)));
      if (anyOn) {
        const ids = feats.map((feat) => "feat_f_-1_" + (feat.id || feat.name));
        props.deleteTranslation && props.deleteTranslation(ids);
      } else {
        feats.forEach((feat) => {
          props.upsertTranslation && props.upsertTranslation({
            id: "feat_f_-1_" + (feat.id || feat.name),
            start: feat.start,
            end: feat.end,
            forward: false,
            name: (feat.name || "CDS") + " (Frame -1)"
          });
        });
        props.annotationVisibilityShow && props.annotationVisibilityShow("translations");
        props.annotationVisibilityShow && props.annotationVisibilityShow("features");
      }
    }, "handler")
  },
  feat_frameRev2: {
    name: "Frame -2",
    isActive: /* @__PURE__ */ __name((props) => {
      const getF = (typeof _oveGetFeats === "function" ? _oveGetFeats : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.features) || (p && p.features) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const feats = getF(props);
      if (!feats.length) return false;
      const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const list = getT(props);
      return feats.some((feat) => feat && list.some((t) => t && t.id === "feat_f_-2_" + (feat.id || feat.name)));
    }, "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      const getF = (typeof _oveGetFeats === "function" ? _oveGetFeats : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.features) || (p && p.features) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const feats = getF(props).filter((f) => f && (f.type === "CDS" || f.type === "gene" || f.translation));
      if (!feats.length) {
        if (typeof window !== "undefined" && window.toastr) window.toastr.warning("No coding features found");
        return;
      }
      const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
      const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const list = getT(props);
      const anyOn = feats.some((feat) => feat && list.some((t) => t && t.id === "feat_f_-2_" + (feat.id || feat.name)));
      if (anyOn) {
        const ids = feats.map((feat) => "feat_f_-2_" + (feat.id || feat.name));
        props.deleteTranslation && props.deleteTranslation(ids);
      } else {
        feats.forEach((feat) => {
          const e = (feat.end - 1 + seqLen) % seqLen;
          props.upsertTranslation && props.upsertTranslation({
            id: "feat_f_-2_" + (feat.id || feat.name),
            start: feat.start,
            end: e,
            forward: false,
            name: (feat.name || "CDS") + " (Frame -2)"
          });
        });
        props.annotationVisibilityShow && props.annotationVisibilityShow("translations");
        props.annotationVisibilityShow && props.annotationVisibilityShow("features");
      }
    }, "handler")
  },
  feat_frameRev3: {
    name: "Frame -3",
    isActive: /* @__PURE__ */ __name((props) => {
      const getF = (typeof _oveGetFeats === "function" ? _oveGetFeats : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.features) || (p && p.features) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const feats = getF(props);
      if (!feats.length) return false;
      const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const list = getT(props);
      return feats.some((feat) => feat && list.some((t) => t && t.id === "feat_f_-3_" + (feat.id || feat.name)));
    }, "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      const getF = (typeof _oveGetFeats === "function" ? _oveGetFeats : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.features) || (p && p.features) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const feats = getF(props).filter((f) => f && (f.type === "CDS" || f.type === "gene" || f.translation));
      if (!feats.length) {
        if (typeof window !== "undefined" && window.toastr) window.toastr.warning("No coding features found");
        return;
      }
      const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
      const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
        const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
        return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
      });
      const list = getT(props);
      const anyOn = feats.some((feat) => feat && list.some((t) => t && t.id === "feat_f_-3_" + (feat.id || feat.name)));
      if (anyOn) {
        const ids = feats.map((feat) => "feat_f_-3_" + (feat.id || feat.name));
        props.deleteTranslation && props.deleteTranslation(ids);
      } else {
        feats.forEach((feat) => {
          const e = (feat.end - 2 + seqLen) % seqLen;
          props.upsertTranslation && props.upsertTranslation({
            id: "feat_f_-3_" + (feat.id || feat.name),
            start: feat.start,
            end: e,
            forward: false,
            name: (feat.name || "CDS") + " (Frame -3)"
          });
        });
        props.annotationVisibilityShow && props.annotationVisibilityShow("translations");
        props.annotationVisibilityShow && props.annotationVisibilityShow("features");
      }
    }, "handler")
  },

  // Dynamic Direct Frame Commands: Automatically dispatches to whichever option is selected!
  sequenceAA_allFrames: {
    name: "All Frames",
    isActive: /* @__PURE__ */ __name((props) => {
      const getTgt = (typeof _oveGetTarget === "function" ? _oveGetTarget : (p) => {
        const ed = (p && p.editorName) || "default";
        if (typeof window !== "undefined" && window._oveActiveTranslationTarget && window._oveActiveTranslationTarget[ed]) return window._oveActiveTranslationTarget[ed];
        return (p && p.selectionLayer && p.selectionLayer.start > -1) ? "selectedSequence" : "fullSequence";
      });
      const target = getTgt(props);
      if (target === "selectedSequence") {
        const sel = props && props.selectionLayer;
        if (!sel || sel.start === -1) return false;
        const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const list = getT(props);
        const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
        return [1, 2, 3].every((f) => {
          const off = f - 1;
          const s = (sel.start + off) % seqLen;
          return list.some((t) => t && t.start === s && t.end === sel.end && t.forward !== false);
        });
      }
      if (target === "features") {
        return !!(props.annotationVisibility && props.annotationVisibility.cdsFeatureTranslations);
      }
      return !!(props.frameTranslations && props.frameTranslations["1"] && props.frameTranslations["2"] && props.frameTranslations["3"]);
    }, "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      const getTgt = (typeof _oveGetTarget === "function" ? _oveGetTarget : (p) => {
        const ed = (p && p.editorName) || "default";
        if (typeof window !== "undefined" && window._oveActiveTranslationTarget && window._oveActiveTranslationTarget[ed]) return window._oveActiveTranslationTarget[ed];
        return (p && p.selectionLayer && p.selectionLayer.start > -1) ? "selectedSequence" : "fullSequence";
      });
      const target = getTgt(props);
      if (target === "selectedSequence") {
        const sel = props && props.selectionLayer;
        if (!sel || sel.start === -1) {
          if (typeof window !== "undefined" && window.toastr) window.toastr.warning("Please select a sequence region first");
          return;
        }
        const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
        const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const list = getT(props);
        const allOn = [1, 2, 3].every((f) => {
          const off = f - 1;
          const s = (sel.start + off) % seqLen;
          return list.some((t) => t && t.start === s && t.end === sel.end && t.forward !== false);
        });
        if (allOn) {
          const ids = [1, 2, 3].map((f) => "sel_f_" + f + "_" + sel.start + "_" + sel.end);
          props.deleteTranslation && props.deleteTranslation(ids);
        } else {
          [1, 2, 3].forEach((f) => {
            const off = f - 1;
            const s = (sel.start + off) % seqLen;
            props.upsertTranslation && props.upsertTranslation({
              id: "sel_f_" + f + "_" + sel.start + "_" + sel.end,
              start: s,
              end: sel.end,
              forward: true,
              name: "Selection Frame " + f
            });
          });
          props.annotationVisibilityShow && props.annotationVisibilityShow("translations");
        }
      } else if (target === "features") {
        if (!props.annotationVisibility.cdsFeatureTranslations) {
          props.annotationVisibilityShow("translations");
          props.annotationVisibilityShow("features");
        }
        props.annotationVisibilityToggle("cdsFeatureTranslations");
      } else {
        if (props.frameTranslations["1"] && props.frameTranslations["2"] && props.frameTranslations["3"]) {
          props.frameTranslationToggleOff("1");
          props.frameTranslationToggleOff("2");
          props.frameTranslationToggleOff("3");
        } else {
          props.annotationVisibilityShow("translations");
          props.frameTranslationToggleOn("1");
          props.frameTranslationToggleOn("2");
          props.frameTranslationToggleOn("3");
        }
      }
    }, "handler")
  },
  sequenceAAReverse_allFrames: {
    isHidden: isProtein,
    name: "All Reverse Frames",
    isActive: /* @__PURE__ */ __name((props) => {
      const getTgt = (typeof _oveGetTarget === "function" ? _oveGetTarget : (p) => {
        const ed = (p && p.editorName) || "default";
        if (typeof window !== "undefined" && window._oveActiveTranslationTarget && window._oveActiveTranslationTarget[ed]) return window._oveActiveTranslationTarget[ed];
        return (p && p.selectionLayer && p.selectionLayer.start > -1) ? "selectedSequence" : "fullSequence";
      });
      const target = getTgt(props);
      if (target === "selectedSequence") {
        const sel = props && props.selectionLayer;
        if (!sel || sel.start === -1) return false;
        const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const list = getT(props);
        const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
        return [-1, -2, -3].every((f) => {
          const off = Math.abs(f) - 1;
          const e = (sel.end - off + seqLen) % seqLen;
          return list.some((t) => t && t.start === sel.start && t.end === e && t.forward === false);
        });
      }
      if (target === "features") {
        const getF = (typeof _oveGetFeats === "function" ? _oveGetFeats : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.features) || (p && p.features) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const feats = getF(props);
        if (!feats.length) return false;
        const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const list = getT(props);
        return [-1, -2, -3].every((f) => feats.some((feat) => feat && list.some((t) => t && t.id === "feat_f_" + f + "_" + (feat.id || feat.name))));
      }
      return !!(props.frameTranslations && props.frameTranslations["-1"] && props.frameTranslations["-2"] && props.frameTranslations["-3"]);
    }, "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      const getTgt = (typeof _oveGetTarget === "function" ? _oveGetTarget : (p) => {
        const ed = (p && p.editorName) || "default";
        if (typeof window !== "undefined" && window._oveActiveTranslationTarget && window._oveActiveTranslationTarget[ed]) return window._oveActiveTranslationTarget[ed];
        return (p && p.selectionLayer && p.selectionLayer.start > -1) ? "selectedSequence" : "fullSequence";
      });
      const target = getTgt(props);
      if (target === "selectedSequence") {
        const sel = props && props.selectionLayer;
        if (!sel || sel.start === -1) {
          if (typeof window !== "undefined" && window.toastr) window.toastr.warning("Please select a sequence region first");
          return;
        }
        const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
        const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const list = getT(props);
        const allOn = [-1, -2, -3].every((f) => {
          const off = Math.abs(f) - 1;
          const e = (sel.end - off + seqLen) % seqLen;
          return list.some((t) => t && t.start === sel.start && t.end === e && t.forward === false);
        });
        if (allOn) {
          const ids = [-1, -2, -3].map((f) => "sel_f_" + f + "_" + sel.start + "_" + sel.end);
          props.deleteTranslation && props.deleteTranslation(ids);
        } else {
          [-1, -2, -3].forEach((f) => {
            const off = Math.abs(f) - 1;
            const e = (sel.end - off + seqLen) % seqLen;
            props.upsertTranslation && props.upsertTranslation({
              id: "sel_f_" + f + "_" + sel.start + "_" + sel.end,
              start: sel.start,
              end: e,
              forward: false,
              name: "Selection Frame " + f
            });
          });
          props.annotationVisibilityShow && props.annotationVisibilityShow("translations");
        }
      } else if (target === "features") {
        const getF = (typeof _oveGetFeats === "function" ? _oveGetFeats : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.features) || (p && p.features) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const feats = getF(props).filter((f) => f && (f.type === "CDS" || f.type === "gene" || f.translation));
        if (!feats.length) {
          if (typeof window !== "undefined" && window.toastr) window.toastr.warning("No coding features found");
          return;
        }
        const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
        const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const list = getT(props);
        const allOn = [-1, -2, -3].every((f) => feats.some((feat) => feat && list.some((t) => t && t.id === "feat_f_" + f + "_" + (feat.id || feat.name))));
        if (allOn) {
          const ids = [];
          [-1, -2, -3].forEach((f) => feats.forEach((feat) => ids.push("feat_f_" + f + "_" + (feat.id || feat.name))));
          props.deleteTranslation && props.deleteTranslation(ids);
        } else {
          [-1, -2, -3].forEach((f) => {
            const off = Math.abs(f) - 1;
            feats.forEach((feat) => {
              const e = (feat.end - off + seqLen) % seqLen;
              props.upsertTranslation && props.upsertTranslation({
                id: "feat_f_" + f + "_" + (feat.id || feat.name),
                start: feat.start,
                end: e,
                forward: false,
                name: (feat.name || "CDS") + " (Frame " + f + ")"
              });
            });
          });
          props.annotationVisibilityShow && props.annotationVisibilityShow("translations");
          props.annotationVisibilityShow && props.annotationVisibilityShow("features");
        }
      } else {
        if (props.frameTranslations["-1"] && props.frameTranslations["-2"] && props.frameTranslations["-3"]) {
          props.frameTranslationToggleOff("-1");
          props.frameTranslationToggleOff("-2");
          props.frameTranslationToggleOff("-3");
        } else {
          props.annotationVisibilityShow("translations");
          props.frameTranslationToggleOn("-1");
          props.frameTranslationToggleOn("-2");
          props.frameTranslationToggleOn("-3");
        }
      }
    }, "handler")
  },
  sequenceAA_frame1: {
    name: "Frame 1",
    isActive: /* @__PURE__ */ __name((props) => {
      const getTgt = (typeof _oveGetTarget === "function" ? _oveGetTarget : (p) => {
        const ed = (p && p.editorName) || "default";
        if (typeof window !== "undefined" && window._oveActiveTranslationTarget && window._oveActiveTranslationTarget[ed]) return window._oveActiveTranslationTarget[ed];
        return (p && p.selectionLayer && p.selectionLayer.start > -1) ? "selectedSequence" : "fullSequence";
      });
      const target = getTgt(props);
      if (target === "selectedSequence") {
        const sel = props && props.selectionLayer;
        if (!sel || sel.start === -1) return false;
        const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const list = getT(props);
        return list.some((t) => t && t.start === sel.start && t.end === sel.end && t.forward !== false);
      }
      if (target === "features") {
        const getF = (typeof _oveGetFeats === "function" ? _oveGetFeats : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.features) || (p && p.features) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const feats = getF(props);
        if (!feats.length) return false;
        const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const list = getT(props);
        return feats.some((feat) => feat && list.some((t) => t && t.id === "feat_f_1_" + (feat.id || feat.name)));
      }
      return !!(props.frameTranslations && props.frameTranslations["1"]);
    }, "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      const getTgt = (typeof _oveGetTarget === "function" ? _oveGetTarget : (p) => {
        const ed = (p && p.editorName) || "default";
        if (typeof window !== "undefined" && window._oveActiveTranslationTarget && window._oveActiveTranslationTarget[ed]) return window._oveActiveTranslationTarget[ed];
        return (p && p.selectionLayer && p.selectionLayer.start > -1) ? "selectedSequence" : "fullSequence";
      });
      const target = getTgt(props);
      if (target === "selectedSequence") {
        const sel = props && props.selectionLayer;
        if (!sel || sel.start === -1) {
          if (typeof window !== "undefined" && window.toastr) window.toastr.warning("Please select a sequence region first");
          return;
        }
        const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const list = getT(props);
        const existing = list.find((t) => t && t.start === sel.start && t.end === sel.end && t.forward !== false);
        if (existing) {
          props.deleteTranslation && props.deleteTranslation(existing.id || existing);
        } else {
          props.upsertTranslation && props.upsertTranslation({
            id: "sel_f_1_" + sel.start + "_" + sel.end,
            start: sel.start,
            end: sel.end,
            forward: true,
            name: "Selection Frame 1"
          });
          props.annotationVisibilityShow && props.annotationVisibilityShow("translations");
        }
      } else if (target === "features") {
        const getF = (typeof _oveGetFeats === "function" ? _oveGetFeats : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.features) || (p && p.features) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const feats = getF(props).filter((f) => f && (f.type === "CDS" || f.type === "gene" || f.translation));
        if (!feats.length) {
          if (typeof window !== "undefined" && window.toastr) window.toastr.warning("No coding features found");
          return;
        }
        const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const list = getT(props);
        const anyOn = feats.some((feat) => feat && list.some((t) => t && t.id === "feat_f_1_" + (feat.id || feat.name)));
        if (anyOn) {
          const ids = feats.map((feat) => "feat_f_1_" + (feat.id || feat.name));
          props.deleteTranslation && props.deleteTranslation(ids);
        } else {
          feats.forEach((feat) => {
            props.upsertTranslation && props.upsertTranslation({
              id: "feat_f_1_" + (feat.id || feat.name),
              start: feat.start,
              end: feat.end,
              forward: feat.forward !== false,
              name: (feat.name || "CDS") + " (Frame 1)"
            });
          });
          props.annotationVisibilityShow && props.annotationVisibilityShow("translations");
          props.annotationVisibilityShow && props.annotationVisibilityShow("features");
        }
      } else {
        if (!props.frameTranslations["1"]) props.annotationVisibilityShow("translations");
        props.frameTranslationToggle("1");
      }
    }, "handler")
  },
  sequenceAA_frame2: {
    name: "Frame 2",
    isActive: /* @__PURE__ */ __name((props) => {
      const getTgt = (typeof _oveGetTarget === "function" ? _oveGetTarget : (p) => {
        const ed = (p && p.editorName) || "default";
        if (typeof window !== "undefined" && window._oveActiveTranslationTarget && window._oveActiveTranslationTarget[ed]) return window._oveActiveTranslationTarget[ed];
        return (p && p.selectionLayer && p.selectionLayer.start > -1) ? "selectedSequence" : "fullSequence";
      });
      const target = getTgt(props);
      if (target === "selectedSequence") {
        const sel = props && props.selectionLayer;
        if (!sel || sel.start === -1) return false;
        const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
        const s = (sel.start + 1) % seqLen;
        const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const list = getT(props);
        return list.some((t) => t && t.start === s && t.end === sel.end && t.forward !== false);
      }
      if (target === "features") {
        const getF = (typeof _oveGetFeats === "function" ? _oveGetFeats : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.features) || (p && p.features) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const feats = getF(props);
        if (!feats.length) return false;
        const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const list = getT(props);
        return feats.some((feat) => feat && list.some((t) => t && t.id === "feat_f_2_" + (feat.id || feat.name)));
      }
      return !!(props.frameTranslations && props.frameTranslations["2"]);
    }, "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      const getTgt = (typeof _oveGetTarget === "function" ? _oveGetTarget : (p) => {
        const ed = (p && p.editorName) || "default";
        if (typeof window !== "undefined" && window._oveActiveTranslationTarget && window._oveActiveTranslationTarget[ed]) return window._oveActiveTranslationTarget[ed];
        return (p && p.selectionLayer && p.selectionLayer.start > -1) ? "selectedSequence" : "fullSequence";
      });
      const target = getTgt(props);
      if (target === "selectedSequence") {
        const sel = props && props.selectionLayer;
        if (!sel || sel.start === -1) {
          if (typeof window !== "undefined" && window.toastr) window.toastr.warning("Please select a sequence region first");
          return;
        }
        const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
        const s = (sel.start + 1) % seqLen;
        const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const list = getT(props);
        const existing = list.find((t) => t && t.start === s && t.end === sel.end && t.forward !== false);
        if (existing) {
          props.deleteTranslation && props.deleteTranslation(existing.id || existing);
        } else {
          props.upsertTranslation && props.upsertTranslation({
            id: "sel_f_2_" + sel.start + "_" + sel.end,
            start: s,
            end: sel.end,
            forward: true,
            name: "Selection Frame 2"
          });
          props.annotationVisibilityShow && props.annotationVisibilityShow("translations");
        }
      } else if (target === "features") {
        const getF = (typeof _oveGetFeats === "function" ? _oveGetFeats : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.features) || (p && p.features) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const feats = getF(props).filter((f) => f && (f.type === "CDS" || f.type === "gene" || f.translation));
        if (!feats.length) {
          if (typeof window !== "undefined" && window.toastr) window.toastr.warning("No coding features found");
          return;
        }
        const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
        const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const list = getT(props);
        const anyOn = feats.some((feat) => feat && list.some((t) => t && t.id === "feat_f_2_" + (feat.id || feat.name)));
        if (anyOn) {
          const ids = feats.map((feat) => "feat_f_2_" + (feat.id || feat.name));
          props.deleteTranslation && props.deleteTranslation(ids);
        } else {
          feats.forEach((feat) => {
            const s = (feat.start + 1) % seqLen;
            props.upsertTranslation && props.upsertTranslation({
              id: "feat_f_2_" + (feat.id || feat.name),
              start: s,
              end: feat.end,
              forward: feat.forward !== false,
              name: (feat.name || "CDS") + " (Frame 2)"
            });
          });
          props.annotationVisibilityShow && props.annotationVisibilityShow("translations");
          props.annotationVisibilityShow && props.annotationVisibilityShow("features");
        }
      } else {
        if (!props.frameTranslations["2"]) props.annotationVisibilityShow("translations");
        props.frameTranslationToggle("2");
      }
    }, "handler")
  },
  sequenceAA_frame3: {
    name: "Frame 3",
    isActive: /* @__PURE__ */ __name((props) => {
      const getTgt = (typeof _oveGetTarget === "function" ? _oveGetTarget : (p) => {
        const ed = (p && p.editorName) || "default";
        if (typeof window !== "undefined" && window._oveActiveTranslationTarget && window._oveActiveTranslationTarget[ed]) return window._oveActiveTranslationTarget[ed];
        return (p && p.selectionLayer && p.selectionLayer.start > -1) ? "selectedSequence" : "fullSequence";
      });
      const target = getTgt(props);
      if (target === "selectedSequence") {
        const sel = props && props.selectionLayer;
        if (!sel || sel.start === -1) return false;
        const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
        const s = (sel.start + 2) % seqLen;
        const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const list = getT(props);
        return list.some((t) => t && t.start === s && t.end === sel.end && t.forward !== false);
      }
      if (target === "features") {
        const getF = (typeof _oveGetFeats === "function" ? _oveGetFeats : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.features) || (p && p.features) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const feats = getF(props);
        if (!feats.length) return false;
        const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const list = getT(props);
        return feats.some((feat) => feat && list.some((t) => t && t.id === "feat_f_3_" + (feat.id || feat.name)));
      }
      return !!(props.frameTranslations && props.frameTranslations["3"]);
    }, "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      const getTgt = (typeof _oveGetTarget === "function" ? _oveGetTarget : (p) => {
        const ed = (p && p.editorName) || "default";
        if (typeof window !== "undefined" && window._oveActiveTranslationTarget && window._oveActiveTranslationTarget[ed]) return window._oveActiveTranslationTarget[ed];
        return (p && p.selectionLayer && p.selectionLayer.start > -1) ? "selectedSequence" : "fullSequence";
      });
      const target = getTgt(props);
      if (target === "selectedSequence") {
        const sel = props && props.selectionLayer;
        if (!sel || sel.start === -1) {
          if (typeof window !== "undefined" && window.toastr) window.toastr.warning("Please select a sequence region first");
          return;
        }
        const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
        const s = (sel.start + 2) % seqLen;
        const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const list = getT(props);
        const existing = list.find((t) => t && t.start === s && t.end === sel.end && t.forward !== false);
        if (existing) {
          props.deleteTranslation && props.deleteTranslation(existing.id || existing);
        } else {
          props.upsertTranslation && props.upsertTranslation({
            id: "sel_f_3_" + sel.start + "_" + sel.end,
            start: s,
            end: sel.end,
            forward: true,
            name: "Selection Frame 3"
          });
          props.annotationVisibilityShow && props.annotationVisibilityShow("translations");
        }
      } else if (target === "features") {
        const getF = (typeof _oveGetFeats === "function" ? _oveGetFeats : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.features) || (p && p.features) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const feats = getF(props).filter((f) => f && (f.type === "CDS" || f.type === "gene" || f.translation));
        if (!feats.length) {
          if (typeof window !== "undefined" && window.toastr) window.toastr.warning("No coding features found");
          return;
        }
        const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
        const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const list = getT(props);
        const anyOn = feats.some((feat) => feat && list.some((t) => t && t.id === "feat_f_3_" + (feat.id || feat.name)));
        if (anyOn) {
          const ids = feats.map((feat) => "feat_f_3_" + (feat.id || feat.name));
          props.deleteTranslation && props.deleteTranslation(ids);
        } else {
          feats.forEach((feat) => {
            const s = (feat.start + 2) % seqLen;
            props.upsertTranslation && props.upsertTranslation({
              id: "feat_f_3_" + (feat.id || feat.name),
              start: s,
              end: feat.end,
              forward: feat.forward !== false,
              name: (feat.name || "CDS") + " (Frame 3)"
            });
          });
          props.annotationVisibilityShow && props.annotationVisibilityShow("translations");
          props.annotationVisibilityShow && props.annotationVisibilityShow("features");
        }
      } else {
        if (!props.frameTranslations["3"]) props.annotationVisibilityShow("translations");
        props.frameTranslationToggle("3");
      }
    }, "handler")
  },
  sequenceAAReverse_frame1: {
    name: "Frame -1",
    isActive: /* @__PURE__ */ __name((props) => {
      const getTgt = (typeof _oveGetTarget === "function" ? _oveGetTarget : (p) => {
        const ed = (p && p.editorName) || "default";
        if (typeof window !== "undefined" && window._oveActiveTranslationTarget && window._oveActiveTranslationTarget[ed]) return window._oveActiveTranslationTarget[ed];
        return (p && p.selectionLayer && p.selectionLayer.start > -1) ? "selectedSequence" : "fullSequence";
      });
      const target = getTgt(props);
      if (target === "selectedSequence") {
        const sel = props && props.selectionLayer;
        if (!sel || sel.start === -1) return false;
        const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const list = getT(props);
        return list.some((t) => t && t.start === sel.start && t.end === sel.end && t.forward === false);
      }
      if (target === "features") {
        const getF = (typeof _oveGetFeats === "function" ? _oveGetFeats : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.features) || (p && p.features) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const feats = getF(props);
        if (!feats.length) return false;
        const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const list = getT(props);
        return feats.some((feat) => feat && list.some((t) => t && t.id === "feat_f_-1_" + (feat.id || feat.name)));
      }
      return !!(props.frameTranslations && props.frameTranslations["-1"]);
    }, "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      const getTgt = (typeof _oveGetTarget === "function" ? _oveGetTarget : (p) => {
        const ed = (p && p.editorName) || "default";
        if (typeof window !== "undefined" && window._oveActiveTranslationTarget && window._oveActiveTranslationTarget[ed]) return window._oveActiveTranslationTarget[ed];
        return (p && p.selectionLayer && p.selectionLayer.start > -1) ? "selectedSequence" : "fullSequence";
      });
      const target = getTgt(props);
      if (target === "selectedSequence") {
        const sel = props && props.selectionLayer;
        if (!sel || sel.start === -1) {
          if (typeof window !== "undefined" && window.toastr) window.toastr.warning("Please select a sequence region first");
          return;
        }
        const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const list = getT(props);
        const existing = list.find((t) => t && t.start === sel.start && t.end === sel.end && t.forward === false);
        if (existing) {
          props.deleteTranslation && props.deleteTranslation(existing.id || existing);
        } else {
          props.upsertTranslation && props.upsertTranslation({
            id: "sel_f_-1_" + sel.start + "_" + sel.end,
            start: sel.start,
            end: sel.end,
            forward: false,
            name: "Selection Frame -1"
          });
          props.annotationVisibilityShow && props.annotationVisibilityShow("translations");
        }
      } else if (target === "features") {
        const getF = (typeof _oveGetFeats === "function" ? _oveGetFeats : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.features) || (p && p.features) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const feats = getF(props).filter((f) => f && (f.type === "CDS" || f.type === "gene" || f.translation));
        if (!feats.length) {
          if (typeof window !== "undefined" && window.toastr) window.toastr.warning("No coding features found");
          return;
        }
        const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const list = getT(props);
        const anyOn = feats.some((feat) => feat && list.some((t) => t && t.id === "feat_f_-1_" + (feat.id || feat.name)));
        if (anyOn) {
          const ids = feats.map((feat) => "feat_f_-1_" + (feat.id || feat.name));
          props.deleteTranslation && props.deleteTranslation(ids);
        } else {
          feats.forEach((feat) => {
            props.upsertTranslation && props.upsertTranslation({
              id: "feat_f_-1_" + (feat.id || feat.name),
              start: feat.start,
              end: feat.end,
              forward: false,
              name: (feat.name || "CDS") + " (Frame -1)"
            });
          });
          props.annotationVisibilityShow && props.annotationVisibilityShow("translations");
          props.annotationVisibilityShow && props.annotationVisibilityShow("features");
        }
      } else {
        if (!props.frameTranslations["-1"]) props.annotationVisibilityShow("translations");
        props.frameTranslationToggle("-1");
      }
    }, "handler")
  },
  sequenceAAReverse_frame2: {
    name: "Frame -2",
    isActive: /* @__PURE__ */ __name((props) => {
      const getTgt = (typeof _oveGetTarget === "function" ? _oveGetTarget : (p) => {
        const ed = (p && p.editorName) || "default";
        if (typeof window !== "undefined" && window._oveActiveTranslationTarget && window._oveActiveTranslationTarget[ed]) return window._oveActiveTranslationTarget[ed];
        return (p && p.selectionLayer && p.selectionLayer.start > -1) ? "selectedSequence" : "fullSequence";
      });
      const target = getTgt(props);
      if (target === "selectedSequence") {
        const sel = props && props.selectionLayer;
        if (!sel || sel.start === -1) return false;
        const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
        const e = (sel.end - 1 + seqLen) % seqLen;
        const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const list = getT(props);
        return list.some((t) => t && t.start === sel.start && t.end === e && t.forward === false);
      }
      if (target === "features") {
        const getF = (typeof _oveGetFeats === "function" ? _oveGetFeats : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.features) || (p && p.features) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const feats = getF(props);
        if (!feats.length) return false;
        const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const list = getT(props);
        return feats.some((feat) => feat && list.some((t) => t && t.id === "feat_f_-2_" + (feat.id || feat.name)));
      }
      return !!(props.frameTranslations && props.frameTranslations["-2"]);
    }, "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      const getTgt = (typeof _oveGetTarget === "function" ? _oveGetTarget : (p) => {
        const ed = (p && p.editorName) || "default";
        if (typeof window !== "undefined" && window._oveActiveTranslationTarget && window._oveActiveTranslationTarget[ed]) return window._oveActiveTranslationTarget[ed];
        return (p && p.selectionLayer && p.selectionLayer.start > -1) ? "selectedSequence" : "fullSequence";
      });
      const target = getTgt(props);
      if (target === "selectedSequence") {
        const sel = props && props.selectionLayer;
        if (!sel || sel.start === -1) {
          if (typeof window !== "undefined" && window.toastr) window.toastr.warning("Please select a sequence region first");
          return;
        }
        const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
        const e = (sel.end - 1 + seqLen) % seqLen;
        const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const list = getT(props);
        const existing = list.find((t) => t && t.start === sel.start && t.end === e && t.forward === false);
        if (existing) {
          props.deleteTranslation && props.deleteTranslation(existing.id || existing);
        } else {
          props.upsertTranslation && props.upsertTranslation({
            id: "sel_f_-2_" + sel.start + "_" + sel.end,
            start: sel.start,
            end: e,
            forward: false,
            name: "Selection Frame -2"
          });
          props.annotationVisibilityShow && props.annotationVisibilityShow("translations");
        }
      } else if (target === "features") {
        const getF = (typeof _oveGetFeats === "function" ? _oveGetFeats : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.features) || (p && p.features) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const feats = getF(props).filter((f) => f && (f.type === "CDS" || f.type === "gene" || f.translation));
        if (!feats.length) {
          if (typeof window !== "undefined" && window.toastr) window.toastr.warning("No coding features found");
          return;
        }
        const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
        const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const list = getT(props);
        const anyOn = feats.some((feat) => feat && list.some((t) => t && t.id === "feat_f_-2_" + (feat.id || feat.name)));
        if (anyOn) {
          const ids = feats.map((feat) => "feat_f_-2_" + (feat.id || feat.name));
          props.deleteTranslation && props.deleteTranslation(ids);
        } else {
          feats.forEach((feat) => {
            const e = (feat.end - 1 + seqLen) % seqLen;
            props.upsertTranslation && props.upsertTranslation({
              id: "feat_f_-2_" + (feat.id || feat.name),
              start: feat.start,
              end: e,
              forward: false,
              name: (feat.name || "CDS") + " (Frame -2)"
            });
          });
          props.annotationVisibilityShow && props.annotationVisibilityShow("translations");
          props.annotationVisibilityShow && props.annotationVisibilityShow("features");
        }
      } else {
        if (!props.frameTranslations["-2"]) props.annotationVisibilityShow("translations");
        props.frameTranslationToggle("-2");
      }
    }, "handler")
  },
  sequenceAAReverse_frame3: {
    name: "Frame -3",
    isActive: /* @__PURE__ */ __name((props) => {
      const getTgt = (typeof _oveGetTarget === "function" ? _oveGetTarget : (p) => {
        const ed = (p && p.editorName) || "default";
        if (typeof window !== "undefined" && window._oveActiveTranslationTarget && window._oveActiveTranslationTarget[ed]) return window._oveActiveTranslationTarget[ed];
        return (p && p.selectionLayer && p.selectionLayer.start > -1) ? "selectedSequence" : "fullSequence";
      });
      const target = getTgt(props);
      if (target === "selectedSequence") {
        const sel = props && props.selectionLayer;
        if (!sel || sel.start === -1) return false;
        const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
        const e = (sel.end - 2 + seqLen) % seqLen;
        const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const list = getT(props);
        return list.some((t) => t && t.start === sel.start && t.end === e && t.forward === false);
      }
      if (target === "features") {
        const getF = (typeof _oveGetFeats === "function" ? _oveGetFeats : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.features) || (p && p.features) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const feats = getF(props);
        if (!feats.length) return false;
        const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const list = getT(props);
        return feats.some((feat) => feat && list.some((t) => t && t.id === "feat_f_-3_" + (feat.id || feat.name)));
      }
      return !!(props.frameTranslations && props.frameTranslations["-3"]);
    }, "isActive"),
    handler: /* @__PURE__ */ __name((props) => {
      const getTgt = (typeof _oveGetTarget === "function" ? _oveGetTarget : (p) => {
        const ed = (p && p.editorName) || "default";
        if (typeof window !== "undefined" && window._oveActiveTranslationTarget && window._oveActiveTranslationTarget[ed]) return window._oveActiveTranslationTarget[ed];
        return (p && p.selectionLayer && p.selectionLayer.start > -1) ? "selectedSequence" : "fullSequence";
      });
      const target = getTgt(props);
      if (target === "selectedSequence") {
        const sel = props && props.selectionLayer;
        if (!sel || sel.start === -1) {
          if (typeof window !== "undefined" && window.toastr) window.toastr.warning("Please select a sequence region first");
          return;
        }
        const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
        const e = (sel.end - 2 + seqLen) % seqLen;
        const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const list = getT(props);
        const existing = list.find((t) => t && t.start === sel.start && t.end === e && t.forward === false);
        if (existing) {
          props.deleteTranslation && props.deleteTranslation(existing.id || existing);
        } else {
          props.upsertTranslation && props.upsertTranslation({
            id: "sel_f_-3_" + sel.start + "_" + sel.end,
            start: sel.start,
            end: e,
            forward: false,
            name: "Selection Frame -3"
          });
          props.annotationVisibilityShow && props.annotationVisibilityShow("translations");
        }
      } else if (target === "features") {
        const getF = (typeof _oveGetFeats === "function" ? _oveGetFeats : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.features) || (p && p.features) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const feats = getF(props).filter((f) => f && (f.type === "CDS" || f.type === "gene" || f.translation));
        if (!feats.length) {
          if (typeof window !== "undefined" && window.toastr) window.toastr.warning("No coding features found");
          return;
        }
        const seqLen = (props.sequenceData && props.sequenceData.sequence && props.sequenceData.sequence.length) || (props.sequenceLength || 1);
        const getT = (typeof _oveGetTrans === "function" ? _oveGetTrans : (p) => {
          const raw = (p && p.sequenceData && p.sequenceData.translations) || (p && p.translations) || [];
          return (Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : [])).filter(Boolean);
        });
        const list = getT(props);
        const anyOn = feats.some((feat) => feat && list.some((t) => t && t.id === "feat_f_-3_" + (feat.id || feat.name)));
        if (anyOn) {
          const ids = feats.map((feat) => "feat_f_-3_" + (feat.id || feat.name));
          props.deleteTranslation && props.deleteTranslation(ids);
        } else {
          feats.forEach((feat) => {
            const e = (feat.end - 2 + seqLen) % seqLen;
            props.upsertTranslation && props.upsertTranslation({
              id: "feat_f_-3_" + (feat.id || feat.name),
              start: feat.start,
              end: e,
              forward: false,
              name: (feat.name || "CDS") + " (Frame -3)"
            });
          });
          props.annotationVisibilityShow && props.annotationVisibilityShow("translations");
          props.annotationVisibilityShow && props.annotationVisibilityShow("features");
        }
      } else {
        if (!props.frameTranslations["-3"]) props.annotationVisibilityShow("translations");
        props.frameTranslationToggle("-3");
      }
    }, "handler")
  },`;

if (dynamicCommandsPattern.test(content)) {
  content = content.replace(dynamicCommandsPattern, dynamicCommandsReplacement);
  modified = true;
}

// 12. Robust "Translate Features" handler & visibility
const cdsTransDefOriginal = `  {
    type: "cdsFeatureTranslations",
    text: "CDS Feature Translations",
    isHidden: isProtein,
    isDisabled: /* @__PURE__ */ __name((props) => {
      return !props.annotationVisibility.features && "Features must be visible to view their translations" || !props.annotationVisibility.translations && "Translations must be visible to view CDS feature translations";
    }, "isDisabled")
  },`;

const cdsTransDefPatched = `  {
    type: "cdsFeatureTranslations",
    text: "Translate Features",
    isHidden: isProtein,
    isDisabled: false,
    handler: /* @__PURE__ */ __name((props) => {
      if (!props.annotationVisibility.cdsFeatureTranslations) {
        props.annotationVisibilityShow("translations");
        props.annotationVisibilityShow("features");
      }
      props.annotationVisibilityToggle("cdsFeatureTranslations");
    }, "handler")
  },`;

if (content.includes(cdsTransDefOriginal)) {
  content = content.replace(cdsTransDefOriginal, cdsTransDefPatched);
  modified = true;
}

// 13. Friendly "Translate Selected Sequence" handler
const newTransOriginal = `const getNewTranslationHandler = /* @__PURE__ */ __name((isReverse) => ({
  handler: /* @__PURE__ */ __name((props, state2, ctxInfo) => {
    const annotation = get$4(ctxInfo, "context.annotation") || props.selectionLayer;
    if (!(annotation.start > -1)) {
      return window.toastr.warning("No region found to translate");
    }
    props.upsertTranslation({
      start: annotation.start,
      end: annotation.end,
      forward: !isReverse
    });
    props.annotationVisibilityShow("translations");
  }, "handler"),
  isHidden: /* @__PURE__ */ __name((props) => isProtein(props) || !props.annotationsToSupport || props.readOnly || !props.annotationsToSupport.translations, "isHidden"),
  isDisabled: /* @__PURE__ */ __name((props) => (
    /* (props.readOnly && readOnlyDisabledTooltip) ||  */
    props.sequenceLength === 0 || noSelection(props)
  ), "isDisabled")
}), "getNewTranslationHandler");`;

const newTransPatched = `const getNewTranslationHandler = /* @__PURE__ */ __name((isReverse) => ({
  handler: /* @__PURE__ */ __name((props, state2, ctxInfo) => {
    const annotation = get$4(ctxInfo, "context.annotation") || props.selectionLayer;
    if (!(annotation.start > -1)) {
      return (window.toastr ? window.toastr.warning("Please select a sequence region to translate first") : alert("Please select a sequence region to translate first"));
    }
    props.upsertTranslation({
      start: annotation.start,
      end: annotation.end,
      forward: !isReverse
    });
    props.annotationVisibilityShow("translations");
  }, "handler"),
  isHidden: /* @__PURE__ */ __name((props) => isProtein(props) || !props.annotationsToSupport || !props.annotationsToSupport.translations, "isHidden"),
  isDisabled: /* @__PURE__ */ __name((props) => (
    props.readOnly && readOnlyDisabledTooltip || props.sequenceLength === 0
  ), "isDisabled")
}), "getNewTranslationHandler");`;

if (content.includes(newTransOriginal)) {
  content = content.replace(newTransOriginal, newTransPatched);
  modified = true;
}

// 14. Expand CDS feature selection to include all coding / marked features
const cdsRawOriginal = `function cdsFeaturesRawSelector(features2) {
  return filter(features2, ({ type: type2 }) => type2 && type2.toUpperCase() === "CDS");
}`;
const cdsRawPatched = `function cdsFeaturesRawSelector(features2) {
  return filter(features2, (f) => {
    if (!f) return false;
    const t = (f.type || "").toUpperCase();
    return t === "CDS" || t === "GENE" || !!f.translation;
  });
}`;

if (content.includes(cdsRawOriginal)) {
  content = content.replace(cdsRawOriginal, cdsRawPatched);
  modified = true;
}

// 15. Editable selection loci inputs in StatusBar (ShowSelectionItem)
const statusBarOriginal = `const ShowSelectionItem = compose(
  connectToEditor(
    ({ selectionLayer: selectionLayer2, caretPosition: caretPosition2, sequenceData: sequenceData2 = { sequence: "" } }, ownProps, ...rest) => {
      return {
        showGCContent: getShowGCContent(rest[rest.length - 1], ownProps),
        selectionLayer: selectionLayer2,
        isProtein: sequenceData2.isProtein,
        caretPosition: caretPosition2,
        sequenceLength: sequenceData2.sequence.length,
        sequenceData: sequenceData2
      };
    }
  ),
  withHandlers({ handleInverse })
)(({
  selectionLayer: selectionLayer2 = { start: -1, end: -1 },
  caretPosition: caretPosition2 = -1,
  sequenceLength = 0,
  isProtein: isProtein2,
  showAminoAcidUnitAsCodon,
  sequenceData: sequenceData2 = { sequence: "" },
  showGCContent: showGCContent2,
  GCDecimalDigits,
  handleInverse: handleInverse2
}) => {
  const [showMeltingTemp] = useMeltingTemp();
  const sequence2 = getSequenceWithinRange(
    selectionLayer2,
    sequenceData2.sequence
  );
  return /* @__PURE__ */ React__default.createElement(React__default.Fragment, null, /* @__PURE__ */ React__default.createElement(StatusBarItem, { dataTest: "veStatusBar-selection" }, getSelectionMessage({
    caretPosition: caretPosition2,
    selectionLayer: selectionLayer2,
    sequenceLength,
    sequenceData: sequenceData2,
    showGCContent: showGCContent2,
    showAminoAcidUnitAsCodon,
    GCDecimalDigits,
    isProtein: isProtein2
  }), /* @__PURE__ */ React__default.createElement(
    Button,
    {
      minimal: true,
      disabled: sequenceLength <= 0,
      onClick: handleInverse2,
      style: { marginLeft: 5, color: "#48AFF0" },
      small: true
    },
    "Select Inverse"
  )), showMeltingTemp && /* @__PURE__ */ React__default.createElement(
    MeltingTemp,
    {
      WrapperToUse: StatusBarItem,
      sequence: sequence2
    }
  ));
});`;

const statusBarPatched = `const ShowSelectionItem = compose(
  connectToEditor(
    ({ selectionLayer: selectionLayer2, caretPosition: caretPosition2, sequenceData: sequenceData2 = { sequence: "" } }, ownProps, ...rest) => {
      return {
        showGCContent: getShowGCContent(rest[rest.length - 1], ownProps),
        selectionLayer: selectionLayer2,
        isProtein: sequenceData2.isProtein,
        caretPosition: caretPosition2,
        sequenceLength: sequenceData2.sequence.length,
        sequenceData: sequenceData2
      };
    }
  ),
  withHandlers({ handleInverse })
)(({
  selectionLayer: selectionLayer2 = { start: -1, end: -1 },
  caretPosition: caretPosition2 = -1,
  sequenceLength = 0,
  isProtein: isProtein2,
  showAminoAcidUnitAsCodon,
  sequenceData: sequenceData2 = { sequence: "" },
  showGCContent: showGCContent2,
  GCDecimalDigits,
  handleInverse: handleInverse2,
  selectionLayerUpdate: selectionLayerUpdate2
}) => {
  const [showMeltingTemp] = useMeltingTemp();
  const isSelecting = Boolean(selectionLayer2 && selectionLayer2.start > -1 && sequenceLength > 0);
  const _sel = isSelecting ? getSelFromWrappedAddon(selectionLayer2, sequenceLength) : { start: -1, end: -1 };
  const sequence2 = getSequenceWithinRange(
    _sel,
    sequenceData2.sequence
  );
  const rawSelLen = isSelecting ? getRangeLength(_sel, sequenceLength) : 0;
  const seqLen = divideBy3(rawSelLen, isProtein2);
  const unitStart = isSelecting ? divideBy3(_sel.start, isProtein2) + 1 : 1;
  const unitEnd = isSelecting ? divideBy3(_sel.end + 1, isProtein2) : 1;
  const displayMax = Math.max(1, divideBy3(sequenceLength, isProtein2));

  const [draftStart, setDraftStart] = React__default.useState("");
  const [draftEnd, setDraftEnd] = React__default.useState("");
  const skipBlurRef = React__default.useRef(false);

  React__default.useEffect(() => {
    if (isSelecting) {
      setDraftStart(String(unitStart));
      setDraftEnd(String(unitEnd));
    }
  }, [isSelecting, unitStart, unitEnd]);

  const commitLoci = (rawS, rawE, allowSwap) => {
    if (!selectionLayerUpdate2 || sequenceLength <= 0 || !isSelecting) return;
    let s1 = parseInt(String(rawS).trim(), 10);
    let e1 = parseInt(String(rawE).trim(), 10);
    if (!Number.isFinite(s1) || !Number.isFinite(e1)) {
      setDraftStart(String(unitStart));
      setDraftEnd(String(unitEnd));
      return;
    }
    s1 = Math.max(1, Math.min(displayMax, s1));
    e1 = Math.max(1, Math.min(displayMax, e1));
    const isCircular = Boolean(sequenceData2 && sequenceData2.circular);
    if (!isCircular && s1 > e1) {
      if (!allowSwap) return;
      const tmp = s1;
      s1 = e1;
      e1 = tmp;
    }
    setDraftStart(String(s1));
    setDraftEnd(String(e1));
    if (s1 === unitStart && e1 === unitEnd) return;
    const start0 = isProtein2 ? (s1 - 1) * 3 : s1 - 1;
    const end0 = isProtein2 ? e1 * 3 - 1 : e1 - 1;
    selectionLayerUpdate2({ start: start0, end: end0 });
  };

  const makeLociInput = (which, value, setValue) => /* @__PURE__ */ React__default.createElement("input", {
    type: "text",
    inputMode: "numeric",
    className: "ve-loci-input",
    "data-test": "veStatusBar-loci-" + which,
    "aria-label": (which === "start" ? "Selection start locus" : "Selection end locus") + " (1-based)",
    title: "Edit " + which + " position (1–" + displayMax + ") and press Enter",
    value,
    style: { width: Math.max(4, String(value || "").length + 1.4) + "ch" },
    onChange: (e) => {
      const cleaned = e.target.value.replace(/[^0-9]/g, "");
      setValue(cleaned);
    },
    onFocus: (e) => {
      try { e.target.select(); } catch (_) {}
    },
    onKeyDown: (e) => {
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        skipBlurRef.current = true;
        const curS = which === "start" ? e.currentTarget.value : draftStart;
        const curE = which === "end" ? e.currentTarget.value : draftEnd;
        commitLoci(curS, curE, true);
        e.currentTarget.blur();
      } else if (e.key === "Escape") {
        e.preventDefault();
        skipBlurRef.current = true;
        setDraftStart(String(unitStart));
        setDraftEnd(String(unitEnd));
        e.currentTarget.blur();
      }
    },
    onKeyUp: (e) => e.stopPropagation(),
    onMouseDown: (e) => e.stopPropagation(),
    onClick: (e) => e.stopPropagation(),
    onBlur: (e) => {
      if (skipBlurRef.current) {
        skipBlurRef.current = false;
        return;
      }
      const nextTarget = e.relatedTarget;
      const stayInGroup = Boolean(nextTarget && nextTarget.closest && nextTarget.closest(".ve-loci-group"));
      const curS = which === "start" ? e.currentTarget.value : draftStart;
      const curE = which === "end" ? e.currentTarget.value : draftEnd;
      commitLoci(curS, curE, !stayInGroup);
    }
  });

  const selectionContent = isSelecting
    ? /* @__PURE__ */ React__default.createElement(
        "span",
        { className: "ve-loci-group" },
        "Selecting " + seqLen + " " + ((isProtein2 ? (showAminoAcidUnitAsCodon ? "codon" : "AA") : "bp") + (seqLen === 1 ? "" : "s")) + " from ",
        makeLociInput("start", draftStart, setDraftStart),
        " to ",
        makeLociInput("end", draftEnd, setDraftEnd),
        showGCContent2 && !isProtein2 ? " (" + calculatePercentGC(sequence2).toFixed(GCDecimalDigits) + "% GC)" : ""
      )
    : getSelectionMessage({
        caretPosition: caretPosition2,
        selectionLayer: selectionLayer2,
        sequenceLength,
        sequenceData: sequenceData2,
        showGCContent: showGCContent2,
        showAminoAcidUnitAsCodon,
        GCDecimalDigits,
        isProtein: isProtein2
      });

  return /* @__PURE__ */ React__default.createElement(React__default.Fragment, null, /* @__PURE__ */ React__default.createElement(StatusBarItem, { dataTest: "veStatusBar-selection" }, selectionContent, /* @__PURE__ */ React__default.createElement(
    Button,
    {
      minimal: true,
      disabled: sequenceLength <= 0,
      onClick: handleInverse2,
      style: { marginLeft: 5, color: "#48AFF0" },
      small: true
    },
    "Select Inverse"
  )), showMeltingTemp && /* @__PURE__ */ React__default.createElement(
    MeltingTemp,
    {
      WrapperToUse: StatusBarItem,
      sequence: sequence2
    }
  ));
});`;

if (content.includes(statusBarOriginal)) {
  content = content.replace(statusBarOriginal, statusBarPatched);
  modified = true;
}

// 13. Defer expensive cutsitesSelector & O(N) cutsite object generation on large sequences (>=100kb) while cutsites are hidden
const cutsiteEvalOriginal = `  const filteredCutsites = selectors.filteredCutsitesSelector(
    editorState,
    ownProps.additionalEnzymes,
    ownProps.enzymeGroupsOverride
  );
  const cutsites = filteredCutsites.cutsitesArray;
  const filteredRestrictionEnzymes = selectors.filteredRestrictionEnzymesSelector(editorState);
  const isEnzymeFilterAnd = selectors.isEnzymeFilterAndSelector(editorState);
  const selectedCutsites = selectors.selectedCutsitesSelector(editorState);
  const allCutsites = selectors.cutsitesSelector(
    editorState,
    ownProps.additionalEnzymes
  );`;
const cutsiteEvalPatched = `  const skipLargeCutsites = sequenceLength >= 100000 && !(visibilities.annotationVisibilityToUse && visibilities.annotationVisibilityToUse.cutsites);
  const filteredCutsites = skipLargeCutsites
    ? { cutsitesByName: {}, cutsitesById: {}, cutsitesArray: [] }
    : selectors.filteredCutsitesSelector(
        editorState,
        ownProps.additionalEnzymes,
        ownProps.enzymeGroupsOverride
      );
  const cutsites = filteredCutsites.cutsitesArray;
  const filteredRestrictionEnzymes = selectors.filteredRestrictionEnzymesSelector(editorState);
  const isEnzymeFilterAnd = selectors.isEnzymeFilterAndSelector(editorState);
  const selectedCutsites = skipLargeCutsites
    ? { idStack: [], idMap: {} }
    : selectors.selectedCutsitesSelector(editorState);
  const allCutsites = skipLargeCutsites
    ? { cutsitesByName: {}, cutsitesById: {}, cutsitesArray: [] }
    : selectors.cutsitesSelector(
        editorState,
        ownProps.additionalEnzymes
      );`;

if (content.includes(cutsiteEvalOriginal)) {
  content = content.replace(cutsiteEvalOriginal, cutsiteEvalPatched);
  modified = true;
}

// 14. Clamp negative width in SimpleCircularOrLinearView / PCRTool / LinearView containers
if (content.includes("width: width - 50,")) {
  content = content.replace("width: width - 50,", "width: Math.max(0, width - 50),");
  modified = true;
}

// 16. Fix empty scrolling "Edit -> Create" submenu in Read-Only mode:
//     Keep New Feature/Part/Translation/ReverseTranslation/Primer visible (disabled with tooltip)
//     and add an in-menu "Unlock Editing (Disable Read-Only)" action.
const prevPatchedTransBlock = `  isHidden: /* @__PURE__ */ __name((props) => isProtein(props) || !props.annotationsToSupport || props.readOnly || !props.annotationsToSupport.translations, "isHidden"),
  isDisabled: /* @__PURE__ */ __name((props) => (
    props.sequenceLength === 0
  ), "isDisabled")`;
const nextTransBlock = `  isHidden: /* @__PURE__ */ __name((props) => isProtein(props) || !props.annotationsToSupport || !props.annotationsToSupport.translations, "isHidden"),
  isDisabled: /* @__PURE__ */ __name((props) => (
    props.readOnly && readOnlyDisabledTooltip || props.sequenceLength === 0
  ), "isDisabled")`;
if (content.includes(prevPatchedTransBlock)) {
  content = content.replace(prevPatchedTransBlock, nextTransBlock);
  modified = true;
}

const hiddenReadOnlyReplacements = [
  [
    'isHidden: /* @__PURE__ */ __name((props) => props.readOnly || !props.annotationsToSupport || !props.annotationsToSupport.features, "isHidden"),',
    'isHidden: /* @__PURE__ */ __name((props) => !props.annotationsToSupport || !props.annotationsToSupport.features, "isHidden"),'
  ],
  [
    'isHidden: /* @__PURE__ */ __name((props) => props.readOnly || !props.annotationsToSupport || !props.annotationsToSupport.parts, "isHidden"),',
    'isHidden: /* @__PURE__ */ __name((props) => !props.annotationsToSupport || !props.annotationsToSupport.parts, "isHidden"),'
  ],
  [
    'isHidden: /* @__PURE__ */ __name((props) => props.readOnly || !props.annotationsToSupport || !props.annotationsToSupport.primers, "isHidden"),',
    'isHidden: /* @__PURE__ */ __name((props) => !props.annotationsToSupport || !props.annotationsToSupport.primers, "isHidden"),'
  ]
];
for (const [oldStr, newStr] of hiddenReadOnlyReplacements) {
  if (content.includes(oldStr)) {
    content = content.replace(oldStr, newStr);
    modified = true;
  }
}

const unlockCmdOriginal = `  toggleReadOnlyMode: {
    toggle: [],`;
const unlockCmdPatched = `  unlockReadOnlyForCreate: {
    name: "Unlock Editing (Disable Read-Only)",
    icon: "unlock",
    hideFromMenuSearch: true,
    isHidden: /* @__PURE__ */ __name((props) => !props.readOnly || props.disableSetReadOnly || !props.onSave, "isHidden"),
    handler: /* @__PURE__ */ __name((props) => {
      handleReadOnlyChange(false, props);
      window.toastr && window.toastr.success && window.toastr.success("Editing unlocked — Create tools enabled");
    }, "handler")
  },
  toggleReadOnlyMode: {
    toggle: [],`;
if (!content.includes("unlockReadOnlyForCreate:") && content.includes(unlockCmdOriginal)) {
  content = content.replace(unlockCmdOriginal, unlockCmdPatched);
  modified = true;
} else {
  const prevUnlockHandler = 'handler: /* @__PURE__ */ __name((props) => handleReadOnlyChange(false, props), "handler")';
  const nextUnlockHandler = `handler: /* @__PURE__ */ __name((props) => {
      handleReadOnlyChange(false, props);
      window.toastr && window.toastr.success && window.toastr.success("Editing unlocked — Create tools enabled");
    }, "handler")`;
  if (content.includes(prevUnlockHandler)) {
    content = content.replace(prevUnlockHandler, nextUnlockHandler);
    modified = true;
  }
}

const createHolderOriginal = `  createMenuHolder: {
    name: "Create",
    isHidden: /* @__PURE__ */ __name((props) => isProtein(props) && props.readOnly, "isHidden"),
    handler: noop$8,
    submenu: /* @__PURE__ */ __name((props) => {
      return [
        "newFeature",`;
const createHolderPatched = `  createMenuHolder: {
    name: "Create",
    isHidden: /* @__PURE__ */ __name((props) => isProtein(props) && props.readOnly && !props.onCreateNewFromSubsequence && !(props.annotationsToSupport && props.annotationsToSupport.features), "isHidden"),
    handler: noop$8,
    submenu: /* @__PURE__ */ __name((props) => {
      return [
        "unlockReadOnlyForCreate",
        "newFeature",`;
if (content.includes(createHolderOriginal)) {
  content = content.replace(createHolderOriginal, createHolderPatched);
  modified = true;
} else if (content.includes('{ cmd: "unlockReadOnlyForCreate", shouldDismissPopover: false },')) {
  content = content.replace('{ cmd: "unlockReadOnlyForCreate", shouldDismissPopover: false },', '"unlockReadOnlyForCreate",');
  modified = true;
}

// 17. Make Circular <-> Linear conversion accessible in Read-Only mode (Menu, StatusBar, Properties)
//     and automatically flip Circular Map <-> Linear Map panel tabs on conversion.
const changeCircularCmdOriginal = `  changeCircularityCmd: {
    isHidden: /* @__PURE__ */ __name((p2) => p2.readOnly || isProtein(p2) || isOligo(p2) || isRna(p2), "isHidden"),
    handler: noop$8
  },`;
const changeCircularCmdPatched = `  changeCircularityCmd: {
    isHidden: /* @__PURE__ */ __name((p2) => isProtein(p2) || isOligo(p2) || isRna(p2), "isHidden"),
    handler: noop$8
  },`;
if (content.includes(changeCircularCmdOriginal)) {
  content = content.replace(changeCircularCmdOriginal, changeCircularCmdPatched);
  modified = true;
}

const updateCircularOriginal = `  _updateCircular2(isCircular, { batchUndoEnd: true });
}), "updateCircular");`;
const updateCircularPatched = `  _updateCircular2(isCircular, { batchUndoEnd: true });
  props.flipActiveTabFromLinearOrCircularIfNecessary && props.flipActiveTabFromLinearOrCircularIfNecessary(isCircular);
}), "updateCircular");`;
if (!content.includes("props.flipActiveTabFromLinearOrCircularIfNecessary && props.flipActiveTabFromLinearOrCircularIfNecessary(isCircular);") && content.includes(updateCircularOriginal)) {
  content = content.replace(updateCircularOriginal, updateCircularPatched);
  modified = true;
}

const statusBarCircOriginal = `return showCircularity ? /* @__PURE__ */ React__default.createElement(StatusBarItem, { dataTest: "veStatusBar-circularity" }, readOnly2 ? circular2 ? "Circular" : "Linear" : /* @__PURE__ */ React__default.createElement(`;
const statusBarCircPatched = `return showCircularity ? /* @__PURE__ */ React__default.createElement(StatusBarItem, { dataTest: "veStatusBar-circularity" }, /* @__PURE__ */ React__default.createElement(`;
if (content.includes(statusBarCircOriginal)) {
  content = content.replace(statusBarCircOriginal, statusBarCircPatched);
  modified = true;
}

// 18. Clamp SVG width/height attributes in Axis, CircularView, BarPlot, and Minimap
//     so narrow/collapsed container transitions never pass negative SVG lengths (e.g. "-24").
const axisSvgOriginal = `      className: "veRowViewAxis veAxis",
      height: annotationHeight,
      width,`;
const axisSvgPatched = `      className: "veRowViewAxis veAxis",
      height: Math.max(0, Number(annotationHeight) || 0),
      width: Math.max(0, Number(width) || 0),`;
if (content.includes(axisSvgOriginal)) {
  content = content.replace(axisSvgOriginal, axisSvgPatched);
  modified = true;
}

const circSvgSizeOriginal = `  const svgWidth = Math.max(Number(width) || 300);
  const svgHeight = Math.max(Number(height) || 300);`;
const circSvgSizePatched = `  const svgWidth = Math.max(0, Number(width) || 300);
  const svgHeight = Math.max(0, Number(height) || 300);`;
if (content.includes(circSvgSizeOriginal)) {
  content = content.replace(circSvgSizeOriginal, circSvgSizePatched);
  modified = true;
}

const barPlotSvgOriginal = 'React__default.createElement("svg", { width, height, className }';
const barPlotSvgPatched = 'React__default.createElement("svg", { width: Math.max(0, Number(width) || 0), height: Math.max(0, Number(height) || 0), className }';
if (content.includes(barPlotSvgOriginal)) {
  content = content.replace(barPlotSvgOriginal, barPlotSvgPatched);
  modified = true;
}

const minimapSvgOriginal = `          {
            height: laneHeight,
            width,
            shapeRendering: "geometricPrecision"
          },`;
const minimapSvgPatched = `          {
            height: Math.max(0, Number(laneHeight) || 0),
            width: Math.max(0, Number(width) || 0),
            shapeRendering: "geometricPrecision"
          },`;
if (content.includes(minimapSvgOriginal)) {
  content = content.replace(minimapSvgOriginal, minimapSvgPatched);
  modified = true;
}

// 19. Add "Zero cutters (0 sites)..." option + quick link in OVE CutsiteFilter and Manage Enzymes dialog
const cutsiteFilterOptsOriginal = `  const options = [
    ...map$3(specialCutsiteFilterOptions, (opt) => opt),`;
const cutsiteFilterOptsPatched = `  const options = [
    ...map$3(specialCutsiteFilterOptions, (opt) => opt),
    {
      value: "__zeroCuttersDialog",
      label: "Zero cutters (0 sites)..."
    },`;
if (!content.includes('"__zeroCuttersDialog"') && content.includes(cutsiteFilterOptsOriginal)) {
  content = content.replace(cutsiteFilterOptsOriginal, cutsiteFilterOptsPatched);
  modified = true;
}

const clickableLabelOriginal = `function addClickableLabel(toRet, { closeDropDown }) {
  return __spreadValues(__spreadValues({}, toRet), toRet.label ? {`;
const clickableLabelPatched = `function addClickableLabel(toRet, { closeDropDown }) {
  if (toRet && toRet.value === "__zeroCuttersDialog") return toRet;
  return __spreadValues(__spreadValues({}, toRet), toRet.label ? {`;
if (!content.includes('toRet.value === "__zeroCuttersDialog"') && content.includes(clickableLabelOriginal)) {
  content = content.replace(clickableLabelOriginal, clickableLabelPatched);
  modified = true;
}

const manageLinkOriginal = `  const manageEnzymesLink = /* @__PURE__ */ React__default.createElement("a", { onClick: onManageClick, style: { width: "fit-content", fontSize: 11 } }, "Manage Enzymes");`;
const manageLinkPatched = `  const manageEnzymesLink = /* @__PURE__ */ React__default.createElement("a", { onClick: onManageClick, style: { width: "fit-content", fontSize: 11 } }, "Manage Enzymes");
  const zeroCuttersLink = /* @__PURE__ */ React__default.createElement("a", { onClick: /* @__PURE__ */ __name(() => { closeDropDown(); window.dispatchEvent(new CustomEvent("open-zero-cutters", { detail: { editorName } })); }, "onZeroCuttersClick"), style: { width: "fit-content", fontSize: 11 } }, "Zero Cutters (0)...");`;
if (!content.includes("zeroCuttersLink") && content.includes(manageLinkOriginal)) {
  content = content.replace(manageLinkOriginal, manageLinkPatched);
  modified = true;
}

const cutsiteOnChangeOriginal = `        onChange: /* @__PURE__ */ __name((filteredRestrictionEnzymes2) => {
          onChangeHook && onChangeHook(filteredRestrictionEnzymes2);
          filteredRestrictionEnzymesUpdate2(
            map$3(filteredRestrictionEnzymes2, (r2) => {
              return omit$1(r2, ["label"]);
            })
          );
        }, "onChange"),
        value
      }
    ),
    !manageEnzymesToLeft && /* @__PURE__ */ React__default.createElement("div", { style: { display: "flex", justifyContent: "space-between" } }, manageEnzymesLink)
  ));`;
const cutsiteOnChangePatched = `        onChange: /* @__PURE__ */ __name((filteredRestrictionEnzymes2) => {
          if (Array.isArray(filteredRestrictionEnzymes2) && filteredRestrictionEnzymes2.some((r2) => r2 && r2.value === "__zeroCuttersDialog")) {
            closeDropDown();
            window.dispatchEvent(new CustomEvent("open-zero-cutters", { detail: { editorName } }));
            return;
          }
          onChangeHook && onChangeHook(filteredRestrictionEnzymes2);
          filteredRestrictionEnzymesUpdate2(
            map$3(filteredRestrictionEnzymes2, (r2) => {
              return omit$1(r2, ["label"]);
            })
          );
        }, "onChange"),
        value
      }
    ),
    !manageEnzymesToLeft && /* @__PURE__ */ React__default.createElement("div", { style: { display: "flex", justifyContent: "space-between", gap: 10 } }, manageEnzymesLink, zeroCuttersLink)
  ));`;
if (content.includes(cutsiteOnChangeOriginal)) {
  content = content.replace(cutsiteOnChangeOriginal, cutsiteOnChangePatched);
  modified = true;
}

const enzDialogBtnOriginal = `          "Deselect ",
          selectedCount
        )), selectedEnzymeGroup === "My Enzymes"`;
const enzDialogBtnPatched = `          "Deselect ",
          selectedCount
        ), /* @__PURE__ */ React__default.createElement(
          Button,
          {
            minimal: true,
            onClick: /* @__PURE__ */ __name(() => {
              hideModal();
              window.dispatchEvent(new CustomEvent("open-zero-cutters", { detail: { editorName: this.props.editorName } }));
            }, "onZeroCuttersDialogBtn")
          },
          "Zero Cutters (0)..."
        )), selectedEnzymeGroup === "My Enzymes"`;
if (!content.includes("onZeroCuttersDialogBtn") && content.includes(enzDialogBtnOriginal)) {
  content = content.replace(enzDialogBtnOriginal, enzDialogBtnPatched);
  modified = true;
}

if (modified) {
  fs.writeFileSync(targetFile, content, "utf8");
  console.log("[patch_ove] Successfully applied patches to @teselagen/ove/index.es.js");
} else {
  console.log("[patch_ove] @teselagen/ove/index.es.js is already up to date.");
}

// 15. Fast-path filterSequenceString across @teselagen packages & zero-copy toArrayBuffer
const fastFilterFiles = [
  path.resolve(__dirname, "../node_modules/@teselagen/ove/index.es.js"),
  path.resolve(__dirname, "../node_modules/@teselagen/bio-parsers/index.js"),
  path.resolve(__dirname, "../node_modules/@teselagen/sequence-utils/index.js"),
];

for (const filePath of fastFilterFiles) {
  if (!fs.existsSync(filePath)) continue;
  let txt = fs.readFileSync(filePath, "utf8");
  let changed = false;

  // Avoid slow O(N) split("") allocation when string contains only clean ACGTNacgtn bases
  const splitTargetA = `  let sanitizedVal = "";
  const invalidChars = [];
  const chars = \`\${acceptedChars}\${additionalValidChars.split("").join("\\\\")}\`;
  const warnings = [];
  const replaceCount = {};
  sequenceString.split("").forEach((letter) => {`;

  const splitPatchedA = `  const chars = \`\${acceptedChars}\${additionalValidChars.split("").join("\\\\")}\`;
  if (
    sequenceString &&
    !additionalValidChars &&
    Object.keys(replaceChars).length === 0 &&
    chars.includes("a") &&
    chars.includes("c") &&
    chars.includes("g") &&
    chars.includes("t") &&
    chars.includes("n") &&
    /^[ACGTNacgtn]+$/.test(sequenceString)
  ) {
    return [sequenceString, []];
  }
  let sanitizedVal = "";
  const invalidChars = [];
  const warnings = [];
  const replaceCount = {};
  for (let _i = 0; _i < sequenceString.length; _i++) {
    const letter = sequenceString[_i];`;

  const loopEndOrig = `    } else {
      invalidChars.push(letter);
    }
  });`;
  const loopEndPatched = `    } else {
      invalidChars.push(letter);
    }
  }`;

  if (txt.includes(splitTargetA) && txt.includes(loopEndOrig)) {
    txt = txt.replace(splitTargetA, splitPatchedA);
    changed = true;
  }
  const idx = txt.indexOf(splitPatchedA);
  if (idx !== -1) {
    const closeIdx = txt.indexOf(loopEndOrig, idx + splitPatchedA.length);
    if (closeIdx !== -1 && closeIdx - idx < 1500) {
      txt = txt.slice(0, closeIdx) + loopEndPatched + txt.slice(closeIdx + loopEndOrig.length);
      changed = true;
    }
  }

  // Zero-copy / bulk toArrayBuffer for binary SnapGene/AB1 parsing
  const abOrig = `function toArrayBuffer(buffer2) {
  const ab = new ArrayBuffer(buffer2.length);
  const view = new Uint8Array(ab);
  for (let i = 0; i < buffer2.length; ++i) {
    view[i] = buffer2[i];
  }
  return ab;
}`;
  const abPatched = `function toArrayBuffer(buffer2) {
  if (buffer2 instanceof ArrayBuffer) return buffer2;
  if (ArrayBuffer.isView(buffer2) && buffer2.byteOffset === 0 && buffer2.byteLength === buffer2.buffer.byteLength) {
    return buffer2.buffer;
  }
  if (ArrayBuffer.isView(buffer2)) {
    return buffer2.buffer.slice(buffer2.byteOffset, buffer2.byteOffset + buffer2.byteLength);
  }
  const ab = new ArrayBuffer(buffer2.length);
  new Uint8Array(ab).set(buffer2);
  return ab;
}`;

  if (txt.includes(abOrig)) {
    txt = txt.replace(abOrig, abPatched);
    changed = true;
  }

  if (changed) {
    fs.writeFileSync(filePath, txt, "utf8");
    console.log(`[patch_ove] Applied performance patches to ${path.relative(path.resolve(__dirname, ".."), filePath)}`);
  }
}
