// Test loading the saved file into a new tab in the running VectorEditorKart app
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { anyToJson } from '@teselagen/bio-parsers';
import { tidyUpSequenceData } from '@teselagen/sequence-utils';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const TEST_DIR = path.join(ROOT_DIR, "VEK-Test");
const GB_FILE = path.join(TEST_DIR, "test_seq.gb");
const APP_EXE = path.join(ROOT_DIR, "release", "VectorEditorKart.exe");

console.log("=== VERIFYING RE-OPENING SAVED FILE IN VECTOR EDITOR KART ===");

const appProcess = spawn(APP_EXE, [], {
  env: {
    ...process.env,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=9222"
  },
  stdio: 'ignore'
});
const appPid = appProcess.pid;

function killApp() {
  try { process.kill(appPid); } catch (e) {}
}

async function waitForCDP(maxRetries = 30) {
  for (let i = 0; i < maxRetries; i++) {
    try {
      const resp = await fetch('http://127.0.0.1:9222/json/list');
      const targets = await resp.json();
      const page = targets.find(t => t.type === 'page' && t.url.includes('tauri.localhost'));
      if (page) return page;
    } catch (e) {}
    await new Promise(r => setTimeout(r, 600));
  }
  throw new Error("Could not connect to WebView2 CDP");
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
  }).then(res => {
    if (res.exceptionDetails) {
      console.error("Eval Exception:", res.exceptionDetails);
    }
    return res;
  });
}

async function run() {
  try {
    const pageTarget = await waitForCDP();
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
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

    // Read the saved file from disk
    const savedGbText = fs.readFileSync(GB_FILE, 'utf-8');
    const parsed = await anyToJson(savedGbText, { fileName: "test_seq.gb" });
    const sequenceData = tidyUpSequenceData(parsed[0].parsedSequence);

    // Wait for buttons to be rendered in React
    let found = false;
    for (let i = 0; i < 20; i++) {
      const checkBtn = await evaluate(`Array.from(document.querySelectorAll('button')).some(b => b.innerText.includes('New'))`);
      if (checkBtn?.result?.value) {
        found = true;
        break;
      }
      await new Promise(r => setTimeout(r, 300));
    }
    if (!found) throw new Error("New button never appeared in DOM");

    // Click 'New' first to get the editor running
    await evaluate(`(() => {
      const newBtn = Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('New'));
      newBtn.click();
    })()`);

    // Wait for tab store to be registered
    let storeReady = false;
    let activeKey = null;
    for (let i = 0; i < 20; i++) {
      const checkStore = await evaluate(`Object.keys(window._oveTabStores || {})`);
      if (checkStore?.result?.value && checkStore.result.value.length > 0) {
        activeKey = checkStore.result.value[0];
        storeReady = true;
        break;
      }
      await new Promise(r => setTimeout(r, 300));
    }
    if (!storeReady) throw new Error("Tab store was not registered in time");

    // Load the saved sequence into active tab
    const loadResult = await evaluate(`(() => {
      const entry = window._oveTabStores['${activeKey}'];
      const fileData = ${JSON.stringify(sequenceData)};
      
      entry.store.dispatch({
        type: 'SEQUENCE_DATA_UPDATE',
        meta: { editorName: entry.editorName },
        payload: fileData
      });

      const state = entry.store.getState();
      const edState = state.VectorEditor[entry.editorName];
      return {
        editorName: entry.editorName,
        name: edState.sequenceData.name,
        sequence: edState.sequenceData.sequence,
        size: edState.sequenceData.sequence?.length,
        circular: edState.sequenceData.circular
      };
    })()`);

    console.log("Loaded tab state from saved file:", loadResult.result.value);

    if (loadResult.result.value.sequence !== "aaataggatc") {
      throw new Error(`Expected sequence 'aaataggatc', got '${loadResult.result.value.sequence}'`);
    }
    if (loadResult.result.value.size !== 10) {
      throw new Error(`Expected size 10, got '${loadResult.result.value.size}'`);
    }

    console.log("[PASS] Successfully opened and verified saved file in VectorEditorKart editor!");

    ws.close();
    killApp();
    process.exit(0);
  } catch (err) {
    console.error("[ERROR]:", err);
    if (ws) ws.close();
    killApp();
    process.exit(1);
  }
}

run();
