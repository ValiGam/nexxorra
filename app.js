'use strict';
const $view = document.getElementById('view'), $nav = document.getElementById('nav');
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const state = { m: load('nx-metrics', {}), base: load('nx-base', null), done: load('nx-done', {}), files: [], dupes: null, busy: false };
let page = 'Dashboard', battery = null;

const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const card = (title, ...kids) => el('section', { className: 'card' }, el('h2', { textContent: title }), ...kids);
const row = (k, v) => el('div', { className: 'row' }, el('span', { textContent: k }), el('b', { textContent: v ?? 'Not measured' }));
const note = t => el('small', { textContent: t });
const fmt = (v, unit, d = 0) => Number.isFinite(v) ? `${v.toFixed(d)} ${unit}` : null;
const size = b => b > 1e9 ? fmt(b / 1e9, 'GB', 2) : b > 1e6 ? fmt(b / 1e6, 'MB', 1) : fmt(b / 1e3, 'KB', 1);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const btn = (label, fn) => el('button', { textContent: label, disabled: state.busy, onclick: async () => {
  if (state.busy) return;
  state.busy = true; render();
  try { await fn(); } catch (e) { alert('Failed: ' + e.message); }
  state.busy = false; save('nx-metrics', state.m); render();
}});
function chart(values) {
  const box = el('div');
  if (!values || values.length < 2) return box;
  const max = Math.max(...values, 1);
  const pts = values.map((v, i) => `${i / (values.length - 1) * 300},${85 - v / max * 75}`).join(' ');
  box.innerHTML = `<svg viewBox="0 0 300 90" preserveAspectRatio="none" role="img" aria-label="Samples chart"><polyline points="${pts}" fill="none" stroke="#1e90ff" stroke-width="2.5"/></svg>`;
  box.append(note(`Peak sample: ${max.toFixed(1)}`));
  return box;
}

function device() {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const os = ios ? 'iOS / iPadOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Unknown';
  const browser = /Edg|EdgiOS/.test(ua) ? 'Edge' : /OPR/.test(ua) ? 'Opera' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'Unknown';
  return { os, browser, type: /iPad/.test(ua) || (ios && /Mac/.test(ua)) ? 'Tablet' : /Mobi|iPhone/.test(ua) ? 'Phone' : 'Desktop or tablet' };
}
function score(m) {
  const clamp = v => Math.max(0, Math.min(100, v));
  const parts = [];
  if (Number.isFinite(m.ping)) parts.push(clamp(100 - (m.ping - 40) / 3));
  if (Number.isFinite(m.loss)) parts.push(clamp(100 - m.loss * 10));
  if (Number.isFinite(m.fps)) parts.push(clamp(m.fps / 60 * 100));
  if (Number.isFinite(m.delay)) parts.push(clamp(100 - m.delay * 4));
  return { value: parts.length ? Math.round(parts.reduce((a, b) => a + b) / parts.length) : null, n: parts.length };
}

async function timed(url, opts = {}, ms = 30000) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), ms), start = performance.now();
  try {
    const r = await fetch(url, { ...opts, cache: 'no-store', signal: c.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status + ' (is server.js running?)');
    const body = await r.arrayBuffer();
    return { ms: performance.now() - start, bytes: body.byteLength };
  } finally { clearTimeout(t); }
}
async function netTest() {
  if (!navigator.onLine) throw new Error('You are offline');
  await timed('api/ping?warm', {}, 8000);
  const s = [], N = 20;
  for (let i = 0; i < N; i++) {
    try { s.push((await timed('api/ping?' + i, {}, 3000)).ms); } catch {}
    await sleep(100);
  }
  if (s.length < 2) throw new Error('Too many requests failed');
  const sorted = [...s].sort((a, b) => a - b);
  const d = await timed('api/down?bytes=10000000');
  if (d.bytes !== 10000000) throw new Error('Incomplete download');
  const data = new Uint8Array(4e6);
  for (let i = 0; i < data.length; i += 65536) crypto.getRandomValues(data.subarray(i, i + 65536));
  const u = await timed('api/up', { method: 'POST', body: data });
  Object.assign(state.m, {
    ping: sorted[Math.floor(s.length / 2)], samples: s,
    jitter: s.slice(1).reduce((a, v, i) => a + Math.abs(v - s[i]), 0) / (s.length - 1),
    loss: (N - s.length) / N * 100,
    down: d.bytes * 8 / d.ms / 1000, up: data.length * 8 / u.ms / 1000
  });
}
async function perfTest() {
  await sleep(100);
  let x = 0, ops = 0; const start = performance.now();
  while (performance.now() - start < 500) { for (let i = 0; i < 1e5; i++) x = (x + Math.imul(i, 31)) | 0; ops += 1e5; }
  const cpu = ops / (performance.now() - start) / 1000;
  const delays = [];
  for (let i = 0; i < 20; i++) { const t = performance.now(); await sleep(10); delays.push(Math.max(0, performance.now() - t - 10)); }
  const frames = await new Promise((res, rej) => {
    const f = []; let last, first;
    const guard = setTimeout(() => rej(new Error('Keep this tab visible during the test')), 8000);
    const tick = t => {
      first ??= t; if (last) f.push(t - last); last = t;
      if (t - first < 2000) requestAnimationFrame(tick); else { clearTimeout(guard); res(f); }
    };
    requestAnimationFrame(tick);
  });
  Object.assign(state.m, { cpu, check: x, delay: delays.reduce((a, b) => a + b) / delays.length,
    fps: 1000 * frames.length / frames.reduce((a, b) => a + b), frames,
    heap: performance.memory ? performance.memory.usedJSHeapSize : null });
}
async function findDupes() {
  if (!crypto.subtle) throw new Error('Hashing needs HTTPS or localhost');
  const bySize = new Map(), byHash = new Map(); let skipped = 0;
  for (const f of state.files) bySize.set(f.size, [...(bySize.get(f.size) || []), f]);
  for (const group of bySize.values()) {
    if (group.length < 2) continue;
    for (const f of group) {
      if (f.size > 2e8) { skipped++; continue; }
      const h = new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer())).join('.');
      byHash.set(h, [...(byHash.get(h) || []), f]);
    }
  }
  state.dupes = { groups: [...byHash.values()].filter(g => g.length > 1), skipped };
}
function exportReport() {
  const blob = new Blob([JSON.stringify({ date: new Date().toISOString(), device: device(), metrics: state.m, baseline: state.base }, null, 2)], { type: 'application/json' });
  const a = el('a', { href: URL.createObjectURL(blob), download: 'nexxorra-report.json' });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const METRICS = [['Latency', 'ping', 'ms'], ['Jitter', 'jitter', 'ms'], ['Failed requests', 'loss', '%'], ['Download', 'down', 'Mbps'], ['Upload', 'up', 'Mbps'], ['CPU loop', 'cpu', 'M ops/s'], ['Frame rate', 'fps', 'fps'], ['Timer delay', 'delay', 'ms']];
const rows = (from, to) => METRICS.slice(from, to).map(([n, k, u]) => row(n, fmt(state.m[k], u, 1)));

const pages = {
  Dashboard() {
    const d = device(), s = score(state.m);
    const ring = el('div', { className: 'ring' }, el('b', { textContent: s.value ?? '?' }));
    ring.style.setProperty('--p', s.value ?? 0);
    return [card('Health score', ring, note(s.n ? `Based on ${s.n} of 4 measurements. It is a NEXXORRA heuristic, not a hardware diagnosis.` : 'Run the tests to get a score.'),
      el('div', {}, btn('Run all tests', async () => { await perfTest(); await netTest(); }))),
      card('This device', row('Type', d.type), row('System', d.os), row('Browser', d.browser),
        row('Screen', `${screen.width} × ${screen.height} @${devicePixelRatio}x`), row('Logical cores', navigator.hardwareConcurrency || 'Not exposed'),
        note('Browsers do not reliably expose the exact phone model.'))];
  },
  Network() {
    return [card('Network diagnostics', btn(state.busy ? 'Testing…' : 'Test network', netTest), ...rows(0, 5), chart(state.m.samples),
      note('Uses about 14 MB of data. Measures the path to this server. "Failed requests" is the HTTP-level stand-in for packet loss, since browsers cannot send ICMP or see lost packets.'))];
  },
  Performance() {
    return [card('Performance engine', btn(state.busy ? 'Testing…' : 'Run benchmark', perfTest), ...rows(5, 8),
      row('JavaScript heap', state.m.heap ? size(state.m.heap) : 'Not available or not measured'), chart(state.m.frames),
      note('The chart shows frame times in ms. Heap is this page only, in Chromium browsers. Low Power Mode can cap frame rate.'), el('div', {}, btn('Export report', exportReport)))];
  },
  Battery() {
    if (!battery) return [card('Battery', note('This browser does not expose battery data (normal on iPhone and Firefox). Check Settings > Battery.'))];
    const p = Math.round(battery.level * 100);
    return [card('Battery intelligence', row('Level', p + '%'), row('Charging', battery.charging ? 'Yes' : 'No'),
      el('p', { textContent: !battery.charging && p <= 20 ? 'Turn on battery saver and charge soon.' : 'Lower screen brightness and check per-app battery use in system settings.' }))];
  },
  Storage() {
    const input = el('input', { type: 'file', multiple: true, hidden: true, onchange: e => { state.files = [...e.target.files]; state.dupes = null; render(); } });
    const list = files => files.map(f => el('div', { className: 'row' }, el('span', { textContent: f.name }), el('b', { textContent: size(f.size) })));
    const big = [...state.files].sort((a, b) => b.size - a.size).slice(0, 10);
    const out = [card('Storage analyzer', el('label', { className: 'pick', textContent: 'Choose files' }, input),
      note(' Files stay on your device and are never changed or deleted.'), row('Selected', `${state.files.length} files, ${size(state.files.reduce((a, f) => a + f.size, 0))}`), ...list(big))];
    if (state.files.length) out.push(card('Duplicates', btn('Find identical files', findDupes),
      ...(state.dupes ? [note(`${state.dupes.groups.length} groups found, ${state.dupes.skipped} files over 200 MB skipped. Delete extra copies in your Files or gallery app after checking them.`),
        ...state.dupes.groups.flatMap((g, i) => [el('p', { textContent: 'Group ' + (i + 1) }), ...list(g)])] : [])));
    return out;
  },
  Optimize() {
    const m = state.m, tips = [];
    if (m.ping > 100) tips.push(['ping', 'High latency: move closer to the router or try another network.']);
    if (m.jitter > 30) tips.push(['jitter', 'Unstable latency: pause downloads and streaming, then retest.']);
    if (m.loss > 0) tips.push(['loss', 'Some requests failed: restart Wi-Fi or compare with mobile data.']);
    if (m.fps < 50) tips.push(['fps', 'Low frame rate: turn off Low Power Mode, close other tabs, retest.']);
    if (m.delay > 16) tips.push(['delay', 'Slow response: restart the browser and retest.']);
    if (battery && !battery.charging && battery.level <= .2) tips.push(['batt', 'Low battery: charge before benchmarking.']);
    const todo = tips.map(([id, text]) => el('label', { className: 'row' }, el('span', { textContent: text }),
      el('input', { type: 'checkbox', checked: !!state.done[id], onchange: e => { state.done[id] = e.target.checked && new Date().toLocaleDateString(); save('nx-done', state.done); } })));
    const compare = METRICS.map(([n, k, u]) => row(n, `${fmt(state.base?.[k], u, 1) ?? '—'} → ${fmt(m[k], u, 1) ?? '—'}`));
    return [card('Recommendations', ...(todo.length ? todo : [note(Object.keys(m).length ? 'No problems detected in your measurements.' : 'Run the tests first.')])),
      card('Before and after', btn('Save current as "before"', () => { state.base = { ...m }; save('nx-base', state.base); }), ...compare,
        note('Change something, run the tests again, and compare. Small differences are often normal variation.'))];
  }
};
function render() {
  $view.replaceChildren(...pages[page]());
  $nav.replaceChildren(...Object.keys(pages).map(name => el('button', { textContent: name, ariaCurrent: name === page ? 'page' : 'false', onclick: () => { page = name; render(); scrollTo(0, 0); } })));
}
render();
navigator.getBattery?.().then(b => { battery = b; b.onlevelchange = b.onchargingchange = render; render(); }).catch(() => {});
