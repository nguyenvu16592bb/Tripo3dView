// 3D LAB TEST — 15 bài kiểm tra + sửa lỗi (theo nhóm của 3dlabtools.com: hình học, topology, UV/texture, vật liệu, hiệu năng,
// animation; cộng trọng số theo vùng, xương chi tiết 50–100, IK/FK và biến dạng qua thư viện animation game).
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { S, history, emit, log } from './core.js';
import { detectMap, validateRig } from './bones.js';
import { SAN, decimate, projectUV, smoothWeightsTopo, weightCmd, geomCmd, meshStats, assertSkeletonUnlocked } from './model.js';
import { storeRest, toRest, charFrame } from './anim.js';
import { buildBoneViz } from './viewport.js';
const buildVizSafe = M => { try { buildBoneViz(M); } catch { } };
import { STATES, buildState } from './states.js';
import { solveTwoBone, limbBones, poleWorld } from './ik.js';
import { tAnimation, fixAnimationClips, createStatesForTest } from './animqa.js';

export const BUDGET = { mobile: 15000, pc: 50000, cine: 150000 };
export const LAB = { budget: 'pc', last: null };
export const TESTS = [
  ['mesh', 'Hình học mesh', 'NaN, tam giác suy biến, đỉnh trùng, cạnh hở, non-manifold'],
  ['normals', 'Pháp tuyến', 'Thiếu, không chuẩn hoá, lật ngược'],
  ['retopo', 'Lưới & Retopology', 'Số tam giác theo ngân sách, tam giác mảnh, mật độ'],
  ['uv', 'UV', 'Thiếu, ngoài 0–1, lật, chồng lấn, méo'],
  ['texture', 'Texture', 'Kích thước lũy thừa 2, quá lớn, colorSpace, bộ nhớ, texel density'],
  ['attrs', 'Vật liệu & thuộc tính', 'Draw call, tangent cho normal map, vertex color, morph, scale'],
  ['bones', 'Khung xương', 'Số xương (mục tiêu 50–100), humanoid, độ dài 0, đối xứng, ảnh hưởng/đỉnh'],
  ['detail', 'Xương chi tiết', 'Ngón tay 5×3, ngón chân, xương xoắn, hàm/mắt'],
  ['w_head', 'Trọng số: Đầu', 'Đỉnh vùng đầu do xương đầu điều khiển'],
  ['w_neck', 'Trọng số: Cổ', 'Vùng cổ, chuyển tiếp đầu–thân'],
  ['w_arms', 'Trọng số: Tay', 'Tay trái/phải, không lẫn bên, không dính thân'],
  ['w_legs', 'Trọng số: Chân', 'Chân trái/phải, không lẫn bên'],
  ['w_torso', 'Trọng số: Thân', 'Hông, cột sống'],
  ['ikfk', 'IK / FK & biến dạng thư viện animation', 'FK gập khớp, IK 2 xương, giãn/xuyên đất/gối ngược qua thư viện animation'],
  ['anim', 'Animation (3DLabTools)', 'Test clip thật: trượt chân, xuyên đất, tay chuyển động, mượt/jerk, gối ngược, loop seam, trôi gốc, lật quaternion — điểm 0–100/clip'],
];
const REG = { head: ['head', 'headTop'], neck: ['neck'], arms: ['lShoulder', 'lArm', 'lForeArm', 'lHand', 'rShoulder', 'rArm', 'rForeArm', 'rHand'], legs: ['lUpLeg', 'lLeg', 'lFoot', 'lToe', 'rUpLeg', 'rLeg', 'rFoot', 'rToe'], torso: ['hips', 'spine', 'spine1', 'spine2'] };
const REG_OF = Object.fromEntries(Object.entries(REG).flatMap(([r, ks]) => ks.map(k => [k, r])));
const pct = (a, b) => b ? (100 * a / b) : 0;
const f1 = x => (Math.round(x * 10) / 10).toString();

// ---------- skeleton helpers ----------
function boneInfo(M) {
  const { canon } = detectMap(M.bones.map(b => b.name)); const keyOf = Object.fromEntries(Object.entries(canon).map(([k, v]) => [v, k]));
  const info = new Map();
  const resolve = b => { let p = b; while (p && p.isBone) { const k = keyOf[p.name]; if (k) return k; p = p.parent; } return 'hips'; };
  for (const m of M.skinned) for (const b of m.skeleton.bones) if (!info.has(b.name)) { const k = resolve(b); info.set(b.name, { key: keyOf[b.name] || null, anc: k, region: REG_OF[k] || 'torso', side: k[0] === 'l' && k !== 'lShoulder' || k === 'lShoulder' ? 'l' : k[0] === 'r' ? 'r' : '' }); }
  return { canon, keyOf, info };
}
function meshBind(m) { // bone bind positions in mesh-local space
  const ib = m.bindMatrix.clone().invert();
  return m.skeleton.bones.map((b, i) => new THREE.Vector3().setFromMatrixPosition(ib.clone().multiply(m.skeleton.boneInverses[i].clone().invert())));
}
function segments(m, bi) { // per skeleton bone: segment start/end in mesh local
  const P = meshBind(m); const bones = m.skeleton.bones; const idx = new Map(bones.map((b, i) => [b, i]));
  return bones.map((b, i) => { const kids = b.children.filter(c => c.isBone && idx.has(c) && !(c.name === b.name)); let e;
    const inf = bi.info.get(b.name); const prefer = kids.find(c => { const ci = bi.info.get(c.name); return ci && ci.region === inf.region && ci.side === inf.side; }) || kids[0];
    if (inf.key === 'head') { // head: run the segment up to the top of the mesh (chibi heads are much bigger than head→HeadTop)
      const par = b.parent && idx.get(b.parent); const up = par !== undefined && par !== null ? P[i].clone().sub(P[par]).normalize() : new THREE.Vector3(0, 1, 0); const pa = m.geometry.attributes.position; let mx = 0; const v = new THREE.Vector3();
      for (let k = 0; k < pa.count; k += 3) { const d = v.fromBufferAttribute(pa, k).sub(P[i]).dot(up); if (d > mx) mx = d; } e = P[i].clone().addScaledVector(up, Math.max(mx * 0.85, prefer ? P[idx.get(prefer)].distanceTo(P[i]) : 0)); }
    else if (prefer) e = P[idx.get(prefer)]; else { const pi = b.parent && idx.get(b.parent); e = pi !== undefined && pi !== null ? P[i].clone().add(P[i].clone().sub(P[pi]).multiplyScalar(0.5)) : P[i].clone(); }
    return { a: P[i], b: e, i, ...inf }; });
}
const segDist = (v, s, t1 = new THREE.Vector3(), t2 = new THREE.Vector3()) => { t1.subVectors(s.b, s.a); t2.subVectors(v, s.a); const L = t1.lengthSq(); const t = L > 1e-12 ? THREE.MathUtils.clamp(t2.dot(t1) / L, 0, 1) : 0; return v.distanceTo(t1.multiplyScalar(t).add(s.a)); };

/** Per-vertex geometric region classification. For every vertex we keep the distance to each region (head, neck, arms|l, arms|r,
 *  legs|l, legs|r, torso). A weight is only called WRONG when the dominant-weight region is clearly farther (> 2×, and by > 4% of
 *  body size) than the nearest region — so hands resting against thighs, robes, hair etc. are not "fixed" into the wrong limb. */
const KEYS = ['head|', 'neck|', 'arms|l', 'arms|r', 'legs|l', 'legs|r', 'torso|'];
function classify(m, bi) {
  const segs = segments(m, bi); const pa = m.geometry.attributes.position; const n = pa.count; const K = KEYS.length;
  const D = new Float32Array(n * K).fill(Infinity); const reg = new Array(n), side = new Array(n), conf = new Uint8Array(n); const v = new THREE.Vector3(), t1 = new THREE.Vector3(), t2 = new THREE.Vector3();
  const canonSegs = segs.filter(s => s.key).map(s => ({ ...s, ki: KEYS.indexOf(s.region + '|' + s.side) })).filter(s => s.ki >= 0);
  m.geometry.computeBoundingBox(); const size = m.geometry.boundingBox.getSize(new THREE.Vector3()).length();
  for (let i = 0; i < n; i++) { v.fromBufferAttribute(pa, i); for (const s of canonSegs) { const d = segDist(v, s, t1, t2); if (d < D[i * K + s.ki]) D[i * K + s.ki] = d; }
    let bk = 0, bd = Infinity, od = Infinity; for (let k = 0; k < K; k++) { const d = D[i * K + k]; if (d < bd) { od = bd; bd = d; bk = k; } else if (d < od) od = d; }
    const [r, sd] = KEYS[bk].split('|'); reg[i] = r; side[i] = sd; conf[i] = bd < 0.7 * od ? 1 : 0; }
  const distTo = (i, key) => { const k = KEYS.indexOf(key.endsWith('|') || key.includes('|') ? key : key + '|'); return k < 0 ? Infinity : D[i * K + k]; };
  const isWrong = (i, domKey) => { const dd = distTo(i, domKey), dg = D[i * K + KEYS.indexOf(reg[i] + '|' + side[i])]; return dd > 2 * dg && dd - dg > 0.04 * size; };
  return { reg, side, conf, segs, distTo, isWrong };
}
function dominant(m, bi, i) { const si = m.geometry.attributes.skinIndex, sw = m.geometry.attributes.skinWeight; const acc = {}; let tot = 0;
  for (let k = 0; k < 4; k++) { const w = sw.getComponent(i, k); if (w <= 0) continue; const inf = bi.info.get(m.skeleton.bones[si.getComponent(i, k)]?.name); if (!inf) continue; const key = inf.region + '|' + inf.side; acc[key] = (acc[key] || 0) + w; tot += w; }
  let best = null, bw = 0; for (const [k, w] of Object.entries(acc)) if (w > bw) { bw = w; best = k; } return { key: best, tot }; }

// ---------- individual tests ----------
function tMesh(M) {
  let nan = 0, deg = 0, tris = 0, dup = 0, open = 0, nonman = 0, verts = 0;
  for (const m of M.meshes) { const g = m.geometry, pa = g.attributes.position; verts += pa.count; for (let i = 0; i < pa.array.length; i++) if (!Number.isFinite(pa.array[i])) nan++;
    g.computeBoundingBox(); const sz = g.boundingBox.getSize(new THREE.Vector3()).length() || 1; const idx = g.index ? g.index.array : null; const nt = (idx ? idx.length : pa.count) / 3; tris += nt;
    const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(); const tol = sz * 1e-6; const key = i => `${Math.round(pa.getX(i) / tol)},${Math.round(pa.getY(i) / tol)},${Math.round(pa.getZ(i) / tol)}`; const pid = new Map(); const pof = new Int32Array(pa.count);
    for (let i = 0; i < pa.count; i++) { const k = key(i); let u = pid.get(k); if (u === undefined) { u = pid.size; pid.set(k, u); } pof[i] = u; }
    const edges = new Map();
    for (let t = 0; t < nt; t++) { const a = idx ? idx[t * 3] : t * 3, b = idx ? idx[t * 3 + 1] : t * 3 + 1, c = idx ? idx[t * 3 + 2] : t * 3 + 2; A.fromBufferAttribute(pa, a); B.fromBufferAttribute(pa, b); C.fromBufferAttribute(pa, c);
      if (B.clone().sub(A).cross(C.clone().sub(A)).length() < (sz * 1e-7) ** 2) deg++;
      for (const [x, y] of [[pof[a], pof[b]], [pof[b], pof[c]], [pof[c], pof[a]]]) { if (x === y) continue; const k = x < y ? x + '_' + y : y + '_' + x; edges.set(k, (edges.get(k) || 0) + 1); } }
    for (const c of edges.values()) { if (c === 1) open++; else if (c > 2) nonman++; }
    const ng = new THREE.BufferGeometry(); for (const [k, a] of Object.entries(g.attributes)) ng.setAttribute(k, a); if (g.index) ng.setIndex(g.index); try { dup += pa.count - mergeVertices(ng, 1e-6).attributes.position.count; } catch { } }
  const st = nan ? 'fail' : (deg > tris * 0.005 ? 'fail' : (deg || dup || nonman || open > tris * 0.02 ? 'warn' : 'pass'));
  return { st, m: { 'tam giác': tris, 'đỉnh': verts, 'NaN': nan, 'suy biến': deg, 'đỉnh trùng hoàn toàn': dup, 'cạnh hở': open, 'non-manifold': nonman },
    note: open ? 'Cạnh hở thường là đường may UV/áo choàng — chỉ lỗi nếu cần mesh kín (in 3D, outline).' : '', fix: deg || dup || nan ? 'Xoá tam giác suy biến + gộp đỉnh trùng' : null };
}
function fixMesh() { return geomCmd('Lab: dọn mesh', () => { let rm = 0; for (const m of S.model.meshes) { let g = m.geometry.clone(); { const p0 = g.attributes.position; for (let i = 0; i < p0.array.length; i++) if (!Number.isFinite(p0.array[i])) p0.array[i] = 0; } if (!g.index) g = mergeVertices(g, 1e-6); const pa = g.attributes.position;
  for (let i = 0; i < pa.array.length; i++) if (!Number.isFinite(pa.array[i])) pa.array[i] = 0;
  if (g.index) { const idx = g.index.array, keep = []; const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(); g.computeBoundingBox(); const sz = g.boundingBox.getSize(new THREE.Vector3()).length() || 1;
    for (let t = 0; t < idx.length; t += 3) { A.fromBufferAttribute(pa, idx[t]); B.fromBufferAttribute(pa, idx[t + 1]); C.fromBufferAttribute(pa, idx[t + 2]); if (B.clone().sub(A).cross(C.clone().sub(A)).length() >= (sz * 1e-7) ** 2) keep.push(idx[t], idx[t + 1], idx[t + 2]); else rm++; }
    const groups = g.groups.slice(); g.setIndex(keep); if (groups.length > 1) { g.clearGroups(); /* groups re-derived below */ let pos = 0; for (const gr of groups) { g.addGroup(pos, Math.min(gr.count, keep.length - pos), gr.materialIndex); pos += gr.count; } } }
  m.geometry = mergeVertices(g, 1e-6); } return `xoá ${rm} tam giác suy biến, gộp đỉnh trùng`; }); }

function tNormals(M) { let miss = 0, bad = 0, inv = 0, n = 0;
  for (const m of M.meshes) { const g = m.geometry, na = g.attributes.normal, pa = g.attributes.position; if (!na) { miss++; continue; } n += na.count;
    const fn = new Float32Array(pa.count * 3); const idx = g.index ? g.index.array : null; const nt = (idx ? idx.length : pa.count) / 3; const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
    for (let t = 0; t < nt; t++) { const a = idx ? idx[t * 3] : t * 3, b = idx ? idx[t * 3 + 1] : t * 3 + 1, c = idx ? idx[t * 3 + 2] : t * 3 + 2; A.fromBufferAttribute(pa, a); B.fromBufferAttribute(pa, b); C.fromBufferAttribute(pa, c); const f = B.sub(A).cross(C.sub(A)); for (const v of [a, b, c]) { fn[v * 3] += f.x; fn[v * 3 + 1] += f.y; fn[v * 3 + 2] += f.z; } }
    for (let i = 0; i < na.count; i++) { const x = na.getX(i), y = na.getY(i), z = na.getZ(i); const l = Math.hypot(x, y, z); if (Math.abs(l - 1) > 0.02) bad++; if (x * fn[i * 3] + y * fn[i * 3 + 1] + z * fn[i * 3 + 2] < 0) inv++; } }
  const ip = pct(inv, n); return { st: miss ? 'fail' : ip > 5 ? 'fail' : ip > 0.5 || bad ? 'warn' : 'pass', m: { 'mesh thiếu normal': miss, 'không chuẩn hoá': bad, 'lật ngược %': f1(ip) }, fix: miss || bad || ip > 0.5 ? (ip > 50 ? 'Lật winding' : 'Tính lại normal') : null };
}
function fixNormals() { return geomCmd('Lab: sửa normal', () => { for (const m of S.model.meshes) { const g = m.geometry = m.geometry.clone(); const r = tNormals({ meshes: [m] }); if (parseFloat(r.m['lật ngược %']) > 50 && g.index) { const a = g.index.array; for (let t = 0; t < a.length; t += 3) { const x = a[t + 1]; a[t + 1] = a[t + 2]; a[t + 2] = x; } g.index.needsUpdate = true; } g.computeVertexNormals(); } return 'đã tính lại normal'; }); }

function tRetopo(M) { const { t, v } = meshStats(); const bud = BUDGET[LAB.budget]; let sliver = 0, n = 0; const lens = [];
  for (const m of M.meshes) { const g = m.geometry, pa = g.attributes.position, idx = g.index ? g.index.array : null; const nt = (idx ? idx.length : pa.count) / 3; const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
    for (let k = 0; k < nt; k++) { const a = idx ? idx[k * 3] : k * 3, b = idx ? idx[k * 3 + 1] : k * 3 + 1, c = idx ? idx[k * 3 + 2] : k * 3 + 2; A.fromBufferAttribute(pa, a); B.fromBufferAttribute(pa, b); C.fromBufferAttribute(pa, c);
      const e = [A.distanceTo(B), B.distanceTo(C), C.distanceTo(A)]; const area = B.clone().sub(A).cross(C.clone().sub(A)).length() / 2; const L = Math.max(...e); if (area > 0 && L * L / (2 * area) > 12) sliver++; n++; if (k % 7 === 0) lens.push(...e); } }
  lens.sort((a, b) => a - b); const med = lens[lens.length >> 1] || 1; const cv = Math.sqrt(lens.reduce((s, x) => s + (x - med) ** 2, 0) / Math.max(1, lens.length)) / med;
  const over = t > bud; return { st: t > bud * 2 ? 'fail' : over || pct(sliver, n) > 5 ? 'warn' : 'pass', m: { 'tam giác': t, 'ngân sách': bud + ' (' + LAB.budget + ')', 'tam giác mảnh %': f1(pct(sliver, n)), 'độ lệch mật độ': f1(cv) }, fix: over ? `Giảm còn ~${bud} tam giác (giữ skin)` : null };
}
function fixRetopo() { const { t } = meshStats(); const r = Math.max(0.05, Math.min(1, BUDGET[LAB.budget] / t)); decimate(r); return `giảm còn ${Math.round(r * 100)}%`; }

function tUV(M) { let miss = 0, out = 0, nv = 0, flip = 0, nt = 0, overl = 0, cells = 0, stretch = 0;
  for (const m of M.meshes) { const g = m.geometry, uv = g.attributes.uv, pa = g.attributes.position; if (!uv) { miss++; continue; } nv += uv.count; for (let i = 0; i < uv.count; i++) { const u = uv.getX(i), v = uv.getY(i); if (u < -0.001 || u > 1.001 || v < -0.001 || v > 1.001) out++; }
    const idx = g.index ? g.index.array : null; const T = (idx ? idx.length : pa.count) / 3; const R = 128, grid = new Uint16Array(R * R); const ratios = []; let pos = 0, neg = 0; const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
    for (let k = 0; k < T; k++) { const a = idx ? idx[k * 3] : k * 3, b = idx ? idx[k * 3 + 1] : k * 3 + 1, c = idx ? idx[k * 3 + 2] : k * 3 + 2;
      const ua = uv.getX(a), va = uv.getY(a), ub = uv.getX(b), vb = uv.getY(b), uc = uv.getX(c), vc = uv.getY(c); const sa = ((ub - ua) * (vc - va) - (uc - ua) * (vb - va)) / 2; if (sa > 0) pos++; else if (sa < 0) neg++;
      A.fromBufferAttribute(pa, a); B.fromBufferAttribute(pa, b); C.fromBufferAttribute(pa, c); const ar = B.sub(A).cross(C.sub(A)).length() / 2; if (ar > 0 && Math.abs(sa) > 0) ratios.push(Math.abs(sa) / ar);
      const cx = Math.floor(((ua + ub + uc) / 3 % 1 + 1) % 1 * R), cy = Math.floor(((va + vb + vc) / 3 % 1 + 1) % 1 * R); grid[cy * R + cx] = Math.min(65535, grid[cy * R + cx] + 1); }
    nt += T; flip += Math.min(pos, neg); ratios.sort((x, y) => x - y); const md = ratios[ratios.length >> 1] || 1; stretch += ratios.filter(r => r < md / 4 || r > md * 4).length;
    const occ = [...grid].filter(x => x > 0); cells += occ.length; const mean = occ.reduce((s, x) => s + x, 0) / Math.max(1, occ.length); overl += occ.filter(x => x > mean * 4).length; }
  const st = miss ? 'fail' : pct(stretch, nt) > 10 || pct(out, nv) > 20 ? 'warn' : 'pass';
  return { st, m: { 'mesh thiếu UV': miss, 'ngoài 0–1 %': f1(pct(out, nv)), 'tam giác UV lật %': f1(pct(flip, nt)), 'ô chồng dày %': f1(pct(overl, cells)), 'tam giác méo %': f1(pct(stretch, nt)) },
    note: 'UV lật/chồng có thể là chủ ý (UV đối xứng trái-phải dùng chung texture).', fix: miss ? 'Tạo UV (box projection) cho mesh thiếu' : null }; }
function fixUV() { const missing = S.model.meshes.filter(m => !m.geometry.attributes.uv); if (!missing.length) return 'không có mesh thiếu UV'; const keep = S.model.meshes; S.model.meshes = missing; try { projectUV('box'); } finally { S.model.meshes = keep; } return `tạo UV cho ${missing.length} mesh`; }

const MAPS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap'];
function textures(M) { const out = new Map(); for (const m of M.meshes) for (const mt of [].concat(m.material)) for (const k of MAPS) { const t = mt?.[k]; if (t?.image) out.set(t, { k, mt, w: t.image.width, h: t.image.height }); } return out; }
function tTexture(M) { const T = textures(M); let npot = 0, big = 0, cs = 0, mem = 0; const list = [];
  for (const [t, x] of T) { const pot = n => (n & (n - 1)) === 0; if (!pot(x.w) || !pot(x.h)) npot++; if (x.w > 2048 || x.h > 2048) big++; mem += x.w * x.h * 4 * 1.33;
    const want = (x.k === 'map' || x.k === 'emissiveMap') ? THREE.SRGBColorSpace : THREE.NoColorSpace; if (t.colorSpace !== want && !(want === THREE.NoColorSpace && t.colorSpace === THREE.LinearSRGBColorSpace)) cs++; list.push(`${x.k} ${x.w}×${x.h}`); }
  let area = 0; for (const m of M.meshes) { const g = m.geometry; g.computeBoundingBox(); const s = g.boundingBox.getSize(new THREE.Vector3()); area += 2 * (s.x * s.y + s.y * s.z + s.x * s.z) * (M.viewScale || 1) ** 2; }
  const baseW = [...T.values()].find(x => x.k === 'map')?.w || 0; const texel = baseW && area ? baseW / Math.sqrt(area) : 0;
  return { st: !T.size ? 'warn' : big || cs ? 'warn' : npot ? 'warn' : 'pass', m: { 'số texture': T.size, 'không lũy thừa 2': npot, '> 2048': big, 'sai colorSpace': cs, 'VRAM ước tính': (mem / 1048576).toFixed(1) + ' MB', 'texel/m (base)': Math.round(texel) }, note: list.slice(0, 6).join(', ') || 'Không có texture (chỉ màu vật liệu)', fix: npot || big || cs ? 'Đổi về lũy thừa 2 ≤ 2048 + sửa colorSpace' : null }; }
function fixTexture() { const T = textures(S.model); let n = 0; const undo = [];
  for (const [t, x] of T) { const pot = v => 2 ** Math.round(Math.log2(v)); const w = Math.min(2048, pot(x.w)), h = Math.min(2048, pot(x.h)); const want = (x.k === 'map' || x.k === 'emissiveMap') ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    let nt = t; if (w !== x.w || h !== x.h) { const cv = document.createElement('canvas'); cv.width = w; cv.height = h; cv.getContext('2d').drawImage(t.image, 0, 0, w, h); nt = new THREE.CanvasTexture(cv); for (const p of ['flipY', 'wrapS', 'wrapT', 'channel']) nt[p] = t[p]; nt.repeat.copy(t.repeat); nt.offset.copy(t.offset); }
    const oldCS = t.colorSpace; nt.colorSpace = want; nt.needsUpdate = true; undo.push([x.mt, x.k, t, oldCS]); x.mt[x.k] = nt; x.mt.needsUpdate = true; n++; }
  history.push({ label: 'Lab: tối ưu texture', undo: () => { for (const [mt, k, t, cs] of undo) { t.colorSpace = cs; t.needsUpdate = true; mt[k] = t; mt.needsUpdate = true; } }, redo: () => { } });
  return `xử lý ${n} texture`; }

function tAttrs(M) { const mats = new Set(); let draw = 0, noTan = 0, col = 0, morph = 0, badScale = 0; const attrs = new Set();
  for (const m of M.meshes) { const ms = [].concat(m.material); ms.forEach(x => mats.add(x)); draw += Math.max(1, m.geometry.groups.length || ms.length); Object.keys(m.geometry.attributes).forEach(a => attrs.add(a)); if (m.geometry.attributes.color) col++; morph += Object.keys(m.morphTargetDictionary || {}).length;
    if (ms.some(x => x?.normalMap) && !m.geometry.attributes.tangent) noTan++; const s = m.getWorldScale(new THREE.Vector3()); if (Math.abs(s.x - s.y) > 1e-3 * Math.abs(s.x) || s.x * s.y * s.z < 0) badScale++; }
  return { st: badScale ? 'warn' : noTan ? 'warn' : draw > 30 ? 'warn' : 'pass', m: { 'vật liệu': mats.size, 'draw call ước tính': draw, 'thiếu tangent (có normal map)': noTan, 'mesh có vertex color': col, 'morph target': morph, 'scale lệch/âm': badScale }, note: 'Thuộc tính: ' + [...attrs].join(', '), fix: noTan ? 'Tính tangent' : null }; }
function fixAttrs() { return geomCmd('Lab: tính tangent', () => { let n = 0; for (const m of S.model.meshes) { const g = m.geometry; if ([].concat(m.material).some(x => x?.normalMap) && !g.attributes.tangent && g.index && g.attributes.uv && g.attributes.normal) { m.geometry = g.clone(); m.geometry.computeTangents(); n++; } } return `tangent cho ${n} mesh`; }); }

function tBones(M) { const R = validateRig(M); const fail = R.filter(r => r.level === 'fail'), warn = R.filter(r => r.level === 'warn'); const n = M.bones.length;
  let over4 = 0; for (const m of M.skinned) { const sw = m.geometry.attributes.skinWeight; if (sw.itemSize > 4) over4++; }
  return { st: fail.length || n > 256 ? 'fail' : (n < 50 || n > 100 || warn.length) ? 'warn' : 'pass', m: { 'số xương': n, 'mục tiêu': '50–100', 'lỗi': fail.length, 'cảnh báo': warn.length },
    note: [...fail, ...warn].map(r => r.msg).slice(0, 5).join(' · ') + (n < 50 ? ' · Ít hơn 50 xương: dùng "Thêm xương chi tiết" (bài 8).' : ''), fix: n < 50 ? 'Thêm xương chi tiết (bài 8)' : null }; }

// ---------- detail bones ----------
const FING = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'];
function detailCount(M) { const names = M.bones.map(b => SAN(b.name)); const c = re => names.filter(n => re.test(n)).length;
  return { fingersL: c(/LeftHand(Thumb|Index|Middle|Ring|Pinky)[1-3]$/), fingersR: c(/RightHand(Thumb|Index|Middle|Ring|Pinky)[1-3]$/), toes: c(/(Left|Right)Toe/), twist: c(/Twist/i), face: c(/Jaw|Eye|HeadTop/i), total: M.bones.length }; }
function tDetail(M) { const d = detailCount(M); const ok = d.fingersL >= 15 && d.fingersR >= 15 && d.twist >= 8 && d.face >= 3 && d.toes >= 2;
  return { st: ok && d.total >= 50 && d.total <= 100 ? 'pass' : 'warn', m: { 'ngón tay T/P (cần 15)': `${d.fingersL}/${d.fingersR}`, 'ngón chân': d.toes, 'xương xoắn (cần 8)': d.twist, 'đầu: hàm/mắt/đỉnh': d.face, 'tổng': d.total }, fix: ok ? null : 'Thêm xương chi tiết + chia trọng số' }; }

/** Add finger / twist / jaw / eye / toe bones that are missing, compute bind and split weights from the parent bones. */
export function addDetailBones() {
  assertSkeletonUnlocked('thêm xương'); const M = S.model; if (!M?.skinned.length) throw new Error('Cần model đã skin');
  storeRest(M.bones); toRest(M.bones); M.root.updateMatrixWorld(true);
  const bi = boneInfo(M); const B = k => M.bones.find(b => b.name === bi.canon[k]); const pre = SAN(bi.canon.hips || '').startsWith('mixamorig') ? 'mixamorig' : '';
  const m0 = M.skinned[0]; const P0 = meshBind(m0); const idx0 = new Map(m0.skeleton.bones.map((b, i) => [b.name, i])); const posL = b => P0[idx0.get(b.name)]?.clone();
  const F = charFrame(M.root, M.bones); const toMesh = new THREE.Matrix4().multiplyMatrices(new THREE.Matrix4().copy(M.root.matrixWorld).invert(), m0.matrixWorld).invert(); const qMesh = new THREE.Quaternion(); toMesh.decompose(new THREE.Vector3(), qMesh, new THREE.Vector3());
  const C = (x, y, z) => new THREE.Vector3(x, y, z).applyQuaternion(F).applyQuaternion(qMesh).normalize(); // canonical dir → mesh local
  const plan = []; // {name, parent, pos(mesh local), weightFrom:[parent names], w:fn(v)->0..1}
  const exists = n => M.bones.some(b => SAN(b.name) === SAN(n));
  const H = (() => { const ys = P0.map(p => p.clone().applyQuaternion(qMesh.clone().invert()).y); return Math.max(...ys) - Math.min(...ys) || 1; })();
  for (const [s, side, sgn] of [['l', 'Left', 1], ['r', 'Right', -1]]) {
    const hand = B(s + 'Hand'), fore = B(s + 'ForeArm'), arm = B(s + 'Arm'), up = B(s + 'UpLeg'), leg = B(s + 'Leg'), foot = B(s + 'Foot');
    if (hand && fore && posL(hand) && posL(fore)) { const hp = posL(hand), dir = hp.clone().sub(posL(fore)).normalize(); const L = posL(hand).distanceTo(posL(fore)) * 0.42; const fwd = C(0, 0, 1); const spread = fwd.clone().sub(dir.clone().multiplyScalar(fwd.dot(dir))).normalize(); const palmDown = new THREE.Vector3().crossVectors(dir, spread).normalize();
      FING.forEach((f, fi) => { const off = f === 'Thumb' ? 0.55 : [0.25, 0.08, -0.08, -0.25][fi - 1]; const base = hp.clone().addScaledVector(dir, f === 'Thumb' ? L * 0.15 : L * 0.42).addScaledVector(spread, off * L * (f === 'Thumb' ? 0.9 : 1)).addScaledVector(palmDown, f === 'Thumb' ? 0.08 * L : 0);
        const fdir = f === 'Thumb' ? dir.clone().add(spread.clone().multiplyScalar(0.8)).normalize() : dir; const seg = (f === 'Thumb' ? 0.22 : f === 'Middle' ? 0.24 : f === 'Pinky' ? 0.17 : 0.21) * L;
        let parent = hand; for (let k = 1; k <= 4; k++) { const nm = `${pre}${side}Hand${f}${k}`; const p = base.clone().addScaledVector(fdir, seg * (k - 1)); if (!exists(nm)) plan.push({ name: nm, parent, pos: p, region: 'hand', w: k < 4 }); parent = nm; } }); }
    for (const [b, c, nm] of [[arm, fore, side + 'ArmTwist'], [fore, hand, side + 'ForeArmTwist'], [up, leg, side + 'UpLegTwist'], [leg, foot, side + 'LegTwist']]) if (b && c && !exists(pre + nm)) plan.push({ name: pre + nm, parent: b, pos: posL(b).lerp(posL(c), 0.5), twistOf: b, child: c });
    if (foot && !B(s + 'Toe')) { const p = posL(foot).clone().addScaledVector(C(0, -0.6, 1), 0.06 * H); plan.push({ name: `${pre}${side}ToeBase`, parent: foot, pos: p }); plan.push({ name: `${pre}${side}Toe_End`, parent: `${pre}${side}ToeBase`, pos: p.clone().addScaledVector(C(0, 0, 1), 0.04 * H) }); }
  }
  const head = B('head'); if (head) { const hp = posL(head); const top = B('headTop') && posL(B('headTop')); const hs = top ? top.distanceTo(hp) : 0.12 * H;
    if (!exists(pre + 'Jaw')) plan.push({ name: pre + 'Jaw', parent: head, pos: hp.clone().addScaledVector(C(0, 0.1, 1), 0.25 * hs), jaw: true, hs });
    for (const [side, sg] of [['Left', 1], ['Right', -1]]) if (!exists(pre + side + 'Eye')) plan.push({ name: pre + side + 'Eye', parent: head, pos: hp.clone().addScaledVector(C(0, 1, 0), 0.4 * hs).addScaledVector(C(0, 0, 1), 0.35 * hs).addScaledVector(C(sg, 0, 0), 0.18 * hs) });
    if (!top && !exists(pre + 'HeadTop_End')) plan.push({ name: pre + 'HeadTop_End', parent: head, pos: hp.clone().addScaledVector(C(0, 1, 0), hs) }); }
  if (!plan.length) return 'Đã đủ xương chi tiết';
  // ---- create bones (local rotation identity, bind = parent bind ∘ translation)
  const before = { skel: M.skinned.map(m => [m, m.skeleton, m.geometry.attributes.skinIndex.array.slice(), m.geometry.attributes.skinWeight.array.slice()]), bones: M.bones.slice() };
  const created = []; const byName = n => typeof n === 'string' ? (created.find(b => b.name === SAN(n)) || M.bones.find(b => SAN(b.name) === SAN(n))) : n;
  const bindLocal0 = new Map(m0.skeleton.bones.map((b, i) => [b, new THREE.Matrix4().copy(m0.bindMatrix).invert().multiply(m0.skeleton.boneInverses[i].clone().invert())]));
  for (const p of plan) { const par = byName(p.parent); const pb = bindLocal0.get(par); const local = p.pos.clone().applyMatrix4(pb.clone().invert());
    const b = new THREE.Bone(); b.name = SAN(p.name); b.position.copy(local); par.add(b); bindLocal0.set(b, pb.clone().multiply(new THREE.Matrix4().makeTranslation(local.x, local.y, local.z))); created.push(b); p.bone = b; }
  for (const m of M.skinned) { // rebuild skeleton per mesh (its own bindMatrix)
    const extra = created.map(b => m0.bindMatrix.clone().multiply(bindLocal0.get(b)).invert()); // boneInverse = (bone world at bind)⁻¹
    const sk = new THREE.Skeleton(m.skeleton.bones.concat(created), m.skeleton.boneInverses.concat(extra)); m.bind(sk, m.bindMatrix); }
  // ---- weights: hand verts → nearest finger segment; twist → split by position along the limb; jaw → lower-front head verts
  for (const m of M.skinned) { const g = m.geometry, pa = g.attributes.position, si = g.attributes.skinIndex, sw = g.attributes.skinWeight; const bones = m.skeleton.bones; const ix = new Map(bones.map((b, i) => [b, i])); const P = meshBind(m); const v = new THREE.Vector3();
    const cset = new Set(created); const fingerSegs = bones.filter(b => /Hand(Thumb|Index|Middle|Ring|Pinky)[123]$/.test(b.name) && ix.has(b)).map(b => ({ b, isNew: cset.has(b), a: P[ix.get(b)], e: P[ix.get(b.children.find(c => c.isBone))] || P[ix.get(b)] }));
    for (let i = 0; i < pa.count; i++) { v.fromBufferAttribute(pa, i); const ws = new Map(); for (let k = 0; k < 4; k++) { const w = sw.getComponent(i, k); if (w > 0) ws.set(si.getComponent(i, k), (ws.get(si.getComponent(i, k)) || 0) + w); }
      let changed = false;
      for (const p of plan) { const b = p.bone; if (!b) continue;
        if (p.twistOf) { const pi = ix.get(p.twistOf), w = ws.get(pi); if (!w) continue; const a = P[pi], c = P[ix.get(p.child)]; const ab = c.clone().sub(a); const t = THREE.MathUtils.clamp(v.clone().sub(a).dot(ab) / ab.lengthSq(), 0, 1); const s2 = THREE.MathUtils.smoothstep(t, 0.25, 0.85) * 0.6; if (s2 > 0) { ws.set(pi, w * (1 - s2)); ws.set(ix.get(b), (ws.get(ix.get(b)) || 0) + w * s2); changed = true; } }
        else if (p.jaw) { const hi = ix.get(byName(p.parent)), w = ws.get(hi); if (!w) continue; const rel = v.clone().sub(P[hi]); const down = -rel.dot(C(0, 1, 0)), fw = rel.dot(C(0, 0, 1)); const s2 = THREE.MathUtils.smoothstep(down / p.hs, -0.05, 0.2) * THREE.MathUtils.smoothstep(fw / p.hs, 0.05, 0.35) * 0.8; if (s2 > 0) { ws.set(hi, w * (1 - s2)); ws.set(ix.get(b), (ws.get(ix.get(b)) || 0) + w * s2); changed = true; } }
      }
      // fingers
      const handIdx = [...ws.keys()].filter(k => /Hand$/.test(bones[k]?.name || '') && fingerSegs.some(f => f.isNew && (f.b.parent === bones[k] || f.b.parent?.parent === bones[k] || f.b.parent?.parent?.parent === bones[k])));
      for (const hi of handIdx) { const w = ws.get(hi); const mine = fingerSegs.filter(f => { let p = f.b.parent; while (p && p !== bones[hi]) p = p.parent; return !!p; }); if (!mine.length) continue;
        let best = null, bd = Infinity; for (const f of mine) { const d = segDist(v, { a: f.a, b: f.e }); if (d < bd) { bd = d; best = f; } } const t = v.clone().sub(P[hi]).dot(P[hi].clone().sub(P[ix.get(bones[hi].parent)] || P[hi]).normalize());
        const L = mine.reduce((s, f) => Math.max(s, f.a.distanceTo(P[hi])), 0) || 1; const s2 = THREE.MathUtils.smoothstep(t / L, 0.55, 0.95); if (s2 > 0 && best && best.isNew) { ws.set(hi, w * (1 - s2)); ws.set(ix.get(best.b), (ws.get(ix.get(best.b)) || 0) + w * s2); changed = true; } }
      if (changed) { const top = [...ws.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4); const sum = top.reduce((s, x) => s + x[1], 0) || 1; for (let k = 0; k < 4; k++) { si.setComponent(i, k, top[k]?.[0] ?? 0); sw.setComponent(i, k, top[k] ? top[k][1] / sum : 0); } } }
    si.needsUpdate = sw.needsUpdate = true; }
  for (const b of created) M.bones.push(b); storeRest(created);
  const undo = () => { for (const b of created) b.removeFromParent(); for (const [m, sk, a, b] of before.skel) { m.bind(sk, m.bindMatrix); m.geometry.attributes.skinIndex.array.set(a); m.geometry.attributes.skinWeight.array.set(b); m.geometry.attributes.skinIndex.needsUpdate = m.geometry.attributes.skinWeight.needsUpdate = true; } M.bones = before.bones.slice(); emit('model', M); buildVizSafe(M); };
  const after = M.skinned.map(m => [m, m.skeleton, m.geometry.attributes.skinIndex.array.slice(), m.geometry.attributes.skinWeight.array.slice()]);
  const redo = () => { const par = new Map(plan.map(p => [p.bone, byName(p.parent)])); for (const b of created) par.get(b).add(b); for (const [m, sk, a, b] of after) { m.bind(sk, m.bindMatrix); m.geometry.attributes.skinIndex.array.set(a); m.geometry.attributes.skinWeight.array.set(b); m.geometry.attributes.skinIndex.needsUpdate = m.geometry.attributes.skinWeight.needsUpdate = true; } M.bones = before.bones.concat(created); emit('model', M); buildVizSafe(M); };
  history.push({ label: `Lab: thêm ${created.length} xương chi tiết`, undo, redo }); emit('model', M); buildVizSafe(M);
  return `thêm ${created.length} xương (${M.bones.length} tổng)`;
}

// ---------- weight regions ----------
function regionStats(M, region) { const bi = boneInfo(M); let n = 0, wrong = 0, swap = 0, unw = 0, rough = 0;
  for (const m of M.skinned) { const C = classify(m, bi); const sw = m.geometry.attributes.skinWeight;
    for (let i = 0; i < C.reg.length; i++) { if (C.reg[i] !== region || !C.conf[i]) continue; n++; const d = dominant(m, bi, i); if (!d.key) { unw++; continue; } const [r, s] = d.key.split('|');
      if (!C.isWrong(i, d.key)) continue; if (r !== region) wrong++; else if (C.side[i] && s && s !== C.side[i]) swap++; } }
  return { n, wrong, swap, unw }; }
function tRegion(M, region, label) { if (!M.skinned.length) return { st: 'fail', m: { 'lỗi': 'chưa skin' } }; const r = regionStats(M, region);
  const wp = pct(r.wrong, r.n), sp = pct(r.swap, r.n); if (!r.n) return { st: 'pass', m: { 'đỉnh vùng (chắc chắn)': 0 }, note: `Không có đỉnh nào chắc chắn thuộc vùng ${label} (vùng nhỏ/ẩn, ví dụ cổ nhân vật chibi) — không cần sửa.` }; const st = r.unw || wp > 5 || sp > 1 ? 'fail' : wp > 1 || sp > 0.2 ? 'warn' : 'pass';
  return { st, m: { 'đỉnh vùng (chắc chắn)': r.n, 'sai vùng %': f1(wp), 'lẫn trái/phải %': f1(sp), 'không trọng số': r.unw }, fix: st === 'pass' ? null : `Gán lại trọng số vùng ${label} + làm mượt`, region }; }
export function fixRegion(region) { return weightCmd('Lab: sửa trọng số vùng ' + region, () => { const M = S.model; const bi = boneInfo(M); let fixed = 0;
  for (const m of M.skinned) { const C = classify(m, bi); const g = m.geometry, pa = g.attributes.position, si = g.attributes.skinIndex, sw = g.attributes.skinWeight; const v = new THREE.Vector3(); const mask = new Uint8Array(pa.count);
    const allowed = C.segs.filter(s => s.region === region);
    for (let i = 0; i < pa.count; i++) { if (C.reg[i] !== region) continue; mask[i] = 1; if (!C.conf[i]) continue; const d = dominant(m, bi, i); if (d.key && !C.isWrong(i, d.key)) continue;
      v.fromBufferAttribute(pa, i); const cand = allowed.filter(sg => !C.side[i] || !sg.side || sg.side === C.side[i]); const ws = cand.map(sg => [sg.i, 1 / (segDist(v, sg) ** 4 + 1e-12)]).sort((a, b) => b[1] - a[1]).slice(0, 4); const sum = ws.reduce((a, x) => a + x[1], 0) || 1;
      for (let k = 0; k < 4; k++) { si.setComponent(i, k, ws[k]?.[0] ?? 0); sw.setComponent(i, k, ws[k] ? ws[k][1] / sum : 0); } fixed++; }
    si.needsUpdate = sw.needsUpdate = true; smoothWeightsTopo(g, 2, 0.4, mask); }
  return `gán lại ${fixed} đỉnh`; }); }

// ---------- IK / FK / animation deformation ----------
function edgesOf(m, max = 20000) { const g = m.geometry, idx = g.index ? g.index.array : null, n = (idx ? idx.length : g.attributes.position.count) / 3; const set = new Set(); const out = []; const step = Math.max(1, Math.floor(n / (max / 3)));
  for (let t = 0; t < n; t += step) { const a = idx ? idx[t * 3] : t * 3, b = idx ? idx[t * 3 + 1] : t * 3 + 1, c = idx ? idx[t * 3 + 2] : t * 3 + 2; for (const [x, y] of [[a, b], [b, c], [c, a]]) { const k = x < y ? x * 1e7 + y : y * 1e7 + x; if (!set.has(k)) { set.add(k); out.push([x, y]); } } } return out; }
function stretchOf(M, E) { // robust: 99.5th percentile of per-edge length change (ignores a few degenerate/sliver edges)
  const vals = []; let bad = 0; const a = new THREE.Vector3(), b = new THREE.Vector3();
  for (const [m, edges, rest, minL] of E) edges.forEach(([x, y], k) => { if (rest[k] < minL) return; m.getVertexPosition(x, a); m.getVertexPosition(y, b); const r = a.distanceTo(b) / rest[k]; const s = Math.max(r, 1 / Math.max(r, 1e-6)); vals.push(s); if (s > 1.8) bad++; });
  vals.sort((p, q) => p - q); return { mx: vals[Math.floor(vals.length * 0.995)] || 1, bad: pct(bad, vals.length) }; }
export function tIKFK(M, onProg = () => { }) {
  if (!M.skinned.length) return { st: 'fail', m: { 'lỗi': 'chưa skin' } };
  storeRest(M.bones); toRest(M.bones); M.root.updateMatrixWorld(true);
  const E = M.skinned.map(m => { const e = edgesOf(m, 12000); const a = new THREE.Vector3(), b = new THREE.Vector3(); const rest = e.map(([x, y]) => { m.getVertexPosition(x, a); m.getVertexPosition(y, b); return a.distanceTo(b); }); const srt = rest.slice().sort((p, q) => p - q); return [m, e, rest, (srt[srt.length >> 1] || 0) * 0.05]; });
  const { canon } = detectMap(M.bones.map(b => b.name)); const by = n => M.bones.find(b => b.name === canon[n]); const F = charFrame(M.root, M.bones).premultiply(M.root.getWorldQuaternion(new THREE.Quaternion()));
  // FK: bend each joint 70° (and twist 90°) and measure edge stretch
  const fk = []; for (const k of ['spine', 'neck', 'head', 'lArm', 'lForeArm', 'rArm', 'rForeArm', 'lHand', 'rHand', 'lUpLeg', 'lLeg', 'rUpLeg', 'rLeg']) { const b = by(k); if (!b) continue;
    const kid = b.children.find(c => c.isBone); const dir = kid ? kid.getWorldPosition(new THREE.Vector3()).sub(b.getWorldPosition(new THREE.Vector3())).normalize() : new THREE.Vector3(0, 1, 0);
    let ax = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 0, 1).applyQuaternion(F)); if (ax.lengthSq() < 1e-4) ax = new THREE.Vector3(1, 0, 0).applyQuaternion(F); ax.normalize();
    let worst = 1, wb = 0; for (const [axis, ang] of [[ax, 70], [ax, -70], [dir, 90]]) { const pw = b.parent.getWorldQuaternion(new THREE.Quaternion()); const bw = b.getWorldQuaternion(new THREE.Quaternion());
      b.quaternion.copy(pw.invert().multiply(new THREE.Quaternion().setFromAxisAngle(axis, ang * Math.PI / 180).multiply(bw))); M.root.updateMatrixWorld(true); const s = stretchOf(M, E); if (s.mx > worst) { worst = s.mx; wb = s.bad; } toRest(M.bones); M.root.updateMatrixWorld(true); }
    fk.push([k, worst, wb]); }
  onProg(0.3);
  // IK: reach 3 targets per limb
  const ik = []; for (const limb of ['lArm', 'rArm', 'lLeg', 'rLeg']) { const L = limbBones(M, limb); if (!L.u || !L.l || !L.e) continue; const pole = poleWorld(M, L.poleSign); const len = L.u.getWorldPosition(new THREE.Vector3()).distanceTo(L.l.getWorldPosition(new THREE.Vector3())) + L.l.getWorldPosition(new THREE.Vector3()).distanceTo(L.e.getWorldPosition(new THREE.Vector3()));
    const root0 = L.u.getWorldPosition(new THREE.Vector3()), end0 = L.e.getWorldPosition(new THREE.Vector3()); const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(F), up = new THREE.Vector3(0, 1, 0).applyQuaternion(F);
    let maxErr = 0, badBend = 0; for (let tgt of [end0.clone().addScaledVector(fwd, 0.35 * len).addScaledVector(up, 0.15 * len), root0.clone().lerp(end0, 0.6).addScaledVector(fwd, 0.25 * len), root0.clone().addScaledVector(fwd, 0.7 * len)]) {
      const off = tgt.clone().sub(root0); if (off.length() > 0.9 * len) tgt = root0.clone().add(off.setLength(0.9 * len));
      const err = solveTwoBone(L.u, L.l, L.e, tgt, pole); maxErr = Math.max(maxErr, err / len); const A = L.u.getWorldPosition(new THREE.Vector3()), Bm = L.l.getWorldPosition(new THREE.Vector3()), Ce = L.e.getWorldPosition(new THREE.Vector3());
      const mid = A.clone().add(Ce).multiplyScalar(0.5); if (Bm.clone().sub(mid).dot(pole) < -0.05 * len) badBend++; toRest(M.bones); M.root.updateMatrixWorld(true); }
    ik.push([limb, maxErr, badBend]); }
  onProg(0.45);
  // animation library: stretch, ground penetration, reversed knee
  const anim = []; const names = Object.keys(STATES); const rootInv = new THREE.Matrix4().copy(M.root.matrixWorld).invert(); const FI = charFrame(M.root, M.bones).invert();
  const sampleV = M.skinned.map(m => { const n = m.geometry.attributes.position.count; const st = Math.max(1, Math.floor(n / 1500)); const a = []; for (let i = 0; i < n; i += st) a.push(i); return [m, a]; });
  const restMin = (() => { let mn = Infinity; const v = new THREE.Vector3(); for (const [m, a] of sampleV) for (const i of a) { m.getVertexPosition(i, v); v.applyMatrix4(m.matrixWorld).applyMatrix4(rootInv).applyQuaternion(FI); mn = Math.min(mn, v.y); } return mn; })();
  const Hm = (() => { const bx = new THREE.Box3().setFromObject(M.root); return (bx.max.y - bx.min.y) / (M.viewScale || 1) || 1; })();
  names.forEach((name, si) => { let clip; try { clip = buildState(M, name, 15); } catch (e) { anim.push([name, NaN, 0, 0, e.message]); return; }
    const mx = new THREE.AnimationMixer(M.root); const act = mx.clipAction(clip); act.play(); let worst = 1, pen = 0, knee = 0; const v = new THREE.Vector3();
    for (let t = 0; t <= clip.duration + 1e-6; t += 1 / 8) { act.time = Math.min(t, clip.duration); mx.update(0); M.root.updateMatrixWorld(true); const s = stretchOf(M, E); worst = Math.max(worst, s.mx);
      let mn = Infinity; for (const [m, a] of sampleV) for (const i of a) { m.getVertexPosition(i, v); v.applyMatrix4(m.matrixWorld).applyMatrix4(rootInv).applyQuaternion(FI); mn = Math.min(mn, v.y); } pen = Math.max(pen, (restMin - mn) / Hm);
      for (const sd of ['l', 'r']) { const L = limbBones(M, sd + 'Leg'); const toe = by(sd + 'Toe'); if (!L.u || !toe) continue; const A = L.u.getWorldPosition(new THREE.Vector3()), Bk = L.l.getWorldPosition(new THREE.Vector3()), Ce = L.e.getWorldPosition(new THREE.Vector3());
        const toeDir = toe.getWorldPosition(new THREE.Vector3()).sub(Ce); const off = Bk.clone().sub(A.clone().add(Ce).multiplyScalar(0.5)); const len = A.distanceTo(Ce) || 1; if (off.length() / len > 0.08 && toeDir.lengthSq() > 0 && off.normalize().dot(toeDir.normalize()) < -0.5) knee++; } }
    act.stop(); mx.uncacheRoot(M.root); toRest(M.bones); anim.push([name, worst, pen, knee]); onProg(0.45 + 0.55 * (si + 1) / names.length); });
  M.root.updateMatrixWorld(true);
  const fkBad = fk.filter(x => x[1] > 2.5), ikBad = ik.filter(x => x[1] > 0.02 || x[2]), anBad = anim.filter(x => !(x[1] < 2.6) || x[2] > 0.03 || x[3] > 0), anWarn = anim.filter(x => x[1] >= 2.0 && x[1] < 2.6);
  const st = fkBad.length > 3 || ikBad.length || anBad.length > 3 ? 'fail' : fkBad.length || anBad.length || anWarn.length ? 'warn' : 'pass';
  const worstRegion = fkBad.map(x => x[0]); return { st, m: { 'FK khớp giãn >2.5×': fkBad.length + '/' + fk.length, 'IK sai/gập ngược': ikBad.length + '/' + ik.length, 'trạng thái có lỗi': anBad.length + '/' + anim.length },
    table: { fk, ik, anim }, note: (fkBad.length ? 'Khớp giãn mạnh: ' + fkBad.map(x => `${x[0]} ${x[1].toFixed(1)}×`).join(', ') + '. ' : '') + (anBad.length ? 'Trạng thái lỗi: ' + anBad.map(x => x[4] ? `${x[0]} (${x[4]})` : `${x[0]} giãn ${x[1].toFixed(1)}× xuyên ${(x[2] * 100).toFixed(1)}% gối ngược ${x[3]}`).join(', ') : ''),
    fix: fkBad.length || anBad.length || anWarn.length ? 'Thả lỏng trọng số ở các cạnh bị giãn (qua thư viện animation) + sửa vùng' : null, regions: [...new Set(worstRegion.map(k => REG_OF[k] || 'torso'))] };
}

// ---------- runner ----------
export async function runLab(onProg = () => { }, shouldCancel = () => false) {
  const M = S.model; if (!M) throw new Error('Chưa có model'); const out = []; const yieldUI = () => new Promise(r => setTimeout(r, 0));
  const N = TESTS.length;
  const fns = FNS(onProg, shouldCancel);
  for (let i = 0; i < N; i++) {
    if (shouldCancel()) throw new Error('Đã huỷ Lab Test');
    const [id, name] = TESTS[i]; onProg(i / N, name); await yieldUI();
    out.push(await runOneSync(M, i, fns));
    onProg((i + 1) / N, name + ' xong');
  }
  toRest(M.bones); LAB.last = { t: new Date().toISOString(), model: M.name, results: out }; return out;
}
export async function runOne(id) { const M = S.model; const i = TESTS.findIndex(t => t[0] === id); const r = await runOneSync(M, i, FNS(() => { }, () => false)); toRest(M.bones); if (LAB.last) LAB.last.results[i] = r; return r; }
async function runOneSync(M, i, fns) { const [id, name, desc] = TESTS[i]; let r; try { r = await fns[id](M); } catch (e) { if (/huỷ/.test(e.message)) throw e; r = { st: 'fail', m: { 'lỗi': e.message } }; log(`Lab ${name}: ${e.stack || e.message}`, 'e'); } return { n: i + 1, id, name, desc, ...r }; }
const FNS = (onProg, shouldCancel = () => false) => ({ mesh: tMesh, normals: tNormals, retopo: tRetopo, uv: tUV, texture: tTexture, attrs: tAttrs, bones: tBones, detail: tDetail,
    w_head: m => tRegion(m, 'head', 'đầu'), w_neck: m => tRegion(m, 'neck', 'cổ'), w_arms: m => tRegion(m, 'arms', 'tay'), w_legs: m => tRegion(m, 'legs', 'chân'), w_torso: m => tRegion(m, 'torso', 'thân'),
    ikfk: m => tIKFK(m, p => onProg((13 + p) / TESTS.length, 'IK/FK')),
    anim: m => tAnimation(m, (p, msg) => onProg((14 + p) / TESTS.length, msg), shouldCancel) });
export async function fixLab(id) {
  const r = LAB.last?.results.find(x => x.id === id);
  switch (id) { case 'mesh': return fixMesh(); case 'normals': return fixNormals(); case 'retopo': return fixRetopo(); case 'uv': return fixUV(); case 'texture': return fixTexture(); case 'attrs': return fixAttrs();
    case 'bones': case 'detail': return addDetailBones();
    case 'w_head': return fixRegion('head'); case 'w_neck': return fixRegion('neck'); case 'w_arms': return fixRegion('arms'); case 'w_legs': return fixRegion('legs'); case 'w_torso': return fixRegion('torso');
    case 'ikfk': { const msg = (r?.regions || []).map(fixRegion); msg.push(relaxStretch(2.2, 2, 0.3)); return msg.join('; '); }
    case 'anim': {
      if (!S.clips.length) { const n = createStatesForTest(S.model); return `tạo ${n} trạng thái để test animation`; }
      const rows = r?.animqa || [];
      const done = fixAnimationClips(S.model, rows);
      if (!done.length) return 'không có clip nào sửa tự động được';
      LAB.animFix = done;
      return done.map(d => `${d.name} ${d.before}→${d.after}/100`).join(' · ') + ' (clip mới _qa_fix, gốc giữ nguyên)';
    } }
}
export function labHTML(results, modelName) {
  const col = { pass: '#2e9e5e', warn: '#c98a00', fail: '#d0342c' };
  return `<!DOCTYPE html><html lang="vi"><meta charset="utf-8"><title>3D Lab Test — ${modelName}</title><style>body{font:14px system-ui;margin:24px;max-width:1000px}td,th{border-bottom:1px solid #ddd;padding:6px;vertical-align:top;text-align:left}.s{color:#fff;border-radius:4px;padding:1px 6px;font-weight:600}small{color:#666}</style>
<h1>3D Lab Test — 15 bài</h1><p>Model: <b>${modelName}</b> · ${new Date().toLocaleString()} · TRIPO 3D Studio</p><table><tr><th>#</th><th>Bài</th><th>Kết quả</th><th>Số liệu</th></tr>
${results.map(r => `<tr><td>${r.n}</td><td><b>${r.name}</b><br><small>${r.desc}</small></td><td><span class="s" style="background:${col[r.st]}">${r.st.toUpperCase()}</span></td><td>${Object.entries(r.m || {}).map(([k, v]) => `${k}: <b>${v}</b>`).join(' · ')}${r.note ? `<br><small>${r.note}</small>` : ''}${r.animqa?.length ? `<br><small>Animation QA: ${r.animqa.map(a => `${a.name} <b>${a.score}/100</b> trượt ${a.slidePct}% xuyên ${a.pen}%H tay ${a.handTravel}H jerk ${a.jerkP95} seam ${a.seam}° trôi ${a.drift}%H lật ${a.flips}`).join(' · ')}</small>` : ''}${r.table ? `<br><small>FK: ${r.table.fk.map(x => `${x[0]} ${x[1].toFixed(2)}×`).join(', ')}<br>IK: ${r.table.ik.map(x => `${x[0]} sai ${(x[1] * 100).toFixed(2)}% ${x[2] ? '· gập ngược ' + x[2] : ''}`).join(', ')}<br>thư viện animation: ${r.table.anim.map(x => `${x[0]} giãn ${Number(x[1]).toFixed(2)}× xuyên ${(x[2] * 100).toFixed(1)}%${x[3] ? ' gối ngược ' + x[3] : ''}`).join(' · ')}</small>` : ''}</td></tr>`).join('')}</table></html>`;
}

// region colours for the viewport ("8 Vùng trọng số"): colour = region of the dominant weight
const RCOL = { head: [1, 0.3, 0.3], neck: [1, 0.6, 0.2], 'arms|l': [0.2, 0.85, 1], 'arms|r': [1, 0.9, 0.3], 'legs|l': [0.3, 0.9, 0.5], 'legs|r': [0.9, 0.4, 1], torso: [0.65, 0.5, 1] };
export function paintRegions(m) { const M = S.model; if (!M || !m.isSkinnedMesh) return; const bi = boneInfo(M); const n = m.geometry.attributes.position.count; const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const d = dominant(m, bi, i); const [r, s] = (d.key || 'torso|').split('|'); const c = RCOL[r + '|' + s] || RCOL[r] || [0.5, 0.5, 0.5]; col.set(d.key ? c : [0.2, 0.2, 0.2], i * 3); }
  m.geometry.setAttribute('color', new THREE.BufferAttribute(col, 3)); }

/** Find edges that stretch > 1.9× in any of the animation library and relax (Laplacian-smooth) skin weights around them */
export function relaxStretch(threshold = 1.9, iters = 6, alpha = 0.5) { const M = S.model; storeRest(M.bones); toRest(M.bones); M.root.updateMatrixWorld(true);
  const masks = new Map(M.skinned.map(m => [m, new Uint8Array(m.geometry.attributes.position.count)])); const a = new THREE.Vector3(), b = new THREE.Vector3();
  const E = M.skinned.map(m => { const e = edgesOf(m, 40000); return [m, e, e.map(([x, y]) => { m.getVertexPosition(x, a); m.getVertexPosition(y, b); return a.distanceTo(b); })]; });
  for (const name of Object.keys(STATES)) { let clip; try { clip = buildState(M, name, 15); } catch { continue; } const mx = new THREE.AnimationMixer(M.root); const act = mx.clipAction(clip); act.play();
    for (let t = 0; t <= clip.duration + 1e-6; t += 1 / 8) { act.time = Math.min(t, clip.duration); mx.update(0); M.root.updateMatrixWorld(true);
      for (const [m, edges, rest] of E) { const mk = masks.get(m); edges.forEach(([x, y], k) => { if (!rest[k]) return; m.getVertexPosition(x, a); m.getVertexPosition(y, b); const r = a.distanceTo(b) / rest[k]; if (r > threshold || r < 1 / threshold) { mk[x] = 1; mk[y] = 1; } }); } }
    act.stop(); mx.uncacheRoot(M.root); toRest(M.bones); }
  let total = 0;
  const res = weightCmd('Lab: thả lỏng trọng số vùng giãn', () => { for (const m of M.skinned) { const mk = masks.get(m); const g = m.geometry; const idx = g.index ? g.index.array : null;
      for (let ring = 0; ring < 2; ring++) { const add = []; const nt = (idx ? idx.length : mk.length) / 3; for (let t = 0; t < nt; t++) { const v = [0, 1, 2].map(j => idx ? idx[t * 3 + j] : t * 3 + j); if (v.some(x => mk[x])) add.push(...v); } add.forEach(x => mk[x] = 1); }
      total += mk.reduce((s, x) => s + x, 0); smoothWeightsTopo(g, iters, alpha, mk); } return total; });
  M.root.updateMatrixWorld(true); return `thả lỏng trọng số ${total} đỉnh quanh cạnh giãn`; }
