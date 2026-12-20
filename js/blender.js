// Backend client: Blender MCP bridge, workspace file manager (create / rename / duplicate / delete FBX…), Blender jobs
import { S, $, log, toast, esc, fmtBytes, upsertRemoteJob, confirmBox, modal, download, emit, sleep, job } from './core.js';

export const BE = { url: '', ok: false, st: null, files: [], sel: new Set() };

// Operation catalogue (executed by blender_scripts/ts_ops.py)
export const OPS = {
  info: { label: 'Đọc thông tin file (xương, action, mesh)', inputs: 1 },
  convert: { label: 'Chuyển định dạng (FBX↔GLB/OBJ/BVH/USDZ/BLEND)', inputs: 1, params: { to: ['fbx', 'glb', 'gltf', 'obj', 'bvh', 'usdz', 'blend'], preset: ['mixamo', 'unity', 'unreal', 'blender'] } },
  mixamo_rename: { label: 'Đổi tên xương → mixamorig: (Mixamo)', inputs: 1, params: { to: ['fbx', 'glb'] } },
  merge_anims: { label: 'Gộp nhiều FBX anim Mixamo → 1 FBX multi-clip', inputs: 'many', hint: 'File chọn đầu tiên = model gốc (có skin); các file sau = animation' },
  strip_mesh: { label: 'Bỏ mesh, chỉ giữ armature + animation (FBX)', inputs: 1 },
  list_actions: { label: 'Liệt kê action/clip', inputs: 1 },
  rename_action: { label: 'Đổi tên action', inputs: 1, params: { old: '', new: '' } },
  delete_action: { label: 'Xoá action', inputs: 1, params: { name: '' } },
  apply_transforms: { label: 'Apply rotation/scale (sửa scale 0.01 / trục)', inputs: 1, params: { to: ['fbx', 'glb'] } },
  rescale: { label: 'Đổi tỉ lệ toàn bộ', inputs: 1, params: { scale: '0.01', to: ['fbx', 'glb'] } },
  set_fps: { label: 'Đặt FPS scene khi xuất', inputs: 1, params: { fps: '30', to: ['fbx', 'glb'] } },
  decimate: { label: 'Decimate (giữ skin weights)', inputs: 1, params: { ratio: '0.5', to: ['fbx', 'glb'] } },
  remesh: { label: 'Retopo QuadriFlow (mesh tĩnh)', inputs: 1, params: { faces: '5000', to: ['glb', 'fbx', 'obj'] } },
  uv_smart: { label: 'Smart UV Project', inputs: 1, params: { to: ['glb', 'fbx', 'obj'] } },
  bake_maps: { label: 'Bake AO / Normal (Cycles)', inputs: 1, params: { maps: ['ao', 'normal', 'ao,normal'], size: '1024' } },
  bvh_to_fbx: { label: 'V2Fun BVH → FBX (tuỳ chọn tên Mixamo)', inputs: 1, params: { mixamo: ['1', '0'] } },
  fbx_to_bvh: { label: 'FBX → BVH (cho V2Fun / mocap tool)', inputs: 1 },
  anim_qa: { label: 'Test animation (Blender Python) — báo cáo JSON điểm từng action', inputs: 1 },
  anim_fix: { label: 'Sửa animation (Blender Python) — quaternion/mượt/loop/trôi gốc/đất → file mới', inputs: 1, params: { smooth: '1', loop: ['auto', '1', '0'], to: ['fbx', 'glb'] } },
  addon_import: { label: '[Addon] Import file vào Blender đang mở', inputs: 1, mode: 'addon' },
  addon_export: { label: '[Addon] Xuất scene Blender đang mở → workspace', inputs: 0, mode: 'addon', params: { name: 'from_blender', to: ['fbx', 'glb'] } },
};

const api = async (path, opt = {}) => {
  const r = await fetch(BE.url + path, opt); const ct = r.headers.get('content-type') || '';
  const body = ct.includes('json') ? await r.json() : await r.text();
  if (!r.ok) throw new Error(body?.error || body || r.statusText); return body;
};

export async function checkBackend() {
  const pill = $('#beStatus');
  const url = ($('#beUrl').value || '').trim().replace(/\/$/, '');
  BE.url = url; localStorage.setItem('ts.beUrl', url);
  try {
    BE.st = await api('/api/status'); BE.ok = true;
    const b = BE.st.blender, ad = BE.st.addon;
    pill.className = 'pill ' + (b || ad?.reachable ? 'ok' : 'warn');
    pill.textContent = `Backend OK · Blender: ${b ? b.version : 'không thấy'} · MCP addon: ${ad?.reachable ? 'kết nối' : 'tắt'}`;
    log(`Backend: workspace=${BE.st.workspace}, blender=${b ? b.path : 'none'}, addon ${ad?.host}:${ad?.port} ${ad?.reachable ? 'OK' : 'không phản hồi'}`, b || ad?.reachable ? 'o' : 'w');
    await refreshFiles(); emit('backend', BE.st);
  } catch (e) {
    BE.ok = false; BE.st = null; pill.className = 'pill off'; pill.textContent = 'Backend: chưa kết nối';
    $('#beFiles').innerHTML = `<li><span class="note warn">Không kết nối được backend (${esc(e.message)}). Chạy: python backend/server.py rồi mở http://127.0.0.1:8787</span></li>`;
    emit('backend', null);
  }
}

export async function refreshFiles() {
  if (!BE.ok) return; const r = await api('/api/files'); BE.files = r.files; renderFiles();
}
function renderFiles() {
  const ul = $('#beFiles'); if (!BE.files.length) { ul.innerHTML = '<li><span class="note">Workspace trống — upload hoặc "Tạo FBX từ scene"</span></li>'; return; }
  ul.innerHTML = BE.files.map(f => `<li data-p="${esc(f.path)}" class="${BE.sel.has(f.path) ? 'sel' : ''}"><input type="checkbox" ${BE.sel.has(f.path) ? 'checked' : ''}><span title="${esc(f.path)}">${esc(f.path)} <small>${fmtBytes(f.size)}</small></span>
    <button data-a="load" title="Mở trong viewport">👁</button><button data-a="dl" title="Tải về">⬇</button><button data-a="ren" title="Đổi tên">✎</button><button data-a="dup" title="Nhân bản">⧉</button><button data-a="del" title="Xoá (vào .trash)">🗑</button></li>`).join('');
}
const order = []; // selection order (first = base for merge)
export function initFileUI(onLoadBuffer) {
  $('#beFiles').addEventListener('click', async e => {
    const li = e.target.closest('li[data-p]'); if (!li) return; const p = li.dataset.p; const a = e.target.dataset?.a;
    try {
      if (e.target.type === 'checkbox' || !a) { if (BE.sel.has(p)) { BE.sel.delete(p); order.splice(order.indexOf(p), 1); } else { BE.sel.add(p); order.push(p); } renderFiles(); return; }
      if (a === 'load') { const buf = await (await fetch(BE.url + '/api/files/raw?path=' + encodeURIComponent(p))).arrayBuffer(); await onLoadBuffer(p.split('/').pop(), buf); }
      if (a === 'dl') { const b = await (await fetch(BE.url + '/api/files/raw?path=' + encodeURIComponent(p))).blob(); download(b, p.split('/').pop()); }
      if (a === 'ren') { const box = document.createElement('div'); box.innerHTML = `<input id="rnIn" style="width:100%" value="${esc(p.split('/').pop())}">`; const ok = await modal('Đổi tên ' + p, box, [{ t: 'Huỷ', v: false }, { t: 'Đổi tên', v: true, primary: true }]);
        if (ok) { await api('/api/files/rename', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: p, new_name: box.querySelector('#rnIn').value }) }); log('Đã đổi tên ' + p, 'o'); } }
      if (a === 'dup') { const r = await api('/api/files/duplicate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: p }) }); log('Nhân bản → ' + r.path, 'o'); }
      if (a === 'del') { if (await confirmBox('Xoá file?', `<p>${esc(p)} sẽ được chuyển vào <code>workspace/.trash/</code> (có thể khôi phục thủ công).</p>`)) { await api('/api/files/delete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: p }) }); BE.sel.delete(p); log('Đã xoá (vào .trash): ' + p, 'o'); } }
      await refreshFiles();
    } catch (err) { toast(err.message, 'err'); log(err.message, 'e'); }
  });
  const sel = $('#beOp'); sel.innerHTML = Object.entries(OPS).map(([k, o]) => `<option value="${k}">${esc(o.label)}</option>`).join('');
  sel.onchange = renderArgs; renderArgs();
}
function renderArgs() {
  const op = OPS[$('#beOp').value]; const box = $('#beOpArgs');
  box.innerHTML = (op.hint ? `<div class="note">${esc(op.hint)}</div>` : '') + Object.entries(op.params || {}).map(([k, v]) => Array.isArray(v)
    ? `<div class="row"><label>${k}</label><select data-k="${k}">${v.map(x => `<option>${x}</option>`).join('')}</select></div>`
    : `<div class="row"><label>${k}</label><input data-k="${k}" value="${esc(v)}"></div>`).join('') + `<div class="note">Đầu vào: ${op.inputs === 'many' ? 'nhiều file (tick theo thứ tự)' : op.inputs ? 'file đang tick' : 'không cần'} · Kết quả ghi ra file MỚI, file gốc được giữ nguyên + backup.</div>`;
}

export async function upload(name, data) {
  const r = await api('/api/files/upload?name=' + encodeURIComponent(name), { method: 'POST', body: data }); log('Upload → ' + r.path, 'o'); await refreshFiles(); return r.path;
}
export const selectedFiles = () => order.filter(p => BE.sel.has(p));
export async function runOp(op, inputs, params = {}, localJob = null) {
  if (!BE.ok) throw new Error('Chưa kết nối backend — chạy python backend/server.py');
  if (op !== 'addon_import' && op !== 'addon_export' && op !== 'scene_info' && !BE.st?.blender)
    throw new Error('Chưa cấu hình Blender (backend không tìm thấy Blender — đặt BLENDER_PATH hoặc thêm blender vào PATH). Chưa chạy gì cả.');
  const r = await api('/api/blender/op', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op, inputs, params, mode: OPS[op]?.mode || 'auto' }) });
  log(`Blender job #${r.job.id} ${op} (${r.job.mode})`, 'i'); upsertRemoteJob(r.job, localJob);
  for (;;) {
    if (localJob?.cancelled) throw new Error('Đã huỷ chờ job Blender (job phía server có thể vẫn chạy)');
    await sleep(1000); const j = (await api('/api/jobs/' + r.job.id)).job; upsertRemoteJob(j, localJob);
    if (localJob && !localJob.cancelled) localJob.set(j.status === 'done' || j.status === 'error' ? 1 : 0.01, j.message || 'Blender đang chạy (không đo được % — xem thời gian đã chạy)…');
    if (j.status === 'done') { log(`Blender ${op} xong: ${j.message}`, 'o'); if (j.result?.report) log(JSON.stringify(j.result.report).slice(0, 1500), 'd'); await refreshFiles(); return j; }
    if (j.status === 'error') { if (j.log) log(j.log.slice(-1500), 'e'); throw new Error(j.message || 'Blender lỗi'); } }
}
export async function runSelectedOp() {
  const op = $('#beOp').value; const def = OPS[op]; const inputs = order.filter(p => BE.sel.has(p));
  if (def.inputs === 1 && inputs.length !== 1) return toast('Tick đúng 1 file đầu vào');
  if (def.inputs === 'many' && inputs.length < 2) return toast('Tick ít nhất 2 file (model gốc trước)');
  const params = {}; $('#beOpArgs').querySelectorAll('[data-k]').forEach(el => params[el.dataset.k] = el.value);
  try { const j = await runOp(op, inputs, params); const outs = j.result?.outputs || [];
    const box = `<p>${esc(j.message)}</p>${outs.length ? '<p>File mới: ' + outs.map(esc).join(', ') + '</p>' : ''}${j.result?.report ? '<pre style="max-height:300px;overflow:auto">' + esc(JSON.stringify(j.result.report, null, 1)) + '</pre>' : ''}`;
    modal('Blender: ' + OPS[op].label, box);
  } catch (e) { toast(e.message, 'err'); }
}
export async function sceneInfo() { try { const r = await api('/api/blender/scene'); modal('Scene Blender (MCP addon)', '<pre style="max-height:400px;overflow:auto">' + esc(JSON.stringify(r, null, 1)) + '</pre>'); } catch (e) { toast(e.message, 'err'); } }
export const backendUrl = () => BE.url;
export { api };
