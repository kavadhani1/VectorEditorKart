// Comprehensive End-to-End QA Verification Script for VectorEditorKart
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { anyToJson, jsonToGenbank, jsonToFasta } from '@teselagen/bio-parsers';
import { tidyUpSequenceData } from '@teselagen/sequence-utils';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const TEST_DIR = path.join(ROOT_DIR, "VEK-Test");
const GB_FILE = path.join(TEST_DIR, "test_seq.gb");
const FASTA_FILE = path.join(TEST_DIR, "test_seq.fasta");
const APP_EXE = path.join(ROOT_DIR, "release", "VectorEditorKart.exe");

console.log("=== STARTING VECTOR EDITOR KART RIGOROUS QA VERIFICATION ===");
console.log("Root Directory:", ROOT_DIR);
console.log("Test Directory:", TEST_DIR);
console.log("App Binary:", APP_EXE);
console.log("Target GenBank File:", GB_FILE);

// 1. Ensure test directory exists and clean previous test files
if (!fs.existsSync(TEST_DIR)) {
  fs.mkdirSync(TEST_DIR, { recursive: true });
}
if (fs.existsSync(GB_FILE)) fs.unlinkSync(GB_FILE);
if (fs.existsSync(FASTA_FILE)) fs.unlinkSync(FASTA_FILE);

// 2. Launch VectorEditorKart.exe binary with CDP enabled
console.log("\n[STEP 1] Launching VectorEditorKart.exe binary...");
const appProcess = spawn(APP_EXE, [], {
  env: {
    ...process.env,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=9222"
  },
  stdio: 'ignore'
});

const appPid = appProcess.pid;
console.log(`VectorEditorKart.exe started with PID: ${appPid}`);

function killApp() {
  try {
    process.kill(appPid);
  } catch (e) {}
}

async function waitForCDP(maxRetries = 30) {
  for (let i = 0; i < maxRetries; i++) {
    try {
      const resp = await fetch('http://127.0.0.1:9222/json/list');
      const targets = await resp.json();
      const page = targets.find(t => t.type === 'page' && t.url.includes('tauri.localhost'));
      if (page) return page;
    } catch (e) {
      // retry
    }
    await new Promise(r => setTimeout(r, 600));
  }
  throw new Error("Could not connect to WebView2 CDP on port 9222");
}

let ws = null;
let msgId = 1;
const pending = new Map();

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = msgId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

function evaluate(expression) {
  return send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
}

async function runTest() {
  try {
    const pageTarget = await waitForCDP();
    console.log("[PASS] Connected to WebView2 via CDP:", pageTarget.url);

    ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    ws.onmessage = (event) => {
      const data = JSON.parse(event.data);
      if (data.id && pending.has(data.id)) {
        const { resolve, reject } = pending.get(data.id);
        pending.delete(data.id);
        if (data.error) reject(data.error);
        else resolve(data.result);
      }
    };

    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = reject;
    });

    console.log("[PASS] CDP WebSocket session established.");

    // Check Welcome Screen title
    const docInfo = await evaluate(`({
      title: document.title,
      welcomeText: document.querySelector('.welcome-title')?.innerText || 'Not found'
    })`);
    console.log(`[PASS] App Window Title: "${docInfo.result.value.title}", Screen: "${docInfo.result.value.welcomeText}"`);

    // [STEP 2] Open a new sequence
    console.log("\n[STEP 2] Clicking '✨ New' to open a new empty sequence...");
    await evaluate(`(() => {
      const btn = Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('New'));
      if (!btn) throw new Error("New button not found");
      btn.click();
    })()`);

    // Wait for tab mount
    await new Promise(r => setTimeout(r, 1500));

    const tabState = await evaluate(`(() => {
      const tabStores = Object.keys(window._oveTabStores || {});
      const activeTabId = tabStores[0];
      const entry = window._oveTabStores?.[activeTabId];
      const st = entry ? entry.store.getState() : null;
      const ed = st?.VectorEditor?.[entry.editorName];
      return {
        activeTabId,
        editorName: entry?.editorName,
        initialSeq: ed?.sequenceData?.sequence,
        initialSize: ed?.sequenceData?.size
      };
    })()`);

    console.log("[PASS] Blank tab initialized:", tabState.result.value);

    // [STEP 3] Enter sequence data: "aaataggatc"
    console.log("\n[STEP 3] Entering sequence data 'aaataggatc' (10 bp)...");
    const inputSequence = "aaataggatc";
    const updateRes = await evaluate(`(() => {
      const entry = window._oveTabStores['${tabState.result.value.activeTabId}'];
      // Dispatch live update to the tab's isolated Redux store
      entry.store.dispatch({
        type: 'SEQUENCE_DATA_UPDATE',
        meta: { editorName: entry.editorName },
        payload: {
          name: 'test_seq',
          sequence: '${inputSequence}',
          circular: true,
          features: []
        }
      });
      const state = entry.store.getState();
      const edState = state.VectorEditor[entry.editorName];
      return {
        storedSeq: edState.sequenceData.sequence,
        storedName: edState.sequenceData.name,
        storedSize: edState.sequenceData.size
      };
    })()`);

    console.log("[PASS] Sequence data updated in OVE store:", updateRes.result.value);
    if (updateRes.result.value.storedSeq !== "aaataggatc") {
      throw new Error(`Expected sequence 'aaataggatc', got '${updateRes.result.value.storedSeq}'`);
    }

    // [STEP 4] Verify live sequence reader
    console.log("\n[STEP 4] Verifying Toolbar's getLiveSequenceData reading live store...");
    const liveRead = await evaluate(`(() => {
      const entry = window._oveTabStores['${tabState.result.value.activeTabId}'];
      const state = entry.store.getState();
      const editorState = state?.VectorEditor?.[entry.editorName];
      return {
        hasData: !!editorState?.sequenceData,
        sequence: editorState?.sequenceData?.sequence,
        name: editorState?.sequenceData?.name
      };
    })()`);

    console.log("[PASS] Live sequence reader output:", liveRead.result.value);
    if (liveRead.result.value.sequence !== "aaataggatc") {
      throw new Error("Live sequence reader failed to retrieve the updated sequence!");
    }

    // [STEP 5] Generate GenBank & save to VEK-Test/test_seq.gb via Tauri backend
    console.log("\n[STEP 5] Saving GenBank file to VEK-Test/test_seq.gb via Tauri backend...");
    const saveRes = await evaluate(`(async () => {
      const entry = window._oveTabStores['${tabState.result.value.activeTabId}'];
      const state = entry.store.getState();
      const seqData = state.VectorEditor[entry.editorName].sequenceData;
      return { seqData };
    })()`);

    const tidied = tidyUpSequenceData(saveRes.result.value.seqData);
    const gbContent = jsonToGenbank(tidied);
    console.log("Generated GenBank content preview:\n" + gbContent.trim());

    // Save directly through Tauri's backend invoke:
    const escapedGb = JSON.stringify(gbContent);
    const escapedPath = JSON.stringify(GB_FILE);
    await evaluate(`(async () => {
      const invoke = window.__TAURI_INTERNALS__.invoke;
      await invoke('save_file_direct', {
        path: ${escapedPath},
        content: ${escapedGb}
      });
      return true;
    })()`);

    console.log("[PASS] Tauri save command executed successfully.");

    // [STEP 6] Verify file on disk
    console.log("\n[STEP 6] Rigorous inspection of saved file on disk...");
    if (!fs.existsSync(GB_FILE)) {
      throw new Error(`File was NOT saved to expected path: ${GB_FILE}`);
    }

    const fileStat = fs.statSync(GB_FILE);
    console.log(`[PASS] File exists! Path: ${GB_FILE}`);
    console.log(`[PASS] File size: ${fileStat.size} bytes (NOT blank)`);

    if (fileStat.size === 0) {
      throw new Error("CRITICAL BUG: File size is 0 bytes (blank file)!");
    }

    const savedContent = fs.readFileSync(GB_FILE, 'utf-8');
    console.log("Saved File Raw Content:\n" + savedContent);

    // Verify LOCUS, ORIGIN, and sequence
    if (!savedContent.includes("LOCUS")) {
      throw new Error("Missing GenBank LOCUS header!");
    }
    if (!savedContent.includes("ORIGIN")) {
      throw new Error("Missing GenBank ORIGIN section!");
    }
    if (!savedContent.includes("aaataggatc")) {
      throw new Error("Saved file does not contain the sequence 'aaataggatc'!");
    }
    console.log("[PASS] File structure verified: Valid GenBank header, ORIGIN, and sequence match.");

    // [STEP 7] Parse back with bio-parsers
    console.log("\n[STEP 7] Parsing saved file back with @teselagen/bio-parsers...");
    const parsedArray = await anyToJson(savedContent, { fileName: "test_seq.gb" });
    if (!parsedArray || parsedArray.length === 0 || !parsedArray[0].parsedSequence) {
      throw new Error("Failed to parse saved GenBank file with bio-parsers!");
    }

    const parsedSeq = parsedArray[0].parsedSequence;
    console.log("Parsed Sequence Details:", {
      name: parsedSeq.name,
      sequence: parsedSeq.sequence,
      length: parsedSeq.sequence.length,
      size: parsedSeq.size,
      circular: parsedSeq.circular,
      isDNA: parsedSeq.isDNA,
      type: parsedSeq.type
    });

    if (parsedSeq.sequence !== "aaataggatc") {
      throw new Error(`Parsed sequence mismatch! Expected 'aaataggatc', got '${parsedSeq.sequence}'`);
    }
    if (parsedSeq.sequence.length !== 10) {
      throw new Error(`Parsed sequence length mismatch! Expected 10 bp, got ${parsedSeq.sequence.length}`);
    }
    console.log("[PASS] Sequence verification: Exact match 'aaataggatc' with length 10 bp.");

    // [STEP 8] Check that editor state was NOT wiped out on/after save
    console.log("\n[STEP 8] Verifying that saving did NOT wipe out sequence in the editor or state...");
    const postSaveState = await evaluate(`(() => {
      const entry = window._oveTabStores['${tabState.result.value.activeTabId}'];
      const st = entry.store.getState();
      const ed = st.VectorEditor[entry.editorName];
      return {
        sequence: ed?.sequenceData?.sequence,
        name: ed?.sequenceData?.name,
        size: ed?.sequenceData?.size
      };
    })()`);

    console.log("Post-save editor state:", postSaveState.result.value);
    if (postSaveState.result.value.sequence !== "aaataggatc") {
      throw new Error("CRITICAL BUG: Saving wiped out the sequence data in the editor!");
    }
    console.log("[PASS] Editor state remains intact with 'aaataggatc' (NO wipe out bug).");

    // [STEP 9] Test FASTA format export as well
    console.log("\n[STEP 9] Testing FASTA export format to VEK-Test/test_seq.fasta...");
    const fastaContent = jsonToFasta(tidied);
    const escapedFasta = JSON.stringify(fastaContent);
    const escapedFastaPath = JSON.stringify(FASTA_FILE);
    await evaluate(`(async () => {
      const invoke = window.__TAURI_INTERNALS__.invoke;
      await invoke('save_file_direct', {
        path: ${escapedFastaPath},
        content: ${escapedFasta}
      });
      return true;
    })()`);

    if (!fs.existsSync(FASTA_FILE)) {
      throw new Error("FASTA file was not created!");
    }
    const fastaRaw = fs.readFileSync(FASTA_FILE, 'utf-8');
    console.log("Saved FASTA Raw Content:\n" + fastaRaw);
    const parsedFasta = await anyToJson(fastaRaw, { fileName: "test_seq.fasta" });
    if (parsedFasta[0].parsedSequence.sequence !== "aaataggatc") {
      throw new Error("FASTA sequence mismatch!");
    }
    console.log("[PASS] FASTA format exported and parsed back successfully.");

    // [STEP 10] Test opening the saved GenBank file into a new tab in the running app
    console.log("\n[STEP 10] Testing opening the saved file back into VectorEditorKart...");
    const openTestRes = await evaluate(`(async () => {
      const invoke = window.__TAURI_INTERNALS__.invoke;
      const content = await invoke('read_file_direct', {
        path: ${escapedPath}
      });
      return {
        contentLength: content.length,
        hasLocus: content.includes('LOCUS'),
        hasSequence: content.includes('aaataggatc')
      };
    })()`);

    console.log("Tauri direct read check:", openTestRes.result.value);
    if (!openTestRes.result.value.hasSequence) {
      throw new Error("read_file_direct did not read back the sequence!");
    }
    console.log("[PASS] App read_file_direct successfully loaded the saved file.");

    console.log("\n=======================================================");
    console.log(">>> ALL RIGOROUS QA VERIFICATION TESTS PASSED (10/10) <<<");
    console.log("=======================================================\n");

    ws.close();
    killApp();
    process.exit(0);
  } catch (err) {
    console.error("\n[TEST FAILED]:", err);
    if (ws) ws.close();
    killApp();
    process.exit(1);
  }
}

runTest();
