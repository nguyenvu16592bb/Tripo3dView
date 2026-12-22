// Smart Rig (kiểu Auto-Rig Pro) + Remap Animation Mixamo + Graph Editor mini.
// Học QUY TRÌNH làm việc của Auto-Rig Pro (đặt marker Neck/Chin/Shoulder/Elbow/Wrist/Root/Knee/Feet
// -> Generate rig -> remap animation -> tinh chỉnh curve) từ mô tả của user.
// KHÔNG chép code/tài sản thương mại: toàn bộ thuật toán ở đây tự viết (lát cắt mesh, khoảng cách
// đoạn xương, voxel-average gần đúng) trên nền heuristic/retarget sẵn có của studio. Không API key.
import * as THREE from 'three';
import { S, $, $$, on, emit, log, toast, history, job, download, esc, confirmBox } from './core.js';
import { V, pointerRay, viewPreset } from './viewport.js';
import { parseFile, analyze, setModel, smoothWeightsTopo, assertSkeletonUnlocked, exportGLB, SAN, bakeRestGeos } from './model.js';
import { A, addClip, libCmd, curItem, selectClip, rebuildMixer, retarget, stripRig, toRest, storeRest,
  applyTime, setPlaying, smoothClip, loopBlend, fixContinuity, clipMatchesModel } from './anim.js';
import { detectMap, CANON, CONVENTIONS } from './bones.js';
import { measureClip, fixAnimationClips } from './animqa.js';
import { exportFBX as writeFBX } from './fbx.js';

export const SR = {
  markers: null,      // {key: THREE.Vector3} trong không gian root của model
  meta: null,         // {H, box, cx, cz, body:'chibi'|'adult', armPose, headFrac, frontZ, topY, minY}
  group: null,        // THREE.Group chứa marker trong viewport
  spheres: {}, lines: null,
  dragPlane: 'front', // 'front' | 'side'
  sources: [],        // [{id,name,rig:{root,bones},clips:[{name,clip}]}] thư viện nguồn Remap
  curSource: null, lastRows: [], lastFixed: [],
  poseAnim: null,
};
let keepMarkers = false; // setModel do chính Smart Rig tạo -> đừng xoá marker

export const MARKERS = [
  ['neck', 'Neck (cổ)'], ['chin', 'Chin (cằm)'],
  ['shoulderL', 'Shoulder L'], ['elbowL', 'Elbow L'], ['wristL', 'Wrist L'],
  ['shoulderR', 'Shoulder R'], ['elbowR', 'Elbow R'], ['wristR', 'Wrist R'],
  ['root', 'Root / Hips'], ['kneeL', 'Knee L'], ['feetL', 'Feet L'], ['kneeR', 'Knee R'], ['feetR', 'Feet R'],
];
const MIRROR = { shoulderL: 'shoulderR', elbowL: 'elbowR', wristL: 'wristR', kneeL: 'kneeR', feetL: 'feetR',
  shoulderR: 'shoulderL', elbowR: 'elbowL', wristR: 'wristL', kneeR: 'kneeL', feetR: 'feetL' };
const CHAINS = [['root', 'neck', 'chin'], ['neck', 'shoulderL', 'elbowL', 'wristL'], ['neck', 'shoulderR', 'elbowR', 'wristR'],
  ['root', 'kneeL', 'feetL'], ['root', 'kneeR', 'feetR']];
const MCOLOR = { neck: 0xb07cff, chin: 0xffd34d, root: 0xff4d5e };

// ---------- gom đỉnh trong không gian root ----------
function rootGeos(M) {
  // đỉnh da bake ở rest pose: geometry thô là bind pose (FBX bake-space còn
  // nằm ngang) trong khi clip đang phát đặt khớp ở tư thế khác — marker/rig
  // dựng từ geometry thô sẽ lệch khỏi da (lỗi xương không khớp nhân vật).
  return bakeRestGeos(M);
}
function sampleVerts(geos, cap = 90000) {
  let total = 0; for (const { g } of geos) total += g.attributes.position.count;
  const stride = Math.max(1, Math.floor(total / cap)); const pts = []; const v = new THREE.Vector3();
  for (const { g } of geos) { const pa = g.attributes.position;
    for (let i = 0; i < pa.count; i += stride) pts.push(v.fromBufferAttribute(pa, i).clone()); }
  return pts;
}

/** Gợi ý marker từ hình học: bbox + lát cắt ngang (width profile) + cụm chân/tay. Bất biến tỉ lệ. */
export function suggestMarkers(M = S.model) {
  if (!M?.meshes?.length) throw new Error('Chưa có model có mesh');
  const geos = rootGeos(M); const pts = sampleVerts(geos);
  const box = new THREE.Box3(); pts.forEach(p => box.expandByPoint(p));
  const H = box.max.y - box.min.y; if (!(H > 0)) throw new Error('Mesh không có chiều cao');
  const y0 = box.min.y, cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2;
  const NB = 64, bands = Array.from({ length: NB }, () => ({ n: 0, minX: 1e9, maxX: -1e9, sx: 0, sz: 0, minZ: 1e9, maxZ: -1e9, center: 0 }));
  for (const p of pts) { const b = bands[Math.min(NB - 1, Math.max(0, Math.floor((p.y - y0) / H * NB)))];
    b.n++; b.minX = Math.min(b.minX, p.x); b.maxX = Math.max(b.maxX, p.x); b.sx += p.x; b.sz += p.z;
    b.minZ = Math.min(b.minZ, p.z); b.maxZ = Math.max(b.maxZ, p.z);
    if (Math.abs(p.x - cx) < 0.02 * H) b.center++; }
  const wid = bands.map(b => b.n ? b.maxX - b.minX : 0);
  const widS = wid.map((_, i) => (wid[Math.max(0, i - 1)] + wid[i] * 2 + wid[Math.min(NB - 1, i + 1)]) / 4);
  const bandY = i => y0 + (i + 0.5) / NB * H;
  const median = a => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)] || 0; };

  // dải tay: dải rộng nhất ở thân trên (T/A-pose tay dang ngang)
  let armB = Math.floor(NB * 0.55);
  for (let i = Math.floor(NB * 0.35); i < NB - 3; i++) if (widS[i] > widS[armB]) armB = i;
  const torsoWid = median(widS.slice(Math.max(2, armB - 14), Math.max(3, armB - 4)).filter(w => w > 0)) || widS[armB] * 0.4;
  const armsOut = widS[armB] > 1.55 * torsoWid && widS[armB] > 0.55 * H;
  const shY = bandY(armB);

  // cổ/cằm: pinch đầu tiên phía trên vai — quét lên tới khi rời sải tay (<50% bề rộng tay),
  // lấy dải hẹp nhất trước khi bề rộng nở lại (vào đầu). Đầu chibi nở rõ nên pinch rất đặc trưng.
  let neckB = armB + 2;
  { let i = armB + 1;
    while (i < NB - 3 && widS[i] > 0.5 * widS[armB]) i++;
    let best = Infinity;
    for (let j = i; j < Math.min(NB - 2, i + 10); j++) { if (bands[j].n < 3) continue;
      if (widS[j] < best) { best = widS[j]; neckB = j; }
      else if (widS[j] > best * 1.3 && j > neckB + 1) break; } }
  let neckY = bandY(neckB);
  const headFrac = (box.max.y - neckY) / H;
  const body = headFrac > 0.21 ? 'chibi' : 'adult';
  if (!armsOut) { // tay dọc thân: không tin pinch, dùng tỉ lệ theo dáng suy từ đầu
    neckY = y0 + (body === 'chibi' ? 0.62 : 0.86) * H; }
  const chinY = neckY + (box.max.y - neckY) * 0.22;
  // tâm z của đầu/thân từ các dải tương ứng
  const zAt = (ya, yb) => { let s = 0, n = 0; bands.forEach((b, i) => { const y = bandY(i);
    if (y >= ya && y <= yb && b.n) { s += b.sz; n += b.n; } }); return n ? s / n : cz; };
  const headZ = zAt(neckY, box.max.y), torsoZ = zAt(y0 + 0.35 * H, neckY);
  let chinZ = headZ; { let mx = -1e9; for (const p of pts) if (p.y > chinY - 0.04 * H && p.y < chinY + 0.06 * H && Math.abs(p.x - cx) < 0.08 * H) mx = Math.max(mx, p.z);
    if (mx > -1e8) chinZ = mx; } // cằm = điểm trước nhất quanh cao độ cằm

  // hông: đáy chậu = dải cao nhất dưới 0.62H mà giữa hai chân trống (không đỉnh ở trục giữa)
  let crotchY = y0 + (body === 'chibi' ? 0.24 : 0.45) * H;
  for (let i = Math.floor(NB * (body === 'chibi' ? 0.52 : 0.62)); i > 2; i--) { const b = bands[i];
    if (b.n > 8 && b.center <= Math.max(2, b.n * 0.1) && widS[i] < 0.40 * H && b.minX < cx - 0.03 * H && b.maxX > cx + 0.03 * H) { crotchY = bandY(i); break; } }
  // kẹp root trong khoảng tỉ lệ hợp lý theo dáng (mesh rời mảnh/váy dễ làm crotch detection nhảy cao)
  const rootLo = y0 + (body === 'chibi' ? 0.34 : 0.44) * H, rootHi = y0 + (body === 'chibi' ? 0.50 : 0.56) * H;
  const rootY = Math.max(rootLo, Math.min(rootHi, neckY - 0.12 * H, crotchY + (body === 'chibi' ? 0.01 : 0.05) * H));

  // vai/khuỷu/cổ tay
  const torsoHalf = Math.max(0.07 * H, torsoWid / 2);
  const shX = Math.min(torsoHalf * 0.92, 0.16 * H);
  let reachL = 0, reachR = 0, handYL = 0, handYR = 0, nHL = 0, nHR = 0, elbYL = 0, elbYR = 0, nEL = 0, nER = 0;
  for (const p of pts) { const x = p.x - cx;
    if (p.y > shY - 0.38 * H && p.y < shY + 0.10 * H) { reachL = Math.max(reachL, x); reachR = Math.max(reachR, -x); } }
  const reach = Math.max(reachL, reachR);
  for (const p of pts) { const x = p.x - cx, ax = Math.abs(x);
    if (ax > 0.8 * reach && reach > 0) { if (x > 0) { handYL += p.y; nHL++; } else { handYR += p.y; nHR++; } }
    if (ax > 0.42 * reach && ax < 0.68 * reach && reach > 0) { if (x > 0) { elbYL += p.y; nEL++; } else { elbYR += p.y; nER++; } } }
  let shoulderL, elbowL, wristL, shoulderR, elbowR, wristR;
  if (armsOut && reach > shX * 1.4) {
    const wL = new THREE.Vector3(cx + reachL * 0.86, nHL ? handYL / nHL : shY, torsoZ);
    const wR = new THREE.Vector3(cx - reachR * 0.86, nHR ? handYR / nHR : shY, torsoZ);
    shoulderL = new THREE.Vector3(cx + shX, shY, torsoZ); shoulderR = new THREE.Vector3(cx - shX, shY, torsoZ);
    elbowL = shoulderL.clone().lerp(wL, 0.5); if (nEL) elbowL.y = elbYL / nEL;
    elbowR = shoulderR.clone().lerp(wR, 0.5); if (nER) elbowR.y = elbYR / nER;
    wristL = wL; wristR = wR;
  } else { // tay dọc thân / A-pose hẹp: tỉ lệ chuẩn, user kéo marker chỉnh
    const armLen = (body === 'chibi' ? 0.30 : 0.42) * H, sy = neckY - 0.05 * H;
    shoulderL = new THREE.Vector3(cx + shX, sy, torsoZ); shoulderR = new THREE.Vector3(cx - shX, sy, torsoZ);
    elbowL = new THREE.Vector3(cx + shX + 0.05 * H, sy - armLen * 0.52, torsoZ);
    elbowR = new THREE.Vector3(cx - shX - 0.05 * H, sy - armLen * 0.52, torsoZ);
    wristL = new THREE.Vector3(cx + shX + 0.06 * H, sy - armLen, torsoZ + 0.01 * H);
    wristR = new THREE.Vector3(cx - shX - 0.06 * H, sy - armLen, torsoZ + 0.01 * H);
  }

  // gối/chân: tâm cụm đỉnh từng bên ở cao độ tương ứng
  const sideCentroid = (ya, yb, side) => { let sx = 0, sz = 0, n = 0;
    for (const p of pts) if (p.y >= ya && p.y <= yb && (side > 0 ? p.x > cx : p.x < cx)) { sx += p.x; sz += p.z; n++; }
    return n ? { x: sx / n, z: sz / n } : null; };
  const kneeY = y0 + (rootY - y0) * 0.52, footY = y0 + 0.045 * H;
  const kL = sideCentroid(kneeY - 0.05 * H, kneeY + 0.05 * H, 1), kR = sideCentroid(kneeY - 0.05 * H, kneeY + 0.05 * H, -1);
  const fL = sideCentroid(y0, y0 + 0.08 * H, 1), fR = sideCentroid(y0, y0 + 0.08 * H, -1);
  let frontZ = cz; for (const p of pts) if (p.y < y0 + 0.08 * H) frontZ = Math.max(frontZ, p.z);
  const legX = Math.max(0.05 * H, Math.min(0.14 * H, torsoHalf * 0.55));

  const markers = {
    neck: new THREE.Vector3(cx, neckY, torsoZ), chin: new THREE.Vector3(cx, chinY, chinZ),
    shoulderL, elbowL, wristL, shoulderR, elbowR, wristR,
    root: new THREE.Vector3(cx, rootY, torsoZ),
    kneeL: new THREE.Vector3(kL?.x ?? cx + legX, kneeY, kL?.z ?? torsoZ),
    feetL: new THREE.Vector3(fL?.x ?? cx + legX, footY, fL?.z ?? torsoZ),
    kneeR: new THREE.Vector3(kR?.x ?? cx - legX, kneeY, kR?.z ?? torsoZ),
    feetR: new THREE.Vector3(fR?.x ?? cx - legX, footY, fR?.z ?? torsoZ),
  };
  SR.markers = markers;
  SR.meta = { H, box, cx, cz, body, headFrac, armPose: armsOut ? 'T/A-pose tay dang' : 'tay dọc thân (kéo marker chỉnh)',
    frontZ, topY: box.max.y, minY: y0, torsoHalf, reach };
  return SR.meta;
}

// ---------- hiển thị marker trong viewport ----------
function labelSprite(text, color) {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 64;
  const g = cv.getContext('2d'); g.font = 'bold 34px sans-serif'; g.textAlign = 'center';
  g.fillStyle = '#000a'; const w = g.measureText(text).width + 18; g.fillRect(128 - w / 2, 8, w, 46);
  g.fillStyle = color; g.fillText(text, 128, 44);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), depthTest: false, transparent: true }));
  sp.scale.set(0.34, 0.085, 1); sp.renderOrder = 1002; return sp;
}
export function showMarkers(onOff = true) {
  if (SR.group) { SR.group.removeFromParent(); SR.group = null; SR.spheres = {}; }
  if (!onOff || !SR.markers || !S.model) return;
  const M = S.model; M.root.updateMatrixWorld(true);
  const r = Math.max(0.012, (M.viewScale || 1) * SR.meta.H * 0.02);
  const group = new THREE.Group(); group.name = 'smartRigMarkers';
  const geo = new THREE.SphereGeometry(r, 14, 10);
  for (const [key, label] of MARKERS) {
    const col = MCOLOR[key] ?? (key.endsWith('L') ? 0x2fe0ff : 0xffe14d);
    const s = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: col, depthTest: false, transparent: true, opacity: 0.95 }));
    s.renderOrder = 1001; s.userData.marker = key;
    s.position.copy(M.root.localToWorld(SR.markers[key].clone()));
    const sp = labelSprite(label.split(' ')[0], '#' + col.toString(16).padStart(6, '0'));
    sp.position.set(0, r * 2.4, 0); s.add(sp); group.add(s); SR.spheres[key] = s;
  }
  const segN = CHAINS.reduce((a, c) => a + c.length - 1, 0);
  const pos = new Float32Array(segN * 6);
  const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  SR.lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true, opacity: 0.55 }));
  SR.lines.renderOrder = 1000; SR.lines.frustumCulled = false; group.add(SR.lines);
  V.scene.add(group); SR.group = group; syncMarkerViz();
}
function syncMarkerViz() {
  if (!SR.group || !S.model || !SR.markers) return;
  const M = S.model; M.root.updateMatrixWorld(true);
  for (const [key] of MARKERS) if (SR.spheres[key])
    SR.spheres[key].position.copy(M.root.localToWorld(SR.markers[key].clone()));
  if (SR.lines) { const p = SR.lines.geometry.attributes.position; let i = 0;
    for (const chain of CHAINS) for (let k = 0; k + 1 < chain.length; k++) {
      const a = SR.spheres[chain[k]].position, b = SR.spheres[chain[k + 1]].position;
      p.setXYZ(i++, a.x, a.y, a.z); p.setXYZ(i++, b.x, b.y, b.z); }
    p.needsUpdate = true; }
}
function setMarker(key, vec, { mirror = false } = {}) {
  SR.markers[key].copy(vec);
  if (mirror && MIRROR[key] && SR.meta) { const m = SR.markers[MIRROR[key]];
    m.set(2 * SR.meta.cx - vec.x, vec.y, vec.z); }
  syncMarkerViz(); renderMarkerTable();
}

// ---------- Tạo rig từ marker ----------
const FINGERS = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'];
/** Sinh skeleton mixamorig:* + skin weights từ marker. opts {fingers, spineCount 2-4, twist, voxel:'low'|'med'|'high'} */
export function buildSmartRig(M, opts = {}) {
  if (!SR.markers) throw new Error('Chưa có marker — bấm "Tự gợi ý marker" trước');
  const { fingers = true, spineCount = 3, twist = false, voxel = 'med' } = opts;
  const mk = SR.markers, meta = SR.meta, H = meta.H, cx = meta.cx;
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
  // vị trí thế giới-root của từng xương: {name, pos, parent(name|null), end(dir/length cho weighting), kind}
  const defs = []; const byName = {};
  const add = (name, pos, parent, kind = '') => { const d = { name, pos: pos.clone(), parent, kind }; defs.push(d); byName[name] = d; return d; };
  const MIX = CONVENTIONS.mixamo.names;
  add(MIX.hips, mk.root, null, 'hips');
  // cột sống: spineCount xương giữa hips và neck (2: Spine,Spine1 · 3: +Spine2 · 4: +Spine3)
  const spineNames = [MIX.spine, MIX.spine1, MIX.spine2, 'mixamorig:Spine3'].slice(0, Math.max(2, Math.min(4, spineCount)));
  let parent = MIX.hips;
  spineNames.forEach((nm, i) => { const t = (i + 1) / (spineNames.length + 0.6);
    add(nm, mk.root.clone().lerp(mk.neck, t), parent, 'spine'); parent = nm; });
  const spineTop = parent;
  add(MIX.neck, mk.neck, spineTop, 'neck');
  const headY = mk.chin.y + (meta.topY - mk.chin.y) * 0.14;
  add(MIX.head, V3(cx, headY, mk.neck.z * 0.6 + mk.chin.z * 0.4), MIX.neck, 'head');
  add(MIX.headTop, V3(cx, meta.topY, mk.neck.z), MIX.head, 'head');
  for (const side of ['L', 'R']) {
    const sgn = side === 'L' ? 1 : -1, P = side === 'L' ? 'l' : 'r';
    const sh = mk['shoulder' + side], el = mk['elbow' + side], wr = mk['wrist' + side];
    add(MIX[P + 'Shoulder'], byName[spineTop].pos.clone().lerp(sh, 0.38), spineTop, 'arm' + side);
    add(MIX[P + 'Arm'], sh, MIX[P + 'Shoulder'], 'arm' + side);
    if (twist) add(`mixamorig:${side === 'L' ? 'Left' : 'Right'}ArmTwist`, sh.clone().lerp(el, 0.55), MIX[P + 'Arm'], 'twist' + side);
    add(MIX[P + 'ForeArm'], el, MIX[P + 'Arm'], 'arm' + side);
    if (twist) add(`mixamorig:${side === 'L' ? 'Left' : 'Right'}ForeArmTwist`, el.clone().lerp(wr, 0.35), MIX[P + 'ForeArm'], 'twist' + side);
    add(MIX[P + 'Hand'], wr, MIX[P + 'ForeArm'], 'hand' + side);
    if (fingers) {
      const dir = wr.clone().sub(el); if (dir.lengthSq() < 1e-12) dir.set(sgn, 0, 0); dir.normalize();
      // trục xoè ngón: vuông góc hướng tay, ưu tiên nằm ngang (lòng bàn tay úp khi T-pose)
      let spread = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), dir);
      if (spread.lengthSq() < 0.05) spread.set(0, 0, 1); spread.normalize();
      if (spread.z < 0) spread.negate(); // ngón cái về phía trước (+Z)
      const palmW = 0.038 * H, fl = (meta.body === 'chibi' ? 0.062 : 0.075) * H;
      const offs = { Thumb: 0.55, Index: 0.28, Middle: 0.02, Ring: -0.24, Pinky: -0.48 };
      const lens = { Thumb: 0.72, Index: 0.95, Middle: 1.05, Ring: 0.95, Pinky: 0.78 };
      for (const f of FINGERS) {
        const base = wr.clone().addScaledVector(dir, 0.045 * H).addScaledVector(spread, offs[f] * palmW);
        const fdir = f === 'Thumb' ? dir.clone().addScaledVector(spread, 0.85).normalize()
          : dir.clone().addScaledVector(spread, offs[f] * 0.35).normalize();
        let par = MIX[P + 'Hand'], p = base;
        [0.45, 0.32, 0.23].forEach((fr, i) => {
          const nm = `mixamorig:${side === 'L' ? 'Left' : 'Right'}Hand${f}${i + 1}`;
          add(nm, p, par, 'finger' + side); par = nm; p = p.clone().addScaledVector(fdir, fl * lens[f] * fr);
        });
        byName[par].endPos = p; // đầu ngón cho weighting
      }
    }
    const knee = mk['knee' + side], feet = mk['feet' + side];
    const hipX = cx + sgn * Math.max(0.04 * H, Math.abs(knee.x - cx) * 0.82);
    add(MIX[P + 'UpLeg'], V3(hipX, mk.root.y - 0.02 * H, mk.root.z), MIX.hips, 'leg' + side);
    if (twist) add(`mixamorig:${side === 'L' ? 'Left' : 'Right'}UpLegTwist`,
      byName[MIX[P + 'UpLeg']].pos.clone().lerp(knee, 0.5), MIX[P + 'UpLeg'], 'twist' + side);
    add(MIX[P + 'Leg'], knee, MIX[P + 'UpLeg'], 'leg' + side);
    if (twist) add(`mixamorig:${side === 'L' ? 'Left' : 'Right'}LegTwist`, knee.clone().lerp(feet, 0.35), MIX[P + 'Leg'], 'twist' + side);
    add(MIX[P + 'Foot'], feet, MIX[P + 'Leg'], 'leg' + side);
    add(MIX[P + 'Toe'], V3(feet.x, meta.minY + 0.012 * H, Math.max(feet.z + 0.05 * H, meta.frontZ - 0.02 * H)), MIX[P + 'Foot'], 'leg' + side);
  }
  // đoạn xương cho weighting: xương -> con đầu tiên / endPos / ngoại suy
  const kids = {}; defs.forEach(d => { if (d.parent) (kids[d.parent] = kids[d.parent] || []).push(d); });
  for (const d of defs) {
    const ks = (kids[d.name] || []).filter(k => !/Twist/.test(k.name));
    if (d.endPos) d.end = d.endPos;
    else if (/Twist/.test(d.name)) { const par = byName[d.parent]; const sib = (kids[d.parent] || []).find(k => !/Twist/.test(k.name));
      d.end = sib ? d.pos.clone().lerp(sib.pos, 0.8) : d.pos.clone().add(V3(0, -0.03 * H, 0)); d.wScale = 0.55; }
    else if (ks.length === 1) d.end = ks[0].pos;
    else if (d.kind === 'hips') d.end = d.pos.clone().add(V3(0, -0.05 * H, 0));
    else if (d.kind.startsWith('hand')) { const par = byName[d.parent];
      d.end = d.pos.clone().add(d.pos.clone().sub(par.pos).multiplyScalar(0.5)); }
    else if (/ToeBase/.test(d.name)) d.end = d.pos.clone().add(V3(0, 0, 0.035 * H));
    else if (ks.length > 1) d.end = ks.reduce((a, k) => a.add(k.pos), V3(0, 0, 0)).multiplyScalar(1 / ks.length);
    else d.end = d.pos.clone();
  }
  // dựng Bone thật
  const bones = {}, list = [];
  for (const d of defs) { const b = new THREE.Bone(); b.name = SAN(d.name); bones[d.name] = b; list.push(b); }
  for (const d of defs) { const b = bones[d.name];
    if (d.parent) { bones[d.parent].add(b); b.position.copy(d.pos).sub(byName[d.parent].pos); }
    else b.position.copy(d.pos); }
  const skeleton = new THREE.Skeleton(list);
  const group = new THREE.Group(); group.name = M.name + '_smartrig'; group.add(bones[MIX.hips]);

  // ---- skin weights: khoảng cách đoạn xương + bảo vệ đầu/tay/chân + voxel-average gần đúng ----
  const geos = rootGeos(M);
  const chinY = mk.chin.y, rootY = mk.root.y;
  const wristProj = {}; for (const side of ['L', 'R']) {
    const el = mk['elbow' + side], wr = mk['wrist' + side];
    wristProj[side] = { el, axis: wr.clone().sub(el).normalize(), len: wr.distanceTo(el) }; }
  const cell = H / ({ low: 22, med: 38, high: 60 }[voxel] || 38);
  const smoothIters = { low: 1, med: 3, high: 6 }[voxel] || 3;
  const tmp = new THREE.Vector3(), ab = new THREE.Vector3(), ap = new THREE.Vector3(), v = new THREE.Vector3();
  const pow = 4, eps = (0.008 * H) ** pow;
  for (const { m, g } of geos) {
    const pa = g.attributes.position, n = pa.count, nb = defs.length;
    const W = new Float32Array(n * nb);
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(pa, i); const sideX = v.x - cx;
      const inHead = v.y > chinY - 0.01 * H;
      const inTorso = v.y > rootY - 0.02 * H && v.y < mk.neck.y && Math.abs(sideX) < meta.torsoHalf * 0.85;
      for (let s = 0; s < nb; s++) {
        const d = defs[s]; let w = 0;
        const kind = d.kind;
        // bảo vệ: vùng đầu chỉ đầu/cổ; tay/ngón không nhận đỉnh trong thân; chân không nhận trên hông
        if (inHead && !(kind === 'head' || kind === 'neck')) w = 0;
        else if (!inHead && kind === 'head') w = 0;
        else if (inTorso && (kind.startsWith('hand') || kind.startsWith('finger'))) w = 0;
        else if (v.y > rootY + 0.04 * H && kind.startsWith('leg')) w = 0;
        else if (v.y < rootY - 0.10 * H && (kind === 'spine' || kind === 'neck')) w = 0;
        else {
          // đỉnh ngoài cổ tay (theo trục cẳng tay) thuộc bàn tay/ngón bên đó
          let handZone = null;
          for (const sd of ['L', 'R']) { const wp = wristProj[sd];
            if (ap.subVectors(v, wp.el).dot(wp.axis) > wp.len * 0.92) handZone = sd; }
          if (handZone && !(kind === 'hand' + handZone || kind === 'finger' + handZone)) w = 0;
          else {
            ab.subVectors(d.end, d.pos); ap.subVectors(v, d.pos);
            const t = Math.max(0, Math.min(1, ap.dot(ab) / Math.max(ab.lengthSq(), 1e-14)));
            tmp.copy(d.pos).addScaledVector(ab, t); let dist = v.distanceTo(tmp);
            if ((kind.endsWith('L') && sideX < -0.02 * H) || (kind.endsWith('R') && sideX > 0.02 * H)) dist *= 3; // không qua trục giữa
            w = (d.wScale || 1) / (dist ** pow + eps);
          }
        }
        W[i * nb + s] = w;
      }
    }
    // voxel-average gần đúng (thay heat-map voxel thật của ARP): trung bình weight trong ô voxel
    const vox = new Map();
    for (let i = 0; i < n; i++) { v.fromBufferAttribute(pa, i);
      const k = `${Math.floor(v.x / cell)},${Math.floor(v.y / cell)},${Math.floor(v.z / cell)}`;
      let a = vox.get(k); if (!a) vox.set(k, a = { sum: new Float32Array(nb), cnt: 0 });
      a.cnt++; for (let s = 0; s < nb; s++) a.sum[s] += W[i * nb + s]; }
    const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { v.fromBufferAttribute(pa, i);
      const a = vox.get(`${Math.floor(v.x / cell)},${Math.floor(v.y / cell)},${Math.floor(v.z / cell)}`);
      const blend = new Float32Array(nb); // 50% đỉnh + 50% voxel -> mượt kiểu heat diffusion
      for (let s = 0; s < nb; s++) blend[s] = W[i * nb + s] * 0.5 + (a.sum[s] / a.cnt) * 0.5;
      const idx = [...blend.keys()].sort((x, y) => blend[y] - blend[x]).slice(0, 4);
      let sum = 0; idx.forEach(j => sum += blend[j]); if (!(sum > 0)) { idx[0] = 0; sum = 1; blend[0] = 1; }
      idx.forEach((j, c) => { si[i * 4 + c] = j; sw[i * 4 + c] = blend[j] / sum; }); }
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
    const sm = new THREE.SkinnedMesh(g, m.material); sm.name = m.name || 'body'; group.add(sm);
  }
  group.updateMatrixWorld(true); skeleton.calculateInverses();
  group.traverse(o => { if (o.isSkinnedMesh) o.bind(skeleton, new THREE.Matrix4()); });
  group.traverse(o => { if (o.isSkinnedMesh) smoothWeightsTopo(o.geometry, smoothIters, 0.5); });
  const nm = analyze(group, M.name, M.format); nm.originalKey = M.originalKey;
  nm.smartRig = { fingers, spineCount, twist, voxel, body: meta.body };
  return nm;
}

export function createRigFromMarkers(opts) {
  assertSkeletonUnlocked('Smart Rig');
  const M = S.model; if (!M?.meshes?.length) throw new Error('Chưa có model có mesh');
  const J = job('Smart Rig: tạo skeleton + weights');
  try {
    J.set(0.3, 'dựng xương từ marker');
    const nm = buildSmartRig(M, opts);
    keepMarkers = true; setModel(nm); keepMarkers = false;
    rebuildMixer(); showMarkers($('#srShowMarkers')?.checked ?? true);
    history.push({ label: `Smart Rig (${nm.bones.length} xương)`,
      undo: () => { keepMarkers = true; setModel(M); keepMarkers = false; rebuildMixer(); showMarkers(true); },
      redo: () => { keepMarkers = true; setModel(nm); keepMarkers = false; rebuildMixer(); } });
    J.done(`${nm.bones.length} xương`);
    log(`Smart Rig: ${nm.bones.length} xương mixamorig, fingers=${opts.fingers} spine=${opts.spineCount} twist=${opts.twist} voxel=${opts.voxel}`, 'o');
    return nm;
  } catch (e) { J.fail(e); throw e; }
}

/** Thử pose nhanh: giơ tay -> gập gối -> cúi đầu -> về rest (kiểm weight bằng mắt). */
export function poseTest() {
  const M = S.model; if (!M?.bones?.length) throw new Error('Model chưa có rig');
  if (SR.poseAnim) { cancelAnimationFrame(SR.poseAnim); SR.poseAnim = null; toRest(M.bones); return 'stop'; }
  storeRest(M.bones); toRest(M.bones); setPlaying(false); A.mixer?.stopAllAction();
  const { canon } = detectMap(M.bones.map(b => b.name));
  const by = Object.fromEntries(M.bones.map(b => [b.name, b]));
  const B = k => by[canon[k]];
  const seq = [ // [thời lượng, hàm áp góc 0..1]
    [0.7, t => { if (B('lArm')) B('lArm').rotation.z = 1.9 * t; if (B('rArm')) B('rArm').rotation.z = -1.9 * t; }],
    [0.7, t => { if (B('lLeg')) B('lLeg').rotation.x = 1.6 * t; if (B('rLeg')) B('rLeg').rotation.x = 1.6 * t;
                 if (B('lUpLeg')) B('lUpLeg').rotation.x = -0.7 * t; if (B('rUpLeg')) B('rUpLeg').rotation.x = -0.7 * t; }],
    [0.7, t => { if (B('head')) B('head').rotation.x = 0.8 * t; if (B('neck')) B('neck').rotation.x = 0.4 * t; }],
    [0.6, () => {}],
  ];
  const total = seq.reduce((a, s) => a + s[0], 0), t0 = performance.now();
  const ease = t => t * t * (3 - 2 * t);
  const tick = () => { const el = (performance.now() - t0) / 1000;
    if (el >= total) { SR.poseAnim = null; toRest(M.bones); log('Thử pose xong — đã về rest', 'o'); return; }
    toRest(M.bones); let acc = 0;
    for (const [dur, fn] of seq) { const local = (el - acc) / dur;
      if (local >= 0 && local <= 1) fn(ease(Math.sin(Math.min(1, local) * Math.PI))); acc += dur; }
    SR.poseAnim = requestAnimationFrame(tick); };
  SR.poseAnim = requestAnimationFrame(tick);
  return 'start';
}

// ---------- Remap Animation Mixamo ----------
let srcSeq = 0;
export async function importRemapSource(name, buf) {
  const { root, animations } = await parseFile(name, buf);
  const rig = stripRig(root);
  if (!rig.bones.length) throw new Error(`${name}: không có xương nguồn — file animation cần rig (có/không skin đều được, nhưng phải có skeleton)`);
  if (!animations.length) throw new Error(`${name}: không có clip animation`);
  const src = { id: 'src' + (++srcSeq), name, rig, clips: animations.map(c => ({ name: c.name, clip: c })) };
  SR.sources.push(src); SR.curSource = src.id;
  log(`Remap nguồn ${name}: ${rig.bones.length} xương, ${animations.length} clip`, 'o');
  renderRemap(); return src;
}
export function sourcesFromLibrary() {
  let added = 0;
  for (const c of S.clips) { if (!c.rig?.bones?.length) continue;
    if (SR.sources.some(s => s.clips.some(x => x.clip === c.clip))) continue;
    const key = c.source || 'thư viện';
    let src = SR.sources.find(s => s.name === key && s.rig === c.rig);
    if (!src) { src = { id: 'src' + (++srcSeq), name: key, rig: c.rig, clips: [] }; SR.sources.push(src); }
    src.clips.push({ name: c.name, clip: c.clip }); added++; }
  if (added && !SR.curSource) SR.curSource = SR.sources[0].id;
  renderRemap(); return added;
}
const curSource = () => SR.sources.find(s => s.id === SR.curSource) || null;
/** Đọc bảng map hiện tại từ UI: {canonKey: sourceBoneName|null} */
export function readMapTable() {
  const map = {};
  $$('#rmMapTable select[data-canon]').forEach(sel => { map[sel.dataset.canon] = sel.value || null; });
  return map;
}
export function renderRemap() {
  const sel = $('#rmSource'); if (!sel) return;
  sel.innerHTML = SR.sources.map(s => `<option value="${s.id}">${esc(s.name)} (${s.rig.bones.length} xương, ${s.clips.length} clip)</option>`).join('')
    || '<option value="">— chưa có nguồn —</option>';
  if (SR.curSource) sel.value = SR.curSource;
  const src = curSource(), tbl = $('#rmMapTable'), info = $('#rmInfo');
  if (!src) { tbl.innerHTML = ''; info.textContent = 'Nhập FBX/GLB animation Mixamo (có hoặc không skin) để bắt đầu remap.'; return; }
  const auto = detectMap(src.rig.bones.map(b => b.name)).canon;
  const tMap = S.model ? detectMap(S.model.bones.map(b => b.name)).canon : {};
  const opts = cur => `<option value="">(không map)</option>` + src.rig.bones.map(b =>
    `<option value="${esc(b.name)}" ${b.name === cur ? 'selected' : ''}>${esc(b.name)}</option>`).join('');
  tbl.innerHTML = CANON.map(k => `<tr><td>${esc(CONVENTIONS.mixamo.names[k])}${tMap[k] ? '' : ' <span class="warn">(đích thiếu)</span>'}</td>
    <td>←</td><td><select data-canon="${k}">${opts(auto[k])}</select></td></tr>`).join('');
  const mapped = CANON.filter(k => auto[k]).length;
  info.textContent = `Preset Mixamo tự map ${mapped}/${CANON.length} xương canonical (ngón tay ghép tự động theo tên). Sửa tay bằng select rồi bấm Retarget.`;
}
/** Retarget toàn bộ clip nguồn sang rig hiện tại + chấm measureClip từng clip. */
export function retargetAll() {
  const src = curSource(); if (!src) throw new Error('Chưa có nguồn animation');
  const M = S.model; if (!M?.bones?.length) throw new Error('Model đích chưa có rig — Smart Rig trước');
  const map = readMapTable();
  const autoScale = $('#rmAutoScale')?.checked ?? true, inPlace = $('#rmInPlace')?.checked ?? false;
  const J = job(`Remap ${src.clips.length} clip → rig hiện tại`);
  const rows = [];
  try {
    libCmd(`Remap ${src.clips.length} clip từ ${src.name}`, () => {
      src.clips.forEach((c, i) => {
        J.set((i + 0.5) / src.clips.length, c.name);
        const r = retarget({ name: c.name, clip: c.clip, rig: src.rig }, M, S.fps, { map, autoScale, inPlace });
        const it = addClip(r.clip, { source: 'remap:' + src.name, rig: { root: M.root, bones: M.bones } });
        const m = measureClip(M, it);
        rows.push({ ...m, id: it.id, mapped: r.mapped, scale: r.scale });
        log(`Remap ${c.name}: map ${r.mapped} xương, scale ${r.scale.toFixed(3)}, điểm ${m.score}/100`, m.pass ? 'o' : 'w');
      });
    });
    SR.lastRows = rows;
    if (rows.length) selectClip(rows[rows.length - 1].id, true);
    rebuildMixer(); selectClip(S.curClip, true);
    renderRemapResults(rows);
    J.done(rows.map(r => `${r.name} ${r.score}/100`).join(' · '));
    return rows;
  } catch (e) { J.fail(e); throw e; }
}
function renderRemapResults(rows, fixed = null) {
  const el = $('#rmResults'); if (!el) return;
  el.innerHTML = `<table class="report"><tr><th>Clip</th><th>Điểm</th><th>Lỗi</th></tr>` +
    rows.map(r => `<tr><td>${esc(r.name)}</td><td class="${r.pass ? 'pass' : 'fail'}"><b>${r.score}/100</b></td><td>${esc((r.issues || []).join('; ') || '—')}</td></tr>`).join('') +
    (fixed?.length ? fixed.map(f => `<tr><td>${esc(f.name)}_qa_fix</td><td class="${f.after >= 70 ? 'pass' : 'fail'}"><b>${f.before} → ${f.after}/100</b></td><td>${esc((f.issuesAfter || []).join('; ') || '—')}</td></tr>`).join('') : '') +
    `</table>`;
}
export function fixRemapped() {
  if (!SR.lastRows.length) throw new Error('Chưa retarget — bấm Retarget trước');
  const done = fixAnimationClips(S.model, SR.lastRows);
  SR.lastFixed = done;
  if (!done.length) { toast('Không có lỗi sửa tự động được (hoặc clip đã đạt)'); return done; }
  renderRemapResults(SR.lastRows, done);
  const last = [...S.clips].reverse().find(c => c.name.endsWith('_qa_fix'));
  if (last) selectClip(last.id, true);
  toast(`Đã sửa ${done.length} clip → bản _qa_fix (Ctrl+Z hoàn tác)`, 'ok');
  return done;
}

// ---------- Export (FBX 7300 Universal/Humanoid + GLB) ----------
/** Bản sao model bỏ xương Twist (preset Humanoid), weight của twist dồn về xương cha. */
export function humanoidClone(M) {
  const root = M.root.clone(true);
  const bones = [], skinned = [], meshes = [];
  root.traverse(o => { if (o.isMesh) meshes.push(o); if (o.isSkinnedMesh) skinned.push(o); if (o.isBone) bones.push(o); });
  const twist = bones.filter(b => /twist/i.test(b.name));
  if (!twist.length) return analyze(root, M.name, M.format);
  const kept = bones.filter(b => !twist.includes(b));
  const keptIdx = new Map(kept.map((b, i) => [b, i]));
  const ancestorKept = b => { let p = b.parent; while (p && !keptIdx.has(p)) p = p.parent; return p; };
  for (const m of skinned) {
    const oldBones = m.skeleton.bones, oldInv = m.skeleton.boneInverses;
    // map theo tên sang xương trong bản clone (clone giữ nguyên tên/thứ tự)
    const byNameC = Object.fromEntries(bones.map(b => [b.name, b]));
    const remap = oldBones.map(ob => { const cb = byNameC[ob.name];
      return keptIdx.has(cb) ? keptIdx.get(cb) : keptIdx.get(ancestorKept(cb)); });
    const g = m.geometry.clone(), si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
    for (let i = 0; i < si.count; i++) { const acc = new Map();
      for (let k = 0; k < 4; k++) { const j = remap[si.getComponent(i, k)], w = sw.getComponent(i, k);
        if (w > 0) acc.set(j, (acc.get(j) || 0) + w); }
      const top = [...acc.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
      const s = top.reduce((a, x) => a + x[1], 0) || 1;
      for (let k = 0; k < 4; k++) { si.setComponent(i, k, top[k]?.[0] ?? 0); sw.setComponent(i, k, top[k] ? top[k][1] / s : 0); } }
    m.geometry = g;
    const invs = kept.map(b => { const oi = oldBones.findIndex(ob => ob.name === b.name);
      return oi >= 0 ? oldInv[oi].clone() : new THREE.Matrix4(); });
    m.skeleton = new THREE.Skeleton(kept, invs);
  }
  for (const b of twist) { [...b.children].forEach(c => b.parent?.attach(c)); b.removeFromParent(); }
  root.updateMatrixWorld(true);
  return analyze(root, M.name, M.format);
}
export async function exportRemap(kind) { // kind: 'fbx-universal' | 'fbx-humanoid' | 'glb'
  const M = S.model; if (!M?.bones?.length) throw new Error('Chưa có model đã rig');
  const clips = S.clips.filter(c => clipMatchesModel(c.clip, M) > 0.5).map(c => c.clip);
  if (!clips.length) throw new Error('Chưa có clip nào khớp rig hiện tại — Retarget trước');
  const base = M.name.replace(/[^\w\-]+/g, '_');
  const J = job('Export ' + kind.toUpperCase());
  try {
    toRest(M.bones);
    if (kind === 'glb') {
      download(await exportGLB(M.root, clips, { binary: true, mixamoColon: true }), base + '_remap.glb');
      J.done(`${clips.length} clip`);
    } else {
      const humanoid = kind === 'fbx-humanoid';
      const model = humanoid ? humanoidClone(M) : M;
      const r = await writeFBX(model, clips, { fps: S.fps, mixamoColon: true, version: 7300 });
      download(r.bytes, `${base}_${humanoid ? 'humanoid' : 'universal'}.fbx`);
      log(`FBX 7300 ${humanoid ? 'Humanoid (bỏ twist)' : 'Universal (giữ mọi xương)'}: ${r.stats.bones} xương, ${r.stats.clips} clip`, 'o');
      J.done(`${r.stats.bones} xương, ${r.stats.clips} clip`);
    }
    applyTime();
  } catch (e) { J.fail(e); throw e; }
}

// ---------- Graph Editor mini ----------
const GE = { bone: null, channel: 'quaternion.x', drag: null, geom: null };
SR.graph = GE; // cho kiểm chứng tự động đọc hình học canvas
function geTrack() {
  const it = curItem(); if (!it || !GE.bone) return null;
  const prop = GE.channel.split('.')[0];
  return it.clip.tracks.find(t => t.name === GE.bone + '.' + prop) || null;
}
export function renderGraphBones() {
  const sel = $('#geBone'); if (!sel) return;
  const it = curItem();
  const names = it ? [...new Set(it.clip.tracks.map(t => t.name.slice(0, t.name.lastIndexOf('.'))))]
    : (S.model?.bones.map(b => b.name) || []);
  const prev = GE.bone;
  sel.innerHTML = names.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('') || '<option value="">— chưa có clip —</option>';
  GE.bone = names.includes(prev) ? prev : (names.find(n => /hips/i.test(n)) || names[0] || null);
  if (GE.bone) sel.value = GE.bone;
  drawGraph();
}
export function drawGraph() {
  const cv = $('#geCanvas'); if (!cv || !cv.clientWidth) return;
  const w = cv.clientWidth, h = cv.clientHeight || 150;
  if (cv.width !== w) cv.width = w; if (cv.height !== h) cv.height = h;
  const g = cv.getContext('2d'); g.fillStyle = '#0b0f16'; g.fillRect(0, 0, w, h);
  const it = curItem(), tr = geTrack(), info = $('#geInfo');
  if (!it || !tr) { g.fillStyle = '#7a8699'; g.font = '11px sans-serif';
    g.fillText(it ? 'Xương này không có track ' + GE.channel.split('.')[0] : 'Chọn một clip trong thư viện', 10, 22);
    if (info) info.textContent = ''; GE.geom = null; return; }
  const comp = 'xyzw'.indexOf(GE.channel.split('.')[1]), vs = tr.getValueSize();
  const dur = it.clip.duration || 1, n = tr.times.length;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) { const v = tr.values[i * vs + comp]; lo = Math.min(lo, v); hi = Math.max(hi, v); }
  if (GE.channel.startsWith('quaternion')) { lo = Math.min(lo, -1); hi = Math.max(hi, 1); }
  const pad = (hi - lo) * 0.12 || 0.1; lo -= pad; hi += pad;
  const L = 38, R = 8, T = 8, B = 16;
  const X = t => L + t / dur * (w - L - R), Y = v => T + (hi - v) / (hi - lo) * (h - T - B);
  GE.geom = { X, Y, invY: y => hi - (y - T) / (h - T - B) * (hi - lo), lo, hi, dur, comp, vs };
  g.strokeStyle = '#1d2736'; g.fillStyle = '#7a8699'; g.font = '9px sans-serif';
  const dec = (hi - lo) < 0.02 ? 4 : (hi - lo) < 0.2 ? 3 : 2;
  for (let i = 0; i <= 4; i++) { const v = lo + (hi - lo) * i / 4, y = Y(v);
    g.beginPath(); g.moveTo(L, y); g.lineTo(w - R, y); g.stroke(); g.fillText(v.toFixed(dec), 2, y + 3); }
  if (lo < 0 && hi > 0) { g.strokeStyle = '#33465e'; g.beginPath(); g.moveTo(L, Y(0)); g.lineTo(w - R, Y(0)); g.stroke(); }
  g.fillText('0s', L, h - 4); g.fillText(dur.toFixed(2) + 's', w - 42, h - 4);
  // đường cong (nội suy thật của track)
  const interp = tr.createInterpolant();
  g.strokeStyle = '#1fd2ff'; g.lineWidth = 1.6; g.beginPath();
  for (let px = 0; px <= w - L - R; px += 2) { const t = px / (w - L - R) * dur;
    const y = Y(interp.evaluate(t)[comp]); px === 0 ? g.moveTo(X(t), y) : g.lineTo(X(t), y); }
  g.stroke(); g.lineWidth = 1;
  // điểm key
  const step = Math.max(1, Math.floor(n / 220));
  for (let i = 0; i < n; i += step) { const x = X(tr.times[i]), y = Y(tr.values[i * vs + comp]);
    g.fillStyle = GE.drag?.idx === i ? '#ffd34d' : '#ffb547';
    g.beginPath(); g.arc(x, y, GE.drag?.idx === i ? 4.5 : 3, 0, 7); g.fill(); }
  // playhead
  g.strokeStyle = '#ff4d5e'; g.beginPath(); g.moveTo(X(A.time), T); g.lineTo(X(A.time), h - B); g.stroke();
  if (info) info.textContent = `${it.name} · ${GE.bone}.${GE.channel} · ${n} key · kéo điểm theo trục giá trị (Ctrl+Z hoàn tác)`;
}
function gePointer(e, phase) {
  const cv = $('#geCanvas'), tr = geTrack(), gm = GE.geom;
  if (!tr || !gm) return;
  const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  if (phase === 'down') {
    let best = -1, bd = 1e9;
    for (let i = 0; i < tr.times.length; i++) { const dx = Math.abs(gm.X(tr.times[i]) - x);
      const dy = Math.abs(gm.Y(tr.values[i * gm.vs + gm.comp]) - y);
      if (dx < 9 && dy < 14 && dx + dy < bd) { bd = dx + dy; best = i; } }
    if (best >= 0) { GE.drag = { idx: best, before: Float32Array.from(tr.values), track: tr, clipName: curItem().name };
      cv.setPointerCapture(e.pointerId); }
    else { // click trống: seek
      const it = curItem(); A.time = Math.max(0, Math.min(it.clip.duration, (x - 38) / (cv.clientWidth - 46) * it.clip.duration));
      setPlaying(false); applyTime(); drawGraph(); }
  } else if (phase === 'move' && GE.drag) {
    const { idx, track } = GE.drag; let val = gm.invY(y);
    if (GE.channel.startsWith('quaternion')) val = Math.max(-1, Math.min(1, val));
    track.values[idx * gm.vs + gm.comp] = val;
    if (track.getValueSize() === 4) { // chuẩn hoá lại quaternion của key đó
      const o = idx * 4, l = Math.hypot(track.values[o], track.values[o + 1], track.values[o + 2], track.values[o + 3]) || 1;
      for (let k = 0; k < 4; k++) track.values[o + k] /= l; }
    applyTime(); drawGraph();
  } else if (phase === 'up' && GE.drag) {
    const { before, track, idx } = GE.drag; const after = Float32Array.from(track.values); GE.drag = null;
    history.push({ label: `Graph: sửa key ${GE.bone}.${GE.channel} #${idx}`,
      undo: () => { track.values.set(before); applyTime(); drawGraph(); },
      redo: () => { track.values.set(after); applyTime(); drawGraph(); } });
    log(`Graph Editor: ${GE.bone}.${GE.channel} key #${idx} = ${after[idx * gm.vs + gm.comp].toFixed(3)}`, 'o');
    drawGraph();
  }
}
function geNewVersion(kind) {
  const it = curItem(); if (!it) throw new Error('Chưa chọn clip');
  const c = kind === 'smooth' ? smoothClip(it.clip, 2) : kind === 'loop' ? loopBlend(it.clip, 6) : fixContinuity(it.clip);
  libCmd(`Graph ${kind} → ${c.name}`, () => { const n = addClip(c, { source: it.source, rig: it.rig }); selectClip(n.id, true); });
  toast('Đã tạo clip mới ' + c.name + ' (bản gốc giữ nguyên)', 'ok');
}

// ---------- bảng marker sửa số ----------
function renderMarkerTable() {
  const tbl = $('#srMarkerTable'); if (!tbl) return;
  if (!SR.markers) { tbl.innerHTML = ''; return; }
  const step = SR.meta.H / 200;
  tbl.innerHTML = MARKERS.map(([key, label]) => { const p = SR.markers[key];
    return `<tr><td>${label}</td>${['x', 'y', 'z'].map(ax =>
      `<td><input type="number" step="${step}" data-mk="${key}" data-ax="${ax}" value="${p[ax].toFixed(4)}"></td>`).join('')}</tr>`; }).join('');
}

// ---------- nối UI ----------
export function initSmartRig() {
  const T = (id, f) => $(id)?.addEventListener('click', async () => {
    try { await f(); } catch (e) { toast(e.message, 'err'); log(e.message, 'e'); } });
  const mirrorOn = () => $('#srMirror')?.checked;

  T('#srSuggest', () => {
    const meta = suggestMarkers();
    $('#srInfo').textContent = `Dáng: ${meta.body === 'chibi' ? 'CHIBI (đầu to)' : 'người lớn'} · đầu ${(meta.headFrac * 100).toFixed(0)}% chiều cao · ${meta.armPose}. Kéo marker trên viewport hoặc sửa số, rồi bấm Tạo Rig.`;
    showMarkers(true); renderMarkerTable();
    log(`Smart Rig gợi ý marker: ${meta.body}, H=${meta.H.toFixed(3)}`, 'o');
  });
  $('#srShowMarkers')?.addEventListener('change', e => showMarkers(e.target.checked));
  T('#srViewFront', () => { SR.dragPlane = 'front'; viewPreset('front');
    $('#srViewFront').classList.add('on'); $('#srViewSide').classList.remove('on'); });
  T('#srViewSide', () => { SR.dragPlane = 'side'; viewPreset('side');
    $('#srViewSide').classList.add('on'); $('#srViewFront').classList.remove('on'); });
  T('#srCreate', async () => {
    if (!SR.markers) throw new Error('Bấm "Tự gợi ý marker" trước');
    if (S.model?.skinned?.length && !await confirmBox('Model đã có rig',
      '<p>Smart Rig sẽ <b>thay rig hiện tại</b> bằng rig mới từ marker (mesh/màu giữ nguyên, Ctrl+Z hoàn tác).</p>')) return;
    createRigFromMarkers({ fingers: $('#srFingers').checked, spineCount: +$('#srSpine').value,
      twist: $('#srTwist').checked, voxel: $('#srVoxel').value });
    toast(`Đã tạo rig ${S.model.bones.length} xương — thử pose hoặc Remap animation`, 'ok');
  });
  T('#srPose', () => { const r = poseTest(); $('#srPose').textContent = r === 'start' ? '■ Dừng thử pose' : 'Thử pose nhanh';
    if (r === 'start') setTimeout(() => { $('#srPose').textContent = 'Thử pose nhanh'; }, 3100); });
  $('#srMarkerTable')?.addEventListener('change', e => {
    const inp = e.target.closest('input[data-mk]'); if (!inp || !SR.markers) return;
    const key = inp.dataset.mk, before = SR.markers[key].clone();
    const after = before.clone(); after[inp.dataset.ax] = parseFloat(inp.value) || 0;
    setMarker(key, after, { mirror: mirrorOn() });
    const afterAll = Object.fromEntries(Object.entries(SR.markers).map(([k, v]) => [k, v.clone()]));
    const beforeAll = { ...afterAll, [key]: before };
    if (mirrorOn() && MIRROR[key]) beforeAll[MIRROR[key]] = SR.markers[MIRROR[key]].clone()
      .setX(2 * SR.meta.cx - before.x);
    history.push({ label: 'Sửa marker ' + key,
      undo: () => { Object.entries(beforeAll).forEach(([k, v]) => SR.markers[k].copy(v)); syncMarkerViz(); renderMarkerTable(); },
      redo: () => { Object.entries(afterAll).forEach(([k, v]) => SR.markers[k].copy(v)); syncMarkerViz(); renderMarkerTable(); } });
  });

  // kéo marker trên viewport (capture để thắng OrbitControls/picking xương)
  const cv = $('#view'); let drag = null;
  cv.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !SR.group?.visible || !SR.markers || !S.model) return;
    const ray = pointerRay(e).ray; let best = null, bd = Infinity;
    for (const [key] of MARKERS) { const c = SR.spheres[key].position;
      const d = ray.distanceToPoint(c); const r = SR.spheres[key].geometry.parameters.radius * 2.4;
      if (d < r && d < bd) { bd = d; best = key; } }
    if (!best) return;
    e.preventDefault(); e.stopPropagation();
    V.controls.enabled = false;
    drag = { key: best, before: Object.fromEntries(Object.entries(SR.markers).map(([k, v]) => [k, v.clone()])) };
    cv.setPointerCapture(e.pointerId);
  }, true);
  cv.addEventListener('pointermove', e => {
    if (!drag || !S.model) return;
    const M = S.model; M.root.updateMatrixWorld(true);
    const origin = M.root.localToWorld(SR.markers[drag.key].clone());
    const q = M.root.getWorldQuaternion(new THREE.Quaternion());
    const normal = (SR.dragPlane === 'side' ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1)).applyQuaternion(q);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, origin);
    const hit = new THREE.Vector3();
    if (pointerRay(e).ray.intersectPlane(plane, hit)) {
      const local = M.root.worldToLocal(hit.clone());
      setMarker(drag.key, local, { mirror: mirrorOn() });
    }
  });
  cv.addEventListener('pointerup', () => {
    if (!drag) return; V.controls.enabled = true;
    const before = drag.before, key = drag.key; drag = null;
    const after = Object.fromEntries(Object.entries(SR.markers).map(([k, v]) => [k, v.clone()]));
    history.push({ label: 'Kéo marker ' + key,
      undo: () => { Object.entries(before).forEach(([k, v]) => SR.markers[k].copy(v)); syncMarkerViz(); renderMarkerTable(); },
      redo: () => { Object.entries(after).forEach(([k, v]) => SR.markers[k].copy(v)); syncMarkerViz(); renderMarkerTable(); } });
  });

  // Remap
  $('#rmImport')?.addEventListener('change', async e => {
    for (const f of [...e.target.files]) { try { await importRemapSource(f.name, await f.arrayBuffer()); }
      catch (err) { toast(err.message, 'err'); log(err.message, 'e'); } }
    e.target.value = '';
  });
  T('#rmFromLib', () => { const n = sourcesFromLibrary();
    toast(n ? `Đã lấy ${n} clip từ thư viện làm nguồn` : 'Thư viện chưa có clip kèm rig nguồn'); });
  $('#rmSource')?.addEventListener('change', e => { SR.curSource = e.target.value; renderRemap(); });
  T('#rmRetarget', () => retargetAll());
  T('#rmFix', () => fixRemapped());
  T('#rmExpFbxU', () => exportRemap('fbx-universal'));
  T('#rmExpFbxH', () => exportRemap('fbx-humanoid'));
  T('#rmExpGlb', () => exportRemap('glb'));

  // Graph Editor
  $('#geBone')?.addEventListener('change', e => { GE.bone = e.target.value; drawGraph(); });
  $('#geChannel')?.addEventListener('change', e => { GE.channel = e.target.value; drawGraph(); });
  const gcv = $('#geCanvas');
  gcv?.addEventListener('pointerdown', e => gePointer(e, 'down'));
  gcv?.addEventListener('pointermove', e => gePointer(e, 'move'));
  gcv?.addEventListener('pointerup', e => gePointer(e, 'up'));
  T('#geSmooth', () => geNewVersion('smooth'));
  T('#geLoop', () => geNewVersion('loop'));
  T('#geCont', () => geNewVersion('cont'));
  V.frameHooks.push(() => { if (A.playing && $('#sec-graph')?.classList.contains('open')) drawGraph(); });

  on('model', () => {
    if (!keepMarkers) { SR.markers = null; SR.meta = null; showMarkers(false); renderMarkerTable();
      const i = $('#srInfo'); if (i) i.textContent = 'Nạp mesh chưa rig rồi bấm "Tự gợi ý marker".'; }
    renderRemap(); renderGraphBones();
  });
  on('clips', () => renderGraphBones());
  on('clipSel', () => renderGraphBones());
  renderRemap(); renderGraphBones();
  return SR;
}
