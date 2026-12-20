// Animation QA kiểu 3DLabTools Animation Tool (Character → Rig check → Animation preview → Validation),
// học theo tinh thần 3dlabtools.com — chạy hoàn toàn local trong trình duyệt, KHÔNG gọi 3dlabtools.com.
// Đo trên clip THẬT trong thư viện: trượt chân, xuyên/lơ lửng đất, tay có chuyển động thật, độ mượt/jerk,
// gối/khuỷu gập ngược, loop seam, trôi gốc, lật quaternion. Điểm 0–100/clip, PASS ≥ 70.
import * as THREE from 'three';
import { S, log } from './core.js';
import { detectMap } from './bones.js';
import { storeRest, toRest, charFrame, clipMatchesModel, fixContinuity, smoothClip, loopBlend, addClip, libCmd } from './anim.js';
import { STATES, buildState } from './states.js';

export const ANIM_PASS = 70;
const isLoopClip = name => STATES[name] ? STATES[name].loop : /idle|walk|run|sprint|block|crouch|breath|swim|climb|meditate|charge/i.test(name);
const isAirborne = name => /jump|fall|land|roll|dodge|swim|climb|dead|getup|sit|standup|kneel/i.test(name);
const isLoco = name => /walk|run|jog|sprint/i.test(name);
const f2 = x => Math.round(x * 100) / 100;

function sampleFrames(M, clip, fps) {
  const { canon } = detectMap(M.bones.map(b => b.name));
  const by = Object.fromEntries(M.bones.map(b => [b.name, b]));
  const B = k => by[canon[k]] || null;
  storeRest(M.bones); toRest(M.bones); M.root.updateMatrixWorld(true);
  const FI = charFrame(M.root, M.bones).invert();
  const rootInv = new THREE.Matrix4().copy(M.root.matrixWorld).invert();
  const pos = b => { const v = new THREE.Vector3(); b.getWorldPosition(v); return v.applyMatrix4(rootInv).applyQuaternion(FI); };
  const bx = new THREE.Box3().setFromObject(M.root);
  const H = ((bx.max.y - bx.min.y) / (M.viewScale || 1)) || 1;
  const feet = ['lFoot', 'rFoot', 'lToe', 'rToe'].map(B).filter(Boolean);
  const restFootY = feet.length ? Math.min(...feet.map(b => pos(b).y)) : 0;
  const hands = ['lHand', 'rHand'].map(B).filter(Boolean);
  const torso = ['hips','spine','spine1','spine2','neck'].map(B).filter(Boolean);
  const footPair = [B('lFoot'), B('rFoot')]; const hipPair=[B('lUpLeg'),B('rUpLeg')];
  const hips = B('hips');
  const knees = [['lUpLeg', 'lLeg', 'lFoot', 'lToe'], ['rUpLeg', 'rLeg', 'rFoot', 'rToe']].map(ks => ks.map(B));
  const elbows = [['lArm', 'lForeArm', 'lHand'], ['rArm', 'rForeArm', 'rHand']].map(ks => ks.map(B));
  const mixer = new THREE.AnimationMixer(M.root);
  const act = mixer.clipAction(clip); act.play();
  const n = Math.max(2, Math.round(clip.duration * fps) + 1);
  const F = { quats: M.bones.map(() => []), feet: feet.map(() => []), hands: hands.map(() => []), hips: [], kneeBad: 0, elbowBad: 0, handBody: 0, legSplay: 0, frames: n };
  for (let f = 0; f < n; f++) {
    act.time = Math.min(clip.duration, f / fps); mixer.update(0); M.root.updateMatrixWorld(true);
    M.bones.forEach((b, i) => F.quats[i].push(b.quaternion.clone()));
    feet.forEach((b, i) => F.feet[i].push(pos(b)));
    hands.forEach((b, i) => F.hands[i].push(pos(b)));
    if (hips) F.hips.push(pos(hips));
    // tay xuyên/chìm thân: bàn tay nằm sát trục thân (x/z) trong khoảng hông-cổ, trừ clip tự chạm thân
    if (torso.length && hands.length && !/block|hit|meditate|bow|salute|clap|charge|skill|sit|kneel|pickup|push|pull|climb|swim/i.test(clip.name)) {
      const tp=torso.map(pos), ys=tp.map(v=>v.y), cx=tp.reduce((a,v)=>a+v.x,0)/tp.length, cz=tp.reduce((a,v)=>a+v.z,0)/tp.length;
      for (const h of hands) { const hp=pos(h); if (hp.y>Math.min(...ys) && hp.y<Math.max(...ys) && Math.hypot(hp.x-cx,hp.z-cz)<0.055*H) F.handBody++; }
    }
    // chân dạng: khoảng cách hai bàn chân quá rộng so với hông ở clip đứng/đi/chạy
    if (footPair[0]&&footPair[1]&&hipPair[0]&&hipPair[1]&&/idle|walk|run|sprint|crouch/i.test(clip.name)) {
      const fw=Math.abs(pos(footPair[0]).x-pos(footPair[1]).x), hw=Math.abs(pos(hipPair[0]).x-pos(hipPair[1]).x);
      if (fw>Math.max(0.34*H,hw*2.6)) F.legSplay++;
    }
    for (const [up, leg, foot, toe] of knees) {
      if (!up || !leg || !foot || !toe) continue;
      const A = pos(up), K = pos(leg), C = pos(foot), T = pos(toe);
      const off = K.clone().sub(A.clone().add(C).multiplyScalar(0.5));
      const toeDir = T.clone().sub(C);
      if (off.length() / (A.distanceTo(C) || 1) > 0.08 && toeDir.lengthSq() > 0 && off.normalize().dot(toeDir.normalize()) < -0.5) F.kneeBad++;
    }
    for (const [arm, fore, hand] of elbows) {
      if (!arm || !fore || !hand) continue;
      const A = pos(arm), E = pos(fore), C = pos(hand);
      // khuỷu gập ngược: cẳng tay gập quá thẳng ra sau so với bắp tay (góc trong > 175° và hướng ngược mặt trước +Z)
      const v1 = A.clone().sub(E), v2 = C.clone().sub(E);
      if (v1.lengthSq() > 0 && v2.lengthSq() > 0) {
        const ang = Math.acos(THREE.MathUtils.clamp(v1.normalize().dot(v2.normalize()), -1, 1)) * 180 / Math.PI;
        if (ang > 178) F.elbowBad++;
      }
    }
  }
  act.stop(); mixer.uncacheRoot(M.root); toRest(M.bones); M.root.updateMatrixWorld(true);
  return { F, H, restFootY };
}

/** Đo 1 clip, trả metrics + điểm 0–100 + danh sách lỗi sửa được. */
export function measureClip(M, item, fps = S.fps) {
  const clip = item.clip, name = item.name;
  let nan = 0, flips = 0;
  for (const t of clip.tracks) {
    for (const v of t.values) if (!Number.isFinite(v)) nan++;
    if (t instanceof THREE.QuaternionKeyframeTrack) { const v = t.values; for (let i = 4; i < v.length; i += 4) if (v[i] * v[i - 4] + v[i + 1] * v[i - 3] + v[i + 2] * v[i - 2] + v[i + 3] * v[i - 1] < 0) flips++; }
  }
  const { F, H, restFootY } = sampleFrames(M, clip, fps);
  // độ mượt: góc/frame + jerk (thay đổi vận tốc góc)
  let maxAng = 0; const jerks = [];
  for (const q of F.quats) {
    const vel = [];
    for (let f = 1; f < q.length; f++) {
      const d = q[f].clone().multiply(q[f - 1].clone().invert());
      if (d.w < 0) { d.x *= -1; d.y *= -1; d.z *= -1; d.w *= -1; }
      const ang = 2 * Math.acos(Math.min(1, Math.abs(d.w))) * 180 / Math.PI;
      maxAng = Math.max(maxAng, ang);
      const ax = new THREE.Vector3(d.x, d.y, d.z);
      vel.push(ax.lengthSq() > 1e-12 ? ax.normalize().multiplyScalar(ang) : ax);
    }
    for (let f = 1; f < vel.length; f++) jerks.push(vel[f].clone().sub(vel[f - 1]).length());
  }
  jerks.sort((a, b) => a - b);
  const jerkP95 = jerks.length ? jerks[Math.floor(jerks.length * 0.95)] : 0;
  const jerkMax = jerks.length ? jerks[jerks.length - 1] : 0;
  // loop seam
  let seam = 0;
  for (const q of F.quats) if (q.length > 1) seam = Math.max(seam, q[0].angleTo(q[q.length - 1]) * 180 / Math.PI);
  // chân: xuyên đất / lơ lửng / trượt
  let minFootY = Infinity, slideFrames = 0, contactFrames = 0, totalFootFrames = 0;
  for (const a of F.feet) for (let f = 0; f < a.length; f++) {
    minFootY = Math.min(minFootY, a[f].y); totalFootFrames++;
    const contact = a[f].y < restFootY + 0.03 * H;
    if (contact) contactFrames++;
    if (f > 0 && contact && a[f - 1].y < restFootY + 0.03 * H) {
      const hs = Math.hypot(a[f].x - a[f - 1].x, a[f].z - a[f - 1].z) * fps;
      if (hs > 0.25 * H) slideFrames++;
    }
  }
  const pen = F.feet.length ? Math.max(0, (restFootY - minFootY) / H * 100) : 0; // % chiều cao
  const floatPct = F.feet.length ? Math.max(0, (minFootY - restFootY) / H * 100) : 0;
  const slidePct = totalFootFrames ? slideFrames / totalFootFrames * 100 : 0;
  const contactPct = totalFootFrames ? contactFrames / totalFootFrames * 100 : 0;
  // tay chuyển động thật: quãng đường tay đi / chiều cao
  let handTravel = 0;
  for (const a of F.hands) for (let f = 1; f < a.length; f++) handTravel += a[f].distanceTo(a[f - 1]);
  handTravel = H ? handTravel / H : 0;
  // trôi gốc
  let drift = 0, driftRange = 0;
  if (F.hips.length > 1) {
    const a = F.hips[0], b = F.hips[F.hips.length - 1];
    drift = Math.hypot(b.x - a.x, b.z - a.z) / H * 100;
    const xs = F.hips.map(p => p.x), zs = F.hips.map(p => p.z);
    driftRange = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)) / H * 100;
  }
  const loop = isLoopClip(name), loco = isLoco(name);
  // ---- chấm điểm (trừ dần, mỗi hạng mục có trần) ----
  let score = 100; const issues = [], fixable = [];
  if (nan) { score -= 40; issues.push(`${nan} giá trị NaN`); }
  if (flips) { score -= Math.min(15, 3 + flips); issues.push(`lật quaternion ×${flips}`); fixable.push('cont'); }
  if (!isAirborne(name) && pen > 1) { score -= Math.min(20, pen * 2); issues.push(`chân xuyên đất ${f2(pen)}%H`); fixable.push('ground'); }
  if (!isAirborne(name) && floatPct > 4) { score -= Math.min(12, (floatPct - 4) * 1.5); issues.push(`chân lơ lửng ${f2(floatPct)}%H`); fixable.push('ground'); }
  if (!loco && !isAirborne(name) && slidePct > 4) { score -= Math.min(15, (slidePct - 4) * 0.8); issues.push(`trượt chân ${f2(slidePct)}% frame`); }
  if (jerkP95 > 6) { score -= Math.min(15, (jerkP95 - 6) * 1.2); issues.push(`giật (jerk p95 ${f2(jerkP95)}°/frame²)`); fixable.push('smooth'); }
  if (maxAng > 45) { score -= Math.min(10, (maxAng - 45) * 0.3); issues.push(`xoay tối đa ${f2(maxAng)}°/frame`); fixable.push('smooth'); }
  if (loop && seam > 5) { score -= Math.min(15, (seam - 5) * 0.8); issues.push(`loop seam ${f2(seam)}°`); fixable.push('loop'); }
  if (loop && drift > 3) { score -= Math.min(12, (drift - 3) * 1.0); issues.push(`trôi gốc ${f2(drift)}%H`); fixable.push('drift'); }
  if (F.kneeBad) { score -= Math.min(15, 3 + F.kneeBad); issues.push(`gối gập ngược ${F.kneeBad} frame`); }
  if (F.elbowBad) { score -= Math.min(10, 2 + F.elbowBad * 0.5); issues.push(`khuỷu quá thẳng/ngược ${F.elbowBad} frame`); }
  if (F.handBody) { score -= Math.min(15, 3 + F.handBody * 0.5); issues.push(`tay chìm/xuyên thân ${F.handBody} frame`); }
  if (F.legSplay) { score -= Math.min(12, 3 + F.legSplay * 0.5); issues.push(`chân dạng rộng ${F.legSplay} frame`); }
  const handNeed = /sprint|run/i.test(name) ? 0.4 : /walk/i.test(name) ? 0.15 : /attack|melee|combo|kick|skill|throw|wave|cheer|clap|drawsword|sheathesword/i.test(name) ? 0.5 : 0; // ngưỡng theo đo thật chibi tay ngắn: Walk mẫu 0.25H, Run mẫu 0.56H
  if (handNeed && handTravel < handNeed) { score -= 12; issues.push(`tay gần như đứng yên (travel ${f2(handTravel)}H < ${handNeed}H)`); }
  score = Math.max(0, Math.min(100, Math.round(score)));
  return {
    name, dur: f2(clip.duration), frames: F.frames, score, pass: score >= ANIM_PASS,
    flips, maxAng: f2(maxAng), jerkP95: f2(jerkP95), jerkMax: f2(jerkMax), seam: f2(seam), loop,
    pen: f2(pen), floatPct: f2(floatPct), slidePct: f2(slidePct), contactPct: f2(contactPct),
    handTravel: f2(handTravel), drift: f2(drift), driftRange: f2(driftRange),
    kneeBad: F.kneeBad, elbowBad: F.elbowBad, handBody: F.handBody, legSplay: F.legSplay, group: STATES[name]?.group || STATES[name]?.g || '', issues, fixable: [...new Set(fixable)],
  };
}

/** Bài 15: test mọi clip khớp model trong thư viện. */
export async function tAnimation(M, onProg = () => { }, shouldCancel = () => false) {
  const items = S.clips.filter(c => clipMatchesModel(c.clip, M) > 0.5);
  const all = S.clips.length;
  if (!all) return { st: 'warn', m: { 'clip trong thư viện': 0 }, note: `Chưa có clip nào để test animation. Bấm Sửa để tạo toàn bộ ${Object.keys(STATES).length} animation thư viện rồi test, hoặc nhập FBX/GLB animation vào thư viện.`, fix: `Tạo ${Object.keys(STATES).length} animation rồi test`, animqa: [] };
  if (!items.length) return { st: 'warn', m: { 'clip': all, 'khớp model': 0 }, note: 'Có clip nhưng không clip nào khớp xương model hiện tại (>50% track) — hãy Retarget sang model trước rồi test.', animqa: [] };
  const rows = [];
  for (let i = 0; i < items.length; i++) {
    if (shouldCancel()) throw new Error('Đã huỷ test animation');
    onProg(i / items.length, 'Animation: ' + items[i].name);
    await new Promise(r => setTimeout(r, 0));
    rows.push({ ...measureClip(M, items[i]), id: items[i].id });
  }
  onProg(1, 'Animation xong');
  const avg = Math.round(rows.reduce((s, r) => s + r.score, 0) / rows.length);
  const bad = rows.filter(r => !r.pass);
  const fixable = rows.some(r => r.fixable.length);
  return {
    st: bad.length ? (avg >= ANIM_PASS ? 'warn' : 'fail') : 'pass',
    m: { 'clip đã test': rows.length, 'điểm TB': avg + '/100', 'đạt ≥70': `${rows.length - bad.length}/${rows.length}`, 'clip lỗi': bad.map(r => `${r.name} ${r.score}`).join(', ') || 'không' },
    note: 'Học theo 3DLabTools Animation Tool (Character → Rig check → Animation preview → Validation), chạy local — không gọi 3dlabtools.com. ' +
      rows.map(r => `${r.name} ${r.score}/100${r.issues.length ? ' (' + r.issues.join('; ') + ')' : ''}`).join(' · '),
    fix: fixable ? 'Sửa clip lỗi (quaternion/mượt/loop/trôi gốc/chân xuyên đất) → clip mới, đo lại điểm' : null,
    animqa: rows,
  };
}

/** Sửa các clip có lỗi sửa được → clip MỚI (_qa_fix), giữ gốc, Ctrl+Z hoàn tác. Trả [{name,before,after}]. */
export function fixAnimationClips(M, rows) {
  const done = [];
  const targets = rows.filter(r => r.fixable.length);
  if (!targets.length) return done;
  libCmd('Lab: sửa animation ' + targets.length + ' clip', () => {
    for (const r of targets) {
      const it = S.clips.find(c => c.id === r.id);
      if (!it) continue;
      let c = it.clip;
      if (r.fixable.includes('cont')) c = fixContinuity(c);
      if (r.fixable.includes('smooth')) c = smoothClip(c, 1);
      if (r.fixable.includes('loop')) c = loopBlend(c, 6);
      if (r.fixable.includes('drift') || r.fixable.includes('ground')) c = fixRootAndGround(M, c, r);
      c.name = it.name + '_qa_fix';
      const n = addClip(c, { source: it.source, rig: it.rig });
      const after = measureClip(M, n);
      done.push({ name: it.name, before: r.score, after: after.score, issuesAfter: after.issues });
      log(`Animation QA sửa ${it.name}: ${r.score} → ${after.score}/100`, after.score >= r.score ? 'o' : 'w');
    }
  });
  return done;
}

function fixRootAndGround(M, clip, row) {
  const c = clip.clone();
  const { canon } = detectMap(M.bones.map(b => b.name));
  const hipsName = canon.hips;
  const tr = c.tracks.find(t => t.name === hipsName + '.position');
  if (!tr || tr.times.length < 2) return c;
  const n = tr.times.length;
  if (row.fixable.includes('drift')) {
    // bỏ trôi gốc ngang: trừ xu hướng tuyến tính x/z (giữ chuyển động quanh điểm đầu)
    for (const ax of [0, 2]) {
      const a = tr.values[ax], b = tr.values[(n - 1) * 3 + ax];
      for (let i = 0; i < n; i++) tr.values[i * 3 + ax] -= (b - a) * (n > 1 ? i / (n - 1) : 0);
    }
  }
  if (row.fixable.includes('ground')) {
    // nâng/hạ toàn clip theo mức xuyên/lơ lửng đo được (% chiều cao → đơn vị root, đổi sang local hips gần đúng)
    const { H } = sampleFrames(M, clip, S.fps);
    const dy = (row.pen > 1 ? row.pen : -row.floatPct) / 100 * H;
    // trục Y của hips-parent: nếu hips track dùng Y làm trục đứng (Mixamo/FBX Y-up) cộng vào kênh 1
    for (let i = 0; i < n; i++) tr.values[i * 3 + 1] += dy;
  }
  return c;
}

/** Chưa có clip: tạo toàn bộ thư viện animation vào thư viện (hoàn tác được). */
export function createStatesForTest(M) {
  const built = Object.keys(STATES).map(n => buildState(M, n, S.fps));
  libCmd(`Tạo ${built.length} animation (test animation)`, () => {
    for (const c of built) {
      const old = S.clips.find(x => x.name === c.name);
      if (old) old.name = old.clip.name = c.name + '_cu';
      addClip(c, { source: 'state', rig: { root: M.root, bones: M.bones } });
    }
  });
  return built.length;
}
