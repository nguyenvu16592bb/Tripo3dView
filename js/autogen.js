// Auto Gen Mocap một chạm: Character -> Rig -> Source -> Map -> Retarget -> QA -> Export.
// Học QUY TRÌNH từ Auto-Rig Pro (Smart marker -> Match to Rig -> Bind -> Mixamo Remap; và remap mocap:
// Freeze Source Armature, sửa scale 0.01/rotation 90°, Build Bones List map mixamorig -> c_* IK/Pole/FK,
// preset .bmap, Interactive Tweaks additive rotation/location, Location Scale Multiplier,
// Redefine Rest Pose) theo mô tả của user. KHÔNG chép code/tài sản Auto-Rig Pro thương mại:
// toàn bộ thuật toán tự viết trên nền Smart Rig/retarget/QA sẵn có của studio. Không API key.
// Nhân vật/clip demo theo hướng võ hiệp (Idle/Walk/Run/Attack/DrawSword/Skill/Meditate/Jump khinh công).
import * as THREE from 'three';
import { S, $, $$, on, log, toast, job, download, esc, nextFrame } from './core.js';
import { parseFile, analyze, setModel, exportGLB } from './model.js';
import { A, addClip, libCmd, selectClip, rebuildMixer, retarget, stripRig, toRest, storeRest,
  applyTime, setPlaying, clipMatchesModel } from './anim.js';
import { detectMap, conventionOf, CANON, REQUIRED, CONVENTIONS } from './bones.js';
import { measureClip, fixAnimationClips } from './animqa.js';
import { suggestMarkers, createRigFromMarkers, showMarkers } from './smartrig.js';
import { solveTwoBone, poleWorld } from './ik.js';
import { exportFBX as writeFBX } from './fbx.js';
import { startCamera, startVideo, stopMocap, toggleRecord } from './mocap.js';

export const AG = {
  kind: 'mixamo',          // 'mixamo' | 'v2fun' | 'video' | 'library'
  source: null,            // {name, kind, rig:{root,bones}, clips:[{name,clip}], norm:{...}, restRedefined, prevRest}
  tweaks: {},              // {canonKey:{rx,ry,rz (độ), lx,ly,lz (đơn vị model)}}
  steps: {},               // id -> {st:'wait|run|ok|fail', msg}
  lastResult: null,        // {clips:[item], rows:[qa], fixed:[], exports:{}}
  currentJob: null,
};
const STEP_DEFS = [
  ['character', '1. Character'], ['rig', '2. Rig (Smart Rig nếu chưa rig)'],
  ['source', '3. Source mocap'], ['normalize', '4. Chuẩn hoá source (Freeze/scale/rotation/rest)'],
  ['map', '5. Build Bones List / Map'], ['retarget', '6. Retarget + Tweaks + khoá chân IK'],
  ['qa', '7. QA đo điểm + sửa tự động'], ['export', '8. Export FBX 7300 + GLB'],
];
const D2R = Math.PI / 180;

// ---------- trạng thái từng bước ----------
function setStep(id, st, msg = '') {
  AG.steps[id] = { st, msg };
  const el = $('#agSteps'); if (!el) return;
  const icon = { wait: '…', run: '▶', ok: '✔', fail: '✖' }[st];
  el.innerHTML = STEP_DEFS.map(([k, label]) => { const s = AG.steps[k] || { st: 'wait', msg: '' };
    return `<li class="ag-${s.st}"><b>${{ wait: '…', run: '▶', ok: '✔', fail: '✖' }[s.st]}</b> ${esc(label)}${s.msg ? ` <small>${esc(s.msg)}</small>` : ''}</li>`; }).join('');
  void icon;
}
function resetSteps() { AG.steps = {}; STEP_DEFS.forEach(([k]) => AG.steps[k] = { st: 'wait', msg: '' }); setStep('character', 'wait'); }

// ---------- chuẩn hoá source ----------
const topBones = rig => rig.bones.filter(b => !b.parent?.isBone);
function rigHeight(rig) {
  rig.root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(rig.root.matrixWorld).invert();
  let lo = Infinity, hi = -Infinity; const p = new THREE.Vector3();
  for (const b of rig.bones) { b.getWorldPosition(p).applyMatrix4(inv); lo = Math.min(lo, p.y); hi = Math.max(hi, p.y); }
  return hi - lo;
}
/** Nhân tỉ lệ toàn bộ source: vị trí xương + track position (cm -> m khi factor 0.01...). */
export function rescaleSource(rig, clips, factor) {
  if (!Number.isFinite(factor) || factor <= 0 || factor === 1) return;
  for (const b of rig.bones) b.position.multiplyScalar(factor);
  for (const c of clips) for (const t of c.clip.tracks)
    if (t.name.endsWith('.position')) for (let i = 0; i < t.values.length; i++) t.values[i] *= factor;
  rig.bones.forEach(b => delete b.userData.rest); storeRest(rig.bones); toRest(rig.bones);
}
/** Đổi tên xương ngón ARP c_thumb1.l / CC CC_Base_L_Thumb1 -> mixamorig:LeftHandThumb1 (+ track)
 *  để retarget ghép ngón theo tên chuẩn hoá như Mixamo<->Mixamo. Trả số xương đã đổi. */
export function renameFingerBones(rig, clips) {
  const FING = { thumb: 'Thumb', index: 'Index', middle: 'Middle', ring: 'Ring', pinky: 'Pinky', pinkie: 'Pinky' };
  const map = {};
  for (const b of rig.bones) {
    const bare = b.name.replace(/^.*[:|]/, '');
    let m = bare.match(/^c_(thumb|index|middle|ring|pinky|pinkie)_?(\d)[._](l|r)$/i)
      || bare.match(/^cc_base_(l|r)_(thumb|index|middle|ring|pinky|pinkie)_?(\d)$/i);
    if (!m) continue;
    const side = (m[1].length === 1 ? m[1] : m[3]).toLowerCase() === 'l' ? 'Left' : 'Right';
    const fing = FING[(m[1].length === 1 ? m[2] : m[1]).toLowerCase()];
    const idx = m[1].length === 1 ? m[3] : m[2];
    if (+idx < 1 || +idx > 3) continue; // đốt 4 = đầu ngón (End), giữ nguyên
    map[b.name] = `mixamorig:${side}Hand${fing}${idx}`;
  }
  const names = Object.keys(map); if (!names.length) return 0;
  for (const b of rig.bones) if (map[b.name]) b.name = map[b.name];
  for (const c of clips) for (const t of c.clip.tracks) {
    const i = t.name.lastIndexOf('.'); const bn = t.name.slice(0, i);
    if (map[bn]) t.name = map[bn] + t.name.slice(i);
  }
  return names.length;
}
/**
 * Freeze Source Armature: bake transform của armature cha (scale 0.01, rotation 90° kiểu FBX/Blender)
 * vào xương gốc + track, root source về identity. Tự nhận diện scale/rotation và báo rõ đã sửa gì.
 * Sau freeze, nếu chiều cao rig vẫn ở đơn vị cm (>10) hoặc quá nhỏ (<0.05) thì rescale về mét.
 */
export function normalizeSource(rig, clips) {
  const info = { frozen: [], scaleFix: null, heightBefore: 0, heightAfter: 0, fingersRenamed: 0, convention: '' };
  rig.root.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4().copy(rig.root.matrixWorld).invert();
  info.heightBefore = rigHeight(rig);
  for (const top of topBones(rig)) {
    // ma trận từ root source tới cha của xương gốc (armature node chứa scale/rotation)
    const P = new THREE.Matrix4().multiplyMatrices(rootInv, top.parent ? top.parent.matrixWorld : new THREE.Matrix4());
    const t = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    P.decompose(t, q, s);
    const ang = 2 * Math.acos(Math.min(1, Math.abs(q.w))) / D2R;
    const uniform = Math.max(Math.abs(s.x - s.y), Math.abs(s.x - s.z)) < 1e-4 * Math.max(1, Math.abs(s.x));
    if (Math.abs(s.x - 1) < 1e-6 && ang < 0.01 && t.length() < 1e-9) continue; // đã identity
    if (!uniform) { info.frozen.push(`${top.name}: scale không đồng đều (${s.x.toFixed(3)},${s.y.toFixed(3)},${s.z.toFixed(3)}) — chỉ bake rotation/translation, giữ scale xương`); }
    const k = uniform ? s.x : 1;
    const axis = new THREE.Vector3(q.x, q.y, q.z); const axName = axis.lengthSq() > 1e-12
      ? 'XYZ'[axis.toArray().map(Math.abs).indexOf(Math.max(...axis.toArray().map(Math.abs)))] : '-';
    info.frozen.push(`${top.name}: freeze scale ${s.x.toFixed(4)}${Math.abs(s.x - 0.01) < 0.001 ? ' (0.01 kiểu FBX cm)' : ''}` +
      ` + rotation ${ang.toFixed(1)}° trục ${axName}${Math.abs(ang - 90) < 2 ? ' (90° Z-up)' : ''} + dịch (${t.x.toFixed(3)},${t.y.toFixed(3)},${t.z.toFixed(3)}) vào xương`);
    // xương con: vị trí local nhân k (bake scale), quaternion giữ nguyên (delta xoay không đổi)
    const subtree = []; top.traverse(o => { if (o.isBone) subtree.push(o); });
    for (const b of subtree) if (b !== top) b.position.multiplyScalar(k);
    const frozenPos = top.position.clone().multiplyScalar(k).applyQuaternion(q).add(t);
    top.position.copy(frozenPos);
    top.quaternion.premultiply(q);
    if (uniform) top.scale.set(1, 1, 1);
    // track: position mọi xương trong cây nhân k; riêng xương gốc thêm rotation/dịch của armature
    const inTree = new Set(subtree.map(b => b.name));
    for (const c of clips) for (const tr of c.clip.tracks) {
      const i = tr.name.lastIndexOf('.'); const bn = tr.name.slice(0, i), prop = tr.name.slice(i + 1);
      if (!inTree.has(bn)) continue;
      if (prop === 'position') {
        for (let j = 0; j < tr.values.length; j += 3) {
          const v = new THREE.Vector3(tr.values[j], tr.values[j + 1], tr.values[j + 2]).multiplyScalar(k);
          if (bn === top.name) v.applyQuaternion(q).add(t);
          tr.values[j] = v.x; tr.values[j + 1] = v.y; tr.values[j + 2] = v.z;
        }
      } else if (prop === 'quaternion' && bn === top.name) {
        for (let j = 0; j < tr.values.length; j += 4) {
          const qq = new THREE.Quaternion(tr.values[j], tr.values[j + 1], tr.values[j + 2], tr.values[j + 3]).premultiply(q);
          tr.values[j] = qq.x; tr.values[j + 1] = qq.y; tr.values[j + 2] = qq.z; tr.values[j + 3] = qq.w;
        }
      }
    }
    top.userData._agFrozen = true; // gom vào root identity ở cuối
  }
  // root identity mới chứa các xương gốc đã freeze (bỏ armature node cũ)
  const tops = topBones(rig);
  if (tops.some(b => b.userData._agFrozen)) {
    const newRoot = new THREE.Group(); newRoot.name = (rig.root.name || 'source') + '_frozen';
    for (const top of tops) { delete top.userData._agFrozen; newRoot.add(top); }
    rig.root = newRoot;
  }
  rig.bones.forEach(b => delete b.userData.rest); storeRest(rig.bones); toRest(rig.bones);
  // đơn vị: cm (cao >10) -> m; quá nhỏ -> phóng về mét. Đây là "sửa scale 0.01 tự nhận diện".
  let h = rigHeight(rig);
  if (h > 10) { rescaleSource(rig, clips, 0.01); info.scaleFix = `chiều cao rig ${h.toFixed(1)} (đơn vị cm) -> nhân 0.01 về mét`; }
  else if (h > 0 && h < 0.05) { rescaleSource(rig, clips, 100); info.scaleFix = `chiều cao rig ${h.toFixed(4)} quá nhỏ -> nhân 100 về mét`; }
  info.heightAfter = rigHeight(rig);
  info.fingersRenamed = renameFingerBones(rig, clips);
  info.convention = conventionOf(rig.bones.map(b => b.name));
  if (!info.frozen.length && !info.scaleFix) info.frozen.push('armature đã identity (scale 1, rotation 0°) — không cần freeze');
  return info;
}
/** Redefine Rest Pose: rest của source = pose frame đầu clip đầu tiên (delta retarget tính từ đó).
 *  Gọi lại để khôi phục rest gốc. Trả true nếu đang ở rest mới. */
export function redefineRestPose(source) {
  const rig = source.rig;
  if (source.restRedefined) { // khôi phục
    for (const b of rig.bones) if (source.prevRest?.has(b)) b.userData.rest = source.prevRest.get(b);
    source.restRedefined = false; toRest(rig.bones); return false;
  }
  source.prevRest = new Map(rig.bones.map(b => [b, b.userData.rest]));
  const clip = source.clips[0]?.clip;
  if (clip) { const mixer = new THREE.AnimationMixer(rig.root); const act = mixer.clipAction(clip); act.play();
    act.time = 0; mixer.update(0); rig.root.updateMatrixWorld(true); act.stop(); mixer.uncacheRoot(rig.root); }
  for (const b of rig.bones) b.userData.rest = { p: b.position.clone(), q: b.quaternion.clone(), s: b.scale.clone() };
  source.restRedefined = true; toRest(rig.bones); return true;
}

// ---------- hậu xử lý clip sau retarget ----------
const canonBones = M => { const { canon } = detectMap(M.bones.map(b => b.name));
  const by = Object.fromEntries(M.bones.map(b => [b.name, b])); return { canon, B: k => by[canon[k]] || null, by }; };

/** Location Scale Multiplier: nhân độ dời hông (quanh vị trí rest) — ARP gợi ý ~0.90 khi chân trượt/lún. */
export function applyLocationScale(clip, M, mult) {
  if (!Number.isFinite(mult) || mult === 1) return clip;
  const c = clip.clone(); c.name = clip.name;
  const { B } = canonBones(M); const hips = B('hips'); if (!hips) return c;
  storeRest(M.bones); const rest = hips.userData.rest.p;
  const tr = c.tracks.find(t => t.name === hips.name + '.position'); if (!tr) return c;
  for (let i = 0; i < tr.values.length; i += 3)
    for (let a = 0; a < 3; a++) tr.values[i + a] = rest.getComponent(a) + (tr.values[i + a] - rest.getComponent(a)) * mult;
  return c;
}
/** Interactive Tweaks: cộng rotation XYZ (độ, local) + location XYZ cho từng xương canonical. */
export function applyTweaks(clip, M, tweaks = AG.tweaks) {
  const active = Object.entries(tweaks).filter(([, t]) => t && (t.rx || t.ry || t.rz || t.lx || t.ly || t.lz));
  if (!active.length) return clip;
  const c = clip.clone(); c.name = clip.name;
  const { B } = canonBones(M); storeRest(M.bones);
  for (const [key, t] of active) {
    const bone = B(key); if (!bone) { log(`Tweak ${key}: model đích thiếu xương, bỏ qua`, 'w'); continue; }
    if (t.rx || t.ry || t.rz) {
      const dq = new THREE.Quaternion().setFromEuler(new THREE.Euler((t.rx || 0) * D2R, (t.ry || 0) * D2R, (t.rz || 0) * D2R, 'XYZ'));
      let tr = c.tracks.find(x => x.name === bone.name + '.quaternion');
      if (!tr) { tr = new THREE.QuaternionKeyframeTrack(bone.name + '.quaternion', [0, c.duration],
        [...bone.userData.rest.q.toArray(), ...bone.userData.rest.q.toArray()]); c.tracks.push(tr); }
      for (let i = 0; i < tr.values.length; i += 4) {
        const q = new THREE.Quaternion(tr.values[i], tr.values[i + 1], tr.values[i + 2], tr.values[i + 3]).multiply(dq);
        tr.values[i] = q.x; tr.values[i + 1] = q.y; tr.values[i + 2] = q.z; tr.values[i + 3] = q.w;
      }
    }
    if (t.lx || t.ly || t.lz) {
      let tr = c.tracks.find(x => x.name === bone.name + '.position');
      if (!tr) { const p = bone.userData.rest.p; tr = new THREE.VectorKeyframeTrack(bone.name + '.position',
        [0, c.duration], [p.x, p.y, p.z, p.x, p.y, p.z]); c.tracks.push(tr); }
      for (let i = 0; i < tr.values.length; i += 3) {
        tr.values[i] += t.lx || 0; tr.values[i + 1] += t.ly || 0; tr.values[i + 2] += t.lz || 0;
      }
    }
  }
  return c;
}
/**
 * Khoá chân IK: chân chạm đất (thấp gần mức rest) thì ghim vị trí bàn chân tại điểm chạm đầu tiên
 * bằng IK 2 xương (đùi/gối), giữ hướng bàn chân, blend 3 frame khi nhấc chân để không giật.
 * Đây là foot-lock bake vào clip, không phải IK pole đầy đủ như Auto-Rig Pro.
 */
export function footLockClip(clip, M, fps = S.fps) {
  const { B } = canonBones(M);
  const legs = [['lUpLeg', 'lLeg', 'lFoot'], ['rUpLeg', 'rLeg', 'rFoot']]
    .map(ks => ks.map(B)).filter(x => x.every(Boolean));
  if (!legs.length) return { clip, locked: 0 };
  storeRest(M.bones); toRest(M.bones); M.root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(M.root);
  const H = ((box.max.y - box.min.y) / (M.viewScale || 1)) || 1;
  const rootInv = () => new THREE.Matrix4().copy(M.root.matrixWorld).invert();
  const restFootY = Math.min(...legs.map(([, , f]) => f.getWorldPosition(new THREE.Vector3()).applyMatrix4(rootInv()).y));
  const n = Math.max(2, Math.round(clip.duration * fps) + 1);
  const times = Array.from({ length: n }, (_, f) => Math.min(clip.duration, f / fps));
  // pass 1: vị trí chân + quaternion gốc từng frame
  const footPos = legs.map(() => []), origQ = new Map();
  legs.flat().forEach(b => origQ.set(b, []));
  const mixer = new THREE.AnimationMixer(M.root); const act = mixer.clipAction(clip); act.play();
  for (let f = 0; f < n; f++) { act.time = times[f]; mixer.update(0); M.root.updateMatrixWorld(true);
    const inv = rootInv();
    legs.forEach(([, , foot], li) => footPos[li].push(foot.getWorldPosition(new THREE.Vector3())));
    for (const b of origQ.keys()) origQ.get(b).push(b.quaternion.clone());
    void inv;
  }
  act.stop(); mixer.uncacheRoot(M.root); toRest(M.bones); M.root.updateMatrixWorld(true);
  const inv0 = rootInv();
  const contact = legs.map((_, li) => footPos[li].map(p => p.clone().applyMatrix4(inv0).y < restFootY + 0.03 * H));
  if (!contact.some(c => c.some(Boolean))) return { clip, locked: 0 };
  // điểm ghim: vị trí chân ở frame đầu mỗi đoạn chạm đất
  const pins = legs.map((_, li) => { const arr = new Array(n).fill(null); let pin = null;
    for (let f = 0; f < n; f++) { if (contact[li][f]) { if (!pin) pin = footPos[li][f].clone(); arr[f] = pin; } else pin = null; }
    return arr; });
  // pass 2: áp clip + IK tới điểm ghim, ghi quaternion đùi/gối (giữ hướng world của bàn chân)
  const pole = poleWorld(M, 1);
  const newQ = new Map(); legs.flat().forEach(b => newQ.set(b, []));
  const mixer2 = new THREE.AnimationMixer(M.root); const act2 = mixer2.clipAction(clip); act2.play();
  let locked = 0;
  for (let f = 0; f < n; f++) { act2.time = times[f]; mixer2.update(0); M.root.updateMatrixWorld(true);
    legs.forEach(([up, low, foot], li) => {
      if (pins[li][f]) { const footWQ = foot.getWorldQuaternion(new THREE.Quaternion());
        solveTwoBone(up, low, foot, pins[li][f], pole); locked++;
        const pw = foot.parent.getWorldQuaternion(new THREE.Quaternion());
        foot.quaternion.copy(pw.invert().multiply(footWQ)); foot.updateMatrixWorld(true); }
    });
    for (const b of newQ.keys()) newQ.get(b).push(b.quaternion.clone());
  }
  act2.stop(); mixer2.uncacheRoot(M.root); toRest(M.bones);
  // blend 3 frame sau khi nhấc chân: IK -> gốc
  legs.forEach(([up, low, foot], li) => {
    for (let f = 1; f < n; f++) if (contact[li][f - 1] && !contact[li][f])
      for (let k = 0; k < 3 && f + k < n; k++) { const a = (k + 1) / 4;
        for (const b of [up, low, foot]) newQ.get(b)[f + k].slerp(origQ.get(b)[f + k], a); }
  });
  const c = clip.clone(); c.name = clip.name;
  for (const [b, arr] of newQ) {
    for (let f = 1; f < n; f++) if (arr[f].dot(arr[f - 1]) < 0) arr[f].set(-arr[f].x, -arr[f].y, -arr[f].z, -arr[f].w);
    const tr = new THREE.QuaternionKeyframeTrack(b.name + '.quaternion', times, arr.flatMap(q => q.toArray()));
    const i = c.tracks.findIndex(t => t.name === tr.name);
    if (i >= 0) c.tracks[i] = tr; else c.tracks.push(tr);
  }
  return { clip: c, locked };
}

// ---------- nạp nguồn ----------
function cloneRig(rig) {
  // bản sao rig nguồn (không đụng rig thư viện/model khi freeze/rescale)
  const root = rig.root.clone(true);
  const r = stripRig(root);
  return r;
}
export async function importAutoGenSource(name, buf, kind = AG.kind) {
  const { root, animations } = await parseFile(name, buf);
  const rig = stripRig(root);
  if (!rig.bones.length) throw new Error(`${name}: không có xương nguồn — file mocap cần skeleton (có/không skin đều được)`);
  if (!animations.length) throw new Error(`${name}: không có clip animation`);
  AG.source = { name, kind, rig, clips: animations.map(c => ({ name: c.name, clip: c })), norm: null, restRedefined: false };
  AG.source.norm = normalizeSource(rig, AG.source.clips);
  log(`Auto Gen nguồn ${name}: ${rig.bones.length} xương (${AG.source.norm.convention}), ${animations.length} clip; ` +
    AG.source.norm.frozen.join('; ') + (AG.source.norm.scaleFix ? '; ' + AG.source.norm.scaleFix : ''), 'o');
  renderAutoGen();
  return AG.source;
}
export function sourceFromClipItem(item, kind = 'library') {
  if (!item) throw new Error('Chưa chọn clip thư viện');
  let rig = item.rig;
  if (!rig?.bones?.length) {
    if (S.model && clipMatchesModel(item.clip) > 0.5) rig = { root: S.model.root, bones: S.model.bones };
    else throw new Error(`Clip "${item.name}" không có rig nguồn — nhập lại file anim hoặc chọn clip khác`);
  }
  if (S.model && rig.root === S.model.root) toRest(S.model.bones);
  const cloned = cloneRig(rig);
  const clip = item.clip.clone(); clip.name = item.name;
  AG.source = { name: item.name, kind, rig: cloned, clips: [{ name: item.name, clip }], norm: null, restRedefined: false };
  AG.source.norm = normalizeSource(cloned, AG.source.clips);
  if (S.model) applyTime();
  log(`Auto Gen nguồn ${kind}: clip "${item.name}" (${cloned.bones.length} xương, ${AG.source.norm.convention})`, 'o');
  renderAutoGen();
  return AG.source;
}
export function sourceFromLatestMocap() {
  const item = [...S.clips].reverse().find(c => c.source === 'mocap');
  if (!item) throw new Error('Chưa có bản ghi mocap video — bật Camera/Video, bấm ● Ghi rồi ■ Dừng trước. ' +
    'Nếu MediaPipe không tải được (CDN chặn/offline) panel Mocap sẽ báo "chưa kết nối", không có dữ liệu giả.');
  return sourceFromClipItem(item, 'video');
}

// ---------- bảng map + preset .bmap.json ----------
export function readAutoGenMap() {
  const map = {};
  $$('#agMapTable select[data-canon]').forEach(sel => { map[sel.dataset.canon] = sel.value || null; });
  return map;
}
function renderMapTable(presetMap = null) {
  const tbl = $('#agMapTable'); if (!tbl) return;
  const src = AG.source;
  if (!src) { tbl.innerHTML = ''; return; }
  const auto = detectMap(src.rig.bones.map(b => b.name)).canon;
  const tMap = S.model ? detectMap(S.model.bones.map(b => b.name)).canon : {};
  const opts = cur => `<option value="">(không map)</option>` + src.rig.bones.map(b =>
    `<option value="${esc(b.name)}" ${b.name === cur ? 'selected' : ''}>${esc(b.name)}</option>`).join('');
  tbl.innerHTML = CANON.map(k => { const cur = presetMap && k in presetMap ? presetMap[k] : auto[k];
    return `<tr><td>${esc(CONVENTIONS.mixamo.names[k])}${tMap[k] ? '' : ' <span class="warn">(đích thiếu)</span>'}</td>` +
      `<td>←</td><td><select data-canon="${k}">${opts(cur)}</select></td></tr>`; }).join('');
}
export function autoGenSettings() {
  return {
    locScale: parseFloat($('#agLocScale')?.value) || 1,
    footLock: $('#agFootLock')?.checked ?? true,
    inPlace: $('#agRootMode')?.value === 'inplace',
    rootMode: $('#agRootMode')?.value || 'root',
    autoScale: $('#agAutoScale')?.checked ?? true,
    qaFix: $('#agQaFix')?.checked ?? true,
    exportFbx: $('#agExpFbx')?.checked ?? true,
    exportGlb: $('#agExpGlb')?.checked ?? true,
    redefineRest: $('#agRedefineRest')?.checked ?? false,
  };
}
export function saveBmapPreset() {
  const preset = { format: 'tripostudio-bmap', version: 1, kind: AG.kind,
    sourceName: AG.source?.name || null, convention: AG.source?.norm?.convention || null,
    map: readAutoGenMap(), tweaks: AG.tweaks, settings: autoGenSettings() };
  download(JSON.stringify(preset, null, 1), 'autogen-map.bmap.json', 'application/json');
  log('Đã lưu preset map .bmap.json (' + Object.values(preset.map).filter(Boolean).length + ' xương map)', 'o');
  return preset;
}
export function loadBmapPreset(text) {
  const p = JSON.parse(text);
  if (p.format !== 'tripostudio-bmap' || !p.map) throw new Error('File không phải preset .bmap.json của TripoStudio');
  AG.tweaks = p.tweaks || {};
  const st = p.settings || {};
  if ($('#agLocScale') && st.locScale) $('#agLocScale').value = st.locScale;
  if ($('#agFootLock')) $('#agFootLock').checked = st.footLock !== false;
  if ($('#agRootMode') && st.rootMode) $('#agRootMode').value = st.rootMode;
  if ($('#agAutoScale')) $('#agAutoScale').checked = st.autoScale !== false;
  renderMapTable(p.map); renderTweakList(); syncTweakInputs();
  const missing = Object.entries(p.map).filter(([, v]) => v && AG.source && !AG.source.rig.bones.some(b => b.name === v));
  log(`Đã nạp preset .bmap.json: ${Object.values(p.map).filter(Boolean).length} xương map` +
    (missing.length ? `, ${missing.length} xương nguồn không có trong source hiện tại (${missing.map(([k]) => k).join(', ')})` : ''), missing.length ? 'w' : 'o');
  return p;
}

// ---------- luồng một chạm ----------
const fbxVersion = bytes => { // header FBX binary: "Kaydara FBX Binary  \0\x1a\0" + uint32 version @23
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const sig = new TextDecoder().decode(u.slice(0, 18));
  return sig.startsWith('Kaydara FBX Binary') ? new DataView(u.buffer, u.byteOffset).getUint32(23, true) : null;
};
export async function runAutoGen() {
  resetSteps();
  const J = job('Auto Gen Mocap'); AG.currentJob = J;
  const st = autoGenSettings();
  let step = 'character';
  const checkCancel = () => { if (J.cancelled) throw new Error('Đã huỷ Auto Gen Mocap'); };
  try {
    // 1. Character
    setStep(step, 'run'); J.set(0.03, 'Character');
    if (!S.model?.meshes?.length) throw new Error('Chưa có nhân vật — Import FBX/GLB nhân vật trước (Hoà thượng/Lệnh Hồ Xung/chibi...)');
    const charName = S.model.name;
    setStep(step, 'ok', `${charName} · ${S.model.meshes.length} mesh`);
    await nextFrame(); checkCancel();

    // 2. Rig: đã rig giữ nguyên; chưa rig thì Smart Rig tự gợi ý marker + tạo rig
    step = 'rig'; setStep(step, 'run'); J.set(0.10, 'Rig');
    const canonNow = S.model.bones.length ? detectMap(S.model.bones.map(b => b.name)).canon : {};
    const missingReq = REQUIRED.filter(k => !canonNow[k]);
    if (!S.model.bones.length || missingReq.length > 6) {
      const meta = suggestMarkers(S.model);
      showMarkers(true);
      const nm = createRigFromMarkers({ fingers: true, spineCount: 3, twist: false, voxel: 'med' });
      setStep(step, 'ok', `Smart Rig tự tạo ${nm.bones.length} xương mixamorig (dáng ${meta.body}, marker tự gợi ý — kéo marker ở panel Smart Rig rồi chạy lại nếu lệch)`);
      log(`Auto Gen: Smart Rig tạo ${nm.bones.length} xương cho ${charName} (dáng ${meta.body})`, 'o');
    } else {
      setStep(step, 'ok', `giữ rig sẵn có ${S.model.bones.length} xương (${conventionOf(S.model.bones.map(b => b.name))}), map ${Object.keys(canonNow).length}/${CANON.length}`);
    }
    const M = S.model;
    await nextFrame(); checkCancel();

    // 3. Source
    step = 'source'; setStep(step, 'run'); J.set(0.20, 'Source mocap');
    if (!AG.source) {
      if (AG.kind === 'library') { const id = $('#agLibClip')?.value;
        sourceFromClipItem(S.clips.find(c => c.id === id) || S.clips.find(c => c.id === S.curClip), 'library'); }
      else if (AG.kind === 'video') sourceFromLatestMocap();
      else throw new Error('Chưa import nguồn mocap — chọn file Mixamo FBX / V2Fun BVH-FBX-GLB ở panel Auto Gen Mocap trước');
    }
    const src = AG.source;
    setStep(step, 'ok', `${src.name} · ${src.rig.bones.length} xương · ${src.clips.length} clip (${src.clips.map(c => c.name).join(', ')})`);
    await nextFrame(); checkCancel();

    // 4. Chuẩn hoá source (đã freeze khi import; redefine rest nếu tick)
    step = 'normalize'; setStep(step, 'run'); J.set(0.30, 'Chuẩn hoá source');
    if (st.redefineRest && !src.restRedefined) redefineRestPose(src);
    if (!st.redefineRest && src.restRedefined) redefineRestPose(src); // khôi phục rest gốc
    const normMsg = [...(src.norm?.frozen || []), src.norm?.scaleFix,
      src.restRedefined ? 'Redefine Rest Pose = frame đầu nguồn' : 'rest pose gốc',
      src.norm?.fingersRenamed ? `đổi tên ${src.norm.fingersRenamed} xương ngón ARP/CC -> mixamorig` : null]
      .filter(Boolean).join('; ');
    setStep(step, 'ok', normMsg);
    log('Auto Gen chuẩn hoá source: ' + normMsg, 'o');
    await nextFrame(); checkCancel();

    // 5. Map (Build Bones List)
    step = 'map'; setStep(step, 'run'); J.set(0.40, 'Build Bones List / Map');
    renderMapTable(readAutoGenMap()); // giữ sửa tay nếu có, bổ sung đích mới sau Smart Rig
    const map = readAutoGenMap();
    const mappedCount = Object.values(map).filter(Boolean).length;
    if (mappedCount < 6) throw new Error(`Chỉ map được ${mappedCount} xương — kiểm tra tên xương nguồn (Mixamo/V2Fun/ARP c_*/CC_Base_*) hoặc sửa bảng map tay`);
    setStep(step, 'ok', `map ${mappedCount}/${CANON.length} xương canonical (${src.norm?.convention || conventionOf(src.rig.bones.map(b => b.name))} -> ${conventionOf(M.bones.map(b => b.name))})`);
    await nextFrame(); checkCancel();

    // 6. Retarget + Location Scale + Tweaks + khoá chân IK
    step = 'retarget'; setStep(step, 'run');
    const items = [], rows = [], rawClips = []; // rawClips: clip retarget gốc (trước Location Scale/Tweaks/khoá chân) để áp tweak lại không cộng dồn
    libCmd(`Auto Gen Mocap ${src.clips.length} clip từ ${src.name}`, () => {
      src.clips.forEach((c, i) => {
        checkCancel();
        J.set(0.45 + 0.25 * (i / src.clips.length), `Retarget ${c.name}`);
        const r = retarget({ name: c.name, clip: c.clip, rig: src.rig }, M, S.fps,
          { map, autoScale: st.autoScale, inPlace: st.inPlace });
        rawClips.push(r.clip);
        let clip = applyLocationScale(r.clip, M, st.locScale);
        clip = applyTweaks(clip, M, AG.tweaks);
        let lockInfo = '';
        if (st.footLock) { const fl = footLockClip(clip, M, S.fps); clip = fl.clip; lockInfo = `, khoá chân IK ${fl.locked} frame`; }
        clip.name = c.name + '_autogen';
        const it = addClip(clip, { source: 'autogen:' + src.name, rig: { root: M.root, bones: M.bones } });
        items.push(it);
        log(`Auto Gen retarget ${c.name}: map ${r.mapped} xương, scale hông ${r.scale.toFixed(3)}, ` +
          `Location Scale x${st.locScale}${st.inPlace ? ', In Place' : ', root motion'}${lockInfo}`, 'o');
      });
    });
    rebuildMixer();
    setStep(step, 'ok', items.map(it => it.name).join(', ') +
      ` · Location Scale x${st.locScale}${st.inPlace ? ' · In Place' : ' · root motion'}${st.footLock ? ' · khoá chân IK bật' : ' · khoá chân IK tắt'}`);
    await nextFrame(); checkCancel();

    // 7. QA đo điểm + sửa tự động
    step = 'qa'; setStep(step, 'run'); J.set(0.75, 'QA đo điểm');
    for (const it of items) { const m = measureClip(M, it); rows.push({ ...m, id: it.id });
      log(`Auto Gen QA ${it.name}: ${m.score}/100${m.issues.length ? ' (' + m.issues.join('; ') + ')' : ''}`, m.pass ? 'o' : 'w'); }
    let fixed = [], finalItems = items;
    if (st.qaFix && rows.some(r => r.fixable.length)) {
      fixed = fixAnimationClips(M, rows);
      if (fixed.length) finalItems = items.map(it => {
        const f = fixed.find(x => x.name === it.name);
        return f ? ([...S.clips].reverse().find(c => c.name === it.name + '_qa_fix') || it) : it;
      });
    }
    const qaMsg = rows.map(r => { const f = fixed.find(x => x.name === r.name);
      return `${r.name} ${r.score}/100${f ? ` -> sửa ${f.after}/100` : ''}`; }).join(' · ');
    setStep(step, 'ok', qaMsg);
    renderResults(rows, fixed);
    if (finalItems.length) selectClip(finalItems[finalItems.length - 1].id, true);
    setPlaying(true);
    await nextFrame(); checkCancel();

    // 8. Export FBX 7300 + GLB (đọc lại kiểm chứng trước khi tải)
    step = 'export'; setStep(step, 'run'); J.set(0.88, 'Export');
    const exports = {};
    const base = M.name.replace(/[^\w\-]+/g, '_') + '_autogen';
    const clips = finalItems.map(it => it.clip);
    toRest(M.bones);
    if (st.exportFbx) {
      const r = await writeFBX(M, clips, { fps: S.fps, mixamoColon: true, version: 7300 });
      const ver = fbxVersion(r.bytes);
      const back = await parseFile('autogen-check.fbx', r.bytes.buffer.slice(r.bytes.byteOffset, r.bytes.byteOffset + r.bytes.byteLength));
      exports.fbx = { bytes: r.bytes.length, version: ver, clipsBack: back.animations.map(a => a.name), bones: r.stats.bones };
      if (ver !== 7300) throw new Error(`FBX xuất ra version ${ver}, không phải 7300`);
      if (back.animations.length !== clips.length) throw new Error(`FBX đọc lại ${back.animations.length}/${clips.length} clip`);
      download(r.bytes, base + '.fbx');
      log(`Auto Gen export FBX 7300: ${r.bytes.length} B, ${r.stats.bones} xương, đọc lại ${back.animations.length} clip`, 'o');
    }
    if (st.exportGlb) {
      const glb = await exportGLB(M.root, clips, { binary: true, mixamoColon: true });
      const back = await parseFile('autogen-check.glb', glb.slice(0));
      exports.glb = { bytes: glb.byteLength, clipsBack: back.animations.map(a => a.name) };
      if (back.animations.length !== clips.length) throw new Error(`GLB đọc lại ${back.animations.length}/${clips.length} clip`);
      download(glb, base + '.glb');
      log(`Auto Gen export GLB: ${glb.byteLength} B, đọc lại ${back.animations.length} clip`, 'o');
    }
    applyTime();
    setStep(step, 'ok', [exports.fbx && `FBX ${exports.fbx.version} ${exports.fbx.bytes} B`, exports.glb && `GLB ${exports.glb.bytes} B`]
      .filter(Boolean).join(' · ') || 'không tick export nào');
    AG.lastResult = { character: charName, source: src.name, kind: AG.kind, items: finalItems, rawClips, rows, fixed, exports, settings: st };
    J.done(qaMsg);
    toast(`Auto Gen Mocap xong: ${qaMsg}`, 'ok');
    return AG.lastResult;
  } catch (e) {
    setStep(step, 'fail', e.message);
    J.fail(e);
    try { applyTime(); } catch { /* chưa có clip */ }
    throw e;
  } finally { AG.currentJob = null; }
}
function renderResults(rows, fixed = []) {
  const el = $('#agResults'); if (!el) return;
  el.innerHTML = `<table class="report"><tr><th>Clip</th><th>Điểm QA</th><th>Lỗi</th></tr>` +
    rows.map(r => { const f = fixed.find(x => x.name === r.name);
      return `<tr><td>${esc(r.name)}</td><td class="${(f ? f.after : r.score) >= 70 ? 'pass' : 'fail'}"><b>${r.score}${f ? ' → ' + f.after : ''}/100</b></td>` +
        `<td>${esc((f ? f.issuesAfter : r.issues || []).join('; ') || '—')}</td></tr>`; }).join('') + `</table>`;
}
/** Áp Interactive Tweaks hiện tại lên clip kết quả gần nhất -> clip _tweak mới + đo QA lại. */
export function applyTweaksToLast() {
  const M = S.model; if (!M?.bones?.length) throw new Error('Chưa có nhân vật đã rig');
  const base = AG.lastResult?.items?.[AG.lastResult.items.length - 1];
  const raw = AG.lastResult?.rawClips?.[AG.lastResult.rawClips.length - 1];
  if (!base || !raw) throw new Error('Chưa chạy Auto Gen Mocap — chưa có clip kết quả để áp tweak');
  const st = autoGenSettings();
  // áp từ clip retarget gốc: đổi Location Scale/tweak rồi bấm lại không bị cộng dồn hai lần
  let clip = applyLocationScale(raw, M, st.locScale);
  clip = applyTweaks(clip, M, AG.tweaks);
  if (st.footLock) clip = footLockClip(clip, M, S.fps).clip;
  clip.name = base.name.replace(/_tweak\d*$/, '') + '_tweak';
  let it;
  libCmd('Auto Gen tweak -> ' + clip.name, () => { it = addClip(clip, { source: 'autogen-tweak', rig: { root: M.root, bones: M.bones } }); });
  const m = measureClip(M, it);
  selectClip(it.id, true); setPlaying(true);
  log(`Auto Gen tweak ${clip.name}: QA ${m.score}/100${m.issues.length ? ' (' + m.issues.join('; ') + ')' : ''}`, m.pass ? 'o' : 'w');
  renderResults([{ ...m, id: it.id }]);
  return { item: it, qa: m };
}

// ---------- UI ----------
function renderTweakList() {
  const el = $('#agTweakList'); if (!el) return;
  const act = Object.entries(AG.tweaks).filter(([, t]) => t && (t.rx || t.ry || t.rz || t.lx || t.ly || t.lz));
  el.textContent = act.length ? 'Tweak đang bật: ' + act.map(([k, t]) =>
    `${k} rot(${t.rx || 0},${t.ry || 0},${t.rz || 0})° loc(${t.lx || 0},${t.ly || 0},${t.lz || 0})`).join(' · ')
    : 'Chưa có tweak nào (rotation/location cộng thêm từng xương).';
}
function syncTweakInputs() {
  const bone = $('#agTweakBone')?.value; if (!bone) return;
  const t = AG.tweaks[bone] || {};
  for (const [id, k] of [['#agTwRx', 'rx'], ['#agTwRy', 'ry'], ['#agTwRz', 'rz'], ['#agTwLx', 'lx'], ['#agTwLy', 'ly'], ['#agTwLz', 'lz']])
    if ($(id)) $(id).value = t[k] || 0;
}
export function renderAutoGen() {
  const ci = $('#agCharInfo');
  if (ci) { const M = S.model;
    ci.textContent = M ? `Nhân vật: ${M.name} · ${M.meshes.length} mesh · ${M.bones.length ? M.bones.length + ' xương (' + conventionOf(M.bones.map(b => b.name)) + ')' : 'CHƯA RIG -> Auto Gen sẽ Smart Rig tự gợi ý marker + tạo rig'}`
      : 'Chưa có nhân vật — Import FBX/GLB trước (Hoà thượng/Lệnh Hồ Xung/chibi chuẩn...).'; }
  const si = $('#agSourceInfo');
  if (si) { const src = AG.source;
    si.textContent = src ? `Nguồn: ${src.name} (${src.kind}) · ${src.rig.bones.length} xương ${src.norm?.convention || ''} · clip: ${src.clips.map(c => `${c.name} ${c.clip.duration.toFixed(2)}s`).join(', ')}` +
        `\nChuẩn hoá: ${[...(src.norm?.frozen || []), src.norm?.scaleFix].filter(Boolean).join('; ')}` +
        (src.restRedefined ? '\nRest pose: đã redefine = frame đầu nguồn' : '')
      : 'Chưa có nguồn mocap. Mixamo: FBX không skin cũng được. V2Fun: BVH/FBX/GLB. Video: ghi bằng MediaPipe rồi dùng bản ghi. Thư viện: clip sẵn (Idle/Walk/Run/Attack/DrawSword/Skill/Meditate/Jump...).'; }
  const lib = $('#agLibClip');
  if (lib) { const v = lib.value;
    lib.innerHTML = S.clips.map(c => `<option value="${c.id}">${esc(c.name)} (${esc(String(c.source))})</option>`).join('')
      || '<option value="">— thư viện trống —</option>';
    if (v && S.clips.some(c => c.id === v)) lib.value = v; else if (S.curClip) lib.value = S.curClip; }
  renderMapTable(readAutoGenMap());
  renderTweakList();
}
export function initAutoGen() {
  const T = (id, f) => $(id)?.addEventListener('click', async () => {
    try { await f(); } catch (e) { toast(e.message, 'err'); log(e.message, 'e'); } });
  const kindRows = () => {
    $('#agRowFile').style.display = (AG.kind === 'mixamo' || AG.kind === 'v2fun') ? '' : 'none';
    $('#agRowLib').style.display = AG.kind === 'library' ? '' : 'none';
    $('#agRowVideo').style.display = AG.kind === 'video' ? '' : 'none';
    $('#agFile').accept = AG.kind === 'v2fun' ? '.bvh,.fbx,.glb,.gltf' : '.fbx,.glb,.gltf';
    $$('#agKind button').forEach(b => b.classList.toggle('on', b.dataset.kind === AG.kind));
  };
  $$('#agKind button').forEach(b => b.onclick = () => { AG.kind = b.dataset.kind; kindRows(); renderAutoGen(); });
  $('#agFile')?.addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try { await importAutoGenSource(f.name, await f.arrayBuffer(), AG.kind);
      toast(`Đã nạp nguồn ${f.name} — kiểm bảng map rồi bấm Auto Gen Mocap`, 'ok'); }
    catch (err) { toast(err.message, 'err'); log(err.message, 'e'); }
  });
  T('#agLibUse', () => { sourceFromClipItem(S.clips.find(c => c.id === $('#agLibClip').value), 'library');
    toast('Đã lấy clip thư viện làm nguồn mocap', 'ok'); });
  // video mocap: dùng MediaPipe sẵn có; không tải được CDN thì badge panel Mocap báo "chưa kết nối"
  $('#agVideoFile')?.addEventListener('change', async e => { const f = e.target.files[0]; e.target.value = '';
    if (f) { $('#agInfo').textContent = 'Đang mở video + tải MediaPipe (panel Motion Capture)...'; await startVideo(f);
      $('#agInfo').textContent = 'Video đang chạy: bấm ● Ghi, diễn xong bấm ■ Dừng & dùng bản ghi. Nếu badge Mocap báo chưa kết nối = MediaPipe CDN không tải được.'; } });
  T('#agCam', async () => { $('#agInfo').textContent = 'Đang bật webcam + tải MediaPipe...'; await startCamera();
    $('#agInfo').textContent = 'Webcam: bấm ● Ghi, diễn xong bấm ■ Dừng & dùng bản ghi.'; });
  T('#agRec', () => toggleRecord());
  T('#agStopRec', () => { stopMocap(); sourceFromLatestMocap(); toast('Đã lấy bản ghi mocap video làm nguồn', 'ok'); });
  T('#agBuildList', () => { if (!AG.source) throw new Error('Chưa có nguồn để Build Bones List');
    renderMapTable(null);
    const auto = detectMap(AG.source.rig.bones.map(b => b.name)).canon;
    toast(`Build Bones List: tự map ${Object.keys(auto).length}/${CANON.length} xương (${AG.source.norm?.convention || ''})`, 'ok'); });
  T('#agPresetSave', () => saveBmapPreset());
  $('#agPresetFile')?.addEventListener('change', async e => { const f = e.target.files[0]; e.target.value = '';
    if (!f) return; try { loadBmapPreset(await f.text()); toast('Đã nạp preset .bmap.json', 'ok'); }
    catch (err) { toast(err.message, 'err'); log(err.message, 'e'); } });
  T('#agRedefineBtn', () => { if (!AG.source) throw new Error('Chưa có nguồn để Redefine Rest Pose');
    const onNow = redefineRestPose(AG.source);
    if ($('#agRedefineRest')) $('#agRedefineRest').checked = onNow;
    log('Redefine Rest Pose: ' + (onNow ? 'rest = frame đầu nguồn' : 'đã khôi phục rest gốc'), 'o'); renderAutoGen(); });
  // Interactive Tweaks
  const tb = $('#agTweakBone');
  if (tb) tb.innerHTML = CANON.map(k => `<option value="${k}">${k} (${esc(CONVENTIONS.mixamo.names[k])})</option>`).join('');
  tb?.addEventListener('change', syncTweakInputs);
  for (const [id, k] of [['#agTwRx', 'rx'], ['#agTwRy', 'ry'], ['#agTwRz', 'rz'], ['#agTwLx', 'lx'], ['#agTwLy', 'ly'], ['#agTwLz', 'lz']])
    $(id)?.addEventListener('change', e => { const bone = tb.value;
      AG.tweaks[bone] = { ...(AG.tweaks[bone] || {}), [k]: parseFloat(e.target.value) || 0 }; renderTweakList(); });
  T('#agTweakClear', () => { AG.tweaks = {}; syncTweakInputs(); renderTweakList(); });
  T('#agApplyTweak', () => { const r = applyTweaksToLast();
    toast(`Đã áp tweak -> ${r.item.name} · QA ${r.qa.score}/100`, r.qa.pass ? 'ok' : ''); });
  T('#agRun', async () => { await runAutoGen(); });
  T('#agCancel', () => { if (AG.currentJob) { AG.currentJob.cancel(); toast('Đang huỷ Auto Gen Mocap...'); }
    else toast('Không có Auto Gen nào đang chạy'); });
  on('model', () => renderAutoGen());
  on('clips', () => renderAutoGen());
  resetSteps(); kindRows(); syncTweakInputs(); renderAutoGen();
  return AG;
}
