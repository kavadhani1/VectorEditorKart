// Test clicking Save As dropdown in Toolbar
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const APP_EXE = path.join(ROOT_DIR, "release", "VectorEditorKart.exe");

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

    // Wait for buttons
    await new Promise(r => setTimeout(r, 1000));

    // Click 'New'
    await evaluate(`(() => {
      const btn = Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('New'));
      btn.click();
    })()`);

    await new Promise(r => setTimeout(r, 1000));

    // Click 'Save As…'
    const clickSaveAs = await evaluate(`(() => {
      const saveBtn = Array.from(document.querySelectorAll('.toolbar button')).find(b => b.innerText.includes('Save'));
      if (!saveBtn) return { success: false, reason: 'Save button not found' };
      saveBtn.click();
      return { success: true };
    })()`);

    console.log("Click Save As result:", clickSaveAs.result.value);

    await new Promise(r => setTimeout(r, 500));

    // Check dropdown menu items
    const menuItems = await evaluate(`(() => {
      const menuDiv = document.querySelector('.toolbar [style*="position: absolute"]');
      if (!menuDiv) return null;
      return Array.from(menuDiv.children).map(c => c.innerText.trim());
    })()`);

    console.log("Dropdown menu items:", menuItems.result.value);

    if (!menuItems.result.value || menuItems.result.value.length !== 3) {
      throw new Error("Expected 3 format options in Save As dropdown!");
    }

    console.log("[PASS] Save As menu successfully displays all 3 formats:", menuItems.result.value);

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
