// Does memory stay level on a long flight? Jumps through all six tour legs again and again, all over the province, and
// compares after every round. What the first round has filled must not keep growing in the later ones.
//   node tools/soak.mjs [rounds] [quality]
// Uses a bare debugging socket on purpose: Playwright records every response, and that alone grows by 170 MB a round.
// Garbage is collected in all threads before each reading; otherwise the workers' unswept garbage looks like a leak.
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { URL_BASE } from './browser.mjs';
const [rounds = '6', quality = 'high'] = process.argv.slice(2);
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const port = 9334;
const profile = mkdtempSync(join(tmpdir(), 'samsun-sky-'));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--mute-audio', '--use-angle=metal', '--enable-gpu',
  '--ignore-gpu-blocklist', '--js-flags=--expose-gc', '--window-size=1280,720', `${URL_BASE}?live=0&quality=${quality}`], { stdio: 'ignore' });
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  let ws;
  for (let i = 0; i < 80 && !ws; i++) {
    await nap(250);
    const list = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => []);
    const page = list.find((t) => t.type === 'page' && t.url.startsWith(URL_BASE));
    if (page) await new Promise((r) => (ws = new WebSocket(page.webSocketDebuggerUrl)).addEventListener('open', r, { once: true }));
  }
  if (!ws) throw new Error('Chrome did not start');
  let id = 0;
  const waiting = new Map();
  const workers = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.method === 'Target.attachedToTarget') workers.push(m.params.sessionId);
    if (!m.id) return;
    waiting.get(m.id)?.(m.result ?? {});
    waiting.delete(m.id);
  });
  const call = (method, params = {}, sessionId = undefined) =>
    new Promise((r) => {
      waiting.set(++id, r);
      ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
  const run = async (expression) => (await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.value;
  for (let i = 0; i < 160 && (await run('document.body?.dataset.ready')) !== '1'; i++) await nap(250);
  await call('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  await nap(400);
  console.log('GPU arrays for the landscape in MB:', await run(`JSON.stringify(Object.fromEntries(Object.entries(__sky.app.engine.store.arrays).map(([k, a]) => [k, Math.round(a.bytes / 1048576)])))`));

  const processes = () => execFileSync('ps', ['-Ao', 'pid=,rss=,command='], { maxBuffer: 1e8 }).toString().split('\n').filter((l) => l.includes(profile));
  const largest = (type) => processes().filter((l) => l.includes(`--type=${type}`)).map((l) => l.trim().split(/\s+/)).sort((a, b) => b[1] - a[1])[0];
  const footprint = (pid) => {
    try {
      return execFileSync('/usr/bin/footprint', [pid], { stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1e8 }).toString().match(/Footprint:\s*([\d.]+ \w+)/)?.[1];
    } catch {
      return 'macOS only';
    }
  };
  for (let r = 1; r <= Number(rounds); r++) {
    const s = await run(`(async () => {
      const { app } = __sky;
      app.fly();
      for (let leg = 0; leg < 6; leg++) { app.mode = 'tour'; await app.nextLeg(leg); }
      const { store, renderer } = app.engine;
      const { geometries, textures } = renderer.info.memory;
      return { tiles_loaded: store.stats.loaded, loaded_mb: Math.round(store.stats.bytes / 1048576), tiles_kept: store.tiles.size, failed: store.stats.failed, geometries, textures };
    })()`);
    let heap = 0;
    let buffers = 0;
    for (const w of [undefined, ...workers]) {
      await call('HeapProfiler.collectGarbage', {}, w);
      const h = await call('Runtime.getHeapUsage', {}, w);
      heap += h.usedSize ?? 0;
      buffers += h.backingStorageSize ?? 0;
    }
    await nap(400);
    console.log(JSON.stringify({ round: r, ...s, js_heaps_mb: Math.round(heap / 1048576), buffers_mb: Math.round(buffers / 1048576), page_footprint: footprint(largest('renderer')[0]), gpu_process_mb: Math.round(largest('gpu-process')[1] / 1024) }));
  }
  ws.close();
} finally {
  chrome.kill();
  await nap(1200);
  rmSync(profile, { recursive: true, force: true });
}
