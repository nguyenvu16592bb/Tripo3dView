// Viewport: renderer, camera, controls, display modes, bone visualisation, picking
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { S, $, emit, on, history, log } from './core.js';
import { category, CAT_COLOR, detectMap } from './bones.js';

export const V = { renderer: null, scene: null, camera: null, controls: null, tc: null, stage: null, boneViz: null, frameHooks: [], mode: 'solid', tool: 'select', errBones: new Set(), fps: 0 };

export function initViewport() {
  const canvas = $('#view');
  const r = V.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true, alpha: true });
  r.setPixelRatio(Math.min(devicePixelRatio, 2));
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.autoClear = false;
  const sc = V.scene = new THREE.Scene();
  V.camera = new THREE.PerspectiveCamera(40, 1, 0.01, 500);
  V.camera.position.set(2.2, 1.6, 3.4);
  sc.add(new THREE.HemisphereLight(0xcfe8ff, 0x202530, 1.6));
  // Neutral studio environment so PBR materials (metallic/roughness from
  // GLB/FBX) keep their authored colour instead of turning dark grey/silver
  // for lack of an environment map. Built from emissive boxes, no HDR file.
  try {
    const env = new THREE.Scene();
    env.background = new THREE.Color(0x30363f);
    const box = (c, i, w, h, p) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.1), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(i) })); m.position.set(...p); m.lookAt(0, 0, 0); env.add(m); };
    box(0xffffff, 6, 6, 3, [0, 6, 2]); box(0xdfeaff, 3, 5, 4, [-6, 2, 0]); box(0xffe8d0, 2, 5, 4, [6, 1, 0]); box(0xffffff, 1.2, 8, 3, [0, 1, 7]); box(0x8fa3bf, 0.7, 8, 3, [0, 0, -7]);
    const pm = new THREE.PMREMGenerator(r);
    sc.environment = pm.fromScene(env, 0.04).texture;
    if ('environmentIntensity' in sc) sc.environmentIntensity = 0.55;
    pm.dispose();
  } catch (e) { log('environment: ' + e.message, 'w'); }
  const dl = new THREE.DirectionalLight(0xffffff, 2.2); dl.position.set(3, 6, 4); sc.add(dl);
  const fill = new THREE.DirectionalLight(0x88aaff, 0.6); fill.position.set(-4, 2, -3); sc.add(fill);
  V.grid = new THREE.GridHelper(10, 40, 0x2b6c8a, 0x1d2a3a); sc.add(V.grid);
  V.stage = new THREE.Group(); V.stage.name = 'stage'; sc.add(V.stage);
  V.propsRoot = new THREE.Group(); sc.add(V.propsRoot);
  V.controls = new OrbitControls(V.camera, canvas); V.controls.target.set(0, 0.9, 0); V.controls.enableDamping = true;
  V.tc = new TransformControls(V.camera, canvas);
  V.tc.addEventListener('dragging-changed', e => { V.controls.enabled = !e.value; if (e.value) tcBegin(); else tcEnd(); });
  V.tc.addEventListener('objectChange', () => emit('tcChange', V.tc.object));
  sc.add(V.tc.getHelper ? V.tc.getHelper() : V.tc);
  // axis gizmo scene
  V.gScene = new THREE.Scene(); V.gCam = new THREE.OrthographicCamera(-1.4, 1.4, 1.4, -1.4, 0.1, 10);
  V.gScene.add(new THREE.AxesHelper(1));
  for (const [t, p, c] of [['X', [1.2, 0, 0], '#ff5555'], ['Y', [0, 1.2, 0], '#55ff77'], ['Z', [0, 0, 1.2], '#5599ff']]) {
    const cv = document.createElement('canvas'); cv.width = cv.height = 64; const g = cv.getContext('2d'); g.fillStyle = c; g.font = 'bold 48px sans-serif'; g.textAlign = 'center'; g.fillText(t, 32, 48);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv) })); sp.position.set(...p); sp.scale.setScalar(0.5); V.gScene.add(sp);
  }
  V.checker = makeChecker();
  new ResizeObserver(resize).observe(canvas.parentElement); resize();
  canvas.addEventListener('pointerdown', onPick);
  let last = performance.now(), fc = 0, ft = 0;
  const loop = () => {
    requestAnimationFrame(loop);
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
    fc++; ft += dt; if (ft > 0.5) { V.fps = Math.round(fc / ft); fc = 0; ft = 0; }
    for (const f of V.frameHooks) try { f(dt); } catch (e) { log('frame: ' + e.message, 'e'); V.frameHooks.splice(V.frameHooks.indexOf(f), 1); }
    V.controls.update();
    render();
  };
  loop();
  setInterval(updateStats, 500);
}

export function render() {
  const r = V.renderer, c = r.domElement;
  if (V.boneViz) updateBoneViz();
  r.setViewport(0, 0, c.clientWidth, c.clientHeight); r.setScissorTest(false); r.clear();
  r.render(V.scene, V.camera);
  // axis gizmo bottom-left
  const s = 90; r.clearDepth(); r.setScissorTest(true); r.setScissor(8, 8, s, s); r.setViewport(8, 8, s, s);
  V.gCam.position.copy(V.camera.position).sub(V.controls.target).setLength(4); V.gCam.lookAt(0, 0, 0);
  r.render(V.gScene, V.gCam); r.setScissorTest(false);
}

function resize() {
  const c = V.renderer.domElement, w = c.parentElement.clientWidth, h = c.parentElement.clientHeight;
  V.renderer.setSize(w, h, false); V.camera.aspect = w / Math.max(1, h); V.camera.updateProjectionMatrix();
}

function makeChecker() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 512; const g = cv.getContext('2d');
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { g.fillStyle = (x + y) % 2 ? '#e9e9e9' : '#3a7bd5'; g.fillRect(x * 64, y * 64, 64, 64); g.fillStyle = '#000'; g.font = '14px monospace'; g.fillText(String.fromCharCode(65 + x) + (8 - y), x * 64 + 4, y * 64 + 16); }
  const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t;
}

// ---------- Model placement ----------
export function setModelObject(model) {
  V.stage.clear();
  if (!model) { disposeBoneViz(); return; }
  const wrap = new THREE.Group(); wrap.name = 'wrap'; wrap.add(model.root); V.stage.add(wrap); model.wrap = wrap;
  model.root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model.root);
  const h = Math.max(box.max.y - box.min.y, box.max.x - box.min.x, box.max.z - box.min.z) || 1;
  const k = 1.8 / h; wrap.scale.setScalar(k);
  wrap.position.set(-(box.min.x + box.max.x) / 2 * k, -box.min.y * k, -(box.min.z + box.max.z) / 2 * k);
  model.viewScale = k;
  for (const m of model.meshes) m.material && (m.userData.origMat = m.material);
  buildBoneViz(model); setDisplayMode(V.mode); frame();
}

export function frame(obj) {
  const o = obj || V.stage; const box = new THREE.Box3().setFromObject(o); if (box.isEmpty()) return;
  const c = box.getCenter(new THREE.Vector3()), r = box.getSize(new THREE.Vector3()).length() * 0.6 || 1;
  const dir = V.camera.position.clone().sub(V.controls.target).normalize();
  V.controls.target.copy(c); V.camera.position.copy(c).addScaledVector(dir, r / Math.tan(V.camera.fov * Math.PI / 360));
}
export function viewPreset(v) {
  const t = V.controls.target, d = V.camera.position.distanceTo(t);
  if (v === 'front') V.camera.position.set(t.x, t.y, t.z + d);
  if (v === 'side') V.camera.position.set(t.x + d, t.y, t.z);
  if (v === 'top') V.camera.position.set(t.x, t.y + d, t.z + 0.001);
  if (v === 'focus') frame(S.selBone && V.boneViz ? undefined : undefined);
}

// ---------- Display modes ----------
const heat = (w, out) => { // 0 blue -> 1 red
  const c = Math.max(0, Math.min(1, w));
  if (c < 0.25) out.setRGB(0, c * 4, 1); else if (c < 0.5) out.setRGB(0, 1, 1 - (c - 0.25) * 4); else if (c < 0.75) out.setRGB((c - 0.5) * 4, 1, 0); else out.setRGB(1, 1 - (c - 0.75) * 4, 0);
  return out;
};
export function setDisplayMode(mode) {
  V.mode = mode; const M = S.model; if (!M) return;
  for (const m of M.meshes) {
    const orig = m.userData.origMat; const g = m.geometry;
    if (m.userData.origColor !== undefined && mode !== 'weight' && mode !== 'region') { if (m.userData.origColor) g.setAttribute('color', m.userData.origColor); else g.deleteAttribute('color'); delete m.userData.origColor; }
    m.visible = mode !== 'skeleton';
    const mk = f => Array.isArray(orig) ? orig.map(f) : f(orig);
    switch (mode) {
      case 'solid': m.material = orig; break;
      case 'wire': m.material = new THREE.MeshBasicMaterial({ color: 0x55d0ff, wireframe: true }); break;
      case 'xray': m.material = mk(o => { const c = o.clone(); c.transparent = true; c.opacity = 0.3; c.depthWrite = false; return c; }); break;
      case 'normal': m.material = new THREE.MeshNormalMaterial(); break;
      case 'uv': m.material = new THREE.MeshBasicMaterial({ map: g.attributes.uv ? V.checker : null, color: g.attributes.uv ? 0xffffff : 0xff3355 }); break;
      case 'weight': m.material = new THREE.MeshBasicMaterial({ vertexColors: true }); paintHeat(m); break;
      case 'region': m.material = new THREE.MeshBasicMaterial({ vertexColors: true }); paintHeat(m); V.regionPainter?.(m); break;
      case 'skeleton': break;
    }
  }
  if (V.boneViz) V.boneViz.group.visible = $('#showBones').checked || mode === 'skeleton';
}
export function paintHeat(m) {
  const g = m.geometry; if (m.userData.origColor === undefined) m.userData.origColor = g.attributes.color || null;
  const n = g.attributes.position.count; const col = new Float32Array(n * 3); const c = new THREE.Color();
  const si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
  const bi = m.isSkinnedMesh && S.selBone ? boneIndex(m, S.selBone) : -1;
  for (let i = 0; i < n; i++) {
    let w = 0;
    if (si && bi >= 0) for (let k = 0; k < 4; k++) if (si.getComponent(i, k) === bi) w += sw.getComponent(i, k);
    heat(w, c); col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
}
export const boneIndex = (m, b) => { const i = m.skeleton.bones.indexOf(b); return i >= 0 ? i : m.skeleton.bones.findIndex(x => x.name === b.name); };
export function refreshHeat() { if (V.mode === 'weight' && S.model) S.model.meshes.forEach(m => paintHeat(m)); }

// ---------- Bone visualisation ----------
function disposeBoneViz() { if (V.boneViz) { V.boneViz.group.removeFromParent(); V.boneViz = null; } }
export function buildBoneViz(model) {
  disposeBoneViz(); if (!model?.bones?.length) return;
  const group = new THREE.Group(); group.name = 'boneViz';
  const bones = model.bones; const { canon } = detectMap(bones.map(b => b.name)); const inv = Object.fromEntries(Object.entries(canon).map(([k, v]) => [v, k]));
  const inSet = new Set(bones); const segs = bones.filter(b => b.parent && inSet.has(b.parent));
  const pos = new Float32Array(segs.length * 6), col = new Float32Array(segs.length * 6);
  const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); lg.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true })); lines.renderOrder = 999; lines.frustumCulled = false; group.add(lines);
  const sg = new THREE.SphereGeometry(0.018, 10, 8); const joints = [];
  for (const b of bones) {
    const cat = category(b.name, inv[b.name]);
    const mat = new THREE.MeshBasicMaterial({ color: CAT_COLOR[cat], depthTest: false, transparent: true });
    const j = new THREE.Mesh(sg, mat); j.renderOrder = 1000; j.userData.bone = b; j.userData.cat = cat; group.add(j); joints.push(j);
  }
  V.scene.add(group);
  V.boneViz = { group, lines, segs, joints, inv };
  colorBoneViz();
}
export function colorBoneViz() {
  const B = V.boneViz; if (!B) return; const c = new THREE.Color(); const col = B.lines.geometry.attributes.color;
  B.segs.forEach((b, i) => { const cat = V.errBones.has(b.name) ? 'e' : category(b.name, B.inv[b.name]); c.setHex(CAT_COLOR[cat]); if (b === S.selBone) c.setHex(0xffffff); for (const k of [0, 1]) col.setXYZ(i * 2 + k, c.r, c.g, c.b); });
  col.needsUpdate = true;
  B.joints.forEach(j => { const b = j.userData.bone; j.material.color.setHex(b === S.selBone ? 0xffffff : V.errBones.has(b.name) ? CAT_COLOR.e : CAT_COLOR[j.userData.cat]); j.scale.setScalar(b === S.selBone ? 1.8 : 1); });
}
const _a = new THREE.Vector3(), _b = new THREE.Vector3();
function updateBoneViz() {
  const B = V.boneViz; const p = B.lines.geometry.attributes.position;
  B.segs.forEach((b, i) => { b.parent.getWorldPosition(_a); b.getWorldPosition(_b); p.setXYZ(i * 2, _a.x, _a.y, _a.z); p.setXYZ(i * 2 + 1, _b.x, _b.y, _b.z); });
  p.needsUpdate = true;
  B.joints.forEach(j => j.userData.bone.getWorldPosition(j.position));
}

// ---------- Picking & transform ----------
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
export function pointerRay(e) {
  const r = V.renderer.domElement.getBoundingClientRect();
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(ndc, V.camera); return ray;
}
function onPick(e) {
  if (e.button !== 0 || V.tc.dragging || V.paintActive) return;
  if (!V.boneViz || !V.boneViz.group.visible) return;
  const hits = pointerRay(e).intersectObjects(V.boneViz.joints, false);
  if (hits.length) { emit('boneSelect', hits[0].object.userData.bone); }
}
export function setTool(t) {
  V.tool = t;
  const target = V.tcTarget || S.selBone;
  if (t === 'select' || !target) V.tc.detach(); else { V.tc.attach(target); V.tc.setMode(t); V.tc.setSpace(t === 'rotate' ? 'local' : 'world'); }
}
export function attachTC(obj) { V.tcTarget = obj; setTool(V.tool === 'select' ? 'translate' : V.tool); }
let tcSnap = null;
function tcBegin() { const o = V.tc.object; if (o) tcSnap = { o, p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() }; }
function tcEnd() {
  const o = V.tc.object; if (!o || !tcSnap) return; const a = tcSnap, b = { o, p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() };
  const ap = x => { x.o.position.copy(x.p); x.o.quaternion.copy(x.q); x.o.scale.copy(x.s); emit('tcChange', x.o); };
  history.push({ label: 'Biến đổi ' + (o.name || 'đối tượng'), undo: () => ap(a), redo: () => ap(b) }); tcSnap = null;
}

// ---------- Stats ----------
function updateStats() {
  const M = S.model; const el = $('#stats');
  if (!M) { el.textContent = `Chưa có model · ${V.fps} fps`; return; }
  let tris = 0, verts = 0, uv = true;
  for (const m of M.meshes) { const g = m.geometry; verts += g.attributes.position.count; tris += (g.index ? g.index.count : g.attributes.position.count) / 3; if (!g.attributes.uv) uv = false; }
  const clip = S.clips.find(c => c.id === S.curClip);
  el.textContent = `${M.name} · Polys: ${Math.round(tris).toLocaleString()} · Verts: ${verts.toLocaleString()} · Bones: ${M.bones.length} · UV: ${M.meshes.length ? (uv ? 'có' : 'THIẾU') : '-'} · Skinned: ${M.skinned.length} · Clip: ${clip ? clip.name : '-'} · ${V.mode} · ${V.fps} fps${M.lockedSkeleton ? ' · 🔒 khung Mixamo chuẩn' : ''}${S.dirty ? ' · ●chưa lưu' : ''}`;
}
on('boneSelect', () => colorBoneViz());
