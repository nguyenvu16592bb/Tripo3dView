// Bone naming conventions, auto-mapping, classification, validation
import * as THREE from 'three';

export const CANON = ['hips', 'spine', 'spine1', 'spine2', 'neck', 'head', 'headTop',
  'lShoulder', 'lArm', 'lForeArm', 'lHand', 'rShoulder', 'rArm', 'rForeArm', 'rHand',
  'lUpLeg', 'lLeg', 'lFoot', 'lToe', 'rUpLeg', 'rLeg', 'rFoot', 'rToe'];
export const REQUIRED = ['hips', 'spine', 'neck', 'head', 'lArm', 'lForeArm', 'lHand', 'rArm', 'rForeArm', 'rHand', 'lUpLeg', 'lLeg', 'lFoot', 'rUpLeg', 'rLeg', 'rFoot'];
export const PARENT = { spine: 'hips', spine1: 'spine', spine2: 'spine1', neck: 'spine2', head: 'neck', headTop: 'head',
  lShoulder: 'spine2', lArm: 'lShoulder', lForeArm: 'lArm', lHand: 'lForeArm', rShoulder: 'spine2', rArm: 'rShoulder', rForeArm: 'rArm', rHand: 'rForeArm',
  lUpLeg: 'hips', lLeg: 'lUpLeg', lFoot: 'lLeg', lToe: 'lFoot', rUpLeg: 'hips', rLeg: 'rUpLeg', rFoot: 'rLeg', rToe: 'rFoot' };

const MIX = { hips: 'Hips', spine: 'Spine', spine1: 'Spine1', spine2: 'Spine2', neck: 'Neck', head: 'Head', headTop: 'HeadTop_End',
  lShoulder: 'LeftShoulder', lArm: 'LeftArm', lForeArm: 'LeftForeArm', lHand: 'LeftHand', rShoulder: 'RightShoulder', rArm: 'RightArm', rForeArm: 'RightForeArm', rHand: 'RightHand',
  lUpLeg: 'LeftUpLeg', lLeg: 'LeftLeg', lFoot: 'LeftFoot', lToe: 'LeftToeBase', rUpLeg: 'RightUpLeg', rLeg: 'RightLeg', rFoot: 'RightFoot', rToe: 'RightToeBase' };

// Naming presets. Mixamo is exact. Others are configurable conventions (edit here if your pipeline differs).
export const CONVENTIONS = {
  mixamo: { label: 'Mixamo (mixamorig:)', names: Object.fromEntries(Object.entries(MIX).map(([k, v]) => [k, 'mixamorig:' + v])) },
  tripo: { label: 'Tripo3D rig (Mixamo không tiền tố)', names: { ...MIX } },
  v2fun: { label: 'V2Fun / BVH chuẩn', names: { hips: 'Hips', spine: 'Spine', spine1: 'Spine1', spine2: 'Chest', neck: 'Neck', head: 'Head', headTop: 'Head_End',
    lShoulder: 'LeftShoulder', lArm: 'LeftArm', lForeArm: 'LeftForeArm', lHand: 'LeftHand', rShoulder: 'RightShoulder', rArm: 'RightArm', rForeArm: 'RightForeArm', rHand: 'RightHand',
    lUpLeg: 'LeftUpLeg', lLeg: 'LeftLeg', lFoot: 'LeftFoot', lToe: 'LeftToe', rUpLeg: 'RightUpLeg', rLeg: 'RightLeg', rFoot: 'RightFoot', rToe: 'RightToe' } },
  hunyuan: { label: 'Hunyuan3D / UE-style (pelvis, spine_01…)', names: { hips: 'pelvis', spine: 'spine_01', spine1: 'spine_02', spine2: 'spine_03', neck: 'neck_01', head: 'head', headTop: 'head_end',
    lShoulder: 'clavicle_l', lArm: 'upperarm_l', lForeArm: 'lowerarm_l', lHand: 'hand_l', rShoulder: 'clavicle_r', rArm: 'upperarm_r', rForeArm: 'lowerarm_r', rHand: 'hand_r',
    lUpLeg: 'thigh_l', lLeg: 'calf_l', lFoot: 'foot_l', lToe: 'ball_l', rUpLeg: 'thigh_r', rLeg: 'calf_r', rFoot: 'foot_r', rToe: 'ball_r' } },
  blender: { label: 'Blender metarig (.L/.R)', names: { hips: 'spine', spine: 'spine.001', spine1: 'spine.002', spine2: 'spine.003', neck: 'spine.004', head: 'spine.006', headTop: 'spine.006_end',
    lShoulder: 'shoulder.L', lArm: 'upper_arm.L', lForeArm: 'forearm.L', lHand: 'hand.L', rShoulder: 'shoulder.R', rArm: 'upper_arm.R', rForeArm: 'forearm.R', rHand: 'hand.R',
    lUpLeg: 'thigh.L', lLeg: 'shin.L', lFoot: 'foot.L', lToe: 'toe.L', rUpLeg: 'thigh.R', rLeg: 'shin.R', rFoot: 'foot.R', rToe: 'toe.R' } },
  // Auto-Rig Pro controller names (c_*): học QUY TRÌNH remap mocap (Build Bones List map
  // mixamorig -> c_root_master.x / c_head.x / c_foot_ik.l / c_*_fk...), chỉ nhận diện TÊN xương
  // để retarget qua lại — không chép code/tài sản Auto-Rig Pro thương mại.
  arp: { label: 'Auto-Rig Pro (c_*)', names: { hips: 'c_root_master.x', spine: 'c_spine_01.x', spine1: 'c_spine_02.x', spine2: 'c_spine_03.x', neck: 'c_neck.x', head: 'c_head.x', headTop: 'c_head_top.x',
    lShoulder: 'c_shoulder.l', lArm: 'c_arm_fk.l', lForeArm: 'c_forearm_fk.l', lHand: 'c_hand_fk.l', rShoulder: 'c_shoulder.r', rArm: 'c_arm_fk.r', rForeArm: 'c_forearm_fk.r', rHand: 'c_hand_fk.r',
    lUpLeg: 'c_thigh_fk.l', lLeg: 'c_leg_fk.l', lFoot: 'c_foot_ik.l', lToe: 'c_toes_fk.l', rUpLeg: 'c_thigh_fk.r', rLeg: 'c_leg_fk.r', rFoot: 'c_foot_ik.r', rToe: 'c_toes_fk.r' } },
  // Character Creator 3/4 (CC_Base_*): Hip là gốc tịnh tiến, Waist/Spine01/Spine02 là 3 đốt cột sống.
  cc3: { label: 'Character Creator (CC_Base_*)', names: { hips: 'CC_Base_Hip', spine: 'CC_Base_Waist', spine1: 'CC_Base_Spine01', spine2: 'CC_Base_Spine02', neck: 'CC_Base_NeckTwist01', head: 'CC_Base_Head', headTop: 'CC_Base_HeadTop',
    lShoulder: 'CC_Base_L_Clavicle', lArm: 'CC_Base_L_Upperarm', lForeArm: 'CC_Base_L_Forearm', lHand: 'CC_Base_L_Hand', rShoulder: 'CC_Base_R_Clavicle', rArm: 'CC_Base_R_Upperarm', rForeArm: 'CC_Base_R_Forearm', rHand: 'CC_Base_R_Hand',
    lUpLeg: 'CC_Base_L_Thigh', lLeg: 'CC_Base_L_Calf', lFoot: 'CC_Base_L_Foot', lToe: 'CC_Base_L_ToeBase', rUpLeg: 'CC_Base_R_Thigh', rLeg: 'CC_Base_R_Calf', rFoot: 'CC_Base_R_Foot', rToe: 'CC_Base_R_ToeBase' } },
};

// Extra aliases (SMPL / CMU / misc mocap exports) — normalized form
const EXTRA = {
  hips: ['pelvis', 'root', 'hip', 'bip01pelvis', 'mpelvis'], spine: ['spine1', 'abdomen', 'spine01', 'bip01spine', 'lowerback', 'waist'],
  spine1: ['spine2', 'spine02', 'chest', 'bip01spine1', 'spine'], spine2: ['spine3', 'upperchest', 'chest2', 'spine03', 'bip01spine2', 'thorax'],
  neck: ['neck1', 'neck01', 'bip01neck'], head: ['bip01head'], headTop: ['headend', 'headtopend', 'headnub', 'site'],
  lShoulder: ['lshoulder_x', 'leftcollar', 'lcollar', 'lclavicle', 'claviclel', 'bip01lclavicle', 'shoulderl', 'leftclavicle'],
  rShoulder: ['rightcollar', 'rcollar', 'rclavicle', 'clavicler', 'bip01rclavicle', 'shoulderr', 'rightclavicle'],
  lArm: ['leftshoulder_smpl', 'lshoulder', 'lshldr', 'larm', 'leftupperarm', 'lupperarm', 'upperarml', 'bip01lupperarm', 'lhumerus'],
  rArm: ['rightshoulder_smpl', 'rshoulder', 'rshldr', 'rarm', 'rightupperarm', 'rupperarm', 'upperarmr', 'bip01rupperarm', 'rhumerus'],
  lForeArm: ['lforearm', 'leftelbow', 'lelbow', 'leftlowerarm', 'llowerarm', 'lowerarml', 'forearml', 'bip01lforearm', 'lradius'],
  rForeArm: ['rforearm', 'rightelbow', 'relbow', 'rightlowerarm', 'rlowerarm', 'lowerarmr', 'forearmr', 'bip01rforearm', 'rradius'],
  lHand: ['lhand', 'leftwrist', 'lwrist', 'handl', 'bip01lhand'], rHand: ['rhand', 'rightwrist', 'rwrist', 'handr', 'bip01rhand'],
  lUpLeg: ['lupleg', 'lefthip', 'lhip', 'leftupperleg', 'lupperleg', 'leftthigh', 'thighl', 'lthigh', 'bip01lthigh', 'lfemur'],
  rUpLeg: ['rupleg', 'righthip', 'rhip', 'rightupperleg', 'rupperleg', 'rightthigh', 'thighr', 'rthigh', 'bip01rthigh', 'rfemur'],
  lLeg: ['lleg', 'leftknee', 'lknee', 'leftlowerleg', 'llowerleg', 'calfl', 'shinl', 'lshin', 'bip01lcalf', 'ltibia'],
  rLeg: ['rleg', 'rightknee', 'rknee', 'rightlowerleg', 'rlowerleg', 'calfr', 'shinr', 'rshin', 'bip01rcalf', 'rtibia'],
  lFoot: ['lfoot', 'leftankle', 'lankle', 'footl', 'bip01lfoot'], rFoot: ['rfoot', 'rightankle', 'rankle', 'footr', 'bip01rfoot'],
  lToe: ['lefttoebase', 'lefttoes', 'ltoe', 'balll', 'toel', 'leftfoot_smpl', 'bip01ltoe0'], rToe: ['righttoebase', 'righttoes', 'rtoe', 'ballr', 'toer', 'rightfoot_smpl', 'bip01rtoe0'],
};

// Alias biến thể Auto-Rig Pro c_* (FK/IK) + CC3 — dạng đã chuẩn hoá (normName: bỏ _-. và hậu tố .l/.r thành l/r).
// Xương pole (c_arm_pole.l, c_leg_pole.l), twist (CC_Base_L_UpperarmTwist01), roll cursor KHÔNG map vào canonical.
const EXTRA_ARP_CC = {
  hips: ['crootx', 'crootmaster', 'cpelvisx', 'ccbasehip', 'ccbasepelvis'],
  spine: ['cspinex', 'cspine1x', 'ccbasewaist', 'ccbaseabdomen'],
  spine1: ['cspine2x', 'ccbasespine01', 'ccbasespine1'],
  spine2: ['cspine3x', 'cchestx', 'ccbasespine02', 'ccbasespine2', 'ccbasechest'],
  neck: ['cneckx', 'ccbasenecktwist01', 'ccbaseneck'],
  head: ['cheadx', 'ccbasehead'],
  headTop: ['cheadtopx', 'cheadendx', 'ccbaseheadtop', 'ccbaseheadend'],
  lShoulder: ['cshoulderl', 'ccbaselclavicle', 'ccbaselshoulder'],
  rShoulder: ['cshoulderr', 'ccbaserclavicle', 'ccbasershoulder'],
  lArm: ['carmfkl', 'carmikl', 'ccbaselupperarm'],
  rArm: ['carmfkr', 'carmikr', 'ccbaserupperarm'],
  lForeArm: ['cforearmfkl', 'cforearmikl', 'ccbaselforearm'],
  rForeArm: ['cforearmfkr', 'cforearmikr', 'ccbaserforearm'],
  lHand: ['chandfkl', 'chandikl', 'ccbaselhand'],
  rHand: ['chandfkr', 'chandikr', 'ccbaserhand'],
  lUpLeg: ['cthighfkl', 'cthighikl', 'ccbaselthigh'],
  rUpLeg: ['cthighfkr', 'cthighikr', 'ccbaserthigh'],
  lLeg: ['clegfkl', 'clegikl', 'cshinfkl', 'ccalffkl', 'ccbaselcalf', 'ccbaselshin'],
  rLeg: ['clegfkr', 'clegikr', 'cshinfkr', 'ccalffkr', 'ccbasercalf', 'ccbasershin'],
  lFoot: ['cfootikl', 'cfootfkl', 'ccbaselfoot'],
  rFoot: ['cfootikr', 'cfootfkr', 'ccbaserfoot'],
  lToe: ['ctoesfkl', 'ctoefkl', 'ctoesikl', 'ctoeikl', 'ccbaseltoebase', 'ccbaseltoe'],
  rToe: ['ctoesfkr', 'ctoefkr', 'ctoesikr', 'ctoeikr', 'ccbasertoebase', 'ccbasertoe'],
};

export function normName(n) {
  let s = String(n || '');
  s = s.replace(/^.*[:|]/, '');            // strip namespace "mixamorig:" / "Armature|"
  s = s.replace(/^mixamorig\d*_?/i, '');
  s = s.replace(/\.(l|r)$/i, (m, a) => a.toLowerCase() === 'l' ? '_l' : '_r');
  return s.toLowerCase().replace(/[_\-.\s]/g, '');
}

const ALIAS = new Map();
(function build() {
  const add = (a, c) => { if (!ALIAS.has(a)) ALIAS.set(a, c); };
  // priority: mixamo > tripo > v2fun > hunyuan > blender > extra aliases
  for (const cv of Object.values(CONVENTIONS)) for (const c of CANON) add(normName(cv.names[c]), c);
  for (const c of CANON) (EXTRA[c] || []).forEach(a => add(a.replace(/_smpl$/, ''), c));
  for (const c of CANON) (EXTRA_ARP_CC[c] || []).forEach(a => add(a, c));
  // SMPL-specific overrides: in SMPL, "left_shoulder" is the upper arm and "left_foot" is the toe
  ALIAS.set('leftshoulder', 'lShoulder'); ALIAS.set('rightshoulder', 'rShoulder');
})();

/** Ưu tiên khi nhiều xương cùng map 1 canonical: rig thường (Mixamo/CC3/...) = 5, giữ nguyên
 *  hành vi cũ (xương đầu tiên thắng khi bằng điểm). Riêng Auto-Rig Pro c_*: tay/chân trên ưu tiên
 *  bản FK (c_arm_fk/c_thigh_fk là xương lái chính khi remap), bàn chân ưu tiên IK (c_foot_ik),
 *  c_root_master thắng c_root — bất kể thứ tự xương trong file. */
function canonPrio(name, canonKey) {
  const n = String(name || '').toLowerCase().replace(/^.*[:|]/, '');
  if (!/^c[_-]/.test(n)) return 5;
  if (/root_master/.test(n)) return 4;
  if (/(foot|toe)/.test(n)) return /_ik\b|_ik[._]/.test(n) ? 3 : 2;
  if (/_fk\b|_fk[._]/.test(n)) return 3;
  if (/_ik\b|_ik[._]/.test(n)) return 2;
  return 1;
}

/** Map list of bone names to canonical keys. Returns {canon:{key:boneName}, unknown:[names]} */
export function detectMap(names) {
  const canon = {}; const unknown = []; const prio = {};
  const ns = names.map(n => [n, normName(n)]);
  const isSMPL = ns.some(([, x]) => x === 'leftelbow') && ns.some(([, x]) => x === 'leftcollar');
  for (const [n, x] of ns) {
    let c = ALIAS.get(x);
    if (isSMPL) { if (x === 'leftshoulder') c = 'lArm'; if (x === 'rightshoulder') c = 'rArm'; if (x === 'leftfoot') c = 'lToe'; if (x === 'rightfoot') c = 'rToe'; if (x === 'spine1') c = 'spine'; if (x === 'spine2') c = 'spine1'; if (x === 'spine3') c = 'spine2'; }
    if (c) { const p = canonPrio(n, c);
      if (!canon[c] || p > prio[c]) { canon[c] = n; prio[c] = p; } }
    else unknown.push(n);
  }
  // collapse missing spine levels
  if (!canon.spine1 && canon.spine2) { /* ok */ }
  return { canon, unknown, isSMPL };
}

export function conventionOf(names) {
  // so theo tên chuẩn hoá: FBXLoader/GLTF sanitize "mixamorig:Hips" -> "mixamorigHips",
  // ARP "c_arm_fk.l" có thể thành "c_arm_fk_l" — vẫn nhận đúng quy ước.
  const normed = names.map(normName);
  if (normed.includes('leftelbow') && normed.includes('leftcollar')) return 'smpl';
  let best = 'unknown', score = 0;
  for (const [k, cv] of Object.entries(CONVENTIONS)) {
    const exact = new Set(Object.values(cv.names));
    const set = new Set(Object.values(cv.names).map(normName));
    // khớp nguyên văn nặng hơn khớp chuẩn hoá (phân biệt Tripo tên trần vs Mixamo mixamorig:)
    const s = normed.filter(n => set.has(n)).length + names.filter(n => exact.has(n)).length;
    if (s > score) { score = s; best = k; }
  }
  return score >= 6 ? best : 'unknown';
}

/** Category for coloring: l, r, s (spine), h (hands), g (legs), o (other) */
export function category(name, canonKey) {
  const k = canonKey || ALIAS.get(normName(name));
  const n = normName(name);
  if (k) {
    if (/Hand/.test(k)) return 'h';
    if (/UpLeg|Leg|Foot|Toe/.test(k)) return 'g';
    if (k[0] === 'l' && k !== 'lShoulder' || k === 'lShoulder') return 'l';
    if (k[0] === 'r') return 'r';
    return 's';
  }
  if (/thumb|index|middle|ring|pinky|finger/.test(n)) return 'h';
  if (/leg|thigh|knee|calf|shin|foot|toe|ankle/.test(n)) return 'g';
  if (/^left|left|_l$|l$/.test(n) && /left/.test(n)) return 'l';
  if (/right/.test(n)) return 'r';
  if (/spine|hip|pelvis|neck|head|chest|root/.test(n)) return 's';
  return 'o';
}
export const CAT_COLOR = { l: 0x2fe0ff, r: 0xffe14d, s: 0xb07cff, h: 0x3ee07a, g: 0xff9a3c, o: 0x9aa6b8, e: 0xff3b4e };

/** Rename bones of a skeleton to a convention (returns map oldName->newName) */
export function renameMapTo(names, conv) {
  const { canon } = detectMap(names); const target = CONVENTIONS[conv].names; const out = {};
  for (const [k, old] of Object.entries(canon)) if (target[k] && target[k] !== old) out[old] = target[k];
  // finger bones etc: Mixamo prefix only
  if (conv === 'mixamo') for (const n of names) if (!out[n] && !Object.values(canon).includes(n)) {
    const bare = n.replace(/^.*[:|]/, '').replace(/^mixamorig\d*_?/i, '');
    if ('mixamorig:' + bare !== n) out[n] = 'mixamorig:' + bare;
  }
  return out;
}

/** Validate a rigged model: returns [{level:'pass'|'warn'|'fail', msg, bone}] */
export function validateRig(model) {
  const R = []; const add = (level, msg, bone) => R.push({ level, msg, bone });
  if (!model) { add('fail', 'Chưa có model'); return R; }
  const bones = model.bones || [];
  if (!bones.length) { add('fail', 'Model chưa có xương (cần Auto-Rig hoặc import file đã rig)'); return R; }
  add('pass', `Có ${bones.length} xương`);
  if (bones.length > 256) add('warn', 'Hơn 256 xương — một số engine/mobile giới hạn');
  const names = bones.map(b => b.name);
  const dup = names.filter((n, i) => names.indexOf(n) !== i);
  if (dup.length) dup.forEach(n => add('fail', 'Tên xương trùng: ' + n, n)); else add('pass', 'Không có tên trùng');
  const { canon } = detectMap(names);
  const miss = REQUIRED.filter(k => !canon[k]);
  if (miss.length) add(miss.length > 6 ? 'fail' : 'warn', 'Thiếu xương humanoid: ' + miss.join(', ')); else add('pass', 'Đủ xương humanoid bắt buộc (' + REQUIRED.length + ')');
  add('pass', 'Quy ước tên phát hiện: ' + conventionOf(names));
  // zero length / scale
  const wp = new THREE.Vector3(), wc = new THREE.Vector3(), sc = new THREE.Vector3();
  let h = 0; model.root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model.root); h = box.max.y - box.min.y || 1;
  for (const b of bones) {
    b.getWorldScale(sc);
    if (Math.abs(sc.x - sc.y) > 1e-3 * Math.abs(sc.x) || Math.abs(sc.x - sc.z) > 1e-3 * Math.abs(sc.x)) add('warn', 'Scale không đồng đều: ' + b.name, b.name);
    for (const c of b.children) if (c.isBone) { b.getWorldPosition(wp); c.getWorldPosition(wc); if (wp.distanceTo(wc) < h * 1e-4) add('fail', 'Xương dài ~0: ' + b.name + '→' + c.name, c.name); }
  }
  // symmetry
  const pairs = [['lArm', 'rArm'], ['lForeArm', 'rForeArm'], ['lHand', 'rHand'], ['lUpLeg', 'rUpLeg'], ['lLeg', 'rLeg'], ['lFoot', 'rFoot']];
  const byName = Object.fromEntries(bones.map(b => [b.name, b]));
  let asym = 0;
  for (const [a, b] of pairs) {
    const A = byName[canon[a]], B = byName[canon[b]]; if (!A || !B) continue;
    A.getWorldPosition(wp); B.getWorldPosition(wc);
    const d = Math.abs(Math.abs(wp.x) - Math.abs(wc.x)) + Math.abs(wp.y - wc.y);
    if (d > h * 0.04) { asym++; add('warn', `Lệch đối xứng ${A.name} / ${B.name}: ${(d / h * 100).toFixed(1)}% chiều cao`, A.name); }
  }
  if (!asym) add('pass', 'Đối xứng trái/phải OK');
  // weights
  for (const m of model.skinned) {
    const sw = m.geometry.attributes.skinWeight, si = m.geometry.attributes.skinIndex;
    if (!sw) { add('fail', 'Mesh không có skinWeight: ' + m.name); continue; }
    let zero = 0, bad = 0; const used = new Set();
    for (let i = 0; i < sw.count; i++) {
      const s = sw.getX(i) + sw.getY(i) + sw.getZ(i) + sw.getW(i);
      if (s < 1e-4) zero++; else if (Math.abs(s - 1) > 0.01) bad++;
      for (let k = 0; k < 4; k++) if (sw.getComponent(i, k) > 0.01) used.add(m.skeleton.bones[si.getComponent(i, k)]?.name);
    }
    zero ? add('fail', `${m.name || 'mesh'}: ${zero} đỉnh không có trọng số`) : add('pass', `${m.name || 'mesh'}: mọi đỉnh có trọng số`);
    bad ? add('warn', `${m.name || 'mesh'}: ${bad} đỉnh tổng trọng số ≠ 1 (dùng Normalize All)`) : add('pass', `${m.name || 'mesh'}: trọng số đã chuẩn hoá`);
    const unw = m.skeleton.bones.filter(b => !used.has(b.name) && b.children.some(c => c.isBone) && !/Eye|_?End$|Jaw|Twist/i.test(b.name)).length; // helper bones (eyes, ends, jaw, twist) may legitimately carry no weights
    if (unw) add('warn', `${unw} xương không ảnh hưởng đỉnh nào trên ${m.name || 'mesh'}`);
  }
  return R;
}
