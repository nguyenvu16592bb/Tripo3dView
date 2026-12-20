// Weapons & props: import, attach to bone socket, offset/rotation/scale, preview
import * as THREE from 'three';
import { S, $, log, history, toast, emit, on } from './core.js';
import { parseFile } from './model.js';
import { attachTC, V } from './viewport.js';
import { detectMap } from './bones.js';

export const PR = { obj: null, base: 1, name: '', socket: null, prev: null };

export function fillSockets() {
  const sel = $('#propSocket'); const M = S.model; sel.innerHTML = '';
  if (!M?.bones.length) { sel.innerHTML = '<option value="">(không có xương — gắn vào gốc)</option>'; return; }
  const { canon } = detectMap(M.bones.map(b => b.name));
  for (const b of M.bones) { const o = document.createElement('option'); o.value = b.name; o.textContent = b.name + (b.name === canon.rHand ? '  (Hand_R_Socket)' : b.name === canon.lHand ? '  (Hand_L_Socket)' : ''); sel.appendChild(o); }
  sel.value = canon.rHand || M.bones[0].name;
  if (PR.obj) attach(sel.value, false);
}

export async function loadProp(file) {
  const buf = await file.arrayBuffer(); const { root } = await parseFile(file.name, buf);
  // normalise: longest side -> 0.9 world units at viewport scale
  root.updateMatrixWorld(true); const box = new THREE.Box3().setFromObject(root); const sz = box.getSize(new THREE.Vector3());
  const holder = new THREE.Group(); holder.name = 'Weapon_' + file.name.replace(/\.\w+$/, '').replace(/[^\w]/g, '_');
  const inner = new THREE.Group(); inner.add(root); root.position.sub(box.getCenter(new THREE.Vector3())); holder.add(inner);
  PR.base = 1 / (Math.max(sz.x, sz.y, sz.z) || 1); inner.scale.setScalar(PR.base * 0.9);
  const old = PR.obj; remove(true);
  PR.obj = holder; PR.name = file.name; attach($('#propSocket').value, false);
  history.push({ label: 'Gắn vũ khí ' + file.name, undo: () => { remove(true); if (old) { PR.obj = old; attach(PR.socket, false); } }, redo: () => { remove(true); PR.obj = holder; attach(PR.socket, false); } });
  buildPreview(); info(); log('Đã nạp prop: ' + file.name, 'o');
}
export function remove(silent) {
  const o = PR.obj, sock = PR.socket; if (!o) return;
  o.removeFromParent(); if (V.tc.object === o) V.tc.detach();
  if (silent) return;
  PR.obj = null; info();
  history.push({ label: 'Gỡ vũ khí', undo: () => { PR.obj = o; attach(sock, false); }, redo: () => { o.removeFromParent(); PR.obj = null; info(); } });
}
export function attach(boneName, record = true) {
  if (!PR.obj) return; const M = S.model; const b = M?.bones.find(x => x.name === boneName);
  const parent = b || M?.root || V.propsRoot; PR.socket = boneName;
  parent.add(PR.obj);
  // compensate parent world scale so the prop keeps its viewport size
  parent.updateMatrixWorld(true); const ws = parent.getWorldScale(new THREE.Vector3()).x || 1; PR.obj.userData.comp = 1 / ws; applyInputs(false); info();
  if (record) log('Gắn vào socket ' + boneName);
}
export function applyInputs(record = true) {
  if (!PR.obj) return; const n = id => parseFloat($(id).value) || 0; const comp = PR.obj.userData.comp || 1; const s = (parseFloat($('#pS').value) || 1) * comp;
  PR.obj.position.set(n('#pOx'), n('#pOy'), n('#pOz')).multiplyScalar(comp);
  PR.obj.rotation.set(...['#pRx', '#pRy', '#pRz'].map(i => THREE.MathUtils.degToRad(n(i))));
  PR.obj.scale.setScalar(s);
}
export function syncInputsFromObj() {
  if (!PR.obj) return; const comp = PR.obj.userData.comp || 1; const p = PR.obj.position.clone().divideScalar(comp);
  $('#pOx').value = p.x.toFixed(3); $('#pOy').value = p.y.toFixed(3); $('#pOz').value = p.z.toFixed(3);
  const r = PR.obj.rotation; $('#pRx').value = Math.round(THREE.MathUtils.radToDeg(r.x)); $('#pRy').value = Math.round(THREE.MathUtils.radToDeg(r.y)); $('#pRz').value = Math.round(THREE.MathUtils.radToDeg(r.z));
  $('#pS').value = (PR.obj.scale.x / comp).toFixed(3);
}
export const gizmo = () => { if (!PR.obj) return toast('Chưa có vũ khí'); attachTC(PR.obj); };
function info() { $('#propInfo').textContent = PR.obj ? `${PR.name} → ${PR.socket || 'gốc'}  (xuất GLB/FBX sẽ kèm prop vì nó là con của xương)` : 'Chưa gắn vũ khí'; }

function buildPreview() {
  const cv = $('#propPreview');
  if (!PR.prev) { const r = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true }); const sc = new THREE.Scene(); sc.add(new THREE.HemisphereLight(0xffffff, 0x334455, 2)); const cam = new THREE.PerspectiveCamera(35, cv.width / cv.height, 0.01, 50); cam.position.set(0, 0.2, 1.6); PR.prev = { r, sc, cam, holder: new THREE.Group() }; sc.add(PR.prev.holder);
    const loop = () => { requestAnimationFrame(loop); PR.prev.holder.rotation.y += 0.01; r.render(sc, cam); }; loop(); }
  PR.prev.holder.clear(); if (PR.obj) { const c = PR.obj.children[0].clone(true); c.scale.setScalar(PR.base * 0.9); PR.prev.holder.add(c); }
}
on('tcChange', o => { if (o === PR.obj) syncInputsFromObj(); });
