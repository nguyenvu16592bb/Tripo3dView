// Sync 4 sources (Mixamo = locked standard, Tripo, Meshy, Hunyuan) into ONE file on the Mixamo skeleton.
//  • The Mixamo reference bytes are stored once with a SHA-256 and are NEVER modified (every use re-parses a fresh copy).
//  • Each other source mesh is conformed to the Mixamo bind pose (bone directions), baked, rebound to the Mixamo skeleton
//    with weights remapped by bone name (exact Mixamo name → canonical humanoid name → nearest mapped ancestor).
//    Unrigged meshes (typical Hunyuan3D output) are auto-rigged first.
//  • Each source's animations are retargeted onto the Mixamo skeleton and prefixed with the source name.
import * as THREE from 'three';
import { S, idb, log, emit } from './core.js';
import { parseFile, analyze, buildAutoRig, SAN, setModel } from './model.js';
import { detectMap, normName } from './bones.js';
import { charFrame, retarget, storeRest, toRest, addClip, rebuildMixer, selectClip } from './anim.js';

export const KINDS = { mixamo: 'Mixamo (chuẩn)', tripo: 'Tripo.ai', meshy: 'Meshy.ai', hunyuan: 'Hunyuan3D' };
export const U = { ref: null, locked: true, slots: { tripo: null, meshy: null, hunyuan: null }, result: null, report: [] };

export async function sha256(bytes) { const h = await crypto.subtle.digest('SHA-256', bytes); return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join(''); }

export async function restore() {
  const r = await idb.get('kv', 'mixamoRef').catch(() => null); if (r) { U.ref = r; U.locked = r.locked !== false; }
  return U.ref;
}
/** Set the Mixamo reference. Refuses to replace a locked reference unless force=true. */
export async function setRef(name, buf, force = false) {
  if (U.ref && U.locked && !force) throw new Error('🔒 File Mixamo chuẩn đang khoá. Mở khoá trước khi thay.');
  const bytes = new Uint8Array(buf.slice(0));
  const { root } = await parseFile(name, bytes.buffer.slice(0)); const M = analyze(root, name, name.split('.').pop());
  const mix = M.bones.filter(b => /^mixamorig/i.test(b.name)).length;
  if (!M.skinned.length) throw new Error('File chuẩn phải là model đã skin (có mesh + xương)');
  if (mix < 15) throw new Error(`File chuẩn phải dùng tên xương Mixamo (mixamorig…). Chỉ thấy ${mix} xương Mixamo.`);
  U.ref = { name, bytes, sha: await sha256(bytes), t: Date.now(), bones: M.bones.length, locked: true }; U.locked = true;
  await idb.put('kv', 'mixamoRef', U.ref);
  log(`🔒 Mixamo chuẩn: ${name} · ${M.bones.length} xương · SHA-256 ${U.ref.sha.slice(0, 16)}…`, 'o');
  return U.ref;
}
export async function setLocked(v) { if (!U.ref) return; U.locked = v; U.ref.locked = v; await idb.put('kv', 'mixamoRef', U.ref); log(v ? '🔒 Đã khoá file Mixamo chuẩn' : '🔓 Đã mở khoá file Mixamo chuẩn', v ? 'o' : 'w'); }
export async function verifyRef() {
  if (!U.ref) return { ok: false, msg: 'Chưa có file Mixamo chuẩn' };
  const now = await sha256(U.ref.bytes); const stored = await idb.get('kv', 'mixamoRef');
  const ok = now === U.ref.sha && stored && stored.sha === U.ref.sha;
  return { ok, msg: ok ? `File chuẩn nguyên vẹn (SHA-256 ${now.slice(0, 16)}…)` : `CẢNH BÁO: SHA-256 khác (${now.slice(0, 16)}… ≠ ${U.ref.sha.slice(0, 16)}…)` };
}
async function freshRef() { const { root, animations } = await parseFile(U.ref.name, U.ref.bytes.buffer.slice(0)); const M = analyze(root, U.ref.name.replace(/\.\w+$/, ''), U.ref.name.split('.').pop()); storeRest(M.bones); return { M, animations }; }

export async function setSlot(kind, name, buf) {
  const bytes = new Uint8Array(buf.slice(0)); const { root, animations } = await parseFile(name, bytes.buffer.slice(0)); const M = analyze(root, name, name.split('.').pop());
  const { canon } = detectMap(M.bones.map(b => b.name)); const rigged = M.skinned.length > 0 && Object.keys(canon).length >= 12;
  let tris = 0; for (const m of M.meshes) tris += (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3;
  U.slots[kind] = { name, bytes, info: { meshes: M.meshes.length, tris: Math.round(tris), bones: M.bones.length, mapped: Object.keys(canon).length, mixamoNames: M.bones.filter(b => /^mixamorig/i.test(b.name)).length, rigged, clips: animations.map(a => a.name) } };
  return U.slots[kind];
}
export const clearSlot = kind => { U.slots[kind] = null; };

// ---------- geometry helpers ----------
function bindRootMatrices(M) { // bone -> bind matrix in root space (from boneInverses), falls back to rest world
  M.root.updateMatrixWorld(true); const rootInv = new THREE.Matrix4().copy(M.root.matrixWorld).invert(); const out = new Map(); const byName = new Map(M.bones.map(b => [b.name, b]));
  for (const m of M.skinned) { const toRoot = new THREE.Matrix4().multiplyMatrices(rootInv, m.matrixWorld); const ib = m.bindMatrix.clone().invert();
    m.skeleton.bones.forEach((b, i) => { const k = byName.get(b.name); if (k && !out.has(k)) out.set(k, toRoot.clone().multiply(ib).multiply(m.skeleton.boneInverses[i].clone().invert())); }); }
  for (const b of M.bones) if (!out.has(b)) out.set(b, new THREE.Matrix4().multiplyMatrices(rootInv, b.matrixWorld));
  return out;
}
const posOf = m => new THREE.Vector3().setFromMatrixPosition(m);
function boneMapper(src, ref) {
  const refBy = new Map(ref.bones.map(b => [SAN(b.name), b])); const refCanon = detectMap(ref.bones.map(b => b.name)).canon; const srcCanon = detectMap(src.bones.map(b => b.name)).canon;
  const inv = Object.fromEntries(Object.entries(srcCanon).map(([k, v]) => [v, k])); const refBone = n => ref.bones.find(b => b.name === n);
  const direct = b => refBy.get(SAN(b.name)) || refBy.get(SAN('mixamorig' + b.name.replace(/^.*[:|]/, ''))) || (inv[b.name] && refBone(refCanon[inv[b.name]])) || null;
  return b => { let p = b; while (p) { const r = p.isBone ? direct(p) : null; if (r) return { ref: r, exact: p === b }; p = p.parent; } return { ref: refBone(refCanon.hips) || ref.bones[0], exact: false }; };
}

/** Pose src so that every matched bone points like the reference bind pose (swing only), in canonical character space */
function conformPose(src, ref, refBind) {
  toRest(src.bones); src.root.updateMatrixWorld(true);
  const Fs = charFrame(src.root, src.bones), Fr = charFrame(ref.root, ref.bones);
  const FsI = Fs.clone().invert(), FrI = Fr.clone().invert();
  const map = boneMapper(src, ref); const srcInv = new THREE.Matrix4();
  const refDir = (a, b) => posOf(refBind.get(b)).sub(posOf(refBind.get(a))).applyQuaternion(FrI).normalize();
  let aimed = 0;
  const order = []; (function dfs(o) { if (o.isBone) order.push(o); o.children.forEach(dfs); })(src.root);
  for (const b of order) {
    const m = map(b); if (!m.exact) continue;
    const kid = b.children.find(c => c.isBone && map(c).exact && map(c).ref !== m.ref && map(c).ref.parent === m.ref) || b.children.find(c => c.isBone && map(c).exact && map(c).ref !== m.ref);
    if (!kid) continue; if (/hips|pelvis/i.test(normName(b.name)) && /hips/i.test(normName(m.ref.name))) { /* keep pelvis; torso aimed by spine */ }
    src.root.updateMatrixWorld(true); srcInv.copy(src.root.matrixWorld).invert();
    const pw = p => new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().multiplyMatrices(srcInv, p.matrixWorld)).applyQuaternion(FsI);
    const cur = pw(kid).sub(pw(b)).normalize(); const want = refDir(m.ref, map(kid).ref); if (cur.lengthSq() < 1e-10 || want.lengthSq() < 1e-10) continue;
    const swingC = new THREE.Quaternion().setFromUnitVectors(cur, want); // canonical space
    const rq = src.root.getWorldQuaternion(new THREE.Quaternion()); const swingW = rq.clone().multiply(Fs).multiply(swingC).multiply(FsI).multiply(rq.clone().invert()); // → world
    const bw = b.getWorldQuaternion(new THREE.Quaternion()); const nw = swingW.multiply(bw);
    const pwq = b.parent.getWorldQuaternion(new THREE.Quaternion()); b.quaternion.copy(pwq.invert().multiply(nw)); b.updateMatrixWorld(true); aimed++;
  }
  src.root.updateMatrixWorld(true); return { aimed, Fs, Fr, map };
}

function conformAndBind(kind, src, ref, refMesh, refBind, fit = true) {
  const { aimed, Fs, Fr, map } = conformPose(src, ref, refBind);
  const FsI = Fs.clone().invert(); src.root.updateMatrixWorld(true); const srcInv = new THREE.Matrix4().copy(src.root.matrixWorld).invert();
  // scale & offset: hips height above lowest ankle
  const sc = detectMap(src.bones.map(b => b.name)).canon, rc = detectMap(ref.bones.map(b => b.name)).canon;
  const sb = n => src.bones.find(b => b.name === n), rb = n => ref.bones.find(b => b.name === n);
  const sP = b => new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().multiplyMatrices(srcInv, b.matrixWorld)).applyQuaternion(FsI);
  const rP = b => posOf(refBind.get(b)).applyQuaternion(Fr.clone().invert());
  const sh = sP(sb(sc.hips)), rh = rP(rb(rc.hips));
  const sF = Math.min(...['lFoot', 'rFoot'].filter(k => sc[k]).map(k => sP(sb(sc[k])).y)), rF = Math.min(...['lFoot', 'rFoot'].filter(k => rc[k]).map(k => rP(rb(rc[k])).y));
  let k = (rh.y - rF) / (sh.y - sF); if (!Number.isFinite(k) || k <= 0) k = 1;
  const toRefMesh = new THREE.Matrix4().multiplyMatrices(new THREE.Matrix4().copy(ref.root.matrixWorld).invert(), refMesh.matrixWorld).invert(); // ref root → refMesh local
  const refIdx = new Map(refMesh.skeleton.bones.map((b, i) => [b.name, i])); const refIdxOf = b => refIdx.get(b.name) ?? refMesh.skeleton.bones.findIndex(x => x.name === b.name);
  const out = []; const v = new THREE.Vector3(), nv = new THREE.Vector3(); const tmp = new THREE.Matrix4(), m3 = new THREE.Matrix3();
  const norm = p => p.applyQuaternion(FsI).sub(sh).multiplyScalar(k).add(rh); // src root space → canonical, scaled & aligned to ref hips
  // per-bone proportion fit: move each body part onto the reference joint and stretch it along the bone to the reference bone length
  const fitOf = new Map(); const refCanonInv = Object.fromEntries(Object.entries(rc).map(([kk, vv]) => [vv, kk]));
  const STRETCH = new Set(['hips', 'spine', 'spine1', 'spine2', 'lShoulder', 'rShoulder', 'lArm', 'lForeArm', 'rArm', 'rForeArm', 'lUpLeg', 'lLeg', 'rUpLeg', 'rLeg']);
  if (fit) for (const b of src.bones) {
    const mm = map(b); const os = norm(new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().multiplyMatrices(srcInv, b.matrixWorld))); const orr = rP(mm.ref);
    let d = null, ratio = 1;
    if (mm.exact) { const kid = b.children.find(c => c.isBone && map(c).exact && map(c).ref.parent === mm.ref);
      if (kid) { const ok = norm(new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().multiplyMatrices(srcInv, kid.matrixWorld))); const Ls = ok.distanceTo(os), Lr = rP(map(kid).ref).distanceTo(orr);
        if (Ls > 1e-6 && Lr > 1e-6) { d = ok.sub(os).normalize(); ratio = THREE.MathUtils.clamp(Lr / Ls, 0.25, 4); } } }
    const ck = refCanonInv[mm.ref.name];
    let uni = 1; // head: uniform scale (clamped) instead of stretching; hands/feet/fingers/hair: move only
    if (!STRETCH.has(ck)) { d = null; ratio = 1; }
    fitOf.set(b, { os, orr, d, ratio, uni, exact: mm.exact });
  }
  const fitAnc = b => { let p = b; while (p && !(fitOf.get(p)?.exact)) p = p.parent?.isBone ? p.parent : null; return fitOf.get(p || b); };
  const fv = new THREE.Vector3(), acc = new THREE.Vector3(), tv = new THREE.Vector3();
  for (const m of src.skinned) {
    const g = m.geometry, n = g.attributes.position.count; const toRoot = new THREE.Matrix4().multiplyMatrices(srcInv, m.matrixWorld);
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
    m.skeleton.update(); const bm = m.skeleton.boneMatrices; const SI = g.attributes.skinIndex, SW = g.attributes.skinWeight, NA = g.attributes.normal;
    const remap = m.skeleton.bones.map(b => refIdxOf(map(b).ref)); const fits = m.skeleton.bones.map(b => fitAnc(src.bones.find(x => x.name === b.name) || b));
    for (let i = 0; i < n; i++) {
      m.getVertexPosition(i, v); norm(v.applyMatrix4(toRoot));
      if (fit) { acc.set(0, 0, 0); let wsum = 0;
        for (let c = 0; c < 4; c++) { const w = SW.getComponent(i, c); if (!w) continue; const F = fits[SI.getComponent(i, c)]; if (!F) continue;
          tv.copy(v).sub(F.os); if (F.d) tv.addScaledVector(F.d, (F.ratio - 1) * tv.dot(F.d)); if (F.uni !== 1) tv.multiplyScalar(F.uni); acc.addScaledVector(tv.add(F.orr), w); wsum += w; }
        if (wsum > 0) v.copy(acc.divideScalar(wsum)); }
      v.applyQuaternion(Fr).applyMatrix4(toRefMesh);
      pos.set([v.x, v.y, v.z], i * 3);
      if (NA) { nv.set(0, 0, 0); for (let c = 0; c < 4; c++) { const w = SW.getComponent(i, c); if (!w) continue; tmp.fromArray(bm, SI.getComponent(i, c) * 16).premultiply(m.bindMatrixInverse).multiply(m.bindMatrix);
          nv.addScaledVector(new THREE.Vector3().fromBufferAttribute(NA, i).applyMatrix3(m3.setFromMatrix4(tmp)), w); }
        nv.transformDirection(toRoot).applyQuaternion(FsI).applyQuaternion(Fr).transformDirection(toRefMesh); nor.set([nv.x, nv.y, nv.z], i * 3); }
      const accW = new Map(); for (let c = 0; c < 4; c++) { const w = SW.getComponent(i, c); if (w > 0) { const r = remap[SI.getComponent(i, c)]; accW.set(r, (accW.get(r) || 0) + w); } }
      const top = [...accW.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4); const s = top.reduce((a, x) => a + x[1], 0) || 1;
      for (let c = 0; c < 4; c++) { si[i * 4 + c] = top[c]?.[0] ?? 0; sw[i * 4 + c] = top[c] ? top[c][1] / s : 0; }
    }
    const ng = new THREE.BufferGeometry(); ng.setAttribute('position', new THREE.BufferAttribute(pos, 3)); if (NA) ng.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); else ng.computeVertexNormals();
    for (const a of ['uv', 'uv1', 'color']) if (g.attributes[a]) ng.setAttribute(a, g.attributes[a]); if (g.index) ng.setIndex(g.index); for (const gr of g.groups) ng.addGroup(gr.start, gr.count, gr.materialIndex);
    ng.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4)); ng.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
    const sm = new THREE.SkinnedMesh(ng, m.material); sm.name = `${KINDS[kind].replace(/\W+/g, '')}_${m.name || 'Body'}`; sm.userData.variant = kind;
    sm.position.copy(refMesh.position); sm.quaternion.copy(refMesh.quaternion); sm.scale.copy(refMesh.scale); refMesh.parent.add(sm);
    sm.bind(refMesh.skeleton, refMesh.bindMatrix.clone()); sm.frustumCulled = false; out.push(sm);
  }
  return { meshes: out, aimed, scale: k };
}

/**
 * Build the unified model. opts: {meshes:true, anims:true, body:'adult'}
 * Returns {model, clips, report}
 */
export async function syncAll(opts = {}, progress = () => { }) {
  if (!U.ref) throw new Error('Chưa đặt file Mixamo chuẩn');
  const v0 = await verifyRef(); if (!v0.ok) throw new Error(v0.msg);
  const R = []; const add = (level, msg) => R.push({ level, msg });
  const { M: ref, animations: refAnims } = await freshRef(); ref.name = 'Unified_' + ref.name; ref.lockedSkeleton = true; ref.format = 'glb';
  add('pass', `Mixamo chuẩn 🔒 ${U.ref.name}: ${ref.bones.length} xương, SHA-256 ${U.ref.sha.slice(0, 16)}… (không bị sửa)`);
  const refMesh = ref.skinned[0]; refMesh.userData.variant = 'mixamo'; ref.skinned.forEach(m => m.userData.variant = 'mixamo');
  const refBind = bindRootMatrices(ref);
  const clips = refAnims.map(c => { c.name = 'Mixamo_' + c.name; return { clip: c, src: 'mixamo' }; });
  const variants = { mixamo: ref.skinned.slice() };
  let step = 0; const total = Object.values(U.slots).filter(Boolean).length || 1;
  for (const [kind, slot] of Object.entries(U.slots)) {
    if (!slot) { add('warn', `${KINDS[kind]}: chưa có file`); continue; }
    progress(++step / (total + 1), KINDS[kind]);
    try {
      const { root, animations } = await parseFile(slot.name, slot.bytes.buffer.slice(0)); let src = analyze(root, slot.name, slot.name.split('.').pop()); storeRest(src.bones);
      if (!slot.info.rigged) { if (!src.meshes.length) throw new Error('không có mesh'); src = buildAutoRig(src, 'mixamo', opts.body || 'adult', 2); storeRest(src.bones); add('pass', `${KINDS[kind]}: mesh chưa rig → auto-rig heuristic ${src.bones.length} xương`); }
      if (opts.meshes !== false) {
        const r = conformAndBind(kind, src, ref, refMesh, refBind, opts.fit !== false); variants[kind] = r.meshes; ref.meshes.push(...r.meshes); ref.skinned.push(...r.meshes);
        add('pass', `${KINDS[kind]}: ${r.meshes.length} mesh gắn vào khung Mixamo (ép tư thế ${r.aimed} xương, tỉ lệ ${r.scale.toFixed(3)}${opts.fit !== false ? ', khớp tỉ lệ khung chuẩn' : ''})`);
      }
      if (opts.anims !== false && animations.length) {
        toRest(src.bones); toRest(ref.bones);
        for (const a of animations) { if (!a.tracks.length || !(a.duration > 0)) continue; const rt = retarget({ name: a.name, clip: a, rig: { root: src.root, bones: src.bones } }, ref, opts.fps || 30); rt.clip.name = `${KINDS[kind].replace(/\W+/g, '')}_${a.name}`; clips.push({ clip: rt.clip, src: kind }); }
        add('pass', `${KINDS[kind]}: ${animations.length} clip retarget sang khung Mixamo`);
      } else if (opts.anims !== false) add('warn', `${KINDS[kind]}: file không có animation`);
    } catch (e) { add('fail', `${KINDS[kind]}: ${e.message}`); log(e.stack || e.message, 'e'); }
  }
  toRest(ref.bones);
  // lock check: skeleton identical to a fresh parse of the reference
  const chk = await compareToRef(ref); R.push(...chk);
  U.result = { model: ref, clips, variants }; U.report = R;
  return U.result;
}

/** Compare a model's skeleton (names, hierarchy, bind pose) with a fresh parse of the locked reference */
export async function compareToRef(model) {
  const R = []; const { M: ref } = await freshRef(); const a = bindRootMatrices(ref), b = bindRootMatrices(model);
  const nm = x => SAN(x.name).replace(/^mixamorig\d*_?/i, 'mixamorig');
  const mb = new Map(model.bones.map(x => [nm(x), x])); let miss = 0, moved = 0, par = 0, maxd = 0;
  const H = (() => { const ys = [...a.values()].map(m => posOf(m).y); return (Math.max(...ys) - Math.min(...ys)) || 1; })();
  const toRefUnits = (() => { const ys = [...b.values()].map(m => posOf(m).y); const h2 = (Math.max(...ys) - Math.min(...ys)) || 1; return H / h2; })();
  for (const rb of ref.bones) { const x = mb.get(nm(rb)); if (!x) { miss++; continue; }
    if ((rb.parent?.isBone ? nm(rb.parent) : null) !== (x.parent?.isBone ? nm(x.parent) : null)) par++;
    const d = posOf(a.get(rb)).distanceTo(posOf(b.get(x)).multiplyScalar(toRefUnits)) / H; maxd = Math.max(maxd, d); if (d > 1e-3) moved++; }
  const extra = model.bones.length - (ref.bones.length - miss);
  R.push({ level: miss ? 'fail' : 'pass', msg: `Tên xương Mixamo: ${ref.bones.length - miss}/${ref.bones.length} giữ nguyên${extra > 0 ? ` (+${extra} xương thêm)` : ''}` });
  R.push({ level: par ? 'fail' : 'pass', msg: `Cấu trúc cha-con: ${par ? par + ' xương khác' : 'giống hệt'}` });
  R.push({ level: moved ? 'fail' : 'pass', msg: `Bind pose: ${moved ? moved + ' xương lệch' : 'khớp'} (lệch lớn nhất ${(maxd * 100).toFixed(4)}% chiều cao)` });
  const v = await verifyRef(); R.push({ level: v.ok ? 'pass' : 'fail', msg: v.msg });
  return R;
}

export function applyResult() {
  const r = U.result; if (!r) throw new Error('Chưa đồng bộ');
  S.clips = []; S.curClip = null; setModel(r.model); rebuildMixer();
  for (const c of r.clips) addClip(c.clip, { source: 'sync:' + c.src, rig: { root: r.model.root, bones: r.model.bones } });
  if (S.clips[0]) selectClip(S.clips[0].id, true);
  emit('clips');
}
export function showVariant(kind, on) { const r = U.result; if (!r) return; for (const m of r.variants[kind] || []) m.visible = on; }
