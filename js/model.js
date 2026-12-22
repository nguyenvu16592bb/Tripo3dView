// Model: import/export, auto-rig, weights, UV, mesh ops, BVH writer
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { BVHLoader } from 'three/addons/loaders/BVHLoader.js';
import { ColladaLoader } from 'three/addons/loaders/ColladaLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { USDZExporter } from 'three/addons/exporters/USDZExporter.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { SimplifyModifier } from 'three/addons/modifiers/SimplifyModifier.js';
import { S, emit, log, history, idb, toast } from './core.js';
import { V, setModelObject, buildBoneViz } from './viewport.js';
import { detectMap, CONVENTIONS, renameMapTo, CANON, PARENT } from './bones.js';

export const SAN = n => THREE.PropertyBinding.sanitizeNodeName(n);
export const extOf = n => (n.split('.').pop() || '').toLowerCase();

// ---------- Loading ----------
const formatOf = ext => ext;
// Keep imported colours identical to the source file. Fixes the classic
// "grey clay" import: Blender FBX writes DiffuseColor 0.8 grey (Principled
// default) even when a base-colour texture is connected, a broad white
// Phong specular with shininess 0, and FBX->GLB converters write
// metallicFactor 0.4 on cloth/skin, which turns dark/silver without an
// environment map. Only these known-default values are corrected; authored
// tints, per-mesh materials and textures are preserved untouched.
export function normalizeMaterials(root, format = '') {
  const notes = [];
  root.traverse(o => {
    if (!o.isMesh || !o.material) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (!m) continue;
      for (const slot of ['map', 'emissiveMap']) if (m[slot]) { m[slot].colorSpace = THREE.SRGBColorSpace; m[slot].anisotropy = 8; }
      if (m.map && m.color) {
        const c = m.color; // working (linear) space: 0.8 sRGB grey ~= 0.603 linear
        const grey = Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b) < 0.02;
        if (grey && c.r > 0.45 && c.r < 0.78) { c.setRGB(1, 1, 1); notes.push(`${m.name || o.name}: diffuse xám mặc định → trắng (giữ màu texture gốc)`); }
      }
      if ((m.isMeshPhongMaterial || m.isMeshLambertMaterial) && m.specular && (m.shininess ?? 0) < 1) {
        if (m.specular.r > 0.2) { m.specular.setRGB(0.04, 0.04, 0.04); notes.push(`${m.name || o.name}: specular trắng shininess 0 → tối (hết phủ bạc)`); }
      }
      if (m.isMeshStandardMaterial && m.map && !m.metalnessMap && m.metalness > 0.25 && m.roughness >= 0.85) {
        notes.push(`${m.name || o.name}: metallic ${m.metalness.toFixed(2)} (roughness ${m.roughness.toFixed(2)}, không metalnessMap) → 0.10 (hết bạc/xám)`);
        m.metalness = 0.10;
      }
      if (!m.map && !m.vertexColors && o.geometry?.attributes?.color) { m.vertexColors = true; notes.push(`${m.name || o.name}: bật vertexColors từ geometry`); }
      m.needsUpdate = true;
    }
  });
  if (notes.length) log('Import material (' + format + '): ' + [...new Set(notes)].join('; '), 'd');
  return notes;
}
// Blender "bake space" FBX (armature scale 10000, rotated armature node) can
// import lying on its back in FBXLoader while some clips stand correctly.
// Detect by measuring head->hips axis at rest and at clip t=0; only when the
// rest pose itself is lying (file-level axis problem, not a Dead/GetUp clip)
// apply a measured +-90deg X correction to the hips rest quaternion and to
// hips quaternion tracks of clips that also start lying. Each correction is
// kept only if the measured upright score actually improves.
export function fixLyingAxis(root, animations) {
  const bones = []; root.traverse(o => { if (o.isBone) bones.push(o); });
  const hips = bones.find(b => /hips$/i.test(b.name.replace(/[:_]/g, ''))) || bones.find(b => /hips/i.test(b.name));
  const head = bones.find(b => /head$/i.test(b.name.replace(/[:_]/g, ''))) || bones.find(b => /head/i.test(b.name) && !/top/i.test(b.name));
  if (!hips || !head) return;
  const saved = []; root.traverse(o => saved.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]));
  const restore = () => { for (const [o, p, q, s] of saved) { o.position.copy(p); o.quaternion.copy(q); o.scale.copy(s); } root.updateMatrixWorld(true); };
  const upright = () => {
    root.updateMatrixWorld(true);
    const hp = new THREE.Vector3(), hd = new THREE.Vector3();
    hips.getWorldPosition(hp); head.getWorldPosition(hd);
    const d = hd.sub(hp); const len = d.length() || 1;
    return d.y / len;
  };
  restore();
  const restScore = upright();
  if (restScore > 0.55) { restore(); return; } // rest already standing: leave file untouched
  let best = null;
  for (const deg of [90, -90]) {
    restore();
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), deg * Math.PI / 180);
    hips.quaternion.premultiply(q);
    const score = upright();
    if (!best || score > best.score) best = { deg, q, score };
  }
  restore();
  if (!best || best.score < 0.7) { restore(); return; }
  hips.quaternion.premultiply(best.q);
  const fixed = ['rest'];
  const mixer = new THREE.AnimationMixer(root);
  for (const clip of animations) {
    if (/dead|getup|fall|roll|lie|sleep/i.test(clip.name)) continue;
    const track = clip.tracks.find(t => t.name === hips.name + '.quaternion');
    if (!track) continue;
    const orig = track.values.slice();
    const act = mixer.clipAction(clip); act.play(); mixer.setTime(0);
    const before = upright();
    act.stop(); mixer.uncacheClip(clip);
    if (before > 0.55) continue;
    for (let i = 0; i < track.values.length; i += 4) {
      const cur = new THREE.Quaternion(orig[i], orig[i + 1], orig[i + 2], orig[i + 3]);
      const n = best.q.clone().multiply(cur);
      track.values.set([n.x, n.y, n.z, n.w], i);
    }
    const act2 = mixer.clipAction(clip); act2.play(); mixer.setTime(0);
    const after = upright();
    act2.stop(); mixer.uncacheClip(clip);
    if (after > before + 0.2) fixed.push(clip.name);
    else track.values.set(orig);
  }
  mixer.uncacheRoot(root);
  // restore node transforms, then re-apply the rest correction on hips
  restore();
  hips.quaternion.premultiply(best.q);
  root.updateMatrixWorld(true);
  log(`Import FBX: rest pose nằm ngang (upright ${restScore.toFixed(2)}) → sửa trục X${best.deg}° cho ${fixed.join(', ')} (upright ${best.score.toFixed(2)})`, 'd');
}
export async function parseFile(name, buf) {
  const ext = extOf(name); const td = () => new TextDecoder().decode(buf);
  let root, animations = [];
  switch (ext) {
    case 'glb': case 'gltf': {
      const l = new GLTFLoader(); const d = new DRACOLoader(); d.setDecoderPath('./vendor/three/jsm/libs/draco/gltf/'); l.setDRACOLoader(d);
      const g = await new Promise((res, rej) => l.parse(ext === 'glb' ? buf : td(), '', res, rej));
      root = g.scene; animations = g.animations || []; break;
    }
    case 'fbx': root = new FBXLoader().parse(buf, ''); animations = root.animations || []; break;
    case 'obj': root = new OBJLoader().parse(td()); break;
    case 'bvh': {
      const r = new BVHLoader().parse(td());
      root = new THREE.Group(); root.add(r.skeleton.bones[0]); root.userData.bvhSkeleton = r.skeleton; r.clip.name = name.replace(/\.\w+$/, ''); animations = [r.clip]; break;
    }
    case 'dae': { const r = new ColladaLoader().parse(td(), ''); root = r.scene; animations = r.scene.animations || r.animations || []; break; }
    case 'stl': root = new THREE.Mesh(new STLLoader().parse(buf), new THREE.MeshStandardMaterial({ color: 0xb8c2d0, roughness: 0.6 })); break;
    case 'ply': { const g = new PLYLoader().parse(buf); g.computeVertexNormals(); root = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xb8c2d0, vertexColors: !!g.attributes.color })); break; }
    default: throw new Error('Định dạng chưa hỗ trợ: .' + ext);
  }
  normalizeMaterials(root, formatOf(ext));
  if (ext === 'fbx' || ext === 'dae') fixLyingAxis(root, animations);
  animations = animations.filter(a => a.tracks.length && a.duration > 0);
  root.name = root.name || name.replace(/\.\w+$/, '');
  animations.forEach((a, i) => { if (!a.name || a.name === 'mixamo.com' || a.name === 'Take 001') a.name = name.replace(/\.\w+$/, '') + (animations.length > 1 ? '_' + i : ''); });
  return { root, animations, format: ext };
}

// FBXLoader duplicates bones shared by several skins as children of the first bone (same name, identity transform)
export const isDupBone = b => !!(b.parent && b.parent.isBone && b.parent.name === b.name);
export function analyze(root, name, format) {
  const meshes = [], skinned = [], bones = [], seen = new Set();
  root.traverse(o => {
    if (o.isMesh) { meshes.push(o); if (o.isSkinnedMesh) skinned.push(o); }
    if (o.isBone && !seen.has(o) && !isDupBone(o)) { seen.add(o); bones.push(o); }
  });
  for (const m of skinned) for (const b of m.skeleton.bones) if (!seen.has(b) && !isDupBone(b)) { seen.add(b); bones.push(b); }
  return { root, name, format, meshes, skinned, bones };
}

/**
 * Geometry trong không gian root ở REST pose, đỉnh da đã bake theo skinning.
 * Cần thiết vì: (1) geometry gốc là bind pose nhưng clip đang phát đặt khớp
 * ở tư thế khác — đo khớp/áp khung mới theo tư thế clip thì xương treo lệch
 * khỏi da; (2) FBX bake-space geometry bind nằm ngang, nhân vật chỉ đứng
 * nhờ clip + sửa trục hông — áp khung lên geometry thô sẽ ra nhân vật nằm.
 * Tự chụp transform xương, về rest, bake, rồi khôi phục nguyên trạng.
 */
export function bakeRestGeos(M) {
  const bones = M.bones || [];
  for (const b of bones) if (!b.userData.rest) b.userData.rest = { p: b.position.clone(), q: b.quaternion.clone(), s: b.scale.clone() };
  const snap = bones.map(b => [b, b.position.clone(), b.quaternion.clone(), b.scale.clone()]);
  for (const b of bones) { const r = b.userData.rest; b.position.copy(r.p); b.quaternion.copy(r.q); b.scale.copy(r.s); }
  M.root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(M.root.matrixWorld).invert();
  const geos = M.meshes.map(m => {
    const g = m.geometry.clone();
    const toRoot = new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld);
    if (!m.isSkinnedMesh || !m.skeleton || !g.attributes.skinIndex) { g.applyMatrix4(toRoot); return { m, g }; }
    m.skeleton.update();
    const pa = g.attributes.position, na = g.attributes.normal;
    const si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
    const boneMats = m.skeleton.bones.map((b, i) => new THREE.Matrix4().fromArray(m.skeleton.boneMatrices, i * 16));
    const pre = new THREE.Matrix4().multiplyMatrices(toRoot, m.bindMatrixInverse);
    const normMats = boneMats.map(bm => new THREE.Matrix3().getNormalMatrix(
      new THREE.Matrix4().multiplyMatrices(pre, bm).multiply(m.bindMatrix)));
    const v = new THREE.Vector3(), tv = new THREE.Vector3(), nv = new THREE.Vector3();
    for (let i = 0; i < pa.count; i++) {
      v.fromBufferAttribute(pa, i).applyMatrix4(m.bindMatrix);
      tv.set(0, 0, 0); let dom = 0, dw = -1;
      for (let k = 0; k < 4; k++) {
        const w = sw.getComponent(i, k); if (!w) continue;
        const bi = si.getComponent(i, k);
        tv.addScaledVector(v.clone().applyMatrix4(boneMats[bi]), w);
        if (w > dw) { dw = w; dom = bi; }
      }
      tv.applyMatrix4(pre);
      pa.setXYZ(i, tv.x, tv.y, tv.z);
      if (na) { nv.fromBufferAttribute(na, i).applyMatrix3(normMats[dom]).normalize(); na.setXYZ(i, nv.x, nv.y, nv.z); }
    }
    pa.needsUpdate = true; if (na) na.needsUpdate = true;
    g.computeBoundingBox(); g.computeBoundingSphere();
    return { m, g };
  });
  for (const [b, p, q, s] of snap) { b.position.copy(p); b.quaternion.copy(q); b.scale.copy(s); }
  M.root.updateMatrixWorld(true);
  return geos;
}

export function setModel(m, { keepClips = true } = {}) {
  S.model = m; S.selBone = null; V.errBones.clear();
  setModelObject(m);
  emit('model', m);
}

export async function backupOriginal(name, buf) {
  const key = new Date().toISOString().replace(/[:.]/g, '-') + '_' + name;
  try { await idb.put('backups', key, { name, bytes: buf.slice(0), t: Date.now() }); log('Đã lưu bản gốc (backup): ' + key, 'd'); } catch (e) { log('Không lưu được backup: ' + e.message, 'w'); }
  return key;
}

// ---------- Export ----------
export async function exportGLB(root, clips, { binary = true, mixamoColon = false } = {}) {
  const ex = new GLTFExporter();
  const out = await ex.parseAsync(root, { binary, animations: clips, onlyVisible: false, trs: false });
  if (!mixamoColon) return out;
  return binary ? patchGLB(out, j => renameMixamoNodes(j)) : renameMixamoNodes(out);
}
function renameMixamoNodes(j) { (j.nodes || []).forEach(n => { if (n.name && /^mixamorig(?!:)/.test(n.name)) n.name = n.name.replace(/^mixamorig\d*_?/, 'mixamorig:'); }); return j; }
export function patchGLB(buf, fn) {
  const dv = new DataView(buf); const jl = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jl)));
  fn(json);
  let js = new TextEncoder().encode(JSON.stringify(json)); const pad = (4 - js.length % 4) % 4;
  const jsP = new Uint8Array(js.length + pad); jsP.set(js); jsP.fill(0x20, js.length);
  const rest = new Uint8Array(buf, 20 + jl);
  const out = new Uint8Array(12 + 8 + jsP.length + rest.length); const o = new DataView(out.buffer);
  o.setUint32(0, 0x46546C67, true); o.setUint32(4, 2, true); o.setUint32(8, out.length, true);
  o.setUint32(12, jsP.length, true); o.setUint32(16, 0x4E4F534A, true); out.set(jsP, 20); out.set(rest, 20 + jsP.length);
  return out.buffer;
}
export const exportOBJ = root => new OBJExporter().parse(root);
export const exportSTL = root => new STLExporter().parse(root, { binary: true });
export async function exportUSDZ(root) {
  // USDZ needs MeshStandardMaterial; convert others on a clone
  const c = root.clone(true);
  c.traverse(o => { if (o.isMesh) { const fix = m => m && m.isMeshStandardMaterial ? m : new THREE.MeshStandardMaterial({ color: m?.color || 0xcccccc, map: m?.map || null }); o.material = Array.isArray(o.material) ? o.material.map(fix) : fix(o.material); } });
  return new USDZExporter().parseAsync(c);
}

// ---------- BVH writer ----------
/** Write a BVH from the model's bone hierarchy and a clip. nameFn renames bones (e.g. to V2Fun convention). */
export function writeBVH(model, clip, { fps = 30, nameFn = n => n, unit = 1 } = {}) {
  const root = model.root; const top = model.bones.find(b => !b.parent || !b.parent.isBone);
  if (!top) throw new Error('Không có xương');
  const mixer = new THREE.AnimationMixer(root); const act = clip ? mixer.clipAction(clip) : null; if (act) act.play();
  const kidsOf = b => b.children.filter(c => c.isBone && !isDupBone(c));
  const list = []; (function dfs(b, d) { list.push({ b, d }); kidsOf(b).forEach(c => dfs(c, d + 1)); })(top, 0);
  const rootInv = new THREE.Matrix4(); const m = new THREE.Matrix4(); const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  const rootXform = () => { root.updateMatrixWorld(true); rootInv.copy(root.matrixWorld).invert(); m.multiplyMatrices(rootInv, top.matrixWorld); m.decompose(p, q, s); return { p: p.clone(), q: q.clone(), s: s.x }; };
  if (act) mixer.setTime(0);
  const rest = rootXform(); const k = rest.s * unit; // child offsets scale
  const fmt = v => (Math.abs(v) < 1e-6 ? 0 : v).toFixed(6);
  let H = 'HIERARCHY\n'; const ind = d => '  '.repeat(d);
  const used = new Set(); const nm = b => { let n = nameFn(b.name) || b.name; n = n.replace(/\s/g, '_'); let x = n, i = 1; while (used.has(x)) x = n + '_' + i++; used.add(x); return x; };
  (function emitB(b, d) {
    const isRoot = b === top; const off = isRoot ? rest.p.clone().multiplyScalar(unit) : b.position.clone().multiplyScalar(k);
    H += `${ind(d)}${isRoot ? 'ROOT' : 'JOINT'} ${nm(b)}\n${ind(d)}{\n${ind(d + 1)}OFFSET ${fmt(off.x)} ${fmt(off.y)} ${fmt(off.z)}\n`;
    H += `${ind(d + 1)}CHANNELS ${isRoot ? '6 Xposition Yposition Zposition ' : '3 '}Zrotation Xrotation Yrotation\n`;
    const kids = kidsOf(b);
    if (kids.length) kids.forEach(c => emitB(c, d + 1));
    else { const e = b.position.clone().multiplyScalar(k * 0.5); if (e.lengthSq() < 1e-10) e.set(0, 0.05 * unit, 0); H += `${ind(d + 1)}End Site\n${ind(d + 1)}{\n${ind(d + 2)}OFFSET ${fmt(e.x)} ${fmt(e.y)} ${fmt(e.z)}\n${ind(d + 1)}}\n`; }
    H += `${ind(d)}}\n`;
  })(top, 0);
  const dur = clip ? clip.duration : 0; const n = Math.max(1, Math.round(dur * fps) + 1);
  let M = `MOTION\nFrames: ${n}\nFrame Time: ${(1 / fps).toFixed(6)}\n`;
  const e = new THREE.Euler(); const D = 180 / Math.PI;
  for (let f = 0; f < n; f++) {
    if (act) mixer.setTime(Math.min(dur, f / fps));
    const vals = [];
    for (const { b } of list) {
      if (b === top) { const r = rootXform(); vals.push(fmt(r.p.x * unit), fmt(r.p.y * unit), fmt(r.p.z * unit)); e.setFromQuaternion(r.q, 'ZXY'); }
      else e.setFromQuaternion(b.quaternion, 'ZXY');
      vals.push(fmt(e.z * D), fmt(e.x * D), fmt(e.y * D));
    }
    M += vals.join(' ') + '\n';
  }
  if (act) { act.stop(); mixer.uncacheRoot(root); }
  return H + M;
}

// ---------- Rename bones (+ tracks in clips) ----------
export function renameBones(map, label = 'Đổi tên xương') {
  assertSkeletonUnlocked('đổi tên xương');
  const M = S.model; if (!M) return 0;
  const sanMap = Object.fromEntries(Object.entries(map).map(([a, b]) => [a, SAN(b)]));
  const apply = mp => {
    for (const b of M.bones) if (mp[b.name]) b.name = mp[b.name];
    for (const c of S.clips) for (const t of c.clip.tracks) { const i = t.name.lastIndexOf('.'); const nn = t.name.slice(0, i); if (mp[nn]) t.name = mp[nn] + t.name.slice(i); }
    emit('model', M); buildBoneViz(M);
  };
  const inv = Object.fromEntries(Object.entries(sanMap).map(([a, b]) => [b, a]));
  apply(sanMap);
  history.push({ label: label + ` (${Object.keys(sanMap).length})`, undo: () => apply(inv), redo: () => apply(sanMap) });
  return Object.keys(sanMap).length;
}
export function renameToConvention(conv) { return renameBones(renameMapTo(S.model.bones.map(b => b.name), conv), 'Đổi tên xương → ' + CONVENTIONS[conv].label); }

// ---------- Auto-rig (heuristic, not AI) ----------
export function assertSkeletonUnlocked(what) {
  if (S.model?.lockedSkeleton) throw new Error(`🔒 Khung xương Mixamo chuẩn đang khoá — không thể ${what}. (Mở khoá ở panel "Đồng bộ 4 nguồn")`);
}
export function autoRig(conv = 'mixamo', body = 'adult', smooth = 2) {
  assertSkeletonUnlocked('auto-rig');
  const M = S.model; if (!M || !M.meshes.length) throw new Error('Cần model có mesh');
  if (M.skinned.length) throw new Error('Model đã có rig. Hãy import mesh chưa rig.');
  const nm = buildAutoRig(M, conv, body, smooth); const old = M;
  setModel(nm);
  history.push({ label: `Auto-Rig ${conv}/${body} (${nm.bones.length} xương, mượt ${smooth})`, undo: () => setModel(old), redo: () => setModel(nm) });
  return nm;
}
/** Pure auto-rig: returns a new studio model (does not touch S / history) */
export function buildAutoRig(M, conv = 'mixamo', body = 'adult', smooth = 2) {
  if (!M || !M.meshes.length) throw new Error('Cần model có mesh');
  const root = M.root; root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  // gather vertices in root space
  const geos = bakeRestGeos(M);
  const box = new THREE.Box3(); geos.forEach(({ g }) => { g.computeBoundingBox(); box.union(g.boundingBox); });
  const H = box.max.y - box.min.y, y0 = box.min.y, cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2;
  const CHIBI = { hips: .30, spine: .35, spine1: .41, spine2: .48, neck: .60, head: .64, shY: .56, knee: .15, foot: .035 };
  const ADULT = { hips: .53, spine: .59, spine1: .66, spine2: .73, neck: .85, head: .89, shY: .81, knee: .28, foot: .045 };
  let P = body === 'chibi' ? CHIBI : ADULT;
  if (body === 'auto') { // find arm height from the width profile (T/A pose: widest band above the hips)
    const NB = 40, wid = new Float32Array(NB); const vv = new THREE.Vector3();
    for (const { g } of geos) { const pa = g.attributes.position; for (let i = 0; i < pa.count; i++) { vv.fromBufferAttribute(pa, i); const b = Math.min(NB - 1, Math.floor((vv.y - y0) / H * NB)); wid[b] = Math.max(wid[b], Math.abs(vv.x - cx)); } }
    let ab = 12; for (let b = 12; b < NB - 2; b++) if (wid[b] > wid[ab]) ab = b;
    const torso = [...wid.slice(6, Math.max(7, ab - 3))].sort((a, b) => a - b); const tw = torso[Math.floor(torso.length / 2)] || wid[ab];
    if (wid[ab] > 1.6 * tw) { const armY = (ab + 0.5) / NB; const base = armY < 0.68 ? CHIBI : ADULT; const k = armY / base.shY;
      P = Object.fromEntries(Object.entries(base).map(([key, val]) => [key, Math.min(0.97, val * k)])); P.shY = armY; body = armY < 0.68 ? 'chibi' : 'adult'; }
    else body = 'adult';
  }
  // detect arm reach and leg spread from vertices
  let reachL = 0, reachR = 0, sumHy = 0, nHy = 0, legL = 0, nL = 0, legR = 0, nR = 0, frontZ = cz;
  const v = new THREE.Vector3();
  for (const { g } of geos) { const pa = g.attributes.position; for (let i = 0; i < pa.count; i++) { v.fromBufferAttribute(pa, i); const yy = (v.y - y0) / H, x = v.x - cx;
    if (yy > P.shY - 0.35 && yy < P.shY + 0.1) { if (x > reachL) reachL = x; if (-x > reachR) reachR = -x; }
    if (yy < P.knee) { if (x > 0) { legL += x; nL++; } else { legR += -x; nR++; } if (yy < P.foot * 1.5 && v.z > frontZ) frontZ = v.z; }
  } }
  // hand height: vertices beyond 80% reach
  for (const { g } of geos) { const pa = g.attributes.position; for (let i = 0; i < pa.count; i++) { v.fromBufferAttribute(pa, i); const x = Math.abs(v.x - cx); if (x > 0.8 * Math.max(reachL, reachR)) { sumHy += v.y; nHy++; } } }
  const handY = nHy ? sumHy / nHy : y0 + P.shY * H;
  const lx = nL ? legL / nL : 0.08 * H, rx = nR ? legR / nR : 0.08 * H;
  const at = (x, yy, z = cz) => new THREE.Vector3(cx + x, y0 + yy * H, z);
  const sh = 0.10 * H * (body === 'chibi' ? 0.8 : 1), shY = P.shY;
  const handL = new THREE.Vector3(cx + reachL * 0.86, handY, cz), handR = new THREE.Vector3(cx - reachR * 0.86, handY, cz);
  const shL = at(sh, shY), shR = at(-sh, shY);
  const W = {
    hips: at(0, P.hips), spine: at(0, P.spine), spine1: at(0, P.spine1), spine2: at(0, P.spine2), neck: at(0, P.neck), head: at(0, P.head), headTop: at(0, 1),
    lShoulder: at(sh * 0.35, shY + 0.01), lArm: shL, lForeArm: shL.clone().lerp(handL, 0.5), lHand: handL,
    rShoulder: at(-sh * 0.35, shY + 0.01), rArm: shR, rForeArm: shR.clone().lerp(handR, 0.5), rHand: handR,
    lUpLeg: at(lx, P.hips - 0.03), lLeg: at(lx, P.knee), lFoot: at(lx, P.foot), lToe: new THREE.Vector3(cx + lx, y0 + 0.01 * H, cz + (frontZ - cz) * 0.8),
    rUpLeg: at(-rx, P.hips - 0.03), rLeg: at(-rx, P.knee), rFoot: at(-rx, P.foot), rToe: new THREE.Vector3(cx - rx, y0 + 0.01 * H, cz + (frontZ - cz) * 0.8),
  };
  // Mixamo convention: character's left is +X when facing +Z
  const names = CONVENTIONS[conv].names; const bones = {}, list = [];
  for (const k of CANON) { const b = new THREE.Bone(); b.name = SAN(names[k]); bones[k] = b; list.push(b); }
  for (const k of CANON) { const par = PARENT[k]; const b = bones[k]; if (par) { bones[par].add(b); b.position.copy(W[k]).sub(W[par]); } else b.position.copy(W[k]); }
  // segments for weighting: owner bone -> end point
  const seg = []; const end = (k, e) => seg.push({ i: CANON.indexOf(k), a: W[k], b: e });
  for (const k of CANON) { const kids = CANON.filter(c => PARENT[c] === k); if (k === 'headTop') continue;
    if (k === 'hips') end(k, W.hips.clone().add(new THREE.Vector3(0, -0.06 * H, 0)));
    else if (kids.length === 1) end(k, W[kids[0]]);
    else if (k === 'spine2') end(k, W.neck);
    else if (k === 'lHand' || k === 'rHand') end(k, W[k].clone().add(W[k].clone().sub(W[k === 'lHand' ? 'lForeArm' : 'rForeArm']).multiplyScalar(0.45)));
    else if (k === 'lToe' || k === 'rToe') end(k, W[k].clone().add(new THREE.Vector3(0, 0, 0.04 * H)));
    else end(k, W[k]); }
  const skeleton = new THREE.Skeleton(list);
  const group = new THREE.Group(); group.name = M.name + '_rig'; group.add(bones.hips);
  const tmp = new THREE.Vector3(), ab = new THREE.Vector3(), ap = new THREE.Vector3();
  const pow = 4, eps = (0.01 * H) ** pow;
  for (const { m, g } of geos) {
    const pa = g.attributes.position, n = pa.count; const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4); const ws = new Float32Array(seg.length);
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(pa, i); const side = v.x - cx;
      for (let s = 0; s < seg.length; s++) {
        const S_ = seg[s]; ab.subVectors(S_.b, S_.a); ap.subVectors(v, S_.a); const t = Math.max(0, Math.min(1, ap.dot(ab) / Math.max(ab.lengthSq(), 1e-12)));
        tmp.copy(S_.a).addScaledVector(ab, t); let d = v.distanceTo(tmp);
        const k = CANON[S_.i]; // discourage crossing the midline for limbs
        if ((k[0] === 'l' && side < -0.02 * H) || (k[0] === 'r' && side > 0.02 * H)) d *= 3;
        ws[s] = 1 / (d ** pow + eps);
      }
      // top 4
      const idx = [...ws.keys()].sort((a, b) => ws[b] - ws[a]).slice(0, 4); let sum = 0; idx.forEach(j => sum += ws[j]);
      idx.forEach((j, c) => { si[i * 4 + c] = seg[j].i; sw[i * 4 + c] = ws[j] / sum; });
    }
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
    const sm = new THREE.SkinnedMesh(g, m.material); sm.name = m.name || 'body'; group.add(sm);
  }
  group.updateMatrixWorld(true); skeleton.calculateInverses();
  group.traverse(o => { if (o.isSkinnedMesh) o.bind(skeleton, new THREE.Matrix4()); });
  if (smooth > 0) group.traverse(o => { if (o.isSkinnedMesh) smoothWeightsTopo(o.geometry, smooth, 0.5); });
  const nm = analyze(group, M.name, M.format); nm.originalKey = M.originalKey;
  return nm;
}

// ---------- Weights ----------
const wSnap = () => S.model.skinned.map(m => [m, m.geometry.attributes.skinIndex.array.slice(), m.geometry.attributes.skinWeight.array.slice()]);
const wRestore = st => { for (const [m, si, sw] of st) { m.geometry.attributes.skinIndex.array.set(si); m.geometry.attributes.skinIndex.needsUpdate = true; m.geometry.attributes.skinWeight.array.set(sw); m.geometry.attributes.skinWeight.needsUpdate = true; } emit('weights'); };
export function weightCmd(label, fn) { if (!S.model?.skinned.length) throw new Error('Không có mesh đã skin'); const a = wSnap(); const r = fn(); const b = wSnap(); history.push({ label, undo: () => wRestore(a), redo: () => wRestore(b) }); emit('weights'); return r; }
export { wSnap, wRestore };

function bindPositions(m) { return m.skeleton.boneInverses.map(bi => new THREE.Vector3().setFromMatrixPosition(bi.clone().invert())); }
export function normalizeAll() {
  return weightCmd('Normalize All weights', () => { let fixed = 0;
    for (const m of S.model.skinned) { const g = m.geometry, si = g.attributes.skinIndex, sw = g.attributes.skinWeight, pa = g.attributes.position; const bp = bindPositions(m); const v = new THREE.Vector3(); const bm = m.bindMatrix;
      for (let i = 0; i < sw.count; i++) { let s = 0; for (let k = 0; k < 4; k++) s += sw.getComponent(i, k);
        if (s < 1e-6) { v.fromBufferAttribute(pa, i).applyMatrix4(bm); let best = 0, bd = Infinity; bp.forEach((p, j) => { const d = p.distanceToSquared(v); if (d < bd) { bd = d; best = j; } }); si.setXYZW(i, best, 0, 0, 0); sw.setXYZW(i, 1, 0, 0, 0); fixed++; }
        else if (Math.abs(s - 1) > 1e-5) { for (let k = 0; k < 4; k++) sw.setComponent(i, k, sw.getComponent(i, k) / s); fixed++; } }
      si.needsUpdate = sw.needsUpdate = true; }
    return fixed; });
}
export function limitInfluences(nMax) {
  return weightCmd(`Giới hạn ${nMax} ảnh hưởng/đỉnh`, () => { let ch = 0;
    for (const m of S.model.skinned) { const sw = m.geometry.attributes.skinWeight, si = m.geometry.attributes.skinIndex;
      for (let i = 0; i < sw.count; i++) { const arr = [0, 1, 2, 3].map(k => [si.getComponent(i, k), sw.getComponent(i, k)]).sort((a, b) => b[1] - a[1]);
        if (arr.slice(nMax).some(x => x[1] > 0)) ch++; const keep = arr.slice(0, nMax); const s = keep.reduce((a, x) => a + x[1], 0) || 1;
        for (let k = 0; k < 4; k++) { si.setComponent(i, k, k < nMax ? keep[k][0] : 0); sw.setComponent(i, k, k < nMax ? keep[k][1] / s : 0); } }
      si.needsUpdate = sw.needsUpdate = true; }
    return ch; });
}
const swapLR = n => n.replace(/Left/g, '\0').replace(/Right/g, 'Left').replace(/\0/g, 'Right').replace(/left/g, '\0').replace(/right/g, 'left').replace(/\0/g, 'right');
function mirrorName(n) {
  if (/Left|Right|left|right/.test(n)) return swapLR(n);
  let m = n.match(/^(.*[._])([lLrR])$/); if (m) return m[1] + ({ l: 'r', r: 'l', L: 'R', R: 'L' })[m[2]];
  m = n.match(/^([lLrR])([._A-Z].*)$/); if (m) return ({ l: 'r', r: 'l', L: 'R', R: 'L' })[m[1]] + m[2];
  return n;
}
export function mirrorWeights(fromPositiveX = true) {
  return weightCmd('Mirror Weights ' + (fromPositiveX ? '+X → −X' : '−X → +X'), () => { let n = 0;
    for (const m of S.model.skinned) {
      const g = m.geometry, pa = g.attributes.position, si = g.attributes.skinIndex, sw = g.attributes.skinWeight; g.computeBoundingBox();
      const bb = g.boundingBox, cx = (bb.min.x + bb.max.x) / 2, tol = (bb.max.y - bb.min.y) * 0.006 || 1e-3;
      const names = m.skeleton.bones.map(b => b.name); const idxOf = new Map(names.map((x, i) => [x, i]));
      const mapB = names.map(x => idxOf.get(mirrorName(x)) ?? idxOf.get(x));
      const key = (x, y, z) => `${Math.round(x / tol)},${Math.round(y / tol)},${Math.round(z / tol)}`; const hash = new Map();
      for (let i = 0; i < pa.count; i++) { const x = pa.getX(i) - cx; if (fromPositiveX ? x > tol * 0.5 : x < -tol * 0.5) { const k = key(-x, pa.getY(i), pa.getZ(i)); if (!hash.has(k)) hash.set(k, i); } }
      for (let i = 0; i < pa.count; i++) { const x = pa.getX(i) - cx; if (!(fromPositiveX ? x < -tol * 0.5 : x > tol * 0.5)) continue;
        const kx = Math.round(x / tol), ky = Math.round(pa.getY(i) / tol), kz = Math.round(pa.getZ(i) / tol); let src;
        for (let a = -1; a <= 1 && src === undefined; a++) for (let b = -1; b <= 1 && src === undefined; b++) for (let c = -1; c <= 1 && src === undefined; c++) src = hash.get(`${kx + a},${ky + b},${kz + c}`);
        if (src === undefined) continue;
        for (let k = 0; k < 4; k++) { si.setComponent(i, k, mapB[si.getComponent(src, k)] ?? si.getComponent(src, k)); sw.setComponent(i, k, sw.getComponent(src, k)); } n++; }
      si.needsUpdate = sw.needsUpdate = true; }
    return n; });
}
/** Brush stroke on bind-space positions. hitLocal in mesh local space. */
export function brushApply(m, hitLocal, boneIdx, radius, strength, mode) {
  const g = m.geometry, pa = g.attributes.position, si = g.attributes.skinIndex, sw = g.attributes.skinWeight; const v = new THREE.Vector3(); const affected = [];
  for (let i = 0; i < pa.count; i++) { v.fromBufferAttribute(pa, i); const d = v.distanceTo(hitLocal); if (d < radius) affected.push([i, 1 - d / radius]); }
  if (mode === 'smooth') {
    const acc = new Map(); for (const [i] of affected) for (let k = 0; k < 4; k++) { const b = si.getComponent(i, k); acc.set(b, (acc.get(b) || 0) + sw.getComponent(i, k) / affected.length); }
    const top = [...acc.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4); const s = top.reduce((a, x) => a + x[1], 0) || 1;
    for (const [i, f] of affected) { const cur = new Map(); for (let k = 0; k < 4; k++) cur.set(si.getComponent(i, k), (cur.get(si.getComponent(i, k)) || 0) + sw.getComponent(i, k));
      const t = strength * f; const mix = new Map(); for (const [b, w] of cur) mix.set(b, w * (1 - t)); for (const [b, w] of top) mix.set(b, (mix.get(b) || 0) + w / s * t);
      writeTop(si, sw, i, mix); }
  } else {
    for (const [i, f] of affected) { const cur = new Map(); for (let k = 0; k < 4; k++) { const b = si.getComponent(i, k), w = sw.getComponent(i, k); if (w > 0) cur.set(b, (cur.get(b) || 0) + w); }
      const w0 = cur.get(boneIdx) || 0; const nw = mode === 'add' ? Math.min(1, w0 + strength * f) : Math.max(0, w0 - strength * f);
      const others = 1 - w0; cur.delete(boneIdx);
      if (others > 1e-6) for (const [b, w] of cur) cur.set(b, w / others * (1 - nw)); else if (nw < 1 && mode === 'sub') { /* nothing else to give weight */ continue; }
      if (nw > 0) cur.set(boneIdx, nw); writeTop(si, sw, i, cur); }
  }
  si.needsUpdate = sw.needsUpdate = true; return affected.length;
}
function writeTop(si, sw, i, mp) { const arr = [...mp.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4); const s = arr.reduce((a, x) => a + x[1], 0) || 1; for (let k = 0; k < 4; k++) { si.setComponent(i, k, arr[k]?.[0] ?? 0); sw.setComponent(i, k, arr[k] ? arr[k][1] / s : 0); } }

// ---------- Geometry ops ----------
const gSnap = () => S.model.meshes.map(m => [m, m.geometry]);
const gRestore = st => { for (const [m, g] of st) m.geometry = g; emit('geometry'); };
export function geomCmd(label, fn) { if (!S.model?.meshes.length) throw new Error('Chưa có mesh'); const a = gSnap(); const r = fn(); const b = gSnap(); history.push({ label, undo: () => gRestore(a), redo: () => gRestore(b) }); emit('geometry'); return r; }
export function meshStats() { let v = 0, t = 0; for (const m of S.model?.meshes || []) { const g = m.geometry; v += g.attributes.position.count; t += (g.index ? g.index.count : g.attributes.position.count) / 3; } return { v, t: Math.round(t) }; }
export function weld(tol) {
  return geomCmd(`Weld đỉnh (tol ${tol})`, () => { const a = meshStats(); for (const m of S.model.meshes) { const g = m.geometry.clone(); for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'skinIndex', 'skinWeight', 'color'].includes(k)) g.deleteAttribute(k); m.geometry = mergeVertices(g, tol); } return [a, meshStats()]; });
}
export function decimate(ratio, onProg) {
  return geomCmd(`Giảm poly còn ${Math.round(ratio * 100)}%`, () => { const a = meshStats(); const mod = new SimplifyModifier();
    for (const m of S.model.meshes) {
      const src = m.geometry; let g = new THREE.BufferGeometry(); for (const k of ['position', 'normal', 'uv']) if (src.attributes[k]) g.setAttribute(k, src.attributes[k]); if (src.index) g.setIndex(src.index);
      g = mergeVertices(g, 1e-6); const cnt = Math.floor(g.attributes.position.count * (1 - ratio)); const out = mod.modify(g, cnt); out.computeVertexNormals();
      if (src.attributes.skinIndex) transferSkin(src, out); // keep skin weights: copy from nearest original vertex
      m.geometry = out;
    }
    return [a, meshStats()]; });
}
/** Copy skinIndex/skinWeight from nearest vertex of `src` (same space) into `dst` */
export function transferSkin(src, dst) {
  const sp = src.attributes.position, dp = dst.attributes.position; src.computeBoundingBox(); const sz = src.boundingBox.getSize(new THREE.Vector3()); const cell = Math.max(sz.x, sz.y, sz.z) / 64 || 1;
  const key = (x, y, z) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`; const grid = new Map();
  for (let i = 0; i < sp.count; i++) { const k = key(sp.getX(i), sp.getY(i), sp.getZ(i)); let a = grid.get(k); if (!a) grid.set(k, a = []); a.push(i); }
  const si = new Uint16Array(dp.count * 4), sw = new Float32Array(dp.count * 4); const SI = src.attributes.skinIndex, SW = src.attributes.skinWeight;
  for (let i = 0; i < dp.count; i++) { const x = dp.getX(i), y = dp.getY(i), z = dp.getZ(i); const cx = Math.floor(x / cell), cy = Math.floor(y / cell), cz = Math.floor(z / cell); let best = -1, bd = Infinity;
    for (let r = 0; r <= 3 && best < 0; r++) for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) for (let c = -r; c <= r; c++) { const arr = grid.get(`${cx + a},${cy + b},${cz + c}`); if (!arr) continue;
      for (const j of arr) { const d = (sp.getX(j) - x) ** 2 + (sp.getY(j) - y) ** 2 + (sp.getZ(j) - z) ** 2; if (d < bd) { bd = d; best = j; } } }
    if (best < 0) best = 0; for (let k = 0; k < 4; k++) { si[i * 4 + k] = SI.getComponent(best, k); sw[i * 4 + k] = SW.getComponent(best, k); } }
  dst.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4)); dst.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
}
/** Laplacian smoothing of skin weights over mesh topology (vertices welded by position) */
export function smoothWeightsTopo(g, iters = 2, alpha = 0.5, mask = null) {
  const pa = g.attributes.position, si = g.attributes.skinIndex, sw = g.attributes.skinWeight; if (!si) return 0; const n = pa.count;
  g.computeBoundingBox(); const tol = g.boundingBox.getSize(new THREE.Vector3()).length() * 1e-5 || 1e-6; const uid = new Int32Array(n); const map = new Map(); let nu = 0;
  for (let i = 0; i < n; i++) { const k = `${Math.round(pa.getX(i) / tol)},${Math.round(pa.getY(i) / tol)},${Math.round(pa.getZ(i) / tol)}`; let u = map.get(k); if (u === undefined) { u = nu++; map.set(k, u); } uid[i] = u; }
  let nb = 0; for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) nb = Math.max(nb, si.getComponent(i, k) + 1);
  let W = new Float32Array(nu * nb); const cnt = new Float32Array(nu);
  for (let i = 0; i < n; i++) { const u = uid[i]; cnt[u]++; for (let k = 0; k < 4; k++) W[u * nb + si.getComponent(i, k)] += sw.getComponent(i, k); }
  for (let u = 0; u < nu; u++) if (cnt[u] > 1) for (let b = 0; b < nb; b++) W[u * nb + b] /= cnt[u];
  const adj = Array.from({ length: nu }, () => new Set()); const idx = g.index ? g.index.array : null; const nt = (idx ? idx.length : n) / 3;
  for (let t = 0; t < nt; t++) { const a = uid[idx ? idx[t * 3] : t * 3], b = uid[idx ? idx[t * 3 + 1] : t * 3 + 1], c = uid[idx ? idx[t * 3 + 2] : t * 3 + 2]; adj[a].add(b).add(c); adj[b].add(a).add(c); adj[c].add(a).add(b); }
  let um = null; if (mask) { um = new Uint8Array(nu); for (let i = 0; i < n; i++) if (mask[i]) um[uid[i]] = 1; }
  for (let it = 0; it < iters; it++) { const N2 = new Float32Array(W.length);
    for (let u = 0; u < nu; u++) { const nbh = adj[u]; if (!nbh.size || (um && !um[u])) { for (let b = 0; b < nb; b++) N2[u * nb + b] = W[u * nb + b]; continue; }
      for (let b = 0; b < nb; b++) { let s = 0; for (const v of nbh) s += W[v * nb + b]; N2[u * nb + b] = (1 - alpha) * W[u * nb + b] + alpha * s / nbh.size; } }
    W = N2; }
  for (let i = 0; i < n; i++) { const u = uid[i]; if (um && !um[u]) continue; const arr = []; for (let b = 0; b < nb; b++) if (W[u * nb + b] > 1e-4) arr.push([b, W[u * nb + b]]); arr.sort((a, b) => b[1] - a[1]); const top = arr.slice(0, 4); const s = top.reduce((a, x) => a + x[1], 0) || 1;
    for (let k = 0; k < 4; k++) { si.setComponent(i, k, top[k]?.[0] ?? 0); sw.setComponent(i, k, top[k] ? top[k][1] / s : 0); } }
  si.needsUpdate = sw.needsUpdate = true; return nu;
}
export function projectUV(mode) {
  return geomCmd('Chiếu UV ' + mode, () => {
    for (const m of S.model.meshes) { const g = m.geometry = m.geometry.clone(); if (!g.attributes.normal) g.computeVertexNormals(); g.computeBoundingBox();
      const bb = g.boundingBox, sz = bb.getSize(new THREE.Vector3()), c = bb.getCenter(new THREE.Vector3()), pa = g.attributes.position, na = g.attributes.normal; const uv = new Float32Array(pa.count * 2); const s = Math.max(sz.x, sz.y, sz.z) || 1;
      for (let i = 0; i < pa.count; i++) { const x = pa.getX(i) - c.x, y = pa.getY(i) - c.y, z = pa.getZ(i) - c.z; let u, v;
        if (mode === 'planar') { u = x / s + .5; v = y / s + .5; }
        else if (mode === 'cyl') { u = Math.atan2(x, z) / (2 * Math.PI) + .5; v = (pa.getY(i) - bb.min.y) / (sz.y || 1); }
        else if (mode === 'sphere') { const l = Math.hypot(x, y, z) || 1; u = Math.atan2(x, z) / (2 * Math.PI) + .5; v = 1 - Math.acos(y / l) / Math.PI; }
        else { const ax = Math.abs(na.getX(i)), ay = Math.abs(na.getY(i)), az = Math.abs(na.getZ(i)); // box: 3x2 atlas cells
          let cell, a, b; if (ax >= ay && ax >= az) { cell = na.getX(i) > 0 ? 0 : 1; a = z; b = y; } else if (ay >= az) { cell = na.getY(i) > 0 ? 2 : 3; a = x; b = z; } else { cell = na.getZ(i) > 0 ? 4 : 5; a = x; b = y; }
          u = ((cell % 3) + (a / s + .5)) / 3; v = (Math.floor(cell / 3) + (b / s + .5)) / 2; }
        uv[i * 2] = u; uv[i * 2 + 1] = v; }
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); }
    return true; });
}
