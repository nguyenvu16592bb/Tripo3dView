// Auto Gen AI một chạm: Retopology quad ~N polygon → (Smart Rig nếu chưa rig) →
// Idle/Walk/Run/Dead → Animation QA + sửa → xuất GLB / FBX 7300 / Mixamo chuẩn /
// mesh-only cho Mixamo Auto-Rigger. Chạy local trong trình duyệt, không API key,
// không gọi dịch vụ AI ngoài — "AI" ở đây là thuật toán heuristic của studio.
import * as THREE from 'three';
import { SimplifyModifier } from 'three/addons/modifiers/SimplifyModifier.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { S, $, $$, emit, log, toast, history, job, esc, fmtBytes, nextFrame } from './core.js';
import { analyze, setModel, exportGLB, transferSkin, smoothWeightsTopo, normalizeMaterials, SAN, bakeRestGeos } from './model.js';
import { buildState } from './states.js';
import { measureClip } from './animqa.js';
import { addClip, selectClip, rebuildMixer, toRest, storeRest, fixContinuity, smoothClip, loopBlend, setPlaying, retarget } from './anim.js';
import { SR, suggestMarkers, buildSmartRig } from './smartrig.js';
import { detectMap } from './bones.js';
import { exportFBX as writeFBX } from './fbx.js';

export const AGA = { running: false, cancelled: false, last: null, downloads: [] };
const CLIP_NAMES = ['Idle', 'Walk', 'Run', 'Dead'];
const triOf = g => Math.floor((g.index ? g.index.count : g.attributes.position.count) / 3);
const polyOf = g => triOf(g) - (g.userData.quadPairs?.length || 0);

// ---------- Quad pairing (greedy, học thuật toán mergeQuads của retopology.js) ----------
export function pairQuads(geometry) {
  const g = geometry.index ? geometry : mergeVertices(geometry, 1e-6);
  const pa = g.attributes.position, idx = g.index.array, nt = Math.floor(idx.length / 3);
  const tri = t => [idx[t * 3], idx[t * 3 + 1], idx[t * 3 + 2]];
  // weld theo vị trí cho topology: đỉnh trùng vị trí khác UV (seam) vẫn ghép quad được
  g.computeBoundingBox(); const tol = (g.boundingBox.getSize(new THREE.Vector3()).length() || 1) * 1e-5;
  const posId = new Int32Array(pa.count); const posMap = new Map();
  for (let i = 0; i < pa.count; i++) { const k = `${Math.round(pa.getX(i) / tol)},${Math.round(pa.getY(i) / tol)},${Math.round(pa.getZ(i) / tol)}`;
    if (!posMap.has(k)) posMap.set(k, posMap.size); posId[i] = posMap.get(k); }
  const P = i => new THREE.Vector3().fromBufferAttribute(pa, i);
  const normal = t => { const [a, b, c] = tri(t).map(P); return b.clone().sub(a).cross(c.clone().sub(a)); };
  const groupOf = t => { if (!g.groups?.length) return 0; const s = t * 3; for (const gr of g.groups) if (s >= gr.start && s < gr.start + gr.count) return gr.materialIndex || 0; return 0; };
  const edgeMap = new Map();
  for (let t = 0; t < nt; t++) { const v = tri(t);
    for (let e = 0; e < 3; e++) { const a = posId[v[e]], b = posId[v[(e + 1) % 3]]; const k = a < b ? a + '_' + b : b + '_' + a;
      if (!edgeMap.has(k)) edgeMap.set(k, []); edgeMap.get(k).push(t); } }
  const cands = [];
  for (const [k, ts] of edgeMap) {
    if (ts.length !== 2) continue;
    const [t1, t2] = ts; if (groupOf(t1) !== groupOf(t2)) continue;
    const [pu, pv] = k.split('_').map(Number);
    const u = tri(t1).find(x => posId[x] === pu), v = tri(t1).find(x => posId[x] === pv);
    const a = tri(t1).find(x => posId[x] !== pu && posId[x] !== pv), b = tri(t2).find(x => posId[x] !== pu && posId[x] !== pv);
    if (a === undefined || b === undefined || a === b) continue;
    const n1 = normal(t1), n2 = normal(t2);
    if (n1.lengthSq() < 1e-14 || n2.lengthSq() < 1e-14) continue;
    const dot = n1.clone().normalize().dot(n2.clone().normalize());
    if (dot < 0.12) continue; // gập quá mạnh -> giữ tam giác, tránh quad méo
    // quad a-u-b-v: kiểm lồi + tỉ lệ cạnh/đường chéo
    const pts = [a, u, b, v].map(P);
    const cen = pts.reduce((s, p) => s.add(p), new THREE.Vector3()).multiplyScalar(0.25);
    const nrm = n1.clone().add(n2).normalize();
    let convex = true, minAng = 180;
    for (let i = 0; i < 4; i++) {
      const p0 = pts[i], p1 = pts[(i + 1) % 4], p2 = pts[(i + 2) % 4];
      const cr = p1.clone().sub(p0).cross(p2.clone().sub(p1));
      if (cr.dot(nrm) < -1e-10) { convex = false; break; }
      const e1 = p0.clone().sub(p1).normalize(), e2 = p2.clone().sub(p1).normalize();
      minAng = Math.min(minAng, Math.acos(THREE.MathUtils.clamp(e1.dot(e2), -1, 1)) * 180 / Math.PI);
    }
    if (!convex || minAng < 18) continue;
    const sides = [0, 1, 2, 3].map(i => pts[i].distanceTo(pts[(i + 1) % 4]));
    const ratio = Math.max(...sides) / Math.max(1e-9, Math.min(...sides));
    if (ratio > 6) continue;
    // hướng quad khớp hướng tam giác gốc
    const qn = pts[1].clone().sub(pts[0]).cross(pts[3].clone().sub(pts[0]));
    const quad = qn.dot(n1) >= 0 ? [a, u, b, v] : [a, v, b, u];
    const score = dot * 2 + minAng / 90 - Math.log(ratio) * 0.35;
    cands.push({ t1, t2, quad, score });
  }
  cands.sort((x, y) => y.score - x.score);
  const used = new Uint8Array(nt), pairs = [];
  for (const c of cands) { if (used[c.t1] || used[c.t2]) continue; used[c.t1] = used[c.t2] = 1; pairs.push(c.quad); }
  return pairs;
}

// ---------- Decimation ----------
function prepGeo(src) {
  const g = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'uv', 'color']) if (src.attributes[k]) g.setAttribute(k, src.attributes[k].clone());
  if (src.index) g.setIndex(src.index.clone());
  if (src.groups?.length) g.groups = src.groups.map(x => ({ ...x }));
  return g;
}
function decimateToTris(src, targetTris) {
  // tách theo group vật liệu để không mất material riêng từng phần
  const groups = src.groups?.length > 1 ? src.groups : [{ start: 0, count: (src.index ? src.index.count : src.attributes.position.count), materialIndex: 0 }];
  const totalTris = triOf(src);
  const parts = [];
  for (const gr of groups) {
    const gTris = Math.floor(gr.count / 3);
    const gTarget = Math.max(24, Math.round(targetTris * gTris / Math.max(1, totalTris)));
    let sub;
    if (src.index) {
      const idx = src.index.array.slice(gr.start, gr.start + gr.count);
      const remap = new Map(), order = [];
      for (const vi of idx) if (!remap.has(vi)) { remap.set(vi, order.length); order.push(vi); }
      sub = new THREE.BufferGeometry();
      for (const k of ['position', 'normal', 'uv', 'color']) if (src.attributes[k]) {
        const at = src.attributes[k], arr = new Float32Array(order.length * at.itemSize);
        order.forEach((vi, i) => { for (let c = 0; c < at.itemSize; c++) arr[i * at.itemSize + c] = at.getComponent(vi, c); });
        sub.setAttribute(k, new THREE.BufferAttribute(arr, at.itemSize));
      }
      sub.setIndex(Array.from(idx, vi => remap.get(vi)));
    } else sub = prepGeo(src);
    let out = sub;
    if (gTris > gTarget) {
      const mod = new SimplifyModifier();
      const mergedVerts = mergeVertices(sub.clone(), 1e-6).attributes.position.count;
      // mỗi đỉnh collapse giảm ~1,8 tri; vertsWant theo tỉ lệ đỉnh/tri thật (mesh seam verts≈tris)
      let remove = Math.max(0, Math.round((gTris - gTarget) / 1.8));
      let best = null;
      for (let it = 0; it < 5; it++) {
        const cand = mod.modify(sub, Math.max(0, Math.min(remove, mergedVerts - 50)));
        const ct = triOf(cand);
        if (!best || Math.abs(ct - gTarget) < Math.abs(triOf(best) - gTarget)) best = cand;
        if (Math.abs(ct - gTarget) <= Math.max(8, gTarget * 0.03)) break;
        const next = Math.max(0, Math.round(remove + (ct - gTarget) / 1.8));
        if (next === remove) break;
        remove = next;
      }
      out = best;
    }
    out.computeVertexNormals();
    parts.push({ geo: out, materialIndex: gr.materialIndex || 0 });
  }
  if (parts.length === 1 && groups.length === 1) return parts[0].geo;
  // gộp parts + groups
  const attrs = ['position', 'normal', 'uv', 'color'].filter(k => parts.every(p => p.geo.attributes[k]));
  const merged = new THREE.BufferGeometry();
  let vOff = 0; const index = []; const newGroups = [];
  const bufs = Object.fromEntries(attrs.map(k => [k, []]));
  for (const p of parts) {
    const g = p.geo.index ? p.geo : mergeVertices(p.geo, 1e-6);
    for (const k of attrs) { const at = g.attributes[k]; for (let i = 0; i < at.count; i++) for (let c = 0; c < at.itemSize; c++) bufs[k].push(at.getComponent(i, c)); }
    const start = index.length;
    for (const vi of g.index.array) index.push(vi + vOff);
    newGroups.push({ start, count: g.index.count, materialIndex: p.materialIndex });
    vOff += g.attributes.position.count;
  }
  for (const k of attrs) merged.setAttribute(k, new THREE.BufferAttribute(new Float32Array(bufs[k]), parts[0].geo.attributes[k].itemSize));
  merged.setIndex(index); merged.groups = newGroups;
  return merged;
}

/** Lệch bề mặt gần đúng: mẫu đỉnh gốc -> đỉnh mới gần nhất (grid hash), đơn vị % chiều cao mesh */
function surfaceDeviation(src, dst) {
  const sp = src.attributes.position, dp = dst.attributes.position;
  src.computeBoundingBox(); const H = src.boundingBox.max.y - src.boundingBox.min.y || 1;
  const cell = H / 48 || 1, grid = new Map();
  const key = (x, y, z) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  for (let i = 0; i < dp.count; i++) { const k = key(dp.getX(i), dp.getY(i), dp.getZ(i)); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(i); }
  const stride = Math.max(1, Math.floor(sp.count / 4000)); const ds = [];
  for (let i = 0; i < sp.count; i += stride) {
    const x = sp.getX(i), y = sp.getY(i), z = sp.getZ(i);
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell), cz = Math.floor(z / cell);
    let best = Infinity;
    for (let r = 0; r <= 2 && best === Infinity; r++)
      for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) for (let c = -r; c <= r; c++) {
        const arr = grid.get(`${cx + a},${cy + b},${cz + c}`); if (!arr) continue;
        for (const j of arr) { const d = Math.hypot(dp.getX(j) - x, dp.getY(j) - y, dp.getZ(j) - z); if (d < best) best = d; }
      }
    if (best < Infinity) ds.push(best / H * 100);
  }
  ds.sort((a, b) => a - b);
  return { mean: ds.reduce((s, x) => s + x, 0) / Math.max(1, ds.length), p99: ds[Math.floor(ds.length * 0.99)] || 0, max: ds[ds.length - 1] || 0 };
}

async function retopologize(M, target, mode, onProg, shouldCancel) {
  const totalTris = M.meshes.reduce((s, m) => s + triOf(m.geometry), 0);
  const results = [];
  let doneTris = 0;
  for (const m of M.meshes) {
    if (shouldCancel()) throw new Error('Đã huỷ Auto Gen AI');
    const src = m.geometry, srcTris = triOf(src);
    const share = Math.max(60, Math.round(target * srcTris / Math.max(1, totalTris)));
    let targetTris = mode === 'quad' ? Math.round(share * 1.7) : share;
    let geo = null, pairs = [], polys = 0, bestIter = null;
    for (let it = 0; it < 4; it++) {
      if (shouldCancel()) throw new Error('Đã huỷ Auto Gen AI');
      geo = decimateToTris(src, targetTris);
      if (!geo.index) geo = mergeVertices(geo, 1e-6);
      pairs = mode === 'quad' ? pairQuads(geo) : [];
      polys = triOf(geo) - pairs.length;
      if (!bestIter || Math.abs(polys - share) < Math.abs(bestIter.polys - share)) bestIter = { geo, pairs, polys };
      if (Math.abs(polys - share) <= Math.max(20, share * 0.03)) break;
      const next = Math.round(targetTris * share / Math.max(1, polys));
      if (next === targetTris) break;
      targetTris = next;
      onProg(`Retopology ${m.name || 'mesh'}: chỉnh vòng ${it + 2} (polygon ${polys} → mục tiêu ${share})`);
      await nextFrame();
    }
    ({ geo, pairs, polys } = bestIter);
    geo.userData.quadPairs = pairs;
    if (src.attributes.skinIndex) { transferSkin(src, geo); smoothWeightsTopo(geo, 2, 0.5); }
    const dev = surfaceDeviation(src, geo);
    results.push({ mesh: m, srcTris, tris: triOf(geo), polys, quads: pairs.length, dev });
    m.geometry = geo;
    doneTris += srcTris;
    onProg(`Retopology ${m.name || 'mesh'}: ${srcTris.toLocaleString()} tris → ${polys.toLocaleString()} polygon (${pairs.length.toLocaleString()} quad)`, doneTris / totalTris);
    await nextFrame();
  }
  emit('geometry');
  const sum = k => results.reduce((s, r) => s + r[k], 0);
  return { beforeTris: totalTris, tris: sum('tris'), polys: sum('polys'), quads: sum('quads'),
    quadPct: sum('polys') ? sum('quads') / sum('polys') * 100 : 0,
    devMean: Math.max(...results.map(r => r.dev.mean)), devP99: Math.max(...results.map(r => r.dev.p99)), devMax: Math.max(...results.map(r => r.dev.max)), perMesh: results };
}

// ---------- Clone model (giữ skeleton binding đúng xương clone) ----------
export function cloneModel(M) {
  const root = M.root.clone(true);
  // Object3D.clone JSON-hoá userData: rest.q thành {_x,_y,_z,_w} -> toRest sẽ NaN.
  // Khôi phục Vector3/Quaternion thật cho mọi xương clone.
  root.traverse(o => { const r = o.userData?.rest; if (!r) return;
    const v3 = v => Array.isArray(v) ? new THREE.Vector3(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0)
      : new THREE.Vector3(v.x ?? v._x ?? 0, v.y ?? v._y ?? 0, v.z ?? v._z ?? 0);
    const q = Array.isArray(r.q) ? new THREE.Quaternion(r.q[0] ?? 0, r.q[1] ?? 0, r.q[2] ?? 0, r.q[3] ?? 1)
      : new THREE.Quaternion(r.q.x ?? r.q._x ?? 0, r.q.y ?? r.q._y ?? 0, r.q.z ?? r.q._z ?? 0, r.q.w ?? r.q._w ?? 1);
    o.userData.rest = { p: v3(r.p), q, s: v3(r.s) };
  });
  const bones = [], meshes = [], skinned = [];
  root.traverse(o => { if (o.isBone) bones.push(o); if (o.isMesh) meshes.push(o); if (o.isSkinnedMesh) skinned.push(o); });
  const origBones = []; M.root.traverse(o => { if (o.isBone) origBones.push(o); });
  const boneMap = new Map(origBones.map((b, i) => [b, bones[i]]));
  const origSkinned = []; M.root.traverse(o => { if (o.isSkinnedMesh) origSkinned.push(o); });
  skinned.forEach((m, i) => {
    const om = origSkinned[i];
    m.geometry = om.geometry.clone();
    m.geometry.userData.quadPairs = (om.geometry.userData.quadPairs || []).map(q => [...q]);
    const nb = om.skeleton.bones.map(b => boneMap.get(b) || b);
    m.skeleton = new THREE.Skeleton(nb, om.skeleton.boneInverses.map(x => x.clone()));
    m.bindMatrix.copy(om.bindMatrix); m.bindMatrixInverse.copy(om.bindMatrixInverse);
  });
  for (const m of meshes) if (!m.isSkinnedMesh) { m.geometry = m.geometry.clone(); }
  const nm = analyze(root, M.name, M.format); nm.originalKey = M.originalKey;
  return nm;
}

// ---------- Mixamo chuẩn hoá ----------
const MIXAMO_52 = (() => {
  const core = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head'];
  const side = s => [`${s}Shoulder`, `${s}Arm`, `${s}ForeArm`, `${s}Hand`,
    ...['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'].flatMap(f => [1, 2, 3].map(i => `${s}Hand${f}${i}`)),
    `${s}UpLeg`, `${s}Leg`, `${s}Foot`, `${s}ToeBase`];
  return [...core, ...side('Left'), ...side('Right')]; // 6 + 23*2 = 52
})();

/**
 * Bản Mixamo: clone, đổi tên xương canonical → mixamorig:*, bỏ End/twist/Bone_* thừa
 * (weight dồn về xương cha giữ lại gần nhất), scale cao 1,80 m, chân chạm đất.
 * Trả {model, report} — report ghi rõ xương thiếu/thừa, không hứa Mixamo chấp nhận.
 */
export function makeMixamoModel(M) {
  const nm = cloneModel(M);
  // Về rest pose trước khi cắt/gắn lại xương: attach giữ world transform ở rest,
  // rồi chụp lại rest local theo parent mới (rest cũ theo parent bị cắt sẽ làm
  // tay/chân xoay lệch — lỗi armAngle 82–90° với FBX có Pelvis/xương trùng tên).
  const recaptureRest = bones => { nm.root.updateMatrixWorld(true);
    for (const b of bones) b.userData.rest = { p: b.position.clone(), q: b.quaternion.clone(), s: b.scale.clone() }; };
  toRest(nm.bones); nm.root.updateMatrixWorld(true);
  { // cắt xương trùng tên lồng nhau của FBXLoader (không nằm trong nm.bones/skeleton)
    const keep = new Set(nm.bones), extra = [];
    nm.root.traverse(o => { if (o.isBone && !keep.has(o)) extra.push(o); });
    for (const b of extra) { [...b.children].forEach(c => b.parent?.attach(c)); b.removeFromParent(); }
    if (extra.length) log(`Mixamo: cắt ${extra.length} xương trùng tên lồng nhau (FBX)`, 'd');
  }
  recaptureRest(nm.bones);
  const { canon } = detectMap(nm.bones.map(b => b.name));
  const inv = Object.fromEntries(Object.entries(canon).map(([k, v]) => [v, k]));
  const CANON2MIX = { hips: 'Hips', spine: 'Spine', spine1: 'Spine1', spine2: 'Spine2', neck: 'Neck', head: 'Head',
    lShoulder: 'LeftShoulder', lArm: 'LeftArm', lForeArm: 'LeftForeArm', lHand: 'LeftHand',
    rShoulder: 'RightShoulder', rArm: 'RightArm', rForeArm: 'RightForeArm', rHand: 'RightHand',
    lUpLeg: 'LeftUpLeg', lLeg: 'LeftLeg', lFoot: 'LeftFoot', lToe: 'LeftToeBase',
    rUpLeg: 'RightUpLeg', rLeg: 'RightLeg', rFoot: 'RightFoot', rToe: 'RightToeBase' };
  const fingerRe = /^(Left|Right)Hand(Thumb|Index|Middle|Ring|Pinky)([123])$/;
  const kept = [], dropped = [];
  for (const b of nm.bones) {
    const bare = b.name.replace(/^mixamorig\d*:?/i, '');
    let mix = null;
    if (inv[b.name] && CANON2MIX[inv[b.name]]) mix = CANON2MIX[inv[b.name]];
    else if (MIXAMO_52.includes(bare)) mix = bare;
    else if (fingerRe.test(bare)) mix = bare;
    if (mix && !kept.some(k => k.mix === mix)) { b.userData.mixName = 'mixamorig:' + mix; kept.push({ bone: b, mix }); }
    else dropped.push(b);
  }
  const keptSet = new Set(kept.map(k => k.bone));
  const keptIdx = new Map(kept.map((k, i) => [k.bone, i]));
  const ancestorKept = b => { let p = b.parent; while (p && !keptSet.has(p)) p = p.parent; return p; };
  for (const m of nm.skinned) {
    const oldBones = m.skeleton.bones, oldInv = m.skeleton.boneInverses;
    const remap = oldBones.map(ob => {
      if (keptIdx.has(ob)) return keptIdx.get(ob);
      const anc = ancestorKept(ob); return anc ? keptIdx.get(anc) : 0;
    });
    const si = m.geometry.attributes.skinIndex, sw = m.geometry.attributes.skinWeight;
    if (si && sw) for (let i = 0; i < si.count; i++) {
      const acc = new Map();
      for (let k = 0; k < 4; k++) { const j = remap[si.getComponent(i, k)], w = sw.getComponent(i, k);
        if (w > 0) acc.set(j, (acc.get(j) || 0) + w); }
      const top = [...acc.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
      const s = top.reduce((a, x) => a + x[1], 0) || 1;
      for (let k = 0; k < 4; k++) { si.setComponent(i, k, top[k]?.[0] ?? 0); sw.setComponent(i, k, top[k] ? top[k][1] / s : 0); }
    }
    const invs = kept.map(({ bone }) => { const oi = oldBones.indexOf(bone); return oi >= 0 ? oldInv[oi].clone() : new THREE.Matrix4(); });
    m.skeleton = new THREE.Skeleton(kept.map(k => k.bone), invs);
  }
  nm.root.updateMatrixWorld(true);
  for (const b of dropped) { [...b.children].forEach(c => { const anc = ancestorKept(b) || nm.root; anc.attach(c); }); b.removeFromParent(); }
  for (const { bone, mix } of kept) bone.name = SAN('mixamorig:' + mix);
  recaptureRest(kept.map(k => k.bone));
  // tổng hợp đốt ngón 2 còn thiếu (nhiều rig chỉ có đốt 1 và 3): chèn xương giữa,
  // chia weight của đốt 3 cho đốt 2 để mọi xương đều có weight (công thức 52 xương)
  const synth = [];
  {
    const byMix = Object.fromEntries(kept.map(k => [k.mix, k.bone]));
    nm.root.updateMatrixWorld(true);
    for (const side of ['Left', 'Right']) for (const f of ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']) {
      const n1 = `${side}Hand${f}1`, n2 = `${side}Hand${f}2`, n3 = `${side}Hand${f}3`;
      if (byMix[n1] && byMix[n3] && !byMix[n2]) {
        const b1 = byMix[n1], b3 = byMix[n3];
        const p1 = b1.getWorldPosition(new THREE.Vector3()), p3 = b3.getWorldPosition(new THREE.Vector3());
        const nb = new THREE.Bone(); nb.name = SAN('mixamorig:' + n2);
        b1.add(nb); nb.position.copy(b1.worldToLocal(p1.clone().lerp(p3, 0.5)));
        nm.root.updateMatrixWorld(true); nb.attach(b3);
        byMix[n2] = nb; synth.push(n2);
        for (const m of nm.skinned) {
          const bones = m.skeleton.bones, invs = m.skeleton.boneInverses;
          const i3 = bones.indexOf(b3); if (i3 < 0) continue;
          const i2 = bones.length;
          m.skeleton = new THREE.Skeleton([...bones, nb], [...invs,
            new THREE.Matrix4().copy(nb.matrixWorld).invert().premultiply(new THREE.Matrix4().copy(m.bindMatrix).invert())]);
          const si = m.geometry.attributes.skinIndex, sw = m.geometry.attributes.skinWeight;
          if (!si) continue;
          for (let i = 0; i < si.count; i++) for (let c = 0; c < 4; c++) {
            if (si.getComponent(i, c) === i3 && sw.getComponent(i, c) > 0) {
              let slot = -1; for (let k = 0; k < 4; k++) if (sw.getComponent(i, k) === 0) { slot = k; break; }
              if (slot < 0) { let mw = Infinity; for (let k = 0; k < 4; k++) if (k !== c && sw.getComponent(i, k) < mw) { mw = sw.getComponent(i, k); slot = k; } }
              if (slot >= 0) { const half = sw.getComponent(i, c) / 2, displaced = sw.getComponent(i, slot);
                sw.setComponent(i, c, half + displaced); si.setComponent(i, slot, i2); sw.setComponent(i, slot, half); }
            }
          }
        }
      }
    }
    // tổng hợp Spine1/Spine2 còn thiếu (rig Hy3D: Spine+Chest, không Spine1)
    for (const [missing, parentName, childName] of [['Spine1', 'Spine', 'Spine2'], ['Spine2', 'Spine1', 'Neck']]) {
      if (!byMix[missing] && byMix[parentName] && byMix[childName]) {
        const bp = byMix[parentName], bc = byMix[childName];
        const pp = bp.getWorldPosition(new THREE.Vector3()), pc = bc.getWorldPosition(new THREE.Vector3());
        const nb = new THREE.Bone(); nb.name = SAN('mixamorig:' + missing);
        bp.add(nb); nb.position.copy(bp.worldToLocal(pp.clone().lerp(pc, 0.5)));
        nm.root.updateMatrixWorld(true); nb.attach(bc);
        byMix[missing] = nb; synth.push(missing);
        for (const m of nm.skinned) {
          const bones = m.skeleton.bones, invs = m.skeleton.boneInverses;
          const ic = bones.indexOf(bc); if (ic < 0) continue;
          const i2 = bones.length;
          m.skeleton = new THREE.Skeleton([...bones, nb], [...invs,
            new THREE.Matrix4().copy(nb.matrixWorld).invert().premultiply(new THREE.Matrix4().copy(m.bindMatrix).invert())]);
          const si = m.geometry.attributes.skinIndex, sw = m.geometry.attributes.skinWeight;
          if (!si) continue;
          const used = new Set();
          for (let i = 0; i < si.count; i++) for (let c = 0; c < 4; c++) {
            if (si.getComponent(i, c) === ic && sw.getComponent(i, c) > 0.1 && !used.has(i)) {
              let slot = -1; for (let k = 0; k < 4; k++) if (sw.getComponent(i, k) === 0) { slot = k; break; }
              if (slot >= 0) { const half = sw.getComponent(i, c) / 2;
                sw.setComponent(i, c, half); si.setComponent(i, slot, i2); sw.setComponent(i, slot, half); used.add(i); }
            }
          }
        }
      }
    }
    if (synth.length) log('Mixamo: tổng hợp xương thiếu ' + synth.join(', '), 'd');
    recaptureRest([...kept.map(k => k.bone), ...synth.map(n => byMix[n]).filter(Boolean)]);
  }
  // mọi xương giữ lại phải có weight (công thức 52 xương đều weight): xương distal
  // mất weight sau retopo thì chia weight của đỉnh gần nhất thuộc xương cha/ancestor
  {
    nm.root.updateMatrixWorld(true);
    const allBones = [...new Set(nm.skinned.flatMap(m => m.skeleton.bones))];
    const weightedNow = new Set();
    for (const m of nm.skinned) { const si = m.geometry.attributes.skinIndex, sw = m.geometry.attributes.skinWeight;
      if (!si) continue; for (let i = 0; i < si.count; i++) for (let c = 0; c < 4; c++)
        if (sw.getComponent(i, c) > 1e-4) weightedNow.add(m.skeleton.bones[si.getComponent(i, c)]); }
    const usedVerts = new Set();
    for (const bone of allBones) {
      if (weightedNow.has(bone)) continue;
      const bp = bone.getWorldPosition(new THREE.Vector3());
      let best = null;
      for (const m of nm.skinned) {
        const bi = m.skeleton.bones.indexOf(bone); if (bi < 0) continue;
        const anc = []; let q = bone.parent; while (q) { const ai = m.skeleton.bones.indexOf(q); if (ai >= 0) anc.push(ai); q = q.parent; }
        const si = m.geometry.attributes.skinIndex, sw = m.geometry.attributes.skinWeight, pa = m.geometry.attributes.position;
        if (!si || !anc.length) continue;
        for (let i = 0; i < si.count; i++) for (let c = 0; c < 4; c++) {
          if (!anc.includes(si.getComponent(i, c)) || sw.getComponent(i, c) <= 0.05 || usedVerts.has(m.uuid + ':' + i)) continue;
          const wp = new THREE.Vector3().fromBufferAttribute(pa, i).applyMatrix4(m.matrixWorld);
          const dist = wp.distanceTo(bp);
          if (!best || dist < best.dist) best = { m, i, c, bi, dist };
        }
      }
      if (best) { const si = best.m.geometry.attributes.skinIndex, sw = best.m.geometry.attributes.skinWeight;
        let slot = -1; for (let k = 0; k < 4; k++) if (sw.getComponent(best.i, k) === 0) { slot = k; break; }
        if (slot < 0) { let mw = Infinity; for (let k = 0; k < 4; k++) if (k !== best.c && sw.getComponent(best.i, k) < mw) { mw = sw.getComponent(best.i, k); slot = k; } }
        if (slot >= 0) { const half = sw.getComponent(best.i, best.c) / 2, displaced = sw.getComponent(best.i, slot);
          sw.setComponent(best.i, best.c, half + displaced); si.setComponent(best.i, slot, best.bi); sw.setComponent(best.i, slot, half);
          usedVerts.add(best.m.uuid + ':' + best.i); weightedNow.add(bone); } }
    }
  }
  // scale cao 1,80 m + chân chạm đất (đo bbox mesh ở rest)
  toRest(nm.bones); nm.root.updateMatrixWorld(true);
  const box = new THREE.Box3(); for (const m of nm.meshes) box.expandByObject(m);
  const h = box.max.y - box.min.y || 1;
  const wrap = new THREE.Group(); wrap.name = nm.name + '_mixamo';
  const k = 1.8 / h; wrap.scale.setScalar(k);
  wrap.position.set(-(box.min.x + box.max.x) / 2 * k, -box.min.y * k, -(box.min.z + box.max.z) / 2 * k);
  wrap.add(nm.root);
  const out = analyze(wrap, nm.name, 'mixamo'); out.originalKey = M.originalKey;
  const weighted = new Set();
  for (const m of out.skinned) { const si = m.geometry.attributes.skinIndex, sw = m.geometry.attributes.skinWeight;
    if (!si) continue; for (let i = 0; i < si.count; i++) for (let c = 0; c < 4; c++) if (sw.getComponent(i, c) > 1e-4) weighted.add(m.skeleton.bones[si.getComponent(i, c)]?.name); }
  const names = out.bones.map(b => b.name.replace(/^mixamorig[:_]?/, ''));
  const missing = MIXAMO_52.filter(x => !names.includes(x));
  const unweighted = names.filter(x => ![...weighted].some(w => w.replace(/^mixamorig[:_]?/, '') === x));
  wrap.updateMatrixWorld(true);
  const byName = Object.fromEntries(out.bones.map(b => [b.name.replace(/^mixamorig[:_]?/, ''), b]));
  const armAngle = s => { const a = byName[s + 'Arm'], f = byName[s + 'ForeArm']; if (!a || !f) return null;
    const pa = a.getWorldPosition(new THREE.Vector3()), pf = f.getWorldPosition(new THREE.Vector3());
    const d = pf.sub(pa).normalize(); return Math.round(Math.asin(Math.min(1, Math.abs(d.y))) * 180 / Math.PI); };
  const tris = out.meshes.reduce((s, m) => s + triOf(m.geometry), 0);
  const report = { bones: out.bones.length, missing, unweighted, dropped: dropped.length,
    height: 1.8, tris, armAngleL: armAngle('Left'), armAngleR: armAngle('Right'),
    fingers: names.filter(x => fingerRe.test(x)).length, synthesized: synth };
  return { model: out, report };
}

/** Mesh-only 0 xương cho Mixamo Auto-Rigger: bake rest pose vào mesh, cao 1,80 m */
export function makeMeshOnlyModel(M) {
  const nm = cloneModel(M);
  toRest(nm.bones); nm.root.updateMatrixWorld(true);
  { const keep = new Set(nm.bones), extra = [];
    nm.root.traverse(o => { if (o.isBone && !keep.has(o)) extra.push(o); });
    for (const bone of extra) { [...bone.children].forEach(c => bone.parent?.attach(c)); bone.removeFromParent(); }
    nm.root.updateMatrixWorld(true); }
  const group = new THREE.Group(); group.name = nm.name + '_meshonly';
  for (const m of nm.meshes) {
    const g = m.geometry.clone();
    g.applyMatrix4(m.matrixWorld);
    g.deleteAttribute('skinIndex'); g.deleteAttribute('skinWeight');
    const mesh = new THREE.Mesh(g, m.material); mesh.name = m.name; group.add(mesh);
  }
  const box = new THREE.Box3().setFromObject(group);
  const h = box.max.y - box.min.y || 1, k = 1.8 / h;
  const wrap = new THREE.Group(); wrap.scale.setScalar(k);
  wrap.position.set(-(box.min.x + box.max.x) / 2 * k, -box.min.y * k, -(box.min.z + box.max.z) / 2 * k);
  wrap.add(group);
  const out = analyze(wrap, nm.name, 'meshonly');
  return out;
}

// ---------- QA fix một clip (không đụng thư viện) ----------
function qaFixClip(M, clip, row) {
  let c = clip;
  if (row.fixable.includes('cont')) c = fixContinuity(c);
  if (row.fixable.includes('smooth')) c = smoothClip(c, 1);
  if (row.fixable.includes('loop')) c = loopBlend(c, 6);
  c.name = clip.name;
  return c;
}

// ---------- Luồng chính ----------
export async function runAutoGenAI(opts = {}) {
  if (AGA.running) throw new Error('Auto Gen AI đang chạy');
  const M0 = S.model;
  if (!M0?.meshes?.length) throw new Error('Chưa import nhân vật — import FBX/GLB/OBJ trước rồi bấm Auto Gen AI');
  const target = Math.max(500, Math.min(50000, Math.round(opts.target ?? (+($('#agaTarget')?.value) || 5000))));
  const mode = opts.mode || ($('.seg#agaMode button.on')?.dataset.m || 'quad');
  const clipNames = opts.clips || CLIP_NAMES.filter(n => $(`#agaClip${n}`)?.checked);
  const want = { glb: opts.glb ?? $('#agaExpGlb')?.checked, fbx: opts.fbx ?? $('#agaExpFbx')?.checked,
    mixamo: opts.mixamo ?? $('#agaExpMixamo')?.checked, meshonly: opts.meshonly ?? $('#agaExpMeshOnly')?.checked };
  if (!clipNames.length) throw new Error('Tick ít nhất 1 animation (Idle/Walk/Run/Dead)');
  AGA.running = true; AGA.cancelled = false; AGA.downloads = [];
  const J = job('Auto Gen AI');
  const stepsEl = $('#agaSteps'), resEl = $('#agaResults'), barEl = $('#agaBar'), barTxt = $('#agaBarTxt');
  const steps = [];
  const renderSteps = () => { if (stepsEl) stepsEl.innerHTML = steps.map(s =>
    `<li class="ag-${s.st}">${s.st === 'ok' ? '✔' : s.st === 'fail' ? '✖' : '…'} ${esc(s.name)}${s.note ? ` <small>${esc(s.note)}</small>` : ''}</li>`).join(''); };
  const t0 = performance.now();
  const setProg = (p, msg) => { J.set(p, msg);
    if (barEl) barEl.value = p;
    if (barTxt) { const el = (performance.now() - t0) / 1000;
      barTxt.textContent = `${Math.round(p * 100)}% · ${msg} · ${el.toFixed(0)}s${p > 0.02 && p < 1 ? ` · còn ~${Math.max(0, el / p - el).toFixed(0)}s` : ''}`; } };
  const step = async (name, p, fn) => {
    const s = { name, st: 'run', note: '' }; steps.push(s); renderSteps(); setProg(p, name);
    try { const r = await fn(note => { s.note = note; renderSteps(); }); s.st = 'ok'; renderSteps(); return r; }
    catch (e) { s.st = 'fail'; s.note = e.message; renderSteps(); throw e; }
  };
  const checkCancel = () => { if (AGA.cancelled || J.cancelled) throw new Error('Đã huỷ Auto Gen AI'); };
  // snapshot hoàn tác
  const prevModel = M0, prevGeoms = M0.meshes.map(m => [m, m.geometry]);
  const prevClips = [...S.clips], prevCur = S.curClip;
  try {
    let M = M0;
    const retopo = await step(`Retopology ${mode === 'quad' ? 'quad' : 'triangle'} → ~${target.toLocaleString()} polygon`, 0.08, async note => {
      const r = await retopologize(M, target, mode,
        (msg, frac) => { note(msg); if (frac !== undefined) setProg(0.08 + frac * 0.34, msg); },
        () => AGA.cancelled || J.cancelled);
      note(`${r.beforeTris.toLocaleString()} tris → ${r.polys.toLocaleString()} polygon · ${r.quads.toLocaleString()} quad (${r.quadPct.toFixed(1)}%) · lệch bề mặt TB ${r.devMean.toFixed(2)}%H p99 ${r.devP99.toFixed(2)}%H`);
      return r;
    });
    checkCancel();
    const fingerCount = M.bones.filter(b => /Hand(Thumb|Index|Middle|Ring|Pinky)[123]$/.test(b.name.replace(/[:_]/g, ''))).length;
    let rigNote = `giữ rig sẵn có ${M.bones.length} xương`;
    if (!M.skinned.length || !M.bones.length || fingerCount < 20) {
      if (M.bones.length && fingerCount < 20) rigNote = `rig sẵn có chỉ ${fingerCount}/30 đốt ngón → Smart Rig dựng lại đủ ngón`;
      M = await step('Smart Rig tự động (marker tự gợi ý)', 0.48, async note => {
        suggestMarkers(M);
        const nm = buildSmartRig(M, { fingers: true, spineCount: 3, twist: false, voxel: 'med' });
        setModel(nm); rebuildMixer();
        rigNote += ` · Smart Rig tạo ${nm.bones.length} xương mixamorig đủ ngón`;
        note(rigNote);
        return nm;
      });
    } else { steps.push({ name: 'Rig', st: 'ok', note: rigNote }); renderSteps(); }
    checkCancel();
    const built = await step(`Thêm animation ${clipNames.join('/')}`, 0.58, async note => {
      storeRest(M.bones);
      const clips = clipNames.map(n => buildState(M, n, S.fps));
      note(clips.map(c => `${c.name} ${c.duration.toFixed(2)}s`).join(' · '));
      return clips;
    });
    const qa = await step('Animation QA + sửa tự động', 0.68, async note => {
      const rows = [];
      for (let i = 0; i < built.length; i++) {
        checkCancel();
        let clip = built[i];
        let row = measureClip(M, { name: clip.name, clip });
        const before = row.score;
        if (row.fixable.length) { const fixed = qaFixClip(M, clip, row); const row2 = measureClip(M, { name: clip.name, clip: fixed });
          if (row2.score >= row.score) { clip = fixed; row = row2; } } // sửa làm điểm tụt thì giữ bản gốc
        built[i] = clip;
        rows.push({ name: clip.name, before, after: row.score, issues: row.issues });
        note(`${clip.name} ${before}→${row.score}/100`);
        setProg(0.68 + (i + 1) / built.length * 0.1, 'QA ' + clip.name);
        await nextFrame();
      }
      return rows;
    });
    // đưa clip vào thư viện (bản cũ cùng tên giữ hậu tố _cu)
    for (const c of built) { const old = S.clips.find(x => x.name === c.name && x.source === 'autogen-ai');
      if (old) old.name = old.clip.name = c.name + '_cu';
      addClip(c, { source: 'autogen-ai', rig: { root: M.root, bones: M.bones } }); }
    const first = S.clips.find(c => c.name === built[0].name && c.source === 'autogen-ai');
    if (first) { selectClip(first.id, true); setPlaying(true); }
    emit('clips');
    const base = M.name.replace(/[^\w\-]+/g, '_');
    const files = [];
    const addFile = (data, name, kind, desc) => {
      const blob = data instanceof Blob ? data : new Blob([data]);
      const url = URL.createObjectURL(blob);
      files.push({ name, size: blob.size, url, kind, desc });
      AGA.downloads.push(files[files.length - 1]);
    };
    let mixamoReport = null;
    await step('Xuất file', 0.82, async note => {
      toRest(M.bones);
      if (want.glb) { addFile(await exportGLB(M.root, built, { binary: true, mixamoColon: true }), `${base}_autogen_${target}poly.glb`, 'glb', 'GLB đủ clip (tam giác hoá, quad giữ ở FBX)'); note('GLB xong'); }
      checkCancel();
      if (want.fbx) { const r = await writeFBX(M, built, { fps: S.fps, mixamoColon: true, version: 7300 });
        addFile(r.bytes, `${base}_autogen_${target}poly.fbx`, 'fbx', `FBX 7300 · ${r.stats.bones} xương · ${r.stats.clips} clip · quad thật trong PolygonVertexIndex`); note('FBX 7300 xong'); }
      checkCancel();
      if (want.mixamo) {
        const { model: mm, report } = makeMixamoModel(M); mixamoReport = report;
        // clip đổi tên track theo xương Mixamo của bản clone
        const renameTracks = clip => { const c = clip.clone();
          const { canon } = detectMap(M.bones.map(b => b.name));
          const inv = Object.fromEntries(Object.entries(canon).map(([k, v]) => [v, k]));
          const CANON2MIX = { hips: 'Hips', spine: 'Spine', spine1: 'Spine1', spine2: 'Spine2', neck: 'Neck', head: 'Head',
            lShoulder: 'LeftShoulder', lArm: 'LeftArm', lForeArm: 'LeftForeArm', lHand: 'LeftHand',
            rShoulder: 'RightShoulder', rArm: 'RightArm', rForeArm: 'RightForeArm', rHand: 'RightHand',
            lUpLeg: 'LeftUpLeg', lLeg: 'LeftLeg', lFoot: 'LeftFoot', lToe: 'LeftToeBase',
            rUpLeg: 'RightUpLeg', rLeg: 'RightLeg', rFoot: 'RightFoot', rToe: 'RightToeBase' };
          for (const t of c.tracks) { const i = t.name.lastIndexOf('.'); const bn = t.name.slice(0, i), prop = t.name.slice(i);
            const bare = bn.replace(/^mixamorig\d*:?/i, '');
            const mix = (inv[bn] && CANON2MIX[inv[bn]]) || (/^(Left|Right)Hand(Thumb|Index|Middle|Ring|Pinky)[123]$/.test(bare) ? bare : null)
              || (['Hips','Spine','Spine1','Spine2','Neck','Head'].includes(bare) ? bare : null);
            if (mix) t.name = SAN('mixamorig:' + mix) + prop; }
          return c; };
        const mclips = built.map(renameTracks);
        const r = await writeFBX(mm, mclips, { fps: S.fps, mixamoColon: true, version: 7300 });
        addFile(r.bytes, `${base}_mixamo.fbx`, 'mixamo',
          `Mixamo chuẩn: FBX 7300 thật · ${report.bones} xương mixamorig:* · ngón ${report.fingers}/30 · cao 1,80 m · ${report.tris.toLocaleString()} tris · ${mclips.length} clip → upload Mixamo Animation → Upload Character`);
        note(`Mixamo ${report.bones} xương, thiếu ${report.missing.length}, không weight ${report.unweighted.length}`);
      }
      checkCancel();
      if (want.meshonly) {
        const mo = makeMeshOnlyModel(M);
        const r = await writeFBX(mo, [], { fps: S.fps, mixamoColon: true, version: 7300 });
        addFile(r.bytes, `${base}_mixamo_autorig_meshonly.fbx`, 'meshonly',
          'Mesh-only 0 xương, cao 1,80 m → upload Mixamo Auto-Rigger (đặt marker ngón tay)');
        note('Mesh-only xong');
      }
    });
    const result = { target, mode, retopo, rigNote, qa, files, mixamoReport,
      beforeTris: retopo.beforeTris, polys: retopo.polys, quads: retopo.quads, quadPct: retopo.quadPct };
    AGA.last = result;
    history.push({ label: `Auto Gen AI ${target} polygon + ${clipNames.join('/')}`,
      undo: () => { for (const [m, g] of prevGeoms) m.geometry = g; S.clips = prevClips; S.curClip = prevCur; setModel(prevModel); rebuildMixer(); emit('clips'); if (prevCur) selectClip(prevCur, true); },
      redo: () => { setModel(M); rebuildMixer(); emit('clips'); } });
    if (resEl) {
      resEl.innerHTML = `<h4>Kết quả Auto Gen AI</h4>
        <div class="note">Polygon: ${retopo.beforeTris.toLocaleString()} tris → <b>${retopo.polys.toLocaleString()} polygon</b> (${retopo.tris.toLocaleString()} tris) · quad ${retopo.quads.toLocaleString()} (${retopo.quadPct.toFixed(1)}% polygon, không hứa 100%) · lệch bề mặt TB ${retopo.devMean.toFixed(2)}%H, p99 ${retopo.devP99.toFixed(2)}%H, max ${retopo.devMax.toFixed(2)}%H
        ${esc(rigNote)} · QA: ${qa.map(q => `${q.name} ${q.before}→<b>${q.after}</b>/100`).join(' · ')}
        ${mixamoReport ? `Mixamo: ${mixamoReport.bones} xương (chuẩn 52), ngón ${mixamoReport.fingers}/30, thiếu: ${mixamoReport.missing.join(', ') || 'không'}, xương không weight: ${mixamoReport.unweighted.join(', ') || 'không'}, góc tay so ngang L${mixamoReport.armAngleL}°/R${mixamoReport.armAngleR}° (0° = T-pose), ${mixamoReport.tris.toLocaleString()} tris. Chưa upload Mixamo thật — cấu trúc theo công thức 52 xương đều weight, không End thừa.` : ''}</div>
        ${files.map((f, i) => `<div class="row"><button data-aga-dl="${i}" class="primary">⬇ ${esc(f.name)}</button><span class="note">${fmtBytes(f.size)} · ${esc(f.desc)}</span></div>`).join('')}
        <div class="note">Nếu trình duyệt trong app chặn tải tự động, bấm nút từng file ở trên. Ctrl+Z khôi phục bản trước retopo.</div>`;
      resEl.querySelectorAll('[data-aga-dl]').forEach(b => b.onclick = () => {
        const f = files[+b.dataset.agaDl]; const a = document.createElement('a');
        a.href = f.url; a.download = f.name; document.body.appendChild(a); a.click(); a.remove();
      });
    }
    setProg(1, 'xong');
    J.done(`${retopo.polys.toLocaleString()} polygon · quad ${retopo.quadPct.toFixed(0)}% · QA ${qa.map(q => q.after).join('/')}`);
    toast('Auto Gen AI xong — xem panel kết quả để tải file', 'ok');
    return result;
  } catch (e) {
    J.fail(e);
    if (resEl) resEl.innerHTML = `<div class="note err">Auto Gen AI dừng: ${esc(e.message)} (bước lỗi ghi trong danh sách trên). Model giữ nguyên trạng thái trước bước lỗi; Ctrl+Z nếu đã retopo.</div>`;
    throw e;
  } finally { AGA.running = false; }
}


// ---------- Khung xương Meshy local (preset trích từ file user upload) ----------
import { MESHY_PRESET } from './meshy-preset.js';
import { HY3D_PRESET } from './hy3d-preset.js';
export { MESHY_PRESET, HY3D_PRESET };
export const RIG_PRESETS = { meshy: { preset: MESHY_PRESET, label: 'Meshy', note: '28 xương, chỉ ngón Middle mỗi tay (6/30 đốt), Spine/Spine1/Spine2, không twist' },
  hy3d: { preset: HY3D_PRESET, label: 'Hy3D', note: '52 xương, đủ 30 đốt ngón, Pelvis+Chest thay Spine1/Spine2, không twist/End' } };

/**
 * Áp khung xương Meshy (28 xương mixamorig:*, trích từ Team1gantz_nammeshy_output.glb)
 * cho nhân vật đang import: scale/align theo chiều cao + tỉ lệ thân đích, skin weights
 * tự động bảo vệ đầu/tay, tay ngoài thân. Chạy local, không API key.
 * Trả {model, report} — model mới (chưa setModel), report đo khớp/weight.
 */

// Align khung Hy3D cho GIỐNG nhân vật Hy3D gốc (sửa 2026-12-22: bản cũ dùng
// marker chung nên Hips 47% thay vì 34,3% chiều cao, Chest 82% thay vì 43%
// đoạn hông–cổ, Head suy từ cằm lệch ra trước mặt, ngón thu hẹp 50%).
// Nguyên tắc: preset Hy3D là chuẩn tỉ lệ đoạn xương; khớp thật của nhân vật
// đích (nếu đã rig) là mốc giải phẫu; thiếu khớp thì suy theo tỉ lệ Hy3D;
// marker hình học chỉ được lệch tối đa ~4,5% chiều cao so với preset.
function alignHy3D({ M, geos, defs, byName, box, H, cx, cz, inv }) {
  const P = n => byName['mixamorig:' + n];
  const preset = n => P(n).pos.clone(); // vị trí preset đã scale (trước align)
  const set = (n, pos) => { if (P(n) && pos) P(n).pos.copy(pos); };
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
  // --- mốc khớp thật từ rig sẵn có của nhân vật đích ---
  const tb = {};
  for (const b of M.bones || []) {
    const bare = b.name.replace(/^.*mixamorig[:_]?/i, '').replace(/[^A-Za-z0-9]/g, '');
    if (!bare || tb[bare]) continue;
    const wp = new THREE.Vector3(); b.getWorldPosition(wp);
    tb[bare] = wp.applyMatrix4(inv);
  }
  const inBox = v => v && v.y > box.min.y - 0.05 * H && v.y < box.max.y + 0.02 * H &&
    Math.abs(v.x - cx) < 0.55 * H;
  const core = ['Hips', 'Neck', 'Head', 'LeftArm', 'LeftForeArm', 'LeftHand',
    'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot',
    'RightUpLeg', 'RightLeg', 'RightFoot'];
  const rigged = core.every(n => inBox(tb[n])) &&
    tb.Neck.y > tb.Hips.y + 0.1 * H && tb.Hips.y > box.min.y + 0.12 * H &&
    tb.Hips.y < box.min.y + 0.62 * H;
  // lưới ngón Hy3D: giữ nguyên độ xoè/độ dài đốt của preset, xoay theo hướng
  // bàn tay đích, scale theo độ dài bàn tay đích (không thu hẹp xoè ngón)
  const fingerGrid = (side, wrist, dir, handLen) => {
    const handDef = P(side + 'Hand'), midDef = P(side + 'HandMiddle1');
    const pDir = V3(...midDef.presetPos).sub(V3(...handDef.presetPos)).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(pDir, dir.clone().normalize());
    const scale = handLen / (0.0875 * H);
    for (const f of ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']) for (let i = 1; i <= 3; i++) {
      const d = P(`${side}Hand${f}${i}`); if (!d) continue;
      const off = V3(...d.presetPos).sub(V3(...handDef.presetPos)).applyQuaternion(q).multiplyScalar(H * scale);
      set(`${side}Hand${f}${i}`, wrist.clone().add(off));
    }
  };
  if (rigged) {
    // khớp nào đích có thật thì lấy đúng vị trí đó (áp lên chính mesh Hy3D
    // cho lệch 0); khớp thiếu suy theo tỉ lệ đoạn xương Hy3D
    for (const d of defs) {
      const bare = d.name.replace('mixamorig:', '');
      if (inBox(tb[bare])) set(bare, tb[bare]);
    }
    const hips = P('Hips').pos, neck = P('Neck').pos;
    if (!inBox(tb.Spine)) set('Spine', hips.clone().lerp(neck, 0.211));   // Hy3D: Spine ở 21,1% hông→cổ
    if (!inBox(tb.Chest)) set('Chest', hips.clone().lerp(neck, 0.431));   // Hy3D: Chest ở 43,1% hông→cổ
    if (!inBox(tb.Pelvis)) set('Pelvis', hips.clone().add(V3(0, -0.0104 * H, 0)));
    for (const side of ['Left', 'Right']) {
      if (!inBox(tb[side + 'Shoulder']))
        set(side + 'Shoulder', P('Chest').pos.clone().lerp(P(side + 'Arm').pos, 0.33));
      if (!inBox(tb[side + 'ToeBase']))
        set(side + 'ToeBase', P(side + 'Foot').pos.clone().add(V3((side === 'Left' ? 0.025 : -0.025) * H, -0.042 * H, 0.06 * H)));
      // ngón: đốt thiếu nội suy giữa hai đốt kề; thiếu cả ngón thì lưới preset
      const wrist = P(side + 'Hand').pos;
      const foreDir = wrist.clone().sub(P(side + 'ForeArm').pos).normalize();
      const mid1 = tb[side + 'HandMiddle1'];
      const handDir = inBox(mid1) ? mid1.clone().sub(wrist).normalize() : foreDir;
      const handLen = inBox(mid1) ? mid1.distanceTo(wrist)
        : wrist.distanceTo(P(side + 'ForeArm').pos) * 1.157;
      const grid = {}; // vị trí lưới preset để lấp ngón thiếu hẳn
      const handDef = P(side + 'Hand'), midDef = P(side + 'HandMiddle1');
      const pDir = V3(...midDef.presetPos).sub(V3(...handDef.presetPos)).normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(pDir, handDir);
      for (const f of ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']) for (let i = 1; i <= 3; i++) {
        const d = P(`${side}Hand${f}${i}`);
        grid[f + i] = wrist.clone().add(V3(...d.presetPos).sub(V3(...handDef.presetPos))
          .applyQuaternion(q).multiplyScalar(handLen / 0.0875));
      }
      for (const f of ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']) {
        const have = [1, 2, 3].map(i => inBox(tb[`${side}Hand${f}${i}`]) ? tb[`${side}Hand${f}${i}`] : null);
        for (let i = 1; i <= 3; i++) {
          if (have[i - 1]) continue;
          if (i === 2 && have[0] && have[2]) set(`${side}Hand${f}2`, have[0].clone().lerp(have[2], 0.5));
          else if (i === 3 && have[1]) set(`${side}Hand${f}3`, have[1].clone().add(have[1].clone().sub(have[0] || wrist)));
          else if (i === 1 && have[1]) set(`${side}Hand${f}1`, wrist.clone().lerp(have[1], 0.55));
          else set(`${side}Hand${f}${i}`, grid[f + i]);
        }
      }
    }
    return { mode: 'hy3d-bones', body: 'rig sẵn có của nhân vật đích' };
  }
  // --- chưa rig: nhận diện cổ/vai/hông từ hình học đích, tỉ lệ đoạn
  // xương trong từng chuỗi giữ kiểu Hy3D (nhân vật người lớn cổ ~82% chiều
  // cao, chibi Hy3D cổ 56% — kẹp cứng quanh preset sẽ đặt tay ở eo) ---
  const pts = [];
  for (const { g } of geos) {
    const pa = g.attributes.position, step = Math.max(1, Math.floor(pa.count / 30000));
    for (let i = 0; i < pa.count; i += step) pts.push(V3(pa.getX(i), pa.getY(i), pa.getZ(i)));
  }
  const yN = v => (v.y - box.min.y) / H;
  // đầu ngón tay hai phía (đỉnh xa trục nhất ở thân trên)
  const tips = {};
  for (const side of ['Left', 'Right']) {
    const sgn = side === 'Left' ? 1 : -1; let tip = null, best = 0;
    for (const v of pts) {
      if (sgn * (v.x - cx) < 0.16 * H || yN(v) < 0.18 || yN(v) > 0.92) continue;
      const d = Math.abs(v.x - cx); if (d > best) { best = d; tip = v; }
    }
    tips[side] = tip;
  }
  const tipY = (tips.Left && tips.Right) ? (yN(tips.Left) + yN(tips.Right)) / 2 : null;
  const tPose = tipY !== null && tipY > 0.42 && Math.abs(yN(tips.Left) - yN(tips.Right)) < 0.08;
  // profile bề rộng thân giữa theo chiều cao -> cổ là chỗ hẹp dưới đầu
  const NB = 120, prof = [];
  for (let b = 0; b < NB; b++) {
    const y0 = b / NB, xs = [];
    for (const v of pts) if (Math.abs(yN(v) - y0) < 0.006 && Math.abs(v.x - cx) < 0.24 * H) xs.push(v.x);
    xs.sort((a, b2) => a - b2);
    prof.push(xs.length > 12 ? (xs[Math.floor(xs.length * 0.97)] - xs[Math.floor(xs.length * 0.03)]) / H : 0);
  }
  let neckYN = null;
  {
    const lo = tPose ? Math.max(0.5, tipY - 0.01) : 0.5;
    let headMax = 0; for (let b = Math.floor(lo * NB); b < NB; b++) headMax = Math.max(headMax, prof[b]);
    for (let b = Math.floor(lo * NB); b < Math.floor(0.93 * NB); b++) {
      if (prof[b] > 0.02 && prof[b] < 0.62 * headMax) { neckYN = b / NB + 0.01; break; }
    }
    if (neckYN !== null && tPose && neckYN < tipY + 0.015) neckYN = tipY + 0.035;
  }
  // hông: chỗ tách hai chân (mật độ đỉnh sát trục giữa tụt) ở thân dưới
  let hipsYN = null;
  {
    const occ = [];
    for (let b = 0; b < NB; b++) {
      const y0 = b / NB; let center = 0, side = 0;
      for (const v of pts) {
        if (Math.abs(yN(v) - y0) > 0.008) continue;
        if (Math.abs(v.x - cx) < 0.018 * H) center++;
        else if (Math.abs(v.x - cx) < 0.16 * H) side++;
      }
      occ.push({ center, side });
    }
    // điểm tách chân = cao độ cao nhất mà trục giữa thưa hẳn trong khi
    // hai bên vẫn có chân, và ngay phía trên trục giữa còn đặc (thân)
    for (let b = Math.floor(0.62 * NB); b > Math.floor(0.2 * NB); b--) {
      const above = occ[Math.min(NB - 1, b + 6)];
      if (occ[b].side > 25 && occ[b].center < 0.25 * occ[b].side &&
          above.center > 0.5 * Math.max(above.side, 1)) { hipsYN = b / NB + 0.055; break; }
    }
  }
  let hips = preset('Hips'), neck = preset('Neck');
  try {
    suggestMarkers(M);
    const clampDev = (marker, base, maxDev) => {
      if (!marker) return base;
      const dev = marker.clone().sub(base);
      if (dev.length() > maxDev) dev.setLength(maxDev);
      return base.clone().add(dev);
    };
    hips = clampDev(SR.markers.root, hips, 0.045 * H);
    neck = clampDev(SR.markers.neck, neck, 0.045 * H);
  } catch (e) { /* giữ preset */ }
  if (hipsYN !== null && hipsYN > 0.26 && hipsYN < 0.6) hips.y = box.min.y + hipsYN * H;
  if (neckYN !== null && neckYN > 0.52 && neckYN < 0.9) neck.y = box.min.y + neckYN * H;
  // thân hông→cổ không dài quá 36% chiều cao (Hy3D chibi 21,8%, người lớn ~32%)
  if (hips.y < neck.y - 0.36 * H) hips.y = neck.y - 0.36 * H;
  if (neck.y < hips.y + 0.14 * H) { hips = preset('Hips'); neck = preset('Neck'); }
  hips.x = cx; neck.x = cx;
  // z thân: trung bình z đỉnh gần trục ở cao độ hông/cổ
  const zAt = y => {
    const zs = pts.filter(v => Math.abs(v.y - y) < 0.02 * H && Math.abs(v.x - cx) < 0.05 * H).map(v => v.z);
    return zs.length > 8 ? zs.reduce((a, b) => a + b, 0) / zs.length : null;
  };
  const hz = zAt(hips.y), nz = zAt(neck.y);
  if (hz !== null) hips.z = hz; if (nz !== null) neck.z = nz;
  set('Hips', hips); set('Neck', neck);
  set('Spine', hips.clone().lerp(neck, 0.211));
  set('Chest', hips.clone().lerp(neck, 0.431));
  set('Pelvis', hips.clone().add(V3(0, -0.0104 * H, 0)));
  const headScale = THREE.MathUtils.clamp((box.max.y - neck.y) / (0.439 * H), 0.45, 1.4);
  set('Head', neck.clone().add(V3(0, 0.0404 * H * headScale, -0.002 * H)));
  for (const side of ['Left', 'Right']) {
    const sgn = side === 'Left' ? 1 : -1;
    const arm = preset(side + 'Arm');
    arm.y = tPose ? box.min.y + tipY * H : neck.y - 0.031 * H;
    arm.x = cx + sgn * 0.099 * H; arm.z = neck.z - 0.003 * H;
    set(side + 'Arm', arm);
    set(side + 'Shoulder', P('Chest').pos.clone().lerp(arm, 0.33));
    const tip = tips[side];
    const seg = [0.0944, 0.0756, 0.0875]; // cánh tay/cẳng tay/bàn tay Hy3D (%H)
    const total = seg.reduce((a, b) => a + b, 0) * H;
    let dir = V3(sgn, -0.06, 0).normalize(), scale = 1;
    if (tip && tip.distanceTo(arm) > 0.12 * H) {
      dir = tip.clone().sub(arm).normalize();
      scale = THREE.MathUtils.clamp(tip.distanceTo(arm) / total, 0.75, 1.45);
    }
    const elbow = arm.clone().addScaledVector(dir, seg[0] * H * scale);
    const wrist = elbow.clone().addScaledVector(dir, seg[1] * H * scale);
    set(side + 'ForeArm', elbow); set(side + 'Hand', wrist);
    fingerGrid(side, wrist, dir, seg[2] * H * scale);
    // chân: cụm đỉnh sát đất cùng phía -> cổ chân/ngón chân
    const low = pts.filter(v => v.y < box.min.y + 0.07 * H && sgn * (v.x - cx) > 0.01 * H);
    let foot = preset(side + 'Foot');
    if (low.length > 20) {
      const cen = low.reduce((a, v) => a.add(v), V3(0, 0, 0)).multiplyScalar(1 / low.length);
      if (Math.abs(cen.x - cx) > 0.035 * H && Math.abs(cen.x - cx) < 0.18 * H)
        foot = V3(cen.x, box.min.y + 0.045 * H, cen.z - 0.01 * H);
      const front = low.reduce((a, v) => v.z > a.z ? v : a, low[0]);
      set(side + 'ToeBase', V3(cx + sgn * THREE.MathUtils.clamp(Math.abs(front.x - cx), 0.05 * H, 0.17 * H),
        box.min.y + 0.006 * H, front.z - 0.008 * H));
    }
    const upLeg = V3(cx + sgn * 0.048 * H, hips.y - 0.024 * H, hips.z);
    set(side + 'UpLeg', upLeg); set(side + 'Foot', foot);
    set(side + 'Leg', upLeg.clone().lerp(foot, 0.5));
  }
  return { mode: 'hy3d-geometry', body: 'hình học đích + tỉ lệ đoạn xương Hy3D' };
}

export function buildPresetRig(M, kind = 'meshy') {
  const PRESET = RIG_PRESETS[kind]?.preset || MESHY_PRESET;
  if (!M?.meshes?.length) throw new Error('Chưa có nhân vật — import FBX/GLB/OBJ trước');
  // BẮT BUỘC về bind/rest pose trước khi đo khớp: geometry là bind pose
  // (A/T-pose) nhưng lúc user bấm nút, clip Idle đang phát nên khớp rig cũ
  // ở tư thế Idle (tay xuôi). Đo khớp ở tư thế Idle rồi bind da A-pose vào
  // khung đó => xương hiển thị treo lệch khỏi nhân vật, da không dính xương
  // (lỗi user báo 2026-12-22). Chụp transform hiện tại, về rest, đo/áp
  // khung, xong khôi phục nguyên trạng cho model cũ (Ctrl+Z vẫn đúng).
  storeRest(M.bones || []);
  const posedSnap = (M.bones || []).map(b => [b, b.position.clone(), b.quaternion.clone(), b.scale.clone()]);
  toRest(M.bones || []);
  M.root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(M.root.matrixWorld).invert();
  // đỉnh da bake ở rest pose (FBX bake-space geometry thô nằm ngang)
  const geos = bakeRestGeos(M);
  geos.forEach(({ g }) => { g.deleteAttribute('skinIndex'); g.deleteAttribute('skinWeight'); });
  const box = new THREE.Box3(); geos.forEach(({ g }) => { g.computeBoundingBox(); box.union(g.boundingBox); });
  const H = box.max.y - box.min.y; if (!(H > 0)) throw new Error('Mesh không có chiều cao');
  const cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2;
  const W = box.max.x - box.min.x, D = box.max.z - box.min.z;
  // tỉ lệ thân đích: x/z scale theo bề rộng/sâu đích so preset, kẹp 0,7–1,4 lần scale chiều cao
  const presetW = (PRESET.bbox.max[0] - PRESET.bbox.min[0]) / PRESET.height;
  const presetD = (PRESET.bbox.max[2] - PRESET.bbox.min[2]) / PRESET.height;
  const sx = H * THREE.MathUtils.clamp((W / H) / presetW, 0.7, 1.4);
  const sz = H * THREE.MathUtils.clamp((D / H) / presetD, 0.7, 1.4);
  const jointPos = p => new THREE.Vector3(cx + p[0] * sx, box.min.y + p[1] * H, cz + p[2] * sz);
  const bones = {}, list = [], defs = [];
  for (const d of PRESET.bones) {
    const b = new THREE.Bone(); b.name = SAN(d.name);
    bones[d.name] = b; list.push(b);
    defs.push({ name: d.name, parent: d.parent, pos: jointPos(d.pos), presetPos: d.pos, bone: b });
  }
  const byName = Object.fromEntries(defs.map(d => [d.name, d]));
  // Align khớp theo hình học nhân vật đích (marker tự gợi ý): preset Meshy giữ
  // hierarchy/tên/tỉ lệ đốt, vị trí khớp bám vai/khuỷu/cổ tay/gối/chân thật của đích
  // (preset T-pose tỉ lệ đầu to không khớp mọi nhân vật nếu chỉ scale chiều cao).
  let aligned = null;
  if (kind === 'hy3d') {
    try { aligned = alignHy3D({ M, geos, defs, byName, box, H, cx, cz, inv }); }
    catch (e) { log('Hy3D align lỗi, dùng tỉ lệ preset: ' + e.message, 'w'); }
  } else try {
    suggestMarkers(M);
    const mk = SR.markers, meta = SR.meta;
    const set = (name, pos) => { if (byName[name] && pos) byName[name].pos.copy(pos); };
    set('mixamorig:Hips', mk.root);
    for (const [name, t] of [['mixamorig:Spine', 0.28], ['mixamorig:Spine1', 0.55], ['mixamorig:Spine2', 0.82], ['mixamorig:Chest', 0.82]])
      set(name, mk.root.clone().lerp(mk.neck, t));
    set('mixamorig:Pelvis', mk.root.clone().add(new THREE.Vector3(0, -0.02 * H, 0)));
    set('mixamorig:Neck', mk.neck);
    set('mixamorig:Head', mk.neck.clone().lerp(mk.chin, 1.35));
    for (const [side, S] of [['Left', 'L'], ['Right', 'R']]) {
      const sh = mk['shoulder' + S], el = mk['elbow' + S], wr = mk['wrist' + S];
      const sgn = side === 'Left' ? 1 : -1;
      set(`mixamorig:${side}Shoulder`, new THREE.Vector3(cx + sgn * Math.min(Math.abs(sh.x - cx) * 0.4, 0.05 * H), sh.y, sh.z));
      set(`mixamorig:${side}Arm`, sh);
      set(`mixamorig:${side}ForeArm`, el);
      set(`mixamorig:${side}Hand`, wr);
      const dir = wr.clone().sub(el); if (dir.lengthSq() < 1e-12) dir.set(sgn, 0, 0); dir.normalize();
      // ngón tay: giữ lưới đốt của preset (Hy3D đủ 5 ngón, Meshy chỉ Middle),
      // xoay offset preset theo hướng cẳng tay đích, scale theo chiều cao đích
      const handDef = byName[`mixamorig:${side}Hand`], midDef = byName[`mixamorig:${side}HandMiddle1`];
      if (handDef && midDef) {
        const pDir = new THREE.Vector3(...midDef.presetPos).sub(new THREE.Vector3(...handDef.presetPos)).normalize();
        const q = new THREE.Quaternion().setFromUnitVectors(pDir, dir);
        for (const d of defs) if (new RegExp(`^mixamorig:${side}Hand(Thumb|Index|Middle|Ring|Pinky)[123]$`).test(d.name)) {
          const off = new THREE.Vector3(...d.presetPos).sub(new THREE.Vector3(...handDef.presetPos)).applyQuaternion(q).multiplyScalar(H);
          const par = dir.clone().multiplyScalar(off.dot(dir)); off.copy(par).addScaledVector(off.clone().sub(par), 0.5); // thu hẹp độ xoè ngón theo bàn tay đích
          set(d.name, wr.clone().add(off));
        }
      }
      const knee = mk['knee' + S], feet = mk['feet' + S];
      set(`mixamorig:${side}UpLeg`, new THREE.Vector3(cx + (knee.x - cx) * 0.82, mk.root.y - 0.02 * H, mk.root.z));
      set(`mixamorig:${side}Leg`, knee);
      set(`mixamorig:${side}Foot`, feet);
      set(`mixamorig:${side}ToeBase`, new THREE.Vector3(feet.x, box.min.y + 0.012 * H, Math.max(feet.z + 0.05 * H, meta.frontZ - 0.02 * H)));
    }
    aligned = { body: meta.body, armPose: meta.armPose, headFrac: +meta.headFrac.toFixed(3) };
  } catch (e) { log('Meshy align marker lỗi, dùng tỉ lệ preset: ' + e.message, 'w'); }
  for (const d of defs) {
    if (d.parent && byName[d.parent]) { byName[d.parent].bone.add(d.bone); d.bone.position.copy(d.pos).sub(byName[d.parent].pos); }
    else d.bone.position.copy(d.pos);
  }
  // đoạn xương cho weighting: xương -> con đầu tiên / ngoại suy đầu mút
  const kids = {}; defs.forEach(d => { if (d.parent) (kids[d.parent] = kids[d.parent] || []).push(d); });
  for (const d of defs) {
    const ks = kids[d.name] || [];
    if (ks.length === 1) d.end = ks[0].pos;
    else if (ks.length > 1) d.end = ks.reduce((a, k) => a.add(k.pos), new THREE.Vector3()).multiplyScalar(1 / ks.length);
    else if (/Head$/.test(d.name)) d.end = d.pos.clone().add(new THREE.Vector3(0, 0.16 * H, 0));
    else if (/ToeBase$/.test(d.name)) d.end = d.pos.clone().add(new THREE.Vector3(0, -0.01 * H, 0.05 * H));
    else if (/Hand(Thumb|Index|Middle|Ring|Pinky)3$/.test(d.name)) { const par = byName[d.parent];
      d.end = d.pos.clone().add(d.pos.clone().sub(par.pos).multiplyScalar(0.8)); }
    else d.end = d.pos.clone();
  }
  const skeleton = new THREE.Skeleton(list);
  const group = new THREE.Group(); group.name = M.name + '_' + kind + '_rig';
  group.add(bones['mixamorig:Hips']);
  const neckY = byName['mixamorig:Neck'].pos.y, hipsY = byName['mixamorig:Hips'].pos.y;
  const tmp = new THREE.Vector3(), ab = new THREE.Vector3(), ap = new THREE.Vector3(), v = new THREE.Vector3();
  const pow = 4, eps = (0.008 * H) ** pow;
  let totalVerts = 0, weightedVerts = 0;
  for (const { m, g } of geos) {
    const pa = g.attributes.position, n = pa.count, nb = defs.length;
    const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(pa, i);
      const sideX = v.x - cx, inHead = v.y > neckY + 0.01 * H;
      const ws = new Float32Array(nb);
      for (let s = 0; s < nb; s++) {
        const d = defs[s], bare = d.name.replace('mixamorig:', '');
        const isHead = bare === 'Head' || bare === 'Neck';
        const isHand = /Hand/.test(bare), isLeg = /UpLeg|Leg|Foot|Toe/.test(bare);
        let w = 0;
        if (inHead && !isHead) w = 0;                       // vùng đầu chỉ đầu/cổ
        else if (!inHead && bare === 'Head') w = 0;
        else if (v.y > hipsY + 0.04 * H && isLeg) w = 0;    // chân không nhận trên hông
        else if (isHand && Math.abs(sideX) < 0.06 * H && v.y > hipsY && v.y < neckY) w = 0; // tay không nhận đỉnh trong thân
        else {
          ab.subVectors(d.end, d.pos); ap.subVectors(v, d.pos);
          const t = Math.max(0, Math.min(1, ap.dot(ab) / Math.max(ab.lengthSq(), 1e-14)));
          tmp.copy(d.pos).addScaledVector(ab, t); let dist = v.distanceTo(tmp);
          if ((/^Left/.test(bare) && sideX < -0.02 * H) || (/^Right/.test(bare) && sideX > 0.02 * H)) dist *= 3;
          w = 1 / (dist ** pow + eps);
        }
        ws[s] = w;
      }
      const idx = [...ws.keys()].sort((a, b) => ws[b] - ws[a]).slice(0, 4);
      let sum = 0; idx.forEach(j => sum += ws[j]);
      if (!(sum > 0)) { idx[0] = 0; ws[0] = 1; sum = 1; }
      idx.forEach((j, c) => { si[i * 4 + c] = j; sw[i * 4 + c] = ws[j] / sum; });
      totalVerts++; weightedVerts++;
    }
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
    const sm = new THREE.SkinnedMesh(g, m.material); sm.name = m.name || 'body'; group.add(sm);
  }
  group.updateMatrixWorld(true); skeleton.calculateInverses();
  group.traverse(o => { if (o.isSkinnedMesh) { o.bind(skeleton, new THREE.Matrix4()); smoothWeightsTopo(o.geometry, 3, 0.5); } });
  // mọi xương preset phải có weight: xương ngón distal mất weight thì chia
  // weight của đỉnh gần nhất thuộc xương cha/ancestor (như bản Mixamo 52 xương)
  {
    const weightedNow = new Set();
    group.traverse(o => { if (!o.isSkinnedMesh) return;
      const si = o.geometry.attributes.skinIndex, sw = o.geometry.attributes.skinWeight;
      for (let i = 0; i < si.count; i++) for (let c = 0; c < 4; c++)
        if (sw.getComponent(i, c) > 1e-4) weightedNow.add(si.getComponent(i, c)); });
    const usedVerts = new Set();
    defs.forEach((d, di) => {
      if (weightedNow.has(di)) return;
      const anc = []; let q = d.parent; while (q) { anc.push(defs.findIndex(x => x.name === q)); q = byName[q]?.parent; }
      let best = null;
      group.traverse(o => { if (!o.isSkinnedMesh) return;
        const si = o.geometry.attributes.skinIndex, sw = o.geometry.attributes.skinWeight, pa = o.geometry.attributes.position;
        for (let i = 0; i < si.count; i++) for (let c = 0; c < 4; c++) {
          if (!anc.includes(si.getComponent(i, c)) || sw.getComponent(i, c) <= 0.05 || usedVerts.has(o.uuid + ':' + i)) continue;
          const dist = new THREE.Vector3().fromBufferAttribute(pa, i).distanceTo(d.pos);
          if (!best || dist < best.dist) best = { o, i, c, dist };
        } });
      if (best) { const si = best.o.geometry.attributes.skinIndex, sw = best.o.geometry.attributes.skinWeight;
        let slot = -1; for (let k = 0; k < 4; k++) if (sw.getComponent(best.i, k) === 0) { slot = k; break; }
        if (slot < 0) { let mw = Infinity; for (let k = 0; k < 4; k++) if (k !== best.c && sw.getComponent(best.i, k) < mw) { mw = sw.getComponent(best.i, k); slot = k; } }
        if (slot >= 0) { const half = sw.getComponent(best.i, best.c) / 2, displaced = sw.getComponent(best.i, slot);
          sw.setComponent(best.i, best.c, half + displaced); si.setComponent(best.i, slot, di); sw.setComponent(best.i, slot, half);
          usedVerts.add(best.o.uuid + ':' + best.i); weightedNow.add(di); } }
    });
  }
  const nm = analyze(group, M.name, M.format); nm.originalKey = M.originalKey;
  nm.presetRig = { kind, source: PRESET.source, bones: list.length }; nm.meshyRig = nm.presetRig;
  const weighted = new Set();
  for (const m of nm.skinned) { const si = m.geometry.attributes.skinIndex, sw = m.geometry.attributes.skinWeight;
    for (let i = 0; i < si.count; i++) for (let c = 0; c < 4; c++)
      if (sw.getComponent(i, c) > 1e-4) weighted.add(m.skeleton.bones[si.getComponent(i, c)]?.name); }
  const report = { bones: list.length, weightedBones: weighted.size,
    unweighted: list.map(b => b.name).filter(n => !weighted.has(n)),
    verts: totalVerts, height: H, scaleX: +(sx / H).toFixed(3), scaleZ: +(sz / H).toFixed(3),
    source: PRESET.source, aligned, kind };
  for (const [b, p, q, s] of posedSnap) { b.position.copy(p); b.quaternion.copy(q); b.scale.copy(s); }
  M.root.updateMatrixWorld(true);
  return { model: nm, report };
}

export function buildMeshyRig(M) { return buildPresetRig(M, 'meshy'); }
export function buildHy3DRig(M) { return buildPresetRig(M, 'hy3d'); }

export async function runPresetRig(kind = 'meshy') {
  const { label, note: presetNote } = RIG_PRESETS[kind] || RIG_PRESETS.meshy;
  const M = S.model;
  if (!M?.meshes?.length) throw new Error(`Chưa import nhân vật — import FBX/GLB/OBJ trước rồi bấm Tạo khung xương ${label} local`);
  const J = job(`Tạo khung xương ${label} local`);
  try {
    J.set(0.3, `áp preset ${label} + skin weights`);
    await nextFrame();
    const { model: nm, report } = buildPresetRig(M, kind);
    const prev = M;
    setModel(nm); rebuildMixer();
    // Clip cũ trong thư viện là track xoay của rig cũ — phát thẳng lên khung
    // mới (rest orientation khác) sẽ xoắn da. Retarget sang khung mới để
    // xương + da đi cùng nhau khi Play; Ctrl+Z khôi phục clip gốc.
    const clipSnap = S.clips.map(c => [c, c.clip, c.rig]);
    let rtCount = 0;
    try {
      for (const it of S.clips) {
        if (!it.rig || (it.rig.root !== prev.root && it.rig.bones !== prev.bones)) continue;
        const r = retarget(it, nm);
        it.clip = r.clip; it.rig = { root: nm.root, bones: nm.bones }; rtCount++;
      }
    } catch (e) { log(`Retarget clip sang khung ${label} lỗi: ${e.message}`, 'w'); }
    const clipSnap2 = S.clips.map(c => [c, c.clip, c.rig]);
    const restoreClips = snap => { for (const [c, clip, rig] of snap) { c.clip = clip; c.rig = rig; } emit('clips'); };
    const idleIt = S.clips.find(c => /(^|[|_])idle($|[|_])/i.test(c.name)) || S.clips[0];
    if (rtCount && idleIt) { selectClip(idleIt.id, true); setPlaying(true); }
    report.retargetedClips = rtCount;
    history.push({ label: `Khung xương ${label} local (${report.bones} xương)`,
      undo: () => { restoreClips(clipSnap); setModel(prev); rebuildMixer(); if (idleIt) selectClip(idleIt.id, true); },
      redo: () => { restoreClips(clipSnap2); setModel(nm); rebuildMixer(); if (idleIt) selectClip(idleIt.id, true); } });
    const resEl = $('#agaResults');
    if (resEl) resEl.innerHTML = `<h4>Khung xương ${label} local</h4>
      <div class="note">Nguồn preset: ${esc(report.source)} · ${report.bones} xương mixamorig:* (${presetNote}) · xương có weight ${report.weightedBones}/${report.bones}${report.unweighted.length ? ' · không weight: ' + esc(report.unweighted.join(', ')) : ''} · ${report.verts.toLocaleString()} đỉnh · scale thân x${report.scaleX} z${report.scaleZ} theo tỉ lệ nhân vật đích${report.aligned ? ' · align: ' + esc(report.aligned.mode + ' — ' + report.aligned.body) : ''}.
      Tên xương đã là mixamorig:* nên xuất GLB/FBX giữ nguyên tên (dấu hai chấm) là sang Mixamo được. Meshy 28 xương chỉ ngón Middle — muốn đủ ngón chọn Hy3D 52 xương hoặc Auto Gen AI. Ctrl+Z khôi phục rig cũ.</div>
      <div class="row"><button id="agaMeshyPose" class="primary">Thử pose</button><button id="agaMeshyGlb">Xuất GLB (khung ${label})</button><button id="agaMeshyFbx">Xuất FBX 7300 mixamorig:* (khung ${label})</button></div>`;
    const poseBtn = $('#agaMeshyPose');
    if (poseBtn) poseBtn.onclick = async () => { const { poseTest } = await import('./smartrig.js'); poseTest(); };
    const glbBtn = $('#agaMeshyGlb'), fbxBtn = $('#agaMeshyFbx');
    const dl = (data, name) => { const blob = data instanceof Blob ? data : new Blob([data]);
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click(); a.remove(); };
    if (glbBtn) glbBtn.onclick = async () => { toRest(nm.bones);
      dl(await exportGLB(nm.root, [], { binary: true, mixamoColon: true }), nm.name.replace(/[^\w\-]+/g, '_') + '_' + kind + '_rig.glb'); };
    if (fbxBtn) fbxBtn.onclick = async () => { toRest(nm.bones);
      const r = await writeFBX(nm, [], { fps: S.fps, mixamoColon: true, version: 7300 });
      dl(r.bytes, nm.name.replace(/[^\w\-]+/g, '_') + '_' + kind + '_rig.fbx'); };
    J.done(`${report.bones} xương · weight ${report.weightedBones}/${report.bones}`);
    toast(`Đã tạo khung xương ${label} local — bấm Thử pose để kiểm`, 'ok');
    return { model: nm, report };
  } catch (e) { J.fail(e); throw e; }
}

export function runMeshyRig() { return runPresetRig('meshy'); }
export function runHy3DRig() { return runPresetRig('hy3d'); }

// ---------- Giảm Dung Lượng + chuyển Mixamo FBX 7300 ----------
// Kiểu các vòng giảm dung lượng file Drive: nén texture theo tầng (JPEG chất
// lượng cao ở bước xuất FBX), giữ màu gốc, giữ nguyên mesh/UV/hình, chỉ giảm
// tris khi trên 50.000 (tuỳ chọn), chuyển Mixamo chuẩn 52 xương đủ ngón.
function resizeTexture(tex, tier) {
  const img = tex?.image; if (!img?.width) return { tex, note: null };
  const scale = Math.min(1, tier / Math.max(img.width, img.height));
  if (scale >= 1) return { tex, note: `${img.width}×${img.height} giữ nguyên (≤ tầng ${tier})` };
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.width * scale)); c.height = Math.max(1, Math.round(img.height * scale));
  const ctx = c.getContext('2d'); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, c.width, c.height);
  const nt = new THREE.CanvasTexture(c);
  nt.colorSpace = tex.colorSpace; nt.wrapS = tex.wrapS; nt.wrapT = tex.wrapT;
  nt.flipY = tex.flipY; nt.anisotropy = 8; nt.name = tex.name; nt.needsUpdate = true;
  return { tex: nt, note: `${img.width}×${img.height} → ${c.width}×${c.height}` };
}

export async function runReduceSize(opts = {}) {
  const M0 = S.model;
  if (!M0?.meshes?.length) throw new Error('Chưa import nhân vật — import GLB/FBX lớn trước rồi bấm Giảm Dung Lượng');
  const tier = opts.tier ?? (+($('#agaTexTier')?.value) || 2048);
  const wantMeshOnly = opts.meshonly ?? $('#agaReduceMeshOnly')?.checked ?? true;
  const capTris = opts.capTris ?? $('#agaReduceCap')?.checked ?? true;
  const beforeSize = M0.fileSize || null;
  const beforeTris = M0.meshes.reduce((a, m) => a + triOf(m.geometry), 0);
  AGA.cancelled = false;
  const J = job('Giảm Dung Lượng + Mixamo');
  const resEl = $('#agaResults'), barEl = $('#agaBar'), barTxt = $('#agaBarTxt');
  const t0 = performance.now();
  const setProg = (p, msg) => { J.set(p, msg); if (barEl) barEl.value = p;
    if (barTxt) { const el = (performance.now() - t0) / 1000;
      barTxt.textContent = `${Math.round(p * 100)}% · ${msg} · ${el.toFixed(0)}s${p > 0.02 && p < 1 ? ` · còn ~${Math.max(0, el / p - el).toFixed(0)}s` : ''}`; } };
  const checkCancel = () => { if (AGA.cancelled || J.cancelled) throw new Error('Đã huỷ Giảm Dung Lượng'); };
  try {
    setProg(0.1, 'clone model, giữ nguyên mesh/UV/hình'); await nextFrame(); checkCancel();
    let M = cloneModel(M0);
    // texture theo tầng + sửa màu nhạt/bạc (specular/emissive trắng, diffuse xám)
    setProg(0.25, `nén texture tầng ${tier}`); await nextFrame();
    const texNotes = [];
    const seen = new Map();
    for (const m of M.meshes) {
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      const cloned = mats.map(mat => {
        if (!mat) return mat;
        const c = mat.clone();
        for (const slot of ['map', 'emissiveMap', 'normalMap', 'roughnessMap', 'metalnessMap']) {
          if (!c[slot]) continue;
          const key = c[slot].uuid + ':' + tier;
          if (!seen.has(key)) seen.set(key, resizeTexture(c[slot], tier));
          const r = seen.get(key); c[slot] = r.tex;
          if (r.note && slot === 'map') texNotes.push(`${mat.name || m.name}: ${r.note}`);
        }
        if (c.emissive && c.map && c.emissive.r > 0.9 && c.emissive.g > 0.9 && c.emissive.b > 0.9) {
          c.emissive.setRGB(0, 0, 0); texNotes.push(`${mat.name || m.name}: emissive trắng → tắt (hết phủ bạc)`);
        }
        c.needsUpdate = true; return c;
      });
      m.material = Array.isArray(m.material) ? cloned : cloned[0];
    }
    normalizeMaterials(M.root, M.format);
    checkCancel();
    let trisNote = `giữ nguyên ${beforeTris.toLocaleString()} tris`;
    if (capTris && beforeTris > 50000) {
      setProg(0.4, 'tris trên 50.000 — giảm nhẹ về 46.000'); await nextFrame();
      const r = await retopologize(M, 46000, 'tri', () => {}, () => AGA.cancelled || J.cancelled);
      trisNote = `${beforeTris.toLocaleString()} → ${r.tris.toLocaleString()} tris (giảm nhẹ, lệch bề mặt TB ${r.devMean.toFixed(2)}%H)`;
    }
    checkCancel();
    // rig đủ ngón cho Mixamo: thiếu đốt ngón/chưa rig thì Smart Rig dựng lại
    const fingerCount = M.bones.filter(b => /Hand(Thumb|Index|Middle|Ring|Pinky)[123]$/.test(b.name.replace(/[:_]/g, ''))).length;
    let rigNote = `giữ rig sẵn có ${M.bones.length} xương (${fingerCount}/30 đốt ngón)`;
    if (!M.skinned.length || fingerCount < 20) {
      setProg(0.55, 'Smart Rig dựng khung đủ ngón'); await nextFrame(); checkCancel();
      suggestMarkers(M);
      M = buildSmartRig(M, { fingers: true, spineCount: 3, twist: false, voxel: 'med' });
      rigNote = `rig cũ ${fingerCount}/30 đốt ngón → Smart Rig tạo ${M.bones.length} xương đủ ngón`;
    }
    setProg(0.7, 'chuyển Mixamo FBX 7300'); await nextFrame(); checkCancel();
    toRest(M.bones);
    const { model: mm, report } = makeMixamoModel(M);
    const base = M0.name.replace(/[^\w\-]+/g, '_');
    const files = [];
    const addFile = (data, name, desc) => { const blob = data instanceof Blob ? data : new Blob([data]);
      files.push({ name, size: blob.size, url: URL.createObjectURL(blob), desc }); };
    const r = await writeFBX(mm, [], { fps: S.fps, mixamoColon: true, version: 7300 });
    addFile(r.bytes, `${base}_giamdungluong_${tier}_mixamo.fbx`,
      `Mixamo: FBX 7300 thật · ${report.bones} xương mixamorig:* · ngón ${report.fingers}/30 · không weight ${report.unweighted.length} · cao 1,80 m · ${report.tris.toLocaleString()} tris · texture tầng ${tier} nhúng JPEG → upload Mixamo Animation → Upload Character`);
    if (wantMeshOnly) {
      setProg(0.88, 'xuất mesh-only Auto-Rigger'); await nextFrame(); checkCancel();
      const mo = makeMeshOnlyModel(M);
      const r2 = await writeFBX(mo, [], { fps: S.fps, mixamoColon: true, version: 7300 });
      addFile(r2.bytes, `${base}_giamdungluong_${tier}_mixamo_autorig_meshonly.fbx`,
        'Mesh-only 0 xương, cao 1,80 m → upload Mixamo Auto-Rigger');
    }
    AGA.downloads = files;
    const afterSize = files[0].size;
    const pct = beforeSize ? Math.round((1 - afterSize / beforeSize) * 100) : null;
    const result = { beforeSize, afterSize, pct, tier, beforeTris, tris: report.tris, texNotes, trisNote, rigNote, report, files: files.map(f => ({ name: f.name, size: f.size })) };
    AGA.lastReduce = result;
    if (resEl) resEl.innerHTML = `<h4>Kết quả Giảm Dung Lượng + Mixamo</h4>
      <div class="note">Dung lượng: ${beforeSize ? fmtBytes(beforeSize) : '(không rõ file gốc)'} → <b>${fmtBytes(afterSize)}</b>${pct !== null ? ` (giảm ${pct}%)` : ''} · tầng texture ${tier} · ${esc(trisNote)} · ${esc(rigNote)}.
      Mixamo: ${report.bones} xương (chuẩn 52), ngón ${report.fingers}/30, thiếu: ${report.missing.join(', ') || 'không'}, không weight: ${report.unweighted.join(', ') || 'không'}, góc tay L${report.armAngleL}°/R${report.armAngleR}° (0° = T-pose). Chưa upload Mixamo thật.
      ${texNotes.length ? '<br>' + texNotes.map(esc).join('<br>') : ''}</div>
      ${files.map((f, i) => `<div class="row"><button data-aga-dl="${i}" class="primary" style="flex:1">⬇ ${esc(f.name)}</button></div><div class="note">${fmtBytes(f.size)} · ${esc(f.desc)}</div>`).join('')}
      <div class="note">Nếu trình duyệt trong app chặn tải tự động, bấm nút từng file ở trên. Model đang mở không bị sửa.</div>`;
    resEl?.querySelectorAll('[data-aga-dl]').forEach(b => b.onclick = () => {
      const f = files[+b.dataset.agaDl]; const a = document.createElement('a');
      a.href = f.url; a.download = f.name; document.body.appendChild(a); a.click(); a.remove(); });
    setProg(1, 'xong');
    J.done(`${beforeSize ? fmtBytes(beforeSize) + ' → ' : ''}${fmtBytes(afterSize)}${pct !== null ? ` (-${pct}%)` : ''}`);
    toast('Giảm Dung Lượng xong — bấm nút file trong kết quả để tải', 'ok');
    return result;
  } catch (e) { J.fail(e); throw e; }
}


export function initAutoGenAI() {
  const fab = $('#agaFab'), panel = $('#sec-autogenai');
  const openPanel = () => { if (!panel) return; panel.classList.add('open');
    panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    panel.classList.add('flash'); setTimeout(() => panel.classList.remove('flash'), 900); };
  if (fab) fab.onclick = openPanel;
  $$('#tabs button[data-sec="sec-autogenai"]').forEach(b => b.onclick = openPanel);
  $$('.seg#agaMode button').forEach(b => b.onclick = () => $$('.seg#agaMode button').forEach(x => x.classList.toggle('on', x === b)));
  const run = $('#agaRun');
  if (run) run.onclick = async () => { run.disabled = true;
    try { await runAutoGenAI(); } catch (e) { toast(e.message, 'err'); log('Auto Gen AI: ' + e.message, 'e'); }
    run.disabled = false; };
  for (const [sel, kind, label] of [['#agaMeshy', 'meshy', 'Meshy'], ['#agaHy3d', 'hy3d', 'Hy3D']]) {
    const btn = $(sel);
    if (btn) btn.onclick = async () => { btn.disabled = true;
      try { await runPresetRig(kind); } catch (e) { toast(e.message, 'err'); log(label + ' local: ' + e.message, 'e'); }
      btn.disabled = false; };
  }
  const reduceBtn = $('#agaReduce');
  if (reduceBtn) reduceBtn.onclick = async () => { reduceBtn.disabled = true;
    try { await runReduceSize(); } catch (e) { toast(e.message, 'err'); log('Giảm Dung Lượng: ' + e.message, 'e'); }
    reduceBtn.disabled = false; };
  const cancel = $('#agaCancel');
  if (cancel) cancel.onclick = () => { AGA.cancelled = true; toast('Đang huỷ Auto Gen AI…'); };
  const info = $('#agaInfo');
  const upd = () => { if (info) info.textContent = S.model?.meshes?.length
    ? `Nhân vật hiện tại: ${S.model.name} · ${S.model.meshes.reduce((s, m) => s + triOf(m.geometry), 0).toLocaleString()} tris · ${S.model.bones.length} xương${S.model.skinned.length ? '' : ' (chưa rig — sẽ Smart Rig tự động)'}`
    : 'Chưa import nhân vật — import FBX/GLB/OBJ trước (kéo thả vào viewport hoặc panel Import/Export).'; };
  upd();
  // cập nhật khi đổi model (poll nhẹ, tránh vòng import)
  setInterval(upd, 1500);
}
