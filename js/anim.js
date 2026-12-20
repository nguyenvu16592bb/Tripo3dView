// Animation: library, playback, timeline, clip ops, analysis & repair, retargeting, sequencer
import * as THREE from 'three';
import { S, $, emit, on, log, history, toast, esc, idb } from './core.js';
import { V } from './viewport.js';
import { detectMap, normName } from './bones.js';

export const A = { mixer: null, action: null, time: 0, playing: false, speed: 1, loop: true, inT: null, outT: null, seqMode: false, seqIdx: 0, seqActions: [], fade: 0.25 };
let clipSeq = 0;

// ---------- rest pose helpers ----------
export function storeRest(bones) { for (const b of bones) if (!b.userData.rest) b.userData.rest = { p: b.position.clone(), q: b.quaternion.clone(), s: b.scale.clone() }; }
export function toRest(bones) { for (const b of bones) { const r = b.userData.rest; if (r) { b.position.copy(r.p); b.quaternion.copy(r.q); b.scale.copy(r.s); } } }
export function stripRig(root) { // keep bones only (source rig for retargeting)
  const rm = []; root.traverse(o => { if (o.isMesh || o.isLight || o.isCamera) rm.push(o); }); rm.forEach(o => o.removeFromParent());
  const bones = []; root.traverse(o => { if (o.isBone && !(o.parent?.isBone && o.parent.name === o.name)) bones.push(o); }); storeRest(bones); return { root, bones };
}

// ---------- Library ----------
export function addClip(clip, { source = 'import', rig = null, fps = 30, select = false } = {}) {
  const it = { id: 'c' + (++clipSeq) + '_' + Date.now().toString(36), name: clip.name || 'clip', clip, source, rig, fps };
  S.clips.push(it); emit('clips'); if (select) selectClip(it.id); return it;
}
const libSnap = () => ({ list: S.clips.map(c => [c, c.clip, c.name]), cur: S.curClip });
const libRestore = st => { S.clips = st.list.map(([c, clip, name]) => { c.clip = clip; c.name = name; return c; }); S.curClip = st.cur; emit('clips'); selectClip(S.curClip, true); };
export function libCmd(label, fn) { const a = libSnap(); const r = fn(); const b = libSnap(); history.push({ label, undo: () => libRestore(a), redo: () => libRestore(b) }); emit('clips'); return r; }
export const curItem = () => S.clips.find(c => c.id === S.curClip);
export function clipMatchesModel(clip, model = S.model) {
  if (!model) return 0; const names = new Set(); model.root.traverse(o => names.add(o.name));
  let hit = 0; for (const t of clip.tracks) if (names.has(t.name.slice(0, t.name.lastIndexOf('.')).replace(/^\.bones\[(.+)\]$/, '$1'))) hit++;
  return clip.tracks.length ? hit / clip.tracks.length : 0;
}

// ---------- Playback ----------
export function rebuildMixer() {
  stopAll(); A.mixer = S.model ? new THREE.AnimationMixer(S.model.root) : null; A.action = null;
  if (S.model) storeRest(S.model.bones);
}
function stopAll() { if (A.mixer) { A.mixer.stopAllAction(); A.mixer.uncacheRoot(A.mixer.getRoot()); } if (S.model) toRest(S.model.bones); A.seqMode = false; }
export function selectClip(id, silent) {
  S.curClip = id; const it = curItem(); A.inT = A.outT = null;
  if (!A.mixer || !it) { emit('clipSel'); return; }
  A.mixer.stopAllAction(); toRest(S.model.bones);
  const match = clipMatchesModel(it.clip);
  if (match < 0.3 && !silent) toast(`Clip "${it.name}" chỉ khớp ${Math.round(match * 100)}% xương — hãy Retarget sang model`, 'err');
  A.action = A.mixer.clipAction(it.clip); A.action.play(); A.time = 0; applyTime(); emit('clipSel');
}
export function applyTime() { if (!A.action) return; A.action.time = A.time; A.action.enabled = true; A.mixer.update(0); }
export function setPlaying(p) { A.playing = p; $('#tlPlay').textContent = p ? '❚❚' : '▶'; }
export function step(frames) { const it = curItem(); if (!it) return; setPlaying(false); A.time = Math.max(0, Math.min(it.clip.duration, Math.round(A.time * S.fps + frames) / S.fps)); applyTime(); }
export function frameHook(dt) {
  if (!A.mixer || A.live) return;
  if (A.seqMode) return seqTick(dt);
  const it = curItem(); if (!it || !A.action) return;
  if (A.playing) {
    const a = A.inT ?? 0, b = A.outT ?? it.clip.duration; A.time += dt * A.speed;
    if (A.time > b) { if (A.loop) A.time = a + (A.time - b) % Math.max(1e-3, b - a); else { A.time = b; setPlaying(false); } }
    applyTime();
  }
  drawTimeline();
}

// ---------- Sequencer ----------
export function seqStart() {
  const items = S.seq.map(id => S.clips.find(c => c.id === id)).filter(Boolean);
  if (!items.length || !A.mixer) return toast('Chuỗi clip trống');
  A.mixer.stopAllAction(); toRest(S.model.bones);
  A.seqActions = items.map(it => { const a = A.mixer.clipAction(it.clip); a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; a.reset(); return a; });
  A.seqIdx = 0; A.seqActions[0].play(); A.seqMode = true; A.nextStarted = false; setPlaying(true); log('Phát chuỗi ' + items.length + ' clip (crossfade ' + A.fade + 's)');
}
function seqTick(dt) {
  if (!A.playing) return; A.mixer.update(dt * A.speed);
  const cur = A.seqActions[A.seqIdx]; const d = cur.getClip().duration;
  if (!A.nextStarted && cur.time >= d - A.fade) {
    const nx = A.seqActions[A.seqIdx + 1];
    if (nx) { nx.reset().play(); cur.crossFadeTo(nx, A.fade, false); A.nextStarted = true; }
    else if (cur.time >= d - 1e-3) { if (A.loop) { A.seqActions.forEach(a => a.stop()); A.seqIdx = 0; A.seqActions[0].reset().play(); } else { setPlaying(false); A.seqMode = false; } }
  }
  if (A.nextStarted && cur.time >= d - 1e-3) { A.seqIdx++; A.nextStarted = false; }
  drawTimeline();
}

// ---------- Clip operations (non-destructive: new clip version) ----------
const sampleVals = (t, i) => t.values.slice(i * t.getValueSize(), (i + 1) * t.getValueSize());
export function reverseClip(clip) {
  const d = clip.duration; const tracks = clip.tracks.map(t => {
    const n = t.times.length, vs = t.getValueSize(); const times = new Float32Array(n), vals = new Float32Array(t.values.length);
    for (let i = 0; i < n; i++) { times[i] = d - t.times[n - 1 - i]; vals.set(sampleVals(t, n - 1 - i), i * vs); }
    return new t.constructor(t.name, times, vals, t.getInterpolation());
  });
  return new THREE.AnimationClip(clip.name + '_rev', d, tracks);
}
export function trimClip(clip, a, b, fps) { const c = THREE.AnimationUtils.subclip(clip, clip.name + '_trim', Math.round(a * fps), Math.round(b * fps), fps); return c; }
export function speedClip(clip, k) { const c = clip.clone(); c.name = clip.name + '_x' + k; c.tracks.forEach(t => t.scale(1 / k)); c.duration = clip.duration / k; return c; }
export function setInterp(clip, mode) { const m = { smooth: THREE.InterpolateSmooth, linear: THREE.InterpolateLinear, step: THREE.InterpolateDiscrete }[mode]; clip.tracks.forEach(t => { if (!(t instanceof THREE.QuaternionKeyframeTrack && mode === 'smooth')) t.setInterpolation(m); }); }

/** Insert/replace a key for a bone at time t using current local transform */
export function keyBone(clip, bone, t, withPos) {
  const put = (prop, val, Ctor) => {
    let tr = clip.tracks.find(x => x.name === bone.name + '.' + prop);
    if (!tr) { tr = new Ctor(bone.name + '.' + prop, [t], val); clip.tracks.push(tr); return; }
    const vs = tr.getValueSize(); const times = [...tr.times]; const vals = [...tr.values]; const eps = 0.5 / 60;
    let i = times.findIndex(x => Math.abs(x - t) < eps);
    if (i >= 0) vals.splice(i * vs, vs, ...val); else { i = times.findIndex(x => x > t); if (i < 0) i = times.length; times.splice(i, 0, t); vals.splice(i * vs, 0, ...val); }
    const nt = new Ctor(tr.name, times, vals, tr.getInterpolation()); clip.tracks[clip.tracks.indexOf(tr)] = nt;
  };
  put('quaternion', bone.quaternion.toArray(), THREE.QuaternionKeyframeTrack);
  if (withPos) put('position', bone.position.toArray(), THREE.VectorKeyframeTrack);
  clip.resetDuration(); if (clip.duration < t) clip.duration = t;
}
export function deleteKeys(clip, t, boneName, fps) {
  let n = 0; const eps = 0.5 / fps;
  clip.tracks = clip.tracks.map(tr => {
    if (boneName && !tr.name.startsWith(boneName + '.')) return tr;
    const vs = tr.getValueSize(); const keep = [...tr.times.keys()].filter(i => Math.abs(tr.times[i] - t) >= eps);
    if (keep.length === tr.times.length || keep.length === 0) return tr; n += tr.times.length - keep.length;
    return new tr.constructor(tr.name, keep.map(i => tr.times[i]), keep.flatMap(i => [...sampleVals(tr, i)]), tr.getInterpolation());
  });
  return n;
}

// ---------- Sampling helpers ----------
function sampleClip(clip, root, fps, fn) {
  const mixer = new THREE.AnimationMixer(root); const act = mixer.clipAction(clip); act.play();
  const n = Math.max(2, Math.round(clip.duration * fps) + 1);
  for (let f = 0; f < n; f++) { act.time = Math.min(clip.duration, f / fps); mixer.update(0); root.updateMatrixWorld(true); fn(f, act.time, n); }
  act.stop(); mixer.uncacheRoot(root);
}

// ---------- Analysis ----------
export function analyzeClip(it, model = S.model) {
  const R = []; const add = (level, msg) => R.push({ level, msg }); const clip = it.clip; const fps = S.fps;
  add('pass', `Clip "${clip.name}": ${clip.duration.toFixed(2)}s, ${clip.tracks.length} track, ~${Math.round(clip.duration * fps)} frame @${fps}`);
  let nan = 0; for (const t of clip.tracks) for (const v of t.values) if (!Number.isFinite(v)) nan++;
  nan ? add('fail', `${nan} giá trị NaN/Infinity`) : add('pass', 'Không có NaN');
  let flips = 0, flipTracks = 0; for (const t of clip.tracks) if (t instanceof THREE.QuaternionKeyframeTrack) { let f = 0; const v = t.values; for (let i = 4; i < v.length; i += 4) if (v[i] * v[i - 4] + v[i + 1] * v[i - 3] + v[i + 2] * v[i - 2] + v[i + 3] * v[i - 1] < 0) f++; if (f) { flips += f; flipTracks++; } }
  flips ? add('warn', `${flips} lần đảo dấu quaternion trên ${flipTracks} track (sửa: Quaternion continuity)`) : add('pass', 'Quaternion liên tục');
  const match = clipMatchesModel(clip, model);
  if (match < 0.5) { add(match < 0.2 ? 'fail' : 'warn', `Chỉ ${Math.round(match * 100)}% track khớp xương của model — cần Retarget`); return R; }
  add('pass', `${Math.round(match * 100)}% track khớp xương model`);
  const bones = model.bones; const { canon } = detectMap(bones.map(b => b.name)); const byName = Object.fromEntries(bones.map(b => [b.name, b]));
  const root = model.root; const H = (() => { const bx = new THREE.Box3().setFromObject(root); return (bx.max.y - bx.min.y) || 1; })();
  const inv = new THREE.Matrix4(); const p = new THREE.Vector3();
  const feet = ['lFoot', 'rFoot', 'lToe', 'rToe'].map(k => byName[canon[k]]).filter(Boolean);
  const qs = bones.map(() => []); const fpos = feet.map(() => []);
  sampleClip(clip, root, fps, () => {
    inv.copy(root.matrixWorld).invert();
    bones.forEach((b, i) => qs[i].push(b.quaternion.clone()));
    feet.forEach((b, i) => { b.getWorldPosition(p).applyMatrix4(inv); fpos[i].push(p.clone()); });
  });
  toRest(bones); applyTime();
  // jitter = high-frequency oscillation: angular velocity reverses direction two frames in a row (zig-zag), not just fast motion
  const jit = [];
  bones.forEach((b, i) => { const q = qs[i]; let bad = 0; const vel = [];
    for (let f = 1; f < q.length; f++) { const d = q[f].clone().multiply(q[f - 1].clone().invert()); if (d.w < 0) { d.x = -d.x; d.y = -d.y; d.z = -d.z; d.w = -d.w; } const ang = 2 * Math.acos(Math.min(1, d.w)); const ax = new THREE.Vector3(d.x, d.y, d.z); vel.push(ax.lengthSq() > 1e-12 ? ax.normalize().multiplyScalar(ang) : ax); }
    const th = THREE.MathUtils.degToRad(1.5);
    for (let f = 2; f < vel.length; f++) { const a = vel[f - 2], b2 = vel[f - 1], c = vel[f]; if (a.length() > th && b2.length() > th && c.length() > th && a.dot(b2) < 0 && b2.dot(c) < 0) bad++; }
    if (bad > 0) jit.push([b.name, bad]); });
  // loop
  let maxLoop = 0; bones.forEach((b, i) => { const q = qs[i]; if (q.length > 1) maxLoop = Math.max(maxLoop, q[0].angleTo(q[q.length - 1])); });
  const lp = THREE.MathUtils.radToDeg(maxLoop); lp > 5 ? add('warn', `Loop không khớp: frame đầu/cuối lệch tới ${lp.toFixed(1)}° (sửa: Loop blend)`) : add('pass', `Loop khớp (lệch ${lp.toFixed(1)}°)`);
  if (feet.length) {
    let minY = Infinity; fpos.forEach(a => a.forEach(v => minY = Math.min(minY, v.y)));
    const ground = 0; // model root space, feet expected at y≈0
    if (minY < ground - 0.01 * H) add('fail', `Chân xuyên đất ${((ground - minY) / H * 100).toFixed(1)}% chiều cao (sửa: Ground fix)`);
    else if (minY > ground + 0.06 * H) add('warn', `Chân lơ lửng ${((minY - ground) / H * 100).toFixed(1)}% chiều cao (sửa: Ground fix)`); else add('pass', 'Chân chạm đất hợp lý');
    let slide = 0; fpos.forEach(a => { for (let f = 1; f < a.length; f++) { const lo = a[f].y < minY + 0.03 * H && a[f - 1].y < minY + 0.03 * H; const hs = Math.hypot(a[f].x - a[f - 1].x, a[f].z - a[f - 1].z) * fps; if (lo && hs > 0.25 * H) slide++; } });
    slide > 2 ? add('warn', `Trượt chân ~${slide} frame (bàn chân chạm đất nhưng vẫn di chuyển ngang)`) : add('pass', 'Không trượt chân đáng kể');
  } else add('warn', 'Không tìm thấy xương bàn chân để kiểm tra chạm đất');
  return R;
}

// ---------- Repairs ----------
export function fixContinuity(clip) { const c = clip.clone(); c.name = clip.name + '_cont'; for (const t of c.tracks) if (t instanceof THREE.QuaternionKeyframeTrack) { const v = t.values; for (let i = 4; i < v.length; i += 4) if (v[i] * v[i - 4] + v[i + 1] * v[i - 3] + v[i + 2] * v[i - 2] + v[i + 3] * v[i - 1] < 0) for (let k = 0; k < 4; k++) v[i + k] *= -1; } return c; }
/** Resample to fps, then smooth with moving average (window w frames) */
export function smoothClip(clip, w = 2, fps = S.fps) {
  const c = fixContinuity(clip); c.name = clip.name + '_smooth';
  c.tracks = c.tracks.map(t => {
    const n = Math.max(2, Math.round(clip.duration * fps) + 1); const vs = t.getValueSize(); const it = t.createInterpolant(); const times = new Float32Array(n); const raw = new Float32Array(n * vs);
    for (let f = 0; f < n; f++) { times[f] = Math.min(clip.duration, f / fps); raw.set(it.evaluate(times[f]), f * vs); }
    if (t.times.length < 3) return t;
    const out = new Float32Array(raw.length);
    for (let f = 0; f < n; f++) { const acc = new Float32Array(vs); let cnt = 0; for (let k = -w; k <= w; k++) { const j = Math.min(n - 1, Math.max(0, f + k)); const wt = w + 1 - Math.abs(k); for (let q = 0; q < vs; q++) acc[q] += raw[j * vs + q] * wt; cnt += wt; }
      for (let q = 0; q < vs; q++) out[f * vs + q] = acc[q] / cnt;
      if (t instanceof THREE.QuaternionKeyframeTrack) { const l = Math.hypot(out[f * 4], out[f * 4 + 1], out[f * 4 + 2], out[f * 4 + 3]) || 1; for (let q = 0; q < 4; q++) out[f * 4 + q] /= l; } }
    return new t.constructor(t.name, times, out, t.getInterpolation());
  });
  return c;
}
export function loopBlend(clip, frames = 6, fps = S.fps) {
  const c = smoothClip(clip, 0, fps); c.name = clip.name + '_loop';
  for (const t of c.tracks) { const n = t.times.length, vs = t.getValueSize(); if (n < frames + 2) continue; const first = t.values.slice(0, vs);
    for (let k = 0; k < frames; k++) { const i = n - frames + k; const a = (k + 1) / frames; const cur = t.values.slice(i * vs, (i + 1) * vs);
      if (t instanceof THREE.QuaternionKeyframeTrack) { const q = new THREE.Quaternion().fromArray(cur).slerp(new THREE.Quaternion().fromArray(first), a); t.values.set(q.toArray(), i * vs); }
      else for (let q = 0; q < vs; q++) t.values[i * vs + q] = cur[q] * (1 - a) + first[q] * a; } }
  return c;
}
export function groundFix(it, model = S.model) {
  const clip = it.clip; const bones = model.bones; const { canon } = detectMap(bones.map(b => b.name)); const by = Object.fromEntries(bones.map(b => [b.name, b]));
  const hips = by[canon.hips]; const feet = ['lFoot', 'rFoot', 'lToe', 'rToe'].map(k => by[canon[k]]).filter(Boolean);
  if (!hips || !feet.length) throw new Error('Cần xương hips và bàn chân');
  const root = model.root; const inv = new THREE.Matrix4(), p = new THREE.Vector3(); let minY = Infinity;
  sampleClip(clip, root, S.fps, () => { inv.copy(root.matrixWorld).invert(); feet.forEach(b => { b.getWorldPosition(p).applyMatrix4(inv); minY = Math.min(minY, p.y); }); });
  toRest(bones);
  // convert root-space delta to hips-parent local
  root.updateMatrixWorld(true); const pm = new THREE.Matrix4().copy(root.matrixWorld).invert().multiply(hips.parent.matrixWorld); const sc = new THREE.Vector3(); pm.decompose(new THREE.Vector3(), new THREE.Quaternion(), sc);
  const pq = new THREE.Quaternion(); pm.decompose(new THREE.Vector3(), pq, new THREE.Vector3());
  const dl = new THREE.Vector3(0, -minY, 0).applyQuaternion(pq.clone().invert()).divideScalar(sc.y || 1);
  const c = clip.clone(); c.name = clip.name + '_ground';
  let tr = c.tracks.find(t => t.name === hips.name + '.position');
  if (!tr) { tr = new THREE.VectorKeyframeTrack(hips.name + '.position', [0], hips.position.toArray()); c.tracks.push(tr); }
  for (let i = 0; i < tr.values.length; i += 3) { tr.values[i] += dl.x; tr.values[i + 1] += dl.y; tr.values[i + 2] += dl.z; }
  applyTime(); return { clip: c, offset: -minY };
}

// ---------- Retargeting (world-space rotation delta, baked) ----------
function relQ(root, b, out) { const rq = root.getWorldQuaternion(new THREE.Quaternion()).invert(); return b.getWorldQuaternion(out).premultiply(rq); }
function relP(root, b, out) { root.updateMatrixWorld(true); return root.worldToLocal(b.getWorldPosition(out)); }
/** Character frame at rest: quaternion mapping canonical axes (X = character's left, Y = up, Z = facing) into root space */
export function charFrame(root, bones) {
  const { canon } = detectMap(bones.map(b => b.name)); const by = Object.fromEntries(bones.map(b => [b.name, b]));
  const P = k => by[canon[k]] ? relP(root, by[canon[k]], new THREE.Vector3()) : null;
  const pair = (a, b) => P(a) && P(b) ? P(a).sub(P(b)) : null;
  const x = (pair('lUpLeg', 'rUpLeg') || pair('lArm', 'rArm') || new THREE.Vector3(1, 0, 0)).normalize();
  const top = P('head') || P('neck') || P('spine2') || P('spine'); let y = (top && P('hips') ? top.sub(P('hips')) : new THREE.Vector3(0, 1, 0)).normalize();
  if (y.y > 0.7) y = new THREE.Vector3(0, 1, 0); // standing rig: use the true vertical so "ground" stays flat
  x.sub(y.clone().multiplyScalar(x.dot(y))).normalize();
  const z = new THREE.Vector3().crossVectors(x, y).normalize(); const y2 = new THREE.Vector3().crossVectors(z, x).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y2, z));
}
export function retarget(srcItem, model = S.model, fps = S.fps, opts = {}) {
  const rig = srcItem.rig || (clipMatchesModel(srcItem.clip, model) > 0.5 ? { root: model.root, bones: model.bones } : null);
  if (!rig) throw new Error('Clip không có rig nguồn (import lại file anim)');
  const sMap = detectMap(rig.bones.map(b => b.name)).canon, tMap = detectMap(model.bones.map(b => b.name)).canon;
  const sBy = Object.fromEntries(rig.bones.map(b => [b.name, b])), tBy = Object.fromEntries(model.bones.map(b => [b.name, b]));
  // opts.map: {canonKey: sourceBoneName|null} — bảng map tay (Remap Mixamo) đè lên preset tự động
  if (opts.map) for (const [k, v] of Object.entries(opts.map)) { if (v && sBy[v]) sMap[k] = v; else if (!v) delete sMap[k]; }
  const pairs = new Map(); for (const k of Object.keys(tMap)) if (sMap[k]) pairs.set(tBy[tMap[k]], sBy[sMap[k]]);
  // ngón tay: ghép theo tên chuẩn hoá giống nhau (Mixamo→Mixamo) nếu cả hai rig đều có
  if (opts.fingers !== false) { const sNorm = new Map(rig.bones.map(b => [normName(b.name), b]));
    for (const b of model.bones) if (!pairs.has(b) && /thumb|index|middle|ring|pinky/.test(normName(b.name)) && sNorm.has(normName(b.name))) pairs.set(b, sNorm.get(normName(b.name))); }
  if (pairs.size < 6) throw new Error(`Chỉ map được ${pairs.size} xương — kiểm tra tên xương`);
  storeRest(rig.bones); storeRest(model.bones); toRest(rig.bones); toRest(model.bones);
  A.mixer && A.mixer.stopAllAction();
  rig.root.updateMatrixWorld(true); model.root.updateMatrixWorld(true);
  const Fs = charFrame(rig.root, rig.bones), Ft = charFrame(model.root, model.bones); const FsI = Fs.clone().invert(), FtI = Ft.clone().invert();
  const qS = (b, o) => relQ(rig.root, b, o).premultiply(FsI), qT = (b, o) => relQ(model.root, b, o).premultiply(FtI);
  const restS = new Map(), restT = new Map(); for (const [t, s] of pairs) { restS.set(s, qS(s, new THREE.Quaternion())); }
  for (const b of model.bones) restT.set(b, qT(b, new THREE.Quaternion()));
  const tH = tBy[tMap.hips], sH = sBy[sMap.hips];
  const pS = b => relP(rig.root, b, new THREE.Vector3()).applyQuaternion(FsI), pT = b => relP(model.root, b, new THREE.Vector3()).applyQuaternion(FtI);
  const feetS = ['lFoot', 'rFoot'].filter(x => sMap[x]).map(x => sBy[sMap[x]]), feetT = ['lFoot', 'rFoot'].filter(x => tMap[x]).map(x => tBy[tMap[x]]);
  const sHip0 = pS(sH), tHip0c = pT(tH), tHip0 = relP(model.root, tH, new THREE.Vector3());
  const footMin = (arr, f) => arr.length ? Math.min(...arr.map(b => f(b).y)) : NaN;
  const hs = sHip0.y - footMin(feetS, pS), ht = tHip0c.y - footMin(feetT, pT), tFootY = footMin(feetT, pT);
  let k = ht / hs; if (!Number.isFinite(k) || k <= 0) { k = 1; log('Retarget: không đo được chiều cao hông, dùng tỉ lệ 1', 'w'); }
  if (opts.autoScale === false) k = 1; // Auto Scale tắt: giữ nguyên độ dời hông nguồn (đơn vị đích)
  const order = []; (function dfs(o) { if (o.isBone) order.push(o); o.children.forEach(dfs); })(model.root);
  const times = [], Q = new Map(order.map(b => [b, []])), SHP = []; let sGround = Infinity;
  const parentRest = b => (b.parent && !b.parent.isBone) ? qT(b.parent, new THREE.Quaternion()) : null;
  const hipParentInv = new THREE.Matrix4().copy(model.root.matrixWorld).invert().multiply(tH.parent.matrixWorld).invert();
  const cur = new THREE.Quaternion(), tmp = new THREE.Quaternion(), pp = new THREE.Vector3();
  sampleClip(srcItem.clip, rig.root, fps, (f, t) => {
    times.push(t); const W = new Map();
    for (const b of order) {
      const pw = b.parent && b.parent.isBone ? W.get(b.parent) : parentRest(b) || new THREE.Quaternion();
      const s = pairs.get(b); let local;
      if (s) { qS(s, cur); tmp.copy(restS.get(s)).invert(); const delta = cur.clone().multiply(tmp); const desired = delta.multiply(restT.get(b)); local = pw.clone().invert().multiply(desired); W.set(b, desired); }
      else { local = b.userData.rest.q.clone(); W.set(b, pw.clone().multiply(local)); }
      const arr = Q.get(b); if (arr.length) { const l = arr[arr.length - 1]; if (l.dot(local) < 0) local.set(-local.x, -local.y, -local.z, -local.w); } arr.push(local);
    }
    SHP.push(pS(sH)); for (const fb of feetS) sGround = Math.min(sGround, pS(fb).y);
  });
  toRest(rig.bones); toRest(model.bones);
  // hips: horizontal motion relative to frame 0, height measured from the source ground (lowest ankle over the clip)
  if (!Number.isFinite(sGround)) sGround = sHip0.y - hs;
  const HP = SHP.map(p => { const c = new THREE.Vector3(opts.inPlace ? tHip0c.x : tHip0c.x + (p.x - SHP[0].x) * k, (Number.isFinite(tFootY) ? tFootY : tHip0c.y - ht) + (p.y - sGround) * k, opts.inPlace ? tHip0c.z : tHip0c.z + (p.z - SHP[0].z) * k);
    return c.applyQuaternion(Ft).applyMatrix4(hipParentInv); });
  const tracks = [];
  for (const b of order) { if (!pairs.has(b) && b !== tH) continue; const arr = Q.get(b); tracks.push(new THREE.QuaternionKeyframeTrack(b.name + '.quaternion', times, arr.flatMap(q => q.toArray()))); }
  tracks.push(new THREE.VectorKeyframeTrack(tH.name + '.position', times, HP.flatMap(v => v.toArray())));
  const clip = new THREE.AnimationClip(srcItem.name + '_rt', srcItem.clip.duration, tracks);
  return { clip, mapped: pairs.size, scale: k };
}

// ---------- Thumbnails ----------
export function drawThumb(cv, clip) {
  const g = cv.getContext('2d'); const w = cv.width = 140, h = cv.height = 46; g.fillStyle = '#0a0e14'; g.fillRect(0, 0, w, h);
  const d = clip.duration || 1; const bins = new Float32Array(w);
  for (const t of clip.tracks) for (const x of t.times) bins[Math.min(w - 1, Math.floor(x / d * (w - 1)))]++;
  const mx = Math.max(...bins) || 1; g.fillStyle = '#1f6f8f'; for (let x = 0; x < w; x++) { const v = bins[x] / mx * (h - 6); g.fillRect(x, h - v, 1, v); }
  const hip = clip.tracks.find(t => /hips|pelvis/i.test(t.name) && t.name.endsWith('.position'));
  if (hip && hip.times.length > 1) { let lo = Infinity, hi = -Infinity; for (let i = 1; i < hip.values.length; i += 3) { lo = Math.min(lo, hip.values[i]); hi = Math.max(hi, hip.values[i]); }
    g.strokeStyle = '#ffd34d'; g.beginPath(); for (let i = 0; i < hip.times.length; i++) { const x = hip.times[i] / d * (w - 1), y = h - 4 - (hip.values[i * 3 + 1] - lo) / ((hi - lo) || 1) * (h - 10); i ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); }
}

// ---------- Timeline drawing ----------
let tlRows = [];
export function drawTimeline() {
  const cv = $('#tlCanvas'); if (!cv) return; const w = cv.clientWidth, h = cv.clientHeight; if (cv.width !== w) cv.width = w; if (cv.height !== h) cv.height = h;
  const g = cv.getContext('2d'); g.fillStyle = '#0f131a'; g.fillRect(0, 0, w, h);
  const it = curItem(); const L = 120, top = 18;
  if (!it) { g.fillStyle = '#7a8699'; g.fillText('Chọn một clip trong thư viện', L, 30); $('#tlTime').textContent = '0 / 0'; return; }
  const d = it.clip.duration || 1, X = t => L + t / d * (w - L - 10);
  // ruler
  g.fillStyle = '#151b25'; g.fillRect(0, 0, w, top); g.fillStyle = '#7a8699'; g.font = '10px sans-serif';
  const nf = Math.round(d * S.fps); const stepF = Math.max(1, Math.ceil(nf / ((w - L) / 40)));
  for (let f = 0; f <= nf; f += stepF) { const x = X(f / S.fps); g.fillRect(x, top - 5, 1, 5); g.fillText(f, x + 2, 11); }
  if (A.inT != null || A.outT != null) { g.fillStyle = '#1fd2ff22'; g.fillRect(X(A.inT ?? 0), top, X(A.outT ?? d) - X(A.inT ?? 0), h); }
  // rows
  const M = S.model; const { canon } = M ? detectMap(M.bones.map(b => b.name)) : { canon: {} };
  const rows = [['Hips', canon.hips], ['Spine', canon.spine], ['L_Arm', canon.lArm], ['R_Arm', canon.rArm], ['L_Leg', canon.lUpLeg], ['R_Leg', canon.rUpLeg], ['Weapon_Socket', canon.rHand]];
  if (S.selBone && !rows.some(r => r[1] === S.selBone.name)) rows.unshift(['★ ' + S.selBone.name, S.selBone.name]);
  const morph = it.clip.tracks.filter(t => t.name.includes('morphTargetInfluences')); rows.push(['Facial Blendshapes', morph.length ? '#morph' : null]);
  const rh = Math.max(12, Math.min(20, (h - top) / rows.length)); tlRows = [];
  rows.forEach(([label, bn], i) => {
    const y = top + i * rh; g.fillStyle = i % 2 ? '#121821' : '#0f141c'; g.fillRect(0, y, w, rh);
    g.fillStyle = bn === S.selBone?.name ? '#fff' : bn ? '#aab6c8' : '#4d5868'; g.fillText(label.slice(0, 18), 6, y + rh - 4);
    const trs = bn === '#morph' ? morph : bn ? it.clip.tracks.filter(t => t.name.startsWith(bn + '.')) : [];
    const ts = new Set(); trs.forEach(t => t.times.forEach(x => ts.add(Math.round(x * S.fps))));
    g.fillStyle = trs.some(t => t.name.endsWith('position')) ? '#ffb547' : '#1fd2ff';
    if (ts.size > (w - L) / 3) { g.fillRect(X(0), y + rh / 2 - 1, X(d) - X(0), 2); } // too dense: bar
    else for (const f of ts) { const x = X(f / S.fps), cy = y + rh / 2; g.beginPath(); g.moveTo(x, cy - 4); g.lineTo(x + 4, cy); g.lineTo(x, cy + 4); g.lineTo(x - 4, cy); g.fill(); }
    tlRows.push({ y, h: rh, bn });
  });
  const ph = X(A.seqMode ? 0 : A.time); g.fillStyle = '#ff4d5e'; g.fillRect(ph, 0, 2, h);
  $('#tlTime').textContent = `${Math.round(A.time * S.fps)} / ${nf} f · ${A.time.toFixed(2)}s`;
}
export function timelineClick(e) {
  const it = curItem(); if (!it) return; const cv = $('#tlCanvas'); const r = cv.getBoundingClientRect(); const L = 120; const w = cv.clientWidth;
  const x = e.clientX - r.left, y = e.clientY - r.top;
  if (x < L) { const row = tlRows.find(rw => y >= rw.y && y < rw.y + rw.h); if (row?.bn && S.model) { const b = S.model.bones.find(b => b.name === row.bn); if (b) emit('boneSelect', b); } return; }
  const t = Math.max(0, Math.min(it.clip.duration, (x - L) / (w - L - 10) * it.clip.duration));
  const ts = Math.round(t * S.fps) / S.fps;
  if (e.altKey) { A.inT = ts; log('In = ' + Math.round(ts * S.fps)); } else if (e.shiftKey) { A.outT = ts; log('Out = ' + Math.round(ts * S.fps)); } else { A.time = ts; setPlaying(false); applyTime(); }
  drawTimeline();
}
