// Webcam / video motion capture via MediaPipe (Pose + optional Hand + Face landmarkers), loaded at runtime.
// If MediaPipe cannot be loaded (offline / blocked), status shows "chưa kết nối" — no fake data.
//  • Body: swing-only aiming in canonical character space (inherits parent twist)
//  • Hands: finger chains (Mixamo Thumb/Index/Middle/Ring/Pinky 1-3) + wrist aim and palm roll
//  • Face: ARKit-style blendshapes → morph targets with matching names
//  • Root motion: estimated from 2D hip position + torso size (approximate, single camera)
import * as THREE from 'three';
import { S, $, log, toast } from './core.js';
import { A, addClip, storeRest, toRest, charFrame } from './anim.js';
import { detectMap } from './bones.js';

const MP_VER = '0.10.14';
const GCS = 'https://storage.googleapis.com/mediapipe-models';
const SOURCES = [
  { mod: './vendor/mediapipe/vision_bundle.mjs', wasm: './vendor/mediapipe/wasm', pose: './vendor/mediapipe/pose_landmarker_full.task', hand: './vendor/mediapipe/hand_landmarker.task', face: './vendor/mediapipe/face_landmarker.task' },
  { mod: `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VER}/vision_bundle.mjs`, wasm: `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VER}/wasm`,
    pose: `${GCS}/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task`, hand: `${GCS}/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task`, face: `${GCS}/face_landmarker/face_landmarker/float16/latest/face_landmarker.task` },
];
const MC = { lm: null, hand: null, face: null, vision: null, fs: null, srcDef: null, running: false, rec: null, smooth: null, hsmooth: {}, lastT: -1, root0: null };
const badge = (t, c = '') => { const b = $('#mcBadge'); b.textContent = t; b.style.color = c; };

async function loadLandmarker() {
  if (MC.lm) return MC.lm;
  for (const s of SOURCES) {
    try {
      if (s.mod.startsWith('./')) { const r = await fetch(s.mod, { method: 'HEAD' }); if (!r.ok) continue; }
      badge('Đang tải MediaPipe…');
      MC.vision = await import(s.mod); MC.fs = await MC.vision.FilesetResolver.forVisionTasks(s.wasm); MC.srcDef = s;
      MC.lm = await MC.vision.PoseLandmarker.createFromOptions(MC.fs, { baseOptions: { modelAssetPath: s.pose, delegate: 'GPU' }, runningMode: 'VIDEO', numPoses: 1 });
      log('MediaPipe Pose sẵn sàng từ ' + (s.mod.startsWith('./') ? 'thư mục vendor' : 'CDN'), 'o'); return MC.lm;
    } catch (e) { log('Không tải được MediaPipe từ ' + s.mod + ': ' + e.message, 'w'); }
  }
  badge('Mocap: chưa kết nối (không tải được MediaPipe)', '#ff4d5e');
  throw new Error('Không tải được MediaPipe. Cần Internet tới cdn.jsdelivr.net + storage.googleapis.com, hoặc chạy tools/fetch_mediapipe.py để dùng offline.');
}
async function ensureExtra() {
  try { if ($('#mcHand').checked && !MC.hand) { MC.hand = await MC.vision.HandLandmarker.createFromOptions(MC.fs, { baseOptions: { modelAssetPath: MC.srcDef.hand, delegate: 'GPU' }, runningMode: 'VIDEO', numHands: 2 }); log('Hand Landmarker sẵn sàng', 'o'); } }
  catch (e) { $('#mcHand').checked = false; log('Không tải được Hand Landmarker: ' + e.message, 'w'); }
  try { if ($('#mcFace').checked && !MC.face) { MC.face = await MC.vision.FaceLandmarker.createFromOptions(MC.fs, { baseOptions: { modelAssetPath: MC.srcDef.face, delegate: 'GPU' }, runningMode: 'VIDEO', numFaces: 1, outputFaceBlendshapes: true }); log('Face Landmarker sẵn sàng', 'o');
      if (!faceTargets().length) toast('Model không có blendshape ARKit (jawOpen, eyeBlinkLeft…) — face chỉ hiển thị, không ghi được'); } }
  catch (e) { $('#mcFace').checked = false; log('Không tải được Face Landmarker: ' + e.message, 'w'); }
}

export async function startCamera() {
  try {
    await loadLandmarker(); await ensureExtra();
    const st = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 } });
    const v = $('#mcVideo'); v.srcObject = st; v.loop = false; await v.play(); run();
  } catch (e) { toast(e.message, 'err'); log('Mocap: ' + e.message, 'e'); }
}
export async function startVideo(file) {
  try {
    await loadLandmarker(); await ensureExtra();
    const v = $('#mcVideo'); if (v.srcObject) { v.srcObject.getTracks().forEach(t => t.stop()); v.srcObject = null; }
    v.src = URL.createObjectURL(file); v.loop = true; await v.play(); run();
  } catch (e) { toast(e.message, 'err'); log('Mocap: ' + e.message, 'e'); }
}
export function stopMocap() {
  MC.running = false; A.live = false; const v = $('#mcVideo'); if (v.srcObject) v.srcObject.getTracks().forEach(t => t.stop()); v.srcObject = null; v.pause();
  if (MC.rec) finishRecording(); if (S.model) toRest(S.model.bones); badge('Đã dừng');
}
export function toggleRecord() {
  if (!MC.running && !MC.testMode) return toast('Bật camera/video trước');
  if (!S.model?.bones.length) return toast('Cần model có xương để ghi');
  if (MC.rec) return finishRecording();
  MC.rec = { t0: performance.now(), times: [], q: new Map(), hp: [], morph: new Map() }; MC.root0 = null; $('#mcRec').classList.add('on'); log('● Bắt đầu ghi mocap');
}
export function finishRecording() {
  const R = MC.rec; MC.rec = null; $('#mcRec').classList.remove('on'); if (!R || R.times.length < 2) return toast('Bản ghi quá ngắn');
  const tracks = []; const fill = (arr, n, def) => { while (arr.length < n) arr.unshift(def); return arr; };
  for (const [b, arr] of R.q) tracks.push(new THREE.QuaternionKeyframeTrack(b.name + '.quaternion', R.times, fill(arr, R.times.length, b.userData.rest.q.toArray()).flat()));
  if (R.hp.length === R.times.length && R.hipsName) tracks.push(new THREE.VectorKeyframeTrack(R.hipsName + '.position', R.times, R.hp.flat()));
  for (const [key, arr] of R.morph) if (arr.length === R.times.length) tracks.push(new THREE.NumberKeyframeTrack(key, R.times, arr));
  const clip = new THREE.AnimationClip('V2Fun Mocap ' + new Date().toLocaleTimeString(), R.times[R.times.length - 1], tracks);
  addClip(clip, { source: 'mocap', select: true }); log(`Đã ghi ${R.times.length} frame (${clip.duration.toFixed(1)}s, ${tracks.length} track) → thư viện`, 'o');
  return clip;
}
export function setTestMode(v) { MC.testMode = v; }

// ---------- tracking loop ----------
const C = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28], [27, 31], [28, 32], [0, 11], [0, 12]];
const HC = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20]];
function run() {
  MC.running = true; A.live = true; MC.root0 = null; A.mixer && A.mixer.stopAllAction(); if (S.model) { storeRest(S.model.bones); toRest(S.model.bones); }
  const v = $('#mcVideo'), cv = $('#mcCanvas'), g = cv.getContext('2d'); let n = 0, t0 = performance.now();
  const tick = () => {
    if (!MC.running) return; requestAnimationFrame(tick);
    if (v.readyState < 2 || v.currentTime === MC.lastT) return; MC.lastT = v.currentTime;
    cv.width = v.videoWidth; cv.height = v.videoHeight; const ts = performance.now();
    let res, hres = null, fres = null;
    try { res = MC.lm.detectForVideo(v, ts); if (MC.hand && $('#mcHand').checked) hres = MC.hand.detectForVideo(v, ts); if (MC.face && $('#mcFace').checked) fres = MC.face.detectForVideo(v, ts); } catch (e) { log('detect: ' + e.message, 'e'); return; }
    g.clearRect(0, 0, cv.width, cv.height);
    const lm = res.landmarks?.[0]; n++;
    const fps = Math.round(n / ((performance.now() - t0) / 1000));
    if (!lm) { badge(`Không thấy người · ${fps} FPS`, '#ffb547'); return; }
    const line = (pts, pairs, col) => { g.strokeStyle = col; for (const [a, b] of pairs) { g.beginPath(); g.moveTo(pts[a].x * cv.width, pts[a].y * cv.height); g.lineTo(pts[b].x * cv.width, pts[b].y * cv.height); g.stroke(); } };
    g.lineWidth = 3; line(lm, C, '#1fd2ff'); g.fillStyle = '#ffe14d'; for (const p of lm) { g.beginPath(); g.arc(p.x * cv.width, p.y * cv.height, 3, 0, 7); g.fill(); }
    const hands = [];
    if (hres?.landmarks) hres.landmarks.forEach((hl, i) => { g.lineWidth = 2; line(hl, HC, '#3ee07a');
      // assign by proximity of the hand's wrist to the pose wrists (15 = left, 16 = right)
      const d = j => Math.hypot(hl[0].x - lm[j].x, hl[0].y - lm[j].y); hands.push({ side: d(15) < d(16) ? 'l' : 'r', world: hres.worldLandmarks[i] }); });
    let blend = null; if (fres?.faceBlendshapes?.[0]) { blend = {}; for (const c of fres.faceBlendshapes[0].categories) blend[c.categoryName] = c.score; }
    badge(`${MC.rec ? '● REC ' : ''}Mocap Active · ${fps} FPS${hands.length ? ' · tay ' + hands.length : ''}${blend ? ' · mặt' : ''}`, MC.rec ? '#ff4d5e' : '#38d98a');
    const wl = res.worldLandmarks?.[0]; if (wl && S.model?.bones.length && $('#mcBody').checked) drive(wl, { hands, blend, img: lm, aspect: cv.width / Math.max(1, cv.height) });
  };
  tick();
}

// ---------- helpers ----------
const P = (l, i, mir) => new THREE.Vector3(mir ? -l[i].x : l[i].x, -l[i].y, -l[i].z);
const FINGERS = [['Thumb', [1, 2, 3, 4]], ['Index', [5, 6, 7, 8]], ['Middle', [9, 10, 11, 12]], ['Ring', [13, 14, 15, 16]], ['Pinky', [17, 18, 19, 20]]];
function faceTargets() { const out = []; S.model?.root.traverse(o => { if (o.isMesh && o.morphTargetDictionary && Object.keys(o.morphTargetDictionary).length) out.push(o); }); return out; }
function morphKey(dict, name) { const n = name.toLowerCase(); for (const k of Object.keys(dict)) { const kk = k.toLowerCase().replace(/^.*[.:|]/, ''); if (kk === n) return k; } return null; }

/**
 * Drive the current model. wl: 33 pose world landmarks.
 * extra: { hands:[{side:'l'|'r', world:[21]}], blend:{name:score}, img:[33 normalised 2D], aspect }
 */
export function drive(wl, extra = {}) {
  const M = S.model; const mir = $('#mcMirror').checked; const swp = { 11: 12, 12: 11, 13: 14, 14: 13, 15: 16, 16: 15, 23: 24, 24: 23, 25: 26, 26: 25, 27: 28, 28: 27, 31: 32, 32: 31, 7: 8, 8: 7 };
  const sw = i => mir ? swp[i] ?? i : i;
  const k = $('#mcSmooth').value / 100; const pts = {};
  for (const i of [0, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 31, 32]) { const p = P(wl, sw(i), mir); const prev = MC.smooth?.[i]; pts[i] = prev ? prev.lerp(p, 1 - k) : p; }
  MC.smooth = pts;
  const by = Object.fromEntries(M.bones.map(b => [b.name, b])); const { canon } = detectMap(M.bones.map(b => b.name)); const B = key => by[canon[key]];
  const root = M.root; toRest(M.bones); root.updateMatrixWorld(true);
  const F = charFrame(root, M.bones), FI = F.clone().invert();
  const rq = root.getWorldQuaternion(new THREE.Quaternion()).invert().premultiply(FI); // world -> canonical character space
  const restW = new Map(); for (const b of M.bones) restW.set(b, b.getWorldQuaternion(new THREE.Quaternion()).premultiply(rq));
  const RP = new Map(); for (const b of M.bones) RP.set(b, root.worldToLocal(b.getWorldPosition(new THREE.Vector3())).applyQuaternion(FI));
  const restPos = b => RP.get(b).clone();
  const W = new Map();
  const curW = b => W.get(b) || (b.parent && b.parent.isBone ? curW(b.parent).clone().multiply(b.quaternion) : restW.get(b));
  const setW = (b, desired) => { const pw = b.parent && b.parent.isBone ? curW(b.parent) : (b.parent ? b.parent.getWorldQuaternion(new THREE.Quaternion()).premultiply(rq) : new THREE.Quaternion()); b.quaternion.copy(pw.clone().invert().multiply(desired)); W.set(b, desired); };
  const mid = (a, b) => pts[a].clone().add(pts[b]).multiplyScalar(0.5);
  const hipsB = B('hips'); if (!hipsB) return;
  const xA = pts[23].clone().sub(pts[24]).normalize(); const yA = mid(11, 12).sub(mid(23, 24)).normalize(); const zA = new THREE.Vector3().crossVectors(xA, yA).normalize(); xA.crossVectors(yA, zA);
  const basis = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(xA, yA, zA));
  setW(hipsB, basis.clone().multiply(restW.get(hipsB)));
  const aim = (bone, child, dir) => { if (!bone || !child || dir.lengthSq() < 1e-12) return null; const pr = bone.parent && bone.parent.isBone ? bone.parent : null;
    const parentDelta = pr ? curW(pr).clone().multiply(restW.get(pr).clone().invert()) : new THREE.Quaternion();
    const restDir = restPos(child).sub(restPos(bone)).normalize().applyQuaternion(parentDelta);
    const swing = new THREE.Quaternion().setFromUnitVectors(restDir, dir.clone().normalize());
    const q = swing.multiply(parentDelta).multiply(restW.get(bone)); setW(bone, q); return q; };
  const sp = B('spine'), neck = B('neck'), head = B('head');
  if (sp && neck) aim(sp, neck, mid(11, 12).sub(mid(23, 24)));
  if (B('spine1')) setW(B('spine1'), curW(B('spine1').parent).clone().multiply(B('spine1').quaternion));
  if (neck && head) aim(neck, head, pts[0].clone().sub(mid(11, 12)));
  const pairs = [['lArm', 'lForeArm', 11, 13], ['lForeArm', 'lHand', 13, 15], ['rArm', 'rForeArm', 12, 14], ['rForeArm', 'rHand', 14, 16],
    ['lUpLeg', 'lLeg', 23, 25], ['lLeg', 'lFoot', 25, 27], ['rUpLeg', 'rLeg', 24, 26], ['rLeg', 'rFoot', 26, 28], ['lFoot', 'lToe', 27, 31], ['rFoot', 'rToe', 28, 32]];
  for (const [a, b, i, j] of pairs) aim(B(a), B(b), pts[j].clone().sub(pts[i]));
  // ---- hands: wrist aim + palm roll + finger chains
  for (const h of extra.hands || []) {
    const side = mir ? (h.side === 'l' ? 'r' : 'l') : h.side; const pre = side === 'l' ? 'Left' : 'Right'; const hand = B(side + 'Hand'); if (!hand) continue;
    const hp = h.world.map((_, i) => P(h.world, i, mir)); const key = side; const prev = MC.hsmooth[key]; if (prev) hp.forEach((p, i) => p.copy(prev[i].lerp(p, 1 - k))); MC.hsmooth[key] = hp.map(p => p.clone());
    const fb = (f, n) => M.bones.find(b => new RegExp(`(^|[:_]|mixamorig)${pre}Hand${f}${n}$`).test(b.name));
    const mcp = fb('Middle', 1), idx1 = fb('Index', 1), pk1 = fb('Pinky', 1);
    if (mcp) { const q = aim(hand, mcp, hp[9].clone().sub(hp[0]));
      if (q && idx1 && pk1) { // roll about the hand axis so index→pinky matches
        const axis = hp[9].clone().sub(hp[0]).normalize(); const delta = q.clone().multiply(restW.get(hand).clone().invert());
        const restSide = restPos(pk1).sub(restPos(idx1)).applyQuaternion(delta); const curSide = hp[17].clone().sub(hp[5]);
        const proj = v => v.clone().sub(axis.clone().multiplyScalar(v.dot(axis))).normalize(); const a = proj(restSide), c = proj(curSide);
        let ang = Math.acos(THREE.MathUtils.clamp(a.dot(c), -1, 1)); if (new THREE.Vector3().crossVectors(a, c).dot(axis) < 0) ang = -ang;
        if (Number.isFinite(ang)) setW(hand, new THREE.Quaternion().setFromAxisAngle(axis, ang).multiply(q)); } }
    for (const [f, ids] of FINGERS) for (let s = 1; s <= 3; s++) { const b = fb(f, s), c = fb(f, s + 1) || (s === 3 ? b?.children.find(x => x.isBone) : null); if (b && c) aim(b, c, hp[ids[s]].clone().sub(hp[ids[s - 1]])); }
  }
  // ---- root motion (approximate): 2D hip centre & torso size → translation in metres → model units
  let hipPos = null;
  if ($('#mcRoot')?.checked && extra.img) {
    const im = extra.img, asp = extra.aspect || 1.333; const hx = (im[23].x + im[24].x) / 2 * asp, hy = (im[23].y + im[24].y) / 2; const sx = (im[11].x + im[12].x) / 2 * asp, sy = (im[11].y + im[12].y) / 2;
    const torsoImg = Math.hypot(hx - sx, hy - sy); const torsoM = mid(11, 12).distanceTo(mid(23, 24)) || 0.5; const mPer = torsoM / Math.max(1e-4, torsoImg);
    if (!MC.root0) MC.root0 = { hx, hy, t: torsoImg, legM: (pts[25].distanceTo(pts[23]) + pts[27].distanceTo(pts[25])) || 0.85 };
    const r0 = MC.root0; const T = new THREE.Vector3((mir ? -1 : 1) * (hx - r0.hx) * mPer, -(hy - r0.hy) * mPer, (1 - r0.t / torsoImg) * 2.5);
    const legModel = (RP.get(hipsB).y - Math.min(...['lFoot', 'rFoot'].filter(x => B(x)).map(x => RP.get(B(x)).y))) || 1; const s = legModel / r0.legM;
    const cpos = restPos(hipsB).add(T.multiplyScalar(s)); const wpos = root.localToWorld(cpos.applyQuaternion(F)); hipPos = hipsB.parent.worldToLocal(wpos); hipsB.position.copy(hipPos);
  }
  // ---- face blendshapes → morph targets
  const morphRec = [];
  if (extra.blend) for (const m of faceTargets()) for (const [name, sc] of Object.entries(extra.blend)) { const key = morphKey(m.morphTargetDictionary, name); if (key == null) continue; const i = m.morphTargetDictionary[key]; m.morphTargetInfluences[i] = sc; morphRec.push([`${m.name}.morphTargetInfluences[${key}]`, sc]); }
  // ---- record
  if (MC.rec) { const t = (performance.now() - MC.rec.t0) / 1000; MC.rec.times.push(t); const n = MC.rec.times.length;
    for (const b of W.keys()) { if (!MC.rec.q.has(b)) MC.rec.q.set(b, []); const arr = MC.rec.q.get(b); const q = b.quaternion.toArray(); const l = arr[arr.length - 1]; if (l && l[0] * q[0] + l[1] * q[1] + l[2] * q[2] + l[3] * q[3] < 0) q.forEach((x, i) => q[i] = -x); while (arr.length < n - 1) arr.push(l || b.userData.rest.q.toArray()); arr.push(q); }
    if (hipPos) { MC.rec.hipsName = hipsB.name; while (MC.rec.hp.length < n - 1) MC.rec.hp.push(hipPos.toArray()); MC.rec.hp.push(hipPos.toArray()); }
    for (const [key, v] of morphRec) { if (!MC.rec.morph.has(key)) MC.rec.morph.set(key, []); const arr = MC.rec.morph.get(key); while (arr.length < n - 1) arr.push(0); arr.push(v); } }
  return { driven: W.size, hipPos };
}
