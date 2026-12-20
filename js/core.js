// Core: state, log, history (undo/redo), jobs, IndexedDB store, UI helpers
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

export const S = {
  model: null,        // { root, name, format, meshes:[], skinned:[], skeleton, bones:[], originalBytes }
  selBone: null,
  clips: [],          // [{id,name,clip,source,fps,notes}]
  curClip: null,      // id
  seq: [],            // ids for sequencer
  dirty: false,
  debug: false,
  fps: 30,
  report: null,
};

export const bus = new EventTarget();
export const emit = (n, d) => bus.dispatchEvent(new CustomEvent(n, { detail: d }));
export const on = (n, f) => bus.addEventListener(n, e => f(e.detail));

// ---------- Log ----------
const logLines = [];
export function log(msg, lvl = 'i') {
  if (lvl === 'd' && !S.debug) return;
  const t = new Date().toLocaleTimeString();
  logLines.push({ t, msg: String(msg), lvl });
  if (logLines.length > 800) logLines.shift();
  const box = $('#logBox');
  if (box) {
    const d = document.createElement('div');
    d.className = lvl; d.textContent = `[${t}] ${msg}`;
    box.appendChild(d); box.scrollTop = box.scrollHeight;
    while (box.childNodes.length > 400) box.firstChild.remove();
  }
  if (lvl === 'e') console.error(msg); else if (S.debug) console.log(msg);
}
export const logText = () => logLines.map(l => `[${l.t}] ${l.lvl.toUpperCase()} ${l.msg}`).join('\n');
window.addEventListener('error', e => log('JS lỗi: ' + e.message + ' @' + (e.filename || '').split('/').pop() + ':' + e.lineno, 'e'));
window.addEventListener('unhandledrejection', e => log('Promise lỗi: ' + (e.reason?.message || e.reason), 'e'));

export function toast(msg, kind = '') {
  const d = document.createElement('div');
  d.className = 'toast ' + kind; d.textContent = msg;
  $('#toasts').appendChild(d); setTimeout(() => d.remove(), 3500);
}

// ---------- History ----------
const undoStack = [], redoStack = [];
export const history = {
  push(cmd) { undoStack.push(cmd); if (undoStack.length > 80) undoStack.shift(); redoStack.length = 0; S.dirty = true; log('✓ ' + cmd.label, 'o'); emit('history'); },
  undo() { const c = undoStack.pop(); if (!c) return toast('Không còn gì để hoàn tác'); c.undo(); redoStack.push(c); S.dirty = true; log('↶ Hoàn tác: ' + c.label); emit('history'); emit('changed'); },
  redo() { const c = redoStack.pop(); if (!c) return toast('Không còn gì để làm lại'); c.redo(); undoStack.push(c); S.dirty = true; log('↷ Làm lại: ' + c.label); emit('history'); emit('changed'); },
  get canUndo() { return undoStack.length > 0; }, get canRedo() { return redoStack.length > 0; },
  clear() { undoStack.length = 0; redoStack.length = 0; emit('history'); },
};
// Run fn(), recording a snapshot-based command (snap() returns state, restore(state) applies it)
export function doCmd(label, snap, restore, fn) {
  const before = snap();
  const r = fn();
  const after = snap();
  history.push({ label, undo: () => restore(before), redo: () => restore(after) });
  emit('changed');
  return r;
}

// ---------- Jobs (loading bar: % + bước + thời gian + ETA + nút huỷ) ----------
let jobSeq = 0;
export const jobs = new Map();
let jobTimer = null;
export function job(name) {
  const j = { id: 'L' + (++jobSeq), name, progress: 0, status: 'running', msg: '', t0: performance.now(), cancelled: false, remote: false };
  jobs.set(j.id, j); renderJobs();
  return {
    set(p, msg) { if (j.cancelled) return; j.progress = Math.max(0, Math.min(1, p)); if (msg) j.msg = msg; renderJobs(); },
    done(msg = 'xong') { if (j.cancelled) return; j.progress = 1; j.status = 'done'; j.msg = msg + ` (${((performance.now() - j.t0) / 1000).toFixed(1)}s)`; renderJobs(); },
    fail(err) { if (j.cancelled) { j.status = 'cancelled'; j.msg = 'đã huỷ'; renderJobs(); return; } j.status = 'error'; j.msg = String(err?.message || err); renderJobs(); log(name + ': ' + j.msg, 'e'); },
    get cancelled() { return j.cancelled; },
    cancel() { j.cancelled = true; j.status = 'cancelled'; j.msg = 'đã huỷ' + (j.remote ? ' chờ (job phía server có thể vẫn chạy)' : ''); renderJobs(); },
    _j: j,
  };
}
export function upsertRemoteJob(rj, localJob = null) {
  const id = 'R' + rj.id;
  const prev = jobs.get(id);
  const j = prev || { id, name: '[Blender] ' + rj.op, progress: 0, status: 'running', msg: '', t0: performance.now(), cancelled: false, remote: true };
  j.status = rj.status === 'queued' ? 'running' : rj.status;
  j.progress = (j.status === 'done' || j.status === 'error') ? 1 : Math.max(j.progress, 0.05);
  j.msg = rj.message || (j.status === 'running' ? 'Blender đang chạy…' : '');
  jobs.set(id, j);
  if (localJob?._j) { localJob._j.remote = true; localJob._j.remoteId = id; }
  renderJobs();
  return j;
}
function fmtEta(j) {
  const el = (performance.now() - j.t0) / 1000;
  if (j.status !== 'running') return '';
  if (j.progress > 0.02 && j.progress < 1) return ` · ${el.toFixed(0)}s · còn ~${Math.max(0, el / j.progress - el).toFixed(0)}s`;
  return ` · ${el.toFixed(0)}s`;
}
function renderJobs() {
  const ul = $('#jobList'); if (!ul) return;
  const arr = [...jobs.values()].slice(-25).reverse();
  ul.innerHTML = arr.map(j => {
    const pct = Math.round((j.progress || 0) * 100);
    const icon = j.status === 'done' ? '✔' : j.status === 'error' ? '✖' : j.status === 'cancelled' ? '⦸' : '…';
    return `<li><span class="st-${j.status}">${icon}</span> ${esc(j.name)} <b>${j.status === 'running' ? pct + '%' : ''}</b> <small>${esc(j.msg)}${fmtEta(j)}</small>${j.status === 'running' ? `<button data-jobcancel="${j.id}" title="Huỷ">Huỷ</button>` : ''}<progress value="${j.progress}" max="1"></progress></li>`;
  }).join('');
  if (!ul.dataset.wired) {
    ul.dataset.wired = '1';
    ul.addEventListener('click', e => {
      const b = e.target.closest('[data-jobcancel]'); if (!b) return;
      const j = jobs.get(b.dataset.jobcancel);
      if (j) { j.cancelled = true; j.status = 'cancelled'; j.msg = 'đã huỷ' + (j.remote ? ' chờ (job phía server có thể vẫn chạy)' : ''); renderJobs(); }
    });
  }
  const anyRunning = arr.some(j => j.status === 'running');
  if (anyRunning && !jobTimer) jobTimer = setInterval(renderJobs, 500);
  if (!anyRunning && jobTimer) { clearInterval(jobTimer); jobTimer = null; }
}
export const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const nextFrame = () => new Promise(r => requestAnimationFrame(() => r()));

// ---------- Modal ----------
export function modal(title, html, buttons = [{ t: 'Đóng', v: null }]) {
  return new Promise(res => {
    $('#mTitle').textContent = title;
    const body = $('#mBody'); if (typeof html === 'string') body.innerHTML = html; else { body.innerHTML = ''; body.appendChild(html); }
    const bb = $('#mBtns'); bb.innerHTML = '';
    buttons.forEach(b => { const x = document.createElement('button'); x.textContent = b.t; if (b.primary) x.className = 'primary'; x.onclick = () => { $('#modal').classList.add('hidden'); res(b.v); }; bb.appendChild(x); });
    $('#modal').classList.remove('hidden');
  });
}
export const confirmBox = (title, html) => modal(title, html, [{ t: 'Huỷ', v: false }, { t: 'Xác nhận', v: true, primary: true }]);

// ---------- Downloads ----------
export function download(data, name, type = 'application/octet-stream') {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  log('Đã tải xuống: ' + name + ' (' + fmtBytes(blob.size) + ')', 'o');
}
export const fmtBytes = n => n > 1048576 ? (n / 1048576).toFixed(2) + ' MB' : n > 1024 ? (n / 1024).toFixed(1) + ' KB' : n + ' B';

// ---------- IndexedDB ----------
let dbP = null;
function db() {
  if (dbP) return dbP;
  dbP = new Promise((res, rej) => {
    const r = indexedDB.open('tripo-studio', 2);
    r.onupgradeneeded = () => { const d = r.result; for (const s of ['projects', 'backups', 'clips', 'kv']) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return dbP;
}
export const idb = {
  async put(store, key, val) { const d = await db(); return new Promise((res, rej) => { const t = d.transaction(store, 'readwrite'); t.objectStore(store).put(val, key); t.oncomplete = () => res(); t.onerror = () => rej(t.error); }); },
  async get(store, key) { const d = await db(); return new Promise((res, rej) => { const q = d.transaction(store).objectStore(store).get(key); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); },
  async del(store, key) { const d = await db(); return new Promise((res, rej) => { const t = d.transaction(store, 'readwrite'); t.objectStore(store).delete(key); t.oncomplete = () => res(); t.onerror = () => rej(t.error); }); },
  async keys(store) { const d = await db(); return new Promise((res, rej) => { const q = d.transaction(store).objectStore(store).getAllKeys(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); },
};
