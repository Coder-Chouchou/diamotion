// Zero-dependency Node 24 Chrome DevTools Protocol (CDP) controller for headless Edge/Chrome.
// Spawns ONE browser instance on a free localhost port and communicates over native WebSocket + fetch.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';

export const BROWSER_CANDIDATES = [
  process.env.DG_BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
].filter(Boolean);

export function findBrowser() {
  for (const p of BROWSER_CANDIDATES) {
    if (p && fs.existsSync(p)) return p;
  }
  return null;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = addr && typeof addr === 'object' ? addr.port : 0;
      srv.close(err => (err ? reject(err) : resolve(port)));
    });
  });
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

function killProcessTree(pid) {
  if (!pid) return;
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', timeout: 5000 });
    } else {
      process.kill(pid, 'SIGKILL');
    }
  } catch {
    // Already exited or inaccessible.
  }
}

function removeProfileDir(dir) {
  if (!dir) return;
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      if (!fs.existsSync(dir)) return;
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
      return;
    } catch {
      // Windows Edge child processes may take a moment to release lock handles.
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 120);
    }
  }
}

async function waitForPageTarget(port, child, stderrChunks, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let exited = false;
  let exitCode = null;
  const onExit = code => { exited = true; exitCode = code; };
  child.once('exit', onExit);

  try {
    while (Date.now() < deadline) {
      if (exited) {
        const errTail = stderrChunks.join('').trim().slice(-500);
        throw new Error(`Browser exited prematurely (code ${exitCode})${errTail ? ': ' + errTail : ''}`);
      }
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/list`, {
          signal: AbortSignal.timeout(1000),
        });
        if (res.ok) {
          const targets = await res.json();
          const page = Array.isArray(targets)
            ? targets.find(t => t.type === 'page' && t.webSocketDebuggerUrl)
            : null;
          if (page) return page;
        }
      } catch {
        // Port not ready yet.
      }
      await sleep(80);
    }
    const errTail = stderrChunks.join('').trim().slice(-500);
    throw new Error(`Timed out waiting for CDP page target on port ${port}${errTail ? ': ' + errTail : ''}`);
  } finally {
    child.off('exit', onExit);
  }
}

/**
 * Launch a single headless Edge/Chrome instance connected via CDP.
 * Returns { call, goto, evalJs, setViewport, screenshot, getErrors, clearErrors, close }.
 */
export async function openBrowser({ width = 1280, height = 1000, executablePath } = {}) {
  const exe = executablePath || findBrowser();
  if (!exe) {
    throw new Error('No Edge/Chrome executable found. Set DG_BROWSER to your browser path.');
  }
  if (typeof globalThis.WebSocket !== 'function') {
    throw new Error('Node 24+ native WebSocket is required (globalThis.WebSocket missing).');
  }

  const port = await getFreePort();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dg-cdp-'));
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    `--window-size=${Math.round(width)},${Math.round(height)}`,
    '--remote-allow-origins=*',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    'about:blank',
  ];

  const child = spawn(exe, args, {
    stdio: ['ignore', 'ignore', 'pipe'],
    windowsHide: true,
  });

  const stderrChunks = [];
  if (child.stderr) {
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => {
      stderrChunks.push(chunk);
      if (stderrChunks.length > 32) stderrChunks.shift();
    });
  }

  let closed = false;
  let ws = null;
  let nextId = 1;
  const pending = new Map();
  const eventListeners = new Map();
  const errors = [];

  const onProcExit = () => {
    if (!closed && child.exitCode === null) {
      killProcessTree(child.pid);
    }
    removeProfileDir(profile);
  };
  process.on('exit', onProcExit);

  function on(method, fn) {
    let set = eventListeners.get(method);
    if (!set) {
      set = new Set();
      eventListeners.set(method, set);
    }
    set.add(fn);
    return () => set.delete(fn);
  }

  function once(method, fn) {
    const off = on(method, params => {
      off();
      fn(params);
    });
    return off;
  }

  function rejectAllPending(err) {
    for (const [, p] of pending) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    pending.clear();
  }

  function call(method, params = {}, timeoutMs = 30000) {
    if (closed || !ws || ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error(`CDP socket not open for ${method}`));
    }
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`CDP timeout (${timeoutMs}ms) calling ${method}`));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      try {
        ws.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        clearTimeout(timer);
        pending.delete(id);
        reject(err);
      }
    });
  }

  async function close() {
    if (closed) return;
    closed = true;
    process.off('exit', onProcExit);

    // Ask browser to shut down gracefully over CDP first so child processes release profile locks.
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        const id = nextId++;
        ws.send(JSON.stringify({ id, method: 'Browser.close', params: {} }));
        await new Promise(resolve => {
          const t = setTimeout(resolve, 1500);
          child.once('exit', () => { clearTimeout(t); resolve(); });
        });
      } catch {
        // ignore
      }
    }

    rejectAllPending(new Error('CDP session closed'));

    if (ws) {
      try { ws.close(); } catch { /* ignore */ }
      ws = null;
    }

    if (child.exitCode === null && child.signalCode === null) {
      await new Promise(resolve => {
        const t = setTimeout(resolve, 1000);
        child.once('exit', () => { clearTimeout(t); resolve(); });
      });
    }
    if (child.exitCode === null && child.signalCode === null) {
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      killProcessTree(child.pid);
      await new Promise(resolve => {
        const t = setTimeout(resolve, 800);
        child.once('exit', () => { clearTimeout(t); resolve(); });
      });
    }
    // Brief settle for Crashpad/GPU subprocess file handles on Windows before removing temp profile.
    await sleep(150);
    removeProfileDir(profile);
  }

  try {
    const target = await waitForPageTarget(port, child, stderrChunks);

    await new Promise((resolve, reject) => {
      const sock = new WebSocket(target.webSocketDebuggerUrl);
      ws = sock;
      const openTimer = setTimeout(() => {
        reject(new Error('Timed out opening CDP WebSocket'));
      }, 10000);

      sock.addEventListener('open', () => {
        clearTimeout(openTimer);
        resolve();
      });
      sock.addEventListener('error', ev => {
        clearTimeout(openTimer);
        reject(new Error(`CDP WebSocket error: ${ev?.message || 'connection failed'}`));
      });
      sock.addEventListener('close', () => {
        rejectAllPending(new Error('CDP WebSocket closed'));
      });
      sock.addEventListener('message', ev => {
        let msg;
        try {
          msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data));
        } catch {
          return;
        }
        if (msg.id != null) {
          const p = pending.get(msg.id);
          if (!p) return;
          pending.delete(msg.id);
          clearTimeout(p.timer);
          if (msg.error) {
            p.reject(new Error(`CDP error ${msg.error.code ?? ''}: ${msg.error.message || JSON.stringify(msg.error)}`));
          } else {
            p.resolve(msg.result || {});
          }
        } else if (msg.method) {
          const set = eventListeners.get(msg.method);
          if (set) {
            for (const fn of [...set]) {
              try { fn(msg.params || {}); } catch { /* ignore listener errors */ }
            }
          }
        }
      });
    });

    on('Runtime.exceptionThrown', params => {
      const d = params.exceptionDetails || {};
      const desc = d.exception?.description || (d.exception?.value != null ? String(d.exception.value) : null) || d.text || 'Uncaught exception';
      errors.push(`[exception] ${desc.replace(/\s+/g, ' ').trim()}`);
    });

    on('Runtime.consoleAPICalled', params => {
      if (params.type !== 'error') return;
      const parts = (params.args || []).map(a => {
        if (a.value !== undefined) return String(a.value);
        if (a.description) return a.description;
        return a.type || '';
      });
      errors.push(`[console.error] ${parts.join(' ').replace(/\s+/g, ' ').trim()}`);
    });

    await call('Page.enable');
    await call('Runtime.enable');

    async function setViewport(w, h) {
      await call('Emulation.setDeviceMetricsOverride', {
        width: Math.max(1, Math.round(w)),
        height: Math.max(1, Math.round(h)),
        deviceScaleFactor: 1,
        mobile: false,
      });
    }

    async function evalJs(expr, timeoutMs = 30000) {
      const res = await call('Runtime.evaluate', {
        expression: expr,
        returnByValue: true,
        awaitPromise: true,
      }, timeoutMs);
      if (res.exceptionDetails) {
        const d = res.exceptionDetails;
        const msg = d.exception?.description || d.text || 'JS evaluation error';
        throw new Error(`evalJs failed: ${msg}`);
      }
      return res.result ? res.result.value : undefined;
    }

    async function goto(url, { timeout = 30000 } = {}) {
      let loadDone = false;
      let resolveLoad;
      const loadPromise = new Promise(r => { resolveLoad = r; });
      const off = once('Page.loadEventFired', () => {
        loadDone = true;
        resolveLoad();
      });

      const timer = setTimeout(() => {
        if (!loadDone) {
          off();
          resolveLoad('timeout');
        }
      }, timeout);

      try {
        const nav = await call('Page.navigate', { url }, timeout);
        if (nav.errorText) {
          throw new Error(`Page.navigate failed: ${nav.errorText}`);
        }
        // Only wait for loadEventFired if this wasn't a same-document navigation.
        if (nav.loaderId) {
          const outcome = await loadPromise;
          if (outcome === 'timeout') {
            throw new Error(`Timed out waiting for loadEventFired on ${url}`);
          }
        }
        await evalJs(`(async () => {
          if (document.fonts && document.fonts.ready) await document.fonts.ready;
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        })()`);
      } finally {
        clearTimeout(timer);
        off();
      }
    }

    async function screenshot({ clip, captureBeyondViewport } = {}) {
      const params = { format: 'png', fromSurface: true };
      if (clip) {
        params.clip = {
          x: Number(clip.x) || 0,
          y: Number(clip.y) || 0,
          width: Math.max(1, Number(clip.width) || 1),
          height: Math.max(1, Number(clip.height) || 1),
          scale: clip.scale != null ? Number(clip.scale) : 1,
        };
      }
      if (captureBeyondViewport != null) {
        params.captureBeyondViewport = Boolean(captureBeyondViewport);
      }
      const res = await call('Page.captureScreenshot', params, 30000);
      return Buffer.from(res.data, 'base64');
    }

    await setViewport(width, height);

    return {
      call,
      goto,
      evalJs,
      setViewport,
      screenshot,
      getErrors: () => [...errors],
      clearErrors: () => { errors.length = 0; },
      close,
    };
  } catch (err) {
    await close();
    throw err;
  }
}
