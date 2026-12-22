// Game animation states for any humanoid rig (Mixamo standard included): 41 procedural clips in 4 groups
//   locomotion (11) · combat (10) · wuxia (7) · daily (13) — see STATES metadata (group/grounded/contact).
//   Procedural only, NOT mocap: poses are keyed/sinusoidal in canonical space, in place (no root travel).
// Poses are described in CANONICAL character space (X = character's left, Y = up, Z = facing), so the same state set works on
// T-pose and A-pose rigs with any bone axis convention. Limbs are aimed (swing), torso/head use relative rotations.
// Every frame is grounded (feet on the floor; Dead never goes below its clearance), loops are exactly periodic,
// quaternion signs are kept continuous. Also: repair of imported clips per state.
import * as THREE from 'three';
import { S } from './core.js';
import { detectMap } from './bones.js';
import { charFrame, storeRest, toRest, fixContinuity, loopBlend } from './anim.js';

// Metadata per state. Back-compat fields: dur / loop / d (app.js, lab.js, animqa.js).
// Added: duration (=dur), description (=d), group, grounded (feet/body on floor),
// contact: 'both'|'alternating'|'one'|'floor'|'none', plus solver hints ground:'snap'|'clamp'|'free', lock (foot-lock IK).
const st = (dur, loop, group, grounded, contact, d, opt = {}) =>
  ({ dur, duration: dur, loop, group, grounded, contact, d, description: d, ...opt });
export const STATES = {
  // ---- locomotion ----
  Idle: st(2.4, true, 'locomotion', true, 'both', 'Đứng thở, thủ thế nhẹ'),
  Walk: st(1.0, true, 'locomotion', true, 'alternating', 'Đi bộ tại chỗ', { lock: false }),
  Run: st(0.64, true, 'locomotion', true, 'alternating', 'Chạy tại chỗ', { lock: false }),
  Sprint: st(0.52, true, 'locomotion', true, 'alternating', 'Chạy nước rút, có pha bay ngắn', { lock: false }),
  Crouch: st(1.6, true, 'locomotion', true, 'both', 'Ngồi thấp thủ thế', { lock: false }),
  CrouchWalk: st(1.2, true, 'locomotion', true, 'alternating', 'Đi khom người tại chỗ', { lock: false }),
  Jump: st(1.2, false, 'locomotion', false, 'none', 'Nhún, bật nhảy, co chân, tiếp đất', { lock: false }),
  Fall: st(1.0, true, 'locomotion', false, 'none', 'Rơi tự do, tay chân quẫy giữ thăng bằng', { ground: 'free', lock: false }),
  Land: st(0.9, false, 'locomotion', true, 'both', 'Tiếp đất, khuỵu gối giảm chấn rồi đứng dậy', { lock: false }),
  Roll: st(1.3, false, 'locomotion', true, 'floor', 'Lăn người về phía trước rồi đứng dậy', { ground: 'clamp', lock: false }),
  Dodge: st(0.7, false, 'locomotion', true, 'alternating', 'Né ngang sang phải rồi hồi thế', { lock: false }),
  // ---- combat ----
  Attack: st(1.0, false, 'combat', true, 'both', 'Đấm thẳng tay phải'),
  Melee: st(1.3, false, 'combat', true, 'both', 'Bổ hai tay từ trên xuống (cầm vũ khí tay phải)'),
  Combo: st(2.3, false, 'combat', true, 'both', 'Đấm trái · đấm phải · móc trái · đá trước phải'),
  HeavyAttack: st(1.5, false, 'combat', true, 'both', 'Bổ nặng hai tay, lấy đà sâu, giữ thế cuối đòn'),
  Kick: st(1.1, false, 'combat', true, 'one', 'Đá vòng chân phải'),
  RoundKick: st(1.1, false, 'combat', true, 'one', 'Đá xoay vòng 360° chân phải', { lock: false }),
  Block: st(1.2, true, 'combat', true, 'both', 'Đỡ đòn: hai tay che mặt'),
  Hit: st(0.8, false, 'combat', true, 'both', 'Trúng đòn, giật lùi rồi hồi thế'),
  Dead: st(2.2, false, 'combat', true, 'floor', 'Trúng đòn, khuỵu gối, ngã ngửa', { ground: 'clamp' }),
  GetUp: st(2.2, false, 'combat', true, 'floor', 'Ngã ngửa, chống tay lật người, quỳ rồi đứng dậy', { ground: 'clamp', lock: false }),
  // ---- wuxia ----
  DrawSword: st(1.4, false, 'wuxia', true, 'both', 'Rút kiếm khỏi bao bên hông trái, kết thúc ở thế thủ kiếm'),
  SheatheSword: st(1.4, false, 'wuxia', true, 'both', 'Tra kiếm vào bao bên hông trái, về đứng thường'),
  Skill: st(1.6, false, 'wuxia', true, 'both', 'Vận công: trung bình tấn, song chưởng đẩy ra'),
  Charge: st(1.8, true, 'wuxia', true, 'both', 'Tụ khí: mã bộ, hai nắm đấm kéo về hông, run nhẹ'),
  Meditate: st(3.2, true, 'wuxia', true, 'floor', 'Ngồi xếp bằng thiền định, thở chậm', { ground: 'clamp', lock: false }),
  Kneel: st(1.8, false, 'wuxia', true, 'floor', 'Quỳ một gối, ôm quyền cúi đầu', { ground: 'clamp', lock: false }),
  Bow: st(2.0, false, 'wuxia', true, 'both', 'Ôm quyền bái lễ, cúi người rồi đứng thẳng'),
  // ---- daily ----
  Sit: st(1.8, false, 'daily', true, 'both', 'Ngồi xuống ghế (ghế tưởng tượng), tay đặt trên đùi', { lock: false }),
  StandUp: st(1.6, false, 'daily', true, 'both', 'Từ ngồi ghế chống tay đứng dậy', { lock: false }),
  Wave: st(1.6, true, 'daily', true, 'both', 'Giơ tay phải vẫy chào'),
  Salute: st(1.4, false, 'daily', true, 'both', 'Chào tay lên trán rồi hạ tay'),
  Cheer: st(1.6, false, 'daily', true, 'both', 'Nhảy cẫng hai tay giơ cao ăn mừng', { lock: false }),
  Clap: st(1.2, true, 'daily', true, 'both', 'Vỗ tay trước ngực'),
  Throw: st(1.2, false, 'daily', true, 'both', 'Ném vật bằng tay phải, bước chân trái lên'),
  PickUp: st(2.0, false, 'daily', true, 'both', 'Khom người nhặt vật dưới đất rồi đứng dậy'),
  Push: st(1.6, true, 'daily', true, 'both', 'Đẩy vật nặng bằng hai tay, thân nghiêng trước'),
  Pull: st(1.6, true, 'daily', true, 'both', 'Kéo vật nặng bằng hai tay, thân ngả sau'),
  Climb: st(1.6, true, 'daily', false, 'alternating', 'Leo tường/thang tại chỗ, tay chân so le', { ground: 'free', lock: false }),
  Swim: st(1.6, true, 'daily', false, 'none', 'Bơi sải tại chỗ, thân nằm ngang, chân đạp nước', { ground: 'free', lock: false }),
  Victory: st(1.6, false, 'daily', true, 'both', 'Giơ nắm đấm chiến thắng'),
};
const D2R = Math.PI / 180;
const ease = x => x * x * (3 - 2 * x);

// ---------- pose description ----------
// numbers only, so poses can be blended. Angles in degrees. arms: [down below horizontal, forward], legs: [forward, outward]
const BASE = { hy: 0, hz: 0, hx: 0, air: 0, hp: 0, hyaw: 0, hr: 0, sp: 0, syaw: 0, sr: 0, np: 0, nyaw: 0, hdp: 0, hdyaw: 0,
  laD: 72, laF: 8, le: 12, raD: 72, raF: 8, re: 12, llF: 0, llO: 4, lk: 0, rlF: 0, rlO: 4, rk: 0, lf: 0, rf: 0, fistL: 0.2, fistR: 0.2 };
const P = o => ({ ...BASE, ...o });
const GUARD = P({ laD: 55, laF: 45, le: 115, raD: 60, raF: 35, re: 120, fistL: 1, fistR: 1, llF: 10, rlF: -8, lk: 12, rk: 14, syaw: 10, sp: 6 });
const lerpPose = (a, b, t) => { const o = {}; for (const k in BASE) o[k] = a[k] + (b[k] - a[k]) * t; return o; };
function keyed(keys) { // keys: [[t, pose], ...] → pose(t) with smoothstep easing
  return t => { if (t <= keys[0][0]) return keys[0][1]; for (let i = 1; i < keys.length; i++) if (t <= keys[i][0]) { const [t0, a] = keys[i - 1], [t1, b] = keys[i]; return lerpPose(a, b, ease((t - t0) / Math.max(1e-6, t1 - t0))); } return keys[keys.length - 1][1]; };
}
const IDLE0 = P({});
// shared end/start poses so paired clips chain cleanly (Sit↔StandUp, DrawSword↔SheatheSword, Dead↔GetUp)
const SIT = P({ llF: 86, rlF: 86, lk: 92, rk: 92, llO: 10, rlO: 10, lf: 2, rf: 2, hz: -0.16, sp: 8, np: -4, laD: 48, laF: 52, le: 30, raD: 48, raF: 52, re: 30 });
const FISTPALM = P({ laD: 30, laF: 72, le: 105, raD: 35, raF: 68, re: 118, fistL: 0, fistR: 1, llF: 6, rlF: 6, lk: 8, rk: 8, llO: 6, rlO: 6 });
const SWORDGUARD = P({ raD: 20, raF: 80, re: 25, fistR: 1, laD: 58, laF: -20, le: 35, fistL: 0, syaw: -12, sp: 6, llF: 14, rlF: -10, lk: 16, rk: 18 });
const SCABBARD = P({ raD: 58, raF: 108, re: 48, fistR: 1, laD: 62, laF: 38, le: 58, fistL: 1, syaw: 14, sp: 8, llF: 10, rlF: -6, lk: 14, rk: 16 }); // right hand on grip at left hip, left hand holds scabbard
const LYING = P({ hy: -0.84, hz: -1.08, hp: -90, sp: -4, np: -14, hdyaw: 25, llF: 8, rlF: 15, lk: 15, rk: 30, llO: 12, rlO: 15, laD: 5, raD: 0, laF: -15, raF: -20, le: 10, re: 8, fistL: 0, fistR: 0 }); // == Dead end pose
const GEN = {
  Idle: (t, T) => { const w = 2 * Math.PI * t / T; return P({ sp: 2 + 1.5 * Math.sin(w), np: -1.5 * Math.sin(w), hdyaw: 6 * Math.sin(w), laD: 72 + 2 * Math.sin(w), raD: 72 + 2 * Math.sin(w), le: 14 + 3 * Math.sin(w), re: 14 + 3 * Math.sin(w), hyaw: 2 * Math.sin(w) }); },
  Walk: (t, T) => { const w = 2 * Math.PI * t / T, s = Math.sin(w), c = Math.cos(w);
    return P({ llF: 24 * s, rlF: -24 * s, lk: 6 + 42 * Math.max(0, c) ** 1.4, rk: 6 + 42 * Math.max(0, -c) ** 1.4, lf: -12 * Math.max(0, -s) + 8 * Math.max(0, c), rf: -12 * Math.max(0, s) + 8 * Math.max(0, -c),
      laF: 8 - 22 * s, raF: 8 + 22 * s, laD: 74, raD: 74, le: 18 + 8 * Math.max(0, -s), re: 18 + 8 * Math.max(0, s), hyaw: 6 * s, syaw: -8 * s, sp: 3, hr: 2 * c }); },
  Run: (t, T) => { const w = 2 * Math.PI * t / T, s = Math.sin(w), c = Math.cos(w);
    return P({ llF: 42 * s, rlF: -42 * s, lk: 15 + 85 * Math.max(0, c) ** 1.2, rk: 15 + 85 * Math.max(0, -c) ** 1.2, lf: -18 * Math.max(0, -s), rf: -18 * Math.max(0, s),
      laF: 20 - 45 * s, raF: 20 + 45 * s, laD: 70, raD: 70, le: 95, re: 95, hp: 10, sp: 8, hyaw: 8 * s, syaw: -12 * s, fistL: 1, fistR: 1 }); },
  Dead: keyed([[0, IDLE0], [0.18, P({ sp: -22, np: -15, hp: -6, laD: 30, laF: 30, raD: 25, raF: 35, le: 40, re: 50, hy: 0 })],
    [0.85, P({ hy: -0.45, hz: -0.12, hp: 18, sp: 25, np: 20, llF: 75, rlF: 70, lk: 120, rk: 115, lf: -20, rf: -20, laD: 75, raD: 75, laF: 30, raF: 25, le: 30, re: 30 })],
    [1.5, P({ hy: -0.82, hz: -1.05, hp: -88, sp: -6, np: -10, llF: 10, rlF: 18, lk: 25, rk: 40, llO: 10, rlO: 14, laD: 10, raD: 5, laF: -10, raF: -15, le: 20, re: 15, fistL: 0, fistR: 0 })],
    [2.2, P({ hy: -0.84, hz: -1.08, hp: -90, sp: -4, np: -14, hdyaw: 25, llF: 8, rlF: 15, lk: 15, rk: 30, llO: 12, rlO: 15, laD: 5, raD: 0, laF: -15, raF: -20, le: 10, re: 8, fistL: 0, fistR: 0 })]]),
  Attack: keyed([[0, IDLE0], [0.22, GUARD], [0.42, { ...GUARD, raD: 0, raF: 88, re: 4, syaw: 28, sp: 10, llF: 22, lk: 25, hyaw: 8 }], [0.6, { ...GUARD, raD: 2, raF: 86, re: 6, syaw: 26, sp: 10, llF: 22, lk: 25, hyaw: 8 }], [0.82, GUARD], [1.0, IDLE0]]),
  Melee: keyed([[0, IDLE0], [0.3, P({ laD: -70, laF: 40, raD: -75, raF: 40, le: 60, re: 55, sp: -18, np: -8, hp: -4, rlF: -14, llF: 16, lk: 10, fistL: 1, fistR: 1 })],
    [0.55, P({ laD: 20, laF: 85, raD: 25, raF: 85, le: 8, re: 8, sp: 30, np: 10, hp: 12, hy: -0.12, llF: 30, lk: 45, rlF: -25, rk: 20, fistL: 1, fistR: 1 })],
    [0.85, P({ laD: 30, laF: 80, raD: 32, raF: 80, le: 12, re: 12, sp: 26, np: 8, hp: 10, hy: -0.1, llF: 28, lk: 40, rlF: -22, rk: 18, fistL: 1, fistR: 1 })], [1.1, GUARD], [1.3, IDLE0]]),
  Combo: (() => { const jabL = { ...GUARD, laD: 0, laF: 88, le: 4, syaw: -12 }, crossR = { ...GUARD, raD: 0, raF: 88, re: 4, syaw: 30, llF: 20, lk: 22 }, hookL = { ...GUARD, laD: 5, laF: 55, le: 92, syaw: -35, sp: 8 };
    const kickR = { ...GUARD, rlF: 85, rk: 10, rf: 25, llF: -5, lk: 15, sp: -14, hp: -6, laF: 20, raF: 20 };
    return keyed([[0, IDLE0], [0.2, GUARD], [0.36, jabL], [0.5, GUARD], [0.68, crossR], [0.84, GUARD], [1.04, hookL], [1.22, GUARD], [1.42, { ...GUARD, rlF: 60, rk: 95, sp: -6 }], [1.6, kickR], [1.78, { ...GUARD, rlF: 55, rk: 90 }], [2.0, GUARD], [2.3, IDLE0]]); })(),
  Jump: keyed([[0, IDLE0], [0.25, P({ llF: 40, rlF: 40, lk: 75, rk: 75, lf: 0, rf: 0, sp: 22, laD: 60, raD: 60, laF: -40, raF: -40, le: 20, re: 20 })],
    [0.42, P({ air: 0.05, llF: 5, rlF: 5, lk: 5, rk: 5, lf: -25, rf: -25, sp: 0, laD: -60, raD: -60, laF: 30, raF: 30, le: 15, re: 15 })],
    [0.65, P({ air: 0.62, llF: 55, rlF: 55, lk: 80, rk: 80, sp: 12, laD: 15, raD: 15, laF: 60, raF: 60, le: 40, re: 40 })],
    [0.86, P({ air: 0.12, llF: 18, rlF: 18, lk: 15, rk: 15, lf: -10, rf: -10, laD: 30, raD: 30, laF: 25, raF: 25 })],
    [0.98, P({ llF: 40, rlF: 40, lk: 75, rk: 75, sp: 22, laD: 55, raD: 55, laF: 20, raF: 20, le: 30, re: 30 })], [1.2, IDLE0]]),
  Hit: keyed([[0, IDLE0], [0.12, P({ sp: -24, np: -18, hdp: -12, hp: -5, laD: 40, raD: 40, laF: 30, raF: 30, le: 60, re: 60, llF: 10, rlF: -15, lk: 12, rk: 18 })],
    [0.35, P({ sp: -10, np: -6, hdp: -4, laD: 55, raD: 55, laF: 20, raF: 20, le: 35, re: 35, lk: 8, rk: 10 })], [0.8, IDLE0]]),
  Block: (t, T) => { const w = 2 * Math.PI * t / T; return { ...GUARD, laD: 15, laF: 80, le: 128, raD: 18, raF: 80, re: 130, sp: 12 + 1.5 * Math.sin(w), np: 8, syaw: 0, lk: 18, rk: 18, llF: 10, rlF: -8 }; },
  Crouch: (t, T) => { const w = 2 * Math.PI * t / T; return { ...GUARD, llF: 55, rlF: 50, lk: 100, rk: 95, llO: 12, rlO: 12, lf: 0, rf: 0, sp: 22 + 2 * Math.sin(w), np: -10, syaw: 6 * Math.sin(w), laD: 45, raD: 50 }; },
  Kick: keyed([[0, IDLE0], [0.2, GUARD], [0.4, { ...GUARD, rlF: 70, rk: 105, rlO: 25, hyaw: -25, sp: -8 }], [0.55, { ...GUARD, rlF: 75, rk: 8, rlO: 50, rf: 20, hyaw: -55, syaw: 25, sp: -18, hp: -10 }],
    [0.7, { ...GUARD, rlF: 70, rk: 105, rlO: 25, hyaw: -25, sp: -8 }], [0.9, GUARD], [1.1, IDLE0]]),
  Skill: keyed([[0, IDLE0], [0.4, P({ laD: 50, laF: 70, le: 110, raD: 50, raF: 70, re: 110, fistL: 0, fistR: 0, sp: -5, llF: 18, rlF: 18, lk: 40, rk: 40, llO: 18, rlO: 18 })],
    [0.8, P({ laD: 8, laF: 86, le: 8, raD: 8, raF: 86, re: 8, fistL: 0, fistR: 0, sp: 12, llF: 18, rlF: 18, lk: 40, rk: 40, llO: 18, rlO: 18 })],
    [1.2, P({ laD: 10, laF: 86, le: 10, raD: 10, raF: 86, re: 10, fistL: 0, fistR: 0, sp: 10, llF: 18, rlF: 18, lk: 40, rk: 40, llO: 18, rlO: 18 })], [1.6, IDLE0]]),
  Victory: keyed([[0, IDLE0], [0.4, P({ raD: -80, raF: 20, re: 25, fistR: 1, sp: -6, np: -10, hdp: -8 })], [0.7, P({ raD: -65, raF: 20, re: 70, fistR: 1, sp: -4, np: -8 })],
    [1.0, P({ raD: -82, raF: 15, re: 15, fistR: 1, sp: -6, np: -10, laD: 75, laF: 5 })], [1.6, IDLE0]]),
  // ---- locomotion (added) ----
  Sprint: (t, T) => { const w = 2 * Math.PI * t / T, s = Math.sin(w), c = Math.cos(w);
    return P({ llF: 55 * s, rlF: -55 * s, lk: 20 + 105 * Math.max(0, c) ** 1.2, rk: 20 + 105 * Math.max(0, -c) ** 1.2, lf: -22 * Math.max(0, -s), rf: -22 * Math.max(0, s),
      laF: 25 - 55 * s, raF: 25 + 55 * s, laD: 68, raD: 68, le: 105, re: 105, hp: 14, sp: 12, np: -10, hyaw: 10 * s, syaw: -16 * s, fistL: 1, fistR: 1,
      air: 0.1 * Math.max(0, Math.cos(2 * w)) ** 2 }); }, // short flight phase twice per cycle
  CrouchWalk: (t, T) => { const w = 2 * Math.PI * t / T, s = Math.sin(w), c = Math.cos(w);
    return P({ llF: 45 + 22 * s, rlF: 45 - 22 * s, lk: 88 + 28 * Math.max(0, c), rk: 88 + 28 * Math.max(0, -c), llO: 10, rlO: 10, lf: -6, rf: -6,
      sp: 26, np: -12, syaw: -8 * s, hr: 3 * c, laD: 48, raD: 52, laF: 42 - 14 * s, raF: 42 + 14 * s, le: 85, re: 85, fistL: 0.6, fistR: 0.6 }); },
  Fall: (t, T) => { const w = 2 * Math.PI * t / T, s = Math.sin(w), c = Math.cos(w);
    return P({ air: 0.8, hp: 16, sp: 10, np: -14, hdp: -10, hr: 6 * s, laD: -25 + 32 * s, raD: -25 - 32 * s, laF: 38, raF: 38, le: 48 + 18 * c, re: 48 - 18 * c,
      llF: 16 + 24 * s, rlF: 16 - 24 * s, lk: 38 + 26 * Math.max(0, c), rk: 38 + 26 * Math.max(0, -c), lf: -28, rf: -28, fistL: 0, fistR: 0 }); },
  Land: keyed([[0, P({ air: 0.38, hp: 8, sp: 6, laD: -45, raD: -45, laF: 30, raF: 30, le: 30, re: 30, llF: 22, rlF: 22, lk: 30, rk: 30, lf: -22, rf: -22 })],
    [0.22, P({ air: 0.04, sp: 10, laD: 25, raD: 25, laF: 55, raF: 55, le: 35, re: 35, llF: 26, rlF: 26, lk: 38, rk: 38, lf: -8, rf: -8 })],
    [0.42, P({ sp: 30, np: -8, laD: 55, raD: 55, laF: 45, raF: 45, le: 45, re: 45, llF: 52, rlF: 50, lk: 92, rk: 90, llO: 10, rlO: 10, lf: 4, rf: 4 })],
    [0.68, P({ sp: 14, laD: 65, raD: 65, laF: 25, raF: 25, le: 30, re: 30, llF: 30, rlF: 28, lk: 48, rk: 46 })], [0.9, IDLE0]]),
  Roll: keyed([[0, IDLE0], [0.18, P({ sp: 34, np: 14, hdp: 12, llF: 52, rlF: 52, lk: 92, rk: 92, llO: 9, rlO: 9, laD: 62, raD: 62, laF: 58, raF: 58, le: 35, re: 35, hz: 0.06 })],
    [0.42, P({ hp: 95, hy: -0.22, hz: 0.28, sp: 22, np: 18, hdp: 14, llF: 78, rlF: 78, lk: 128, rk: 128, laD: 55, raD: 55, laF: 42, raF: 42, le: 98, re: 98, fistL: 0.7, fistR: 0.7 })],
    [0.66, P({ hp: 205, hy: -0.4, hz: 0.46, sp: 18, np: 14, llF: 72, rlF: 72, lk: 122, rk: 122, laD: 56, raD: 56, laF: 40, raF: 40, le: 94, re: 94, fistL: 0.7, fistR: 0.7 })],
    [0.9, P({ hp: 318, hy: -0.26, hz: 0.62, sp: 26, np: 8, llF: 46, rlF: 44, lk: 78, rk: 76, llO: 9, rlO: 9, laD: 58, raD: 58, laF: 28, raF: 28, le: 72, re: 72 })],
    [1.08, P({ hp: 360, hz: 0.66, sp: 24, llF: 38, rlF: 30, lk: 58, rk: 50, laD: 62, raD: 62, laF: 35, raF: 35, le: 40, re: 40 })],
    [1.3, { ...IDLE0, hp: 360 }]]), // hp 360 == 0: no spin-back on recovery
  Dodge: keyed([[0, IDLE0], [0.16, P({ hx: -0.3, hr: 14, sp: 16, syaw: -14, llF: 28, lk: 52, rlF: -12, rk: 38, llO: 12, rlO: 14, laD: 45, laF: 62, le: 70, raD: 62, raF: -32, re: 55, fistL: 1, fistR: 1, hz: -0.06 })],
    [0.34, P({ hx: -0.46, hr: 18, sp: 20, syaw: -18, llF: 34, lk: 62, rlF: -16, rk: 44, llO: 13, rlO: 15, laD: 42, laF: 68, le: 78, raD: 65, raF: -38, re: 60, fistL: 1, fistR: 1, hz: -0.08 })],
    [0.52, P({ hx: -0.22, hr: 8, sp: 10, llF: 16, lk: 30, rlF: -6, rk: 20, laD: 58, laF: 35, le: 50, raD: 66, raF: -10, re: 35 })], [0.7, IDLE0]]),
  // ---- combat (added) ----
  HeavyAttack: keyed([[0, IDLE0], [0.35, P({ laD: -78, laF: 28, raD: -82, raF: 28, le: 72, re: 68, sp: -22, np: -12, hp: -6, rlF: -18, rk: 22, llF: 14, lk: 12, fistL: 1, fistR: 1 })],
    [0.62, P({ laD: 28, laF: 82, raD: 32, raF: 82, le: 10, re: 10, sp: 38, np: 14, hp: 16, llF: 36, lk: 58, rlF: -30, rk: 26, fistL: 1, fistR: 1 })],
    [0.95, P({ laD: 34, laF: 78, raD: 38, raF: 78, le: 16, re: 16, sp: 34, np: 12, hp: 14, llF: 34, lk: 54, rlF: -28, rk: 24, fistL: 1, fistR: 1 })],
    [1.2, GUARD], [1.5, IDLE0]]),
  RoundKick: keyed([[0, IDLE0], [0.2, { ...GUARD, hyaw: -35, rlF: 48, rk: 102, rlO: 18 }],
    [0.42, P({ hyaw: -175, rlF: 84, rk: 10, rlO: 32, rf: 18, llF: -4, lk: 12, sp: -12, hp: -8, syaw: 20, laD: 35, laF: -28, le: 45, raD: 40, raF: 58, re: 60, fistL: 1, fistR: 1 })],
    [0.64, P({ hyaw: -318, rlF: 78, rk: 20, rlO: 28, rf: 14, llF: -4, lk: 14, sp: -10, hp: -6, syaw: 14, laD: 45, laF: 10, le: 70, raD: 50, raF: 35, re: 85, fistL: 1, fistR: 1 })],
    [0.86, { ...GUARD, hyaw: -360, rlF: 34, rk: 72 }], [1.1, { ...IDLE0, hyaw: -360 }]]), // hyaw -360 == 0
  GetUp: keyed([[0, LYING], [0.45, P({ hy: -0.72, hz: -0.92, hp: -62, hr: 32, sp: 6, np: -6, hdyaw: 10, llF: 34, rlF: 42, lk: 72, rk: 88, llO: 14, rlO: 16, laD: 38, laF: 42, le: 55, raD: 55, raF: -28, re: 22 })],
    [0.95, P({ hy: -0.46, hz: -0.55, hp: -14, hr: 10, sp: 24, np: 6, llF: 72, lk: 102, rlF: -6, rk: 104, rf: -52, llO: 10, rlO: 8, laD: 58, laF: 48, le: 30, raD: 62, raF: 30, re: 42 })],
    [1.45, P({ hy: -0.2, hz: -0.28, sp: 28, np: -6, llF: 48, rlF: 44, lk: 80, rk: 78, llO: 10, rlO: 10, laD: 56, raD: 56, laF: 42, raF: 42, le: 38, re: 38 })],
    [1.85, P({ sp: 12, llF: 22, rlF: 18, lk: 36, rk: 32, laD: 66, raD: 66, laF: 20, raF: 20, le: 26, re: 26 })], [2.2, IDLE0]]),
  // ---- wuxia (added) ----
  DrawSword: keyed([[0, IDLE0], [0.3, SCABBARD],
    [0.62, P({ raD: -34, raF: 52, re: 24, fistR: 1, laD: 60, laF: 30, le: 48, fistL: 1, syaw: -22, sp: -6, np: -6, llF: 16, rlF: -12, lk: 18, rk: 20 })],
    [0.95, SWORDGUARD], [1.4, { ...SWORDGUARD, sp: 8, syaw: -10 }]]),
  SheatheSword: keyed([[0, SWORDGUARD], [0.4, P({ raD: -30, raF: 48, re: 30, fistR: 1, laD: 58, laF: 34, le: 52, fistL: 1, syaw: -16, sp: -4, llF: 14, rlF: -10, lk: 16, rk: 18 })],
    [0.85, SCABBARD], [1.15, P({ raD: 66, raF: 30, re: 40, laD: 66, laF: 22, le: 42, syaw: 6, sp: 6, llF: 8, rlF: 2, lk: 10, rk: 10 })], [1.4, IDLE0]]),
  Charge: (t, T) => { const w = 2 * Math.PI * t / T, s = Math.sin(w), tr = 1.6 * Math.sin(6 * w);
    return P({ llF: 20, rlF: 20, lk: 48 + 3 * s, rk: 48 + 3 * s, llO: 15, rlO: 15, sp: -5 + 2 * s, np: -6, hp: 4,
      laD: 68 + tr, raD: 68 - tr, laF: -16, raF: -16, le: 112 + 4 * s, re: 112 + 4 * s, fistL: 1, fistR: 1, hr: 1.5 * Math.sin(3 * w) }); },
  Meditate: (t, T) => { const w = 2 * Math.PI * t / T, s = Math.sin(w);
    return P({ hy: -0.52, llF: 62, rlF: 62, lk: 128, rk: 128, llO: 42, rlO: 42, lf: -30, rf: -30,
      sp: 7 + 2.5 * s, np: 6, hdp: 10 - 2 * s, laD: 52, raD: 52, laF: 46, raF: 46, le: 38, re: 38, fistL: 0, fistR: 0 }); },
  Kneel: keyed([[0, IDLE0], [0.4, P({ llF: 44, lk: 64, rlF: 10, rk: 58, sp: 14, laD: 52, raD: 52, laF: 42, raF: 42, le: 55, re: 55 })],
    [0.95, { ...FISTPALM, hy: -0.46, llF: 80, lk: 90, llO: 8, lf: 2, rlF: -8, rk: 108, rlO: 6, rf: -58, sp: 20, np: 10, hdp: 8 }],
    [1.8, { ...FISTPALM, hy: -0.47, llF: 80, lk: 90, llO: 8, lf: 2, rlF: -8, rk: 108, rlO: 6, rf: -58, sp: 24, np: 12, hdp: 10 }]]),
  Bow: keyed([[0, IDLE0], [0.4, FISTPALM], [0.95, { ...FISTPALM, sp: 40, hp: 10, np: 12, hdp: 10 }],
    [1.35, { ...FISTPALM, sp: 42, hp: 10, np: 12, hdp: 10 }], [1.7, FISTPALM], [2.0, IDLE0]]),
  // ---- daily (added) ----
  Sit: keyed([[0, IDLE0], [0.45, P({ llF: 42, rlF: 42, lk: 58, rk: 58, llO: 9, rlO: 9, hz: -0.08, sp: 20, laD: 58, raD: 58, laF: 38, raF: 38, le: 32, re: 32 })],
    [0.95, SIT], [1.8, { ...SIT, sp: 10, hdyaw: 8 }]]),
  StandUp: keyed([[0, SIT], [0.4, { ...SIT, sp: 30, np: -8, hz: -0.1, laD: 54, raD: 54, laF: 30, raF: 30, le: 22, re: 22 }],
    [0.85, P({ llF: 46, rlF: 46, lk: 62, rk: 62, llO: 9, rlO: 9, hz: -0.02, sp: 24, np: -8, laD: 60, raD: 60, laF: 22, raF: 22, le: 26, re: 26 })],
    [1.2, P({ llF: 18, rlF: 16, lk: 26, rk: 24, sp: 10, laD: 68, raD: 68, laF: 14, raF: 14, le: 20, re: 20 })], [1.6, IDLE0]]),
  Wave: (t, T) => { const w = 2 * Math.PI * t / T;
    return P({ raD: -58 + 14 * Math.sin(2 * w), raF: 18, re: 30 + 22 * Math.sin(2 * w + 0.6), fistR: 0, laD: 72, laF: 8, le: 14, sp: 2, hdyaw: 8, hyaw: 3 * Math.sin(w) }); },
  Salute: keyed([[0, IDLE0], [0.35, P({ raD: 8, raF: 34, re: 132, fistR: 0, sp: -3, np: -4, llF: 4, rlF: 4, lk: 6, rk: 6 })],
    [0.85, P({ raD: 6, raF: 36, re: 136, fistR: 0, sp: -3, np: -4, llF: 4, rlF: 4, lk: 6, rk: 6 })], [1.4, IDLE0]]),
  Cheer: keyed([[0, IDLE0], [0.3, P({ llF: 34, rlF: 34, lk: 58, rk: 58, sp: 16, laD: 62, raD: 62, laF: -22, raF: -22, le: 25, re: 25 })],
    [0.55, P({ air: 0.16, llF: 18, rlF: 18, lk: 34, rk: 34, lf: -24, rf: -24, sp: -8, np: -10, laD: -68, raD: -68, laF: 16, raF: 16, le: 18, re: 18, fistL: 1, fistR: 1 })],
    [0.8, P({ llF: 36, rlF: 36, lk: 62, rk: 62, sp: 18, laD: 40, raD: 40, laF: 30, raF: 30, le: 45, re: 45 })],
    [1.05, P({ air: 0.18, llF: 14, rlF: 22, lk: 42, rk: 28, lf: -24, rf: -24, sp: -9, np: -10, laD: -72, raD: -64, laF: 14, raF: 20, le: 14, re: 22, fistL: 1, fistR: 1 })],
    [1.3, P({ llF: 26, rlF: 26, lk: 44, rk: 44, sp: 12, laD: 60, raD: 60, laF: 20, raF: 20, le: 35, re: 35 })], [1.6, IDLE0]]),
  Clap: (t, T) => { const w = 2 * Math.PI * t / T, meet = 0.5 + 0.5 * Math.sin(2 * w);
    return P({ laD: 34, raD: 34, laF: 72 + 28 * meet, raF: 72 + 28 * meet, le: 48 - 24 * meet, re: 48 - 24 * meet, fistL: 0, fistR: 0,
      sp: 6 + 3 * Math.sin(2 * w), np: -4, lk: 10, rk: 10, llF: 6, rlF: 6 }); },
  Throw: keyed([[0, IDLE0], [0.35, P({ raD: -24, raF: -52, re: 92, fistR: 1, laD: 42, laF: 58, le: 55, syaw: -24, sp: -8, rlF: -16, rk: 24, llF: 8, lk: 14 })],
    [0.58, P({ raD: 6, raF: 84, re: 10, fistR: 0, laD: 58, laF: 18, le: 45, syaw: 26, sp: 20, np: 6, llF: 30, lk: 34, rlF: -24, rk: 30, lf: 6 })],
    [0.82, P({ raD: 48, raF: 62, re: 38, laD: 64, laF: -6, le: 35, syaw: 16, sp: 16, llF: 26, lk: 30, rlF: -18, rk: 24 })], [1.2, IDLE0]]),
  PickUp: keyed([[0, IDLE0], [0.55, P({ sp: 52, hp: 18, np: 16, hdp: 10, llF: 38, rlF: 34, lk: 66, rk: 60, llO: 9, rlO: 9, raD: 72, raF: 52, re: 12, fistR: 0, laD: 56, laF: 30, le: 48 })],
    [0.9, P({ sp: 56, hp: 20, np: 18, hdp: 12, llF: 42, rlF: 38, lk: 72, rk: 66, llO: 9, rlO: 9, raD: 76, raF: 48, re: 18, fistR: 1, laD: 58, laF: 28, le: 52 })],
    [1.4, P({ sp: 22, hp: 6, np: 2, llF: 26, rlF: 22, lk: 40, rk: 36, raD: 52, raF: 48, re: 72, fistR: 1, laD: 54, laF: 40, le: 66, fistL: 1 })], [2.0, IDLE0]]),
  Push: (t, T) => { const w = 2 * Math.PI * t / T, s = Math.sin(w);
    return P({ llF: 20, rlF: -16, lk: 22 + 8 * s, rk: 28 - 6 * s, sp: 18 + 8 * s, hp: 8, np: -10, hz: 0.05 * s,
      laD: 38, raD: 38, laF: 78 + 10 * s, raF: 78 + 10 * s, le: 44 - 28 * s, re: 44 - 28 * s, fistL: 0, fistR: 0 }); },
  Pull: (t, T) => { const w = 2 * Math.PI * t / T, s = Math.sin(w);
    return P({ rlF: 20, llF: -16, rk: 24 + 6 * s, lk: 30 - 8 * s, sp: -6 - 9 * s, hp: -4, np: 4, hz: -0.05 * s,
      laD: 42, raD: 42, laF: 70 - 16 * s, raF: 70 - 16 * s, le: 68 + 46 * s, re: 68 + 46 * s, fistL: 1, fistR: 1 }); },
  Climb: (t, T) => { const w = 2 * Math.PI * t / T, s = Math.sin(w), c = Math.cos(w);
    return P({ air: 0.16, hp: 12, sp: 10, np: -16, hr: 5 * s, hy: 0.035 * Math.sin(2 * w),
      laD: -38 - 38 * s, raD: -38 + 38 * s, laF: 52, raF: 52, le: 58 - 34 * s, re: 58 + 34 * s, fistL: 1, fistR: 1,
      llF: 42 - 34 * s, rlF: 42 + 34 * s, lk: 62 - 34 * s, rk: 62 + 34 * s, llO: 12, rlO: 12, lf: -18, rf: -18 }); },
  Swim: (t, T) => { const w = 2 * Math.PI * t / T, s = Math.sin(w), c = Math.cos(w);
    // freestyle windmill: down=-90cos(w), fwd sign flips at the poles where fwd is irrelevant → continuous arm circle
    const arm = ph => ({ d: -90 * Math.cos(ph), f: 68 * Math.tanh(3 * Math.sin(ph)) });
    const A = arm(w), B = arm(w + Math.PI);
    return P({ air: 0.52, hp: 50, sp: 4, np: -30, hdp: -10, hr: 10 * s,
      laD: A.d, laF: A.f, le: 24 + 16 * Math.max(0, c), raD: B.d, raF: B.f, re: 24 - 16 * Math.min(0, c), fistL: 0, fistR: 0,
      llF: -6 + 15 * Math.sin(2 * w), rlF: -6 - 15 * Math.sin(2 * w), lk: 16 + 14 * Math.max(0, Math.sin(2 * w + 1)), rk: 16 + 14 * Math.max(0, -Math.sin(2 * w + 1)),
      llO: 5, rlO: 5, lf: -42, rf: -42 }); },
};

// ---------- solver ----------
const V = (x, y, z) => new THREE.Vector3(x, y, z);
function armDir(side, down, fwd) { return V(side, 0, 0).applyAxisAngle(V(0, 0, 1), -side * down * D2R).applyAxisAngle(V(0, 1, 0), -side * fwd * D2R).normalize(); }
function legDir(side, fwd, out) { return V(0, -1, 0).applyAxisAngle(V(1, 0, 0), -fwd * D2R).applyAxisAngle(V(0, 0, 1), side * out * D2R).normalize(); }
function bend(dir, ang, prev) { // bend dir toward the front (+Z). Near the +Z pole that direction is undefined and flips frame-to-frame
  // (Swim/Roll arm circle) — reuse the previous frame's bend direction there instead of snapping to +Y.
  let f = V(0, 0, 1).sub(dir.clone().multiplyScalar(dir.z));
  if (f.lengthSq() < 0.05) { f = prev?.v ? prev.v.clone().sub(dir.clone().multiplyScalar(dir.dot(prev.v))) : V(0, 1, 0).sub(dir.clone().multiplyScalar(dir.y)); }
  if (f.lengthSq() < 1e-6) f = V(0, 1, 0).sub(dir.clone().multiplyScalar(dir.y));
  f.normalize(); if (prev) prev.v = f.clone();
  const ax = new THREE.Vector3().crossVectors(dir, f).normalize(); return dir.clone().applyAxisAngle(ax, ang * D2R); }
const eulQ = (p, y, r) => new THREE.Quaternion().setFromEuler(new THREE.Euler(p * D2R, y * D2R, r * D2R, 'YXZ'));

function makeCtx(M) {
  const by = Object.fromEntries(M.bones.map(b => [b.name, b])); const { canon } = detectMap(M.bones.map(b => b.name)); const B = k => by[canon[k]];
  const need = ['hips', 'lArm', 'lForeArm', 'lHand', 'rArm', 'rForeArm', 'rHand', 'lUpLeg', 'lLeg', 'lFoot', 'rUpLeg', 'rLeg', 'rFoot'].filter(k => !B(k));
  if (need.length) throw new Error('Thiếu xương humanoid: ' + need.join(', '));
  storeRest(M.bones); toRest(M.bones); const root = M.root; root.updateMatrixWorld(true);
  const F = charFrame(root, M.bones), FI = F.clone().invert(); const rq = root.getWorldQuaternion(new THREE.Quaternion()).invert().premultiply(FI);
  const restW = new Map(), RP = new Map();
  for (const b of M.bones) { restW.set(b, b.getWorldQuaternion(new THREE.Quaternion()).premultiply(rq)); RP.set(b, root.worldToLocal(b.getWorldPosition(new THREE.Vector3())).applyQuaternion(FI)); }
  const ground = Math.min(...M.bones.map(b => RP.get(b).y));
  const H = Math.max(...M.bones.map(b => RP.get(b).y)) - ground || 1;
  const legLen = RP.get(B('hips')).y - Math.min(RP.get(B('lFoot')).y, RP.get(B('rFoot')).y) || H * 0.45;
  const fingers = side => M.bones.filter(b => new RegExp(`${side}Hand(Index|Middle|Ring|Pinky)[123]$`).test(b.name));
  return { M, B, root, F, FI, rq, restW, RP, ground, H, legLen, fingersL: fingers('Left'), fingersR: fingers('Right') };
}

/** Apply a pose; returns nothing, bones are posed (local quaternions + hips position). mode: 'snap' | 'clamp' */
function applyPose(C, p, mode, lock = null) {
  const { M, B, root, F, rq, restW, RP } = C; toRest(M.bones);
  const W = new Map();
  const curW = b => W.get(b) || (b.parent && b.parent.isBone ? curW(b.parent).clone().multiply(b.quaternion) : restW.get(b));
  const setW = (b, q) => { const pw = b.parent && b.parent.isBone ? curW(b.parent) : (b.parent ? b.parent.getWorldQuaternion(new THREE.Quaternion()).premultiply(rq) : new THREE.Quaternion()); b.quaternion.copy(pw.clone().invert().multiply(q)); W.set(b, q); };
  const delta = b => (b && restW.has(b)) ? curW(b).clone().multiply(restW.get(b).clone().invert()) : new THREE.Quaternion();
  const rel = (b, q) => { if (!b || !restW.has(b)) return; const pd = b.parent && b.parent.isBone ? delta(b.parent) : new THREE.Quaternion(); setW(b, q.clone().multiply(pd).multiply(restW.get(b))); };
  const aim = (b, child, dir) => { if (!b || !child || !RP.has(b) || !RP.has(child) || !restW.has(b)) return; const pd = b.parent && b.parent.isBone ? delta(b.parent) : new THREE.Quaternion();
    const rd = RP.get(child).clone().sub(RP.get(b)).normalize().applyQuaternion(pd); setW(b, new THREE.Quaternion().setFromUnitVectors(rd, dir.clone().normalize()).multiply(pd).multiply(restW.get(b))); };
  const hips = B('hips');
  setW(hips, eulQ(p.hp, p.hyaw, p.hr).multiply(restW.get(hips)));
  const spines = ['spine', 'spine1', 'spine2'].map(B).filter(Boolean); const n = spines.length || 1;
  for (const s of spines) rel(s, eulQ(p.sp / n, p.syaw / n, p.sr / n));
  rel(B('neck'), eulQ(p.np, p.nyaw, 0)); rel(B('head'), eulQ(p.hdp, p.hdyaw, 0));
  for (const k of ['lShoulder', 'rShoulder']) rel(B(k), new THREE.Quaternion());
  const chest = spines.length ? delta(spines[spines.length - 1]) : delta(hips); const hd = delta(hips);
  for (const [s, side] of [['l', 1], ['r', -1]]) {
    const up = armDir(side, p[s + 'aD'], p[s + 'aF']).applyQuaternion(chest); aim(B(s + 'Arm'), B(s + 'ForeArm'), up);
    aim(B(s + 'ForeArm'), B(s + 'Hand'), bend(up, p[s === 'l' ? 'le' : 're'], (C.bendPrev ??= {})[s] ??= {})); rel(B(s + 'Hand'), new THREE.Quaternion());
    const th = legDir(side, p[s + 'lF'], p[s + 'lO']).applyQuaternion(hd); aim(B(s + 'UpLeg'), B(s + 'Leg'), th);
    const sh = th.clone().applyAxisAngle(V(1, 0, 0).applyQuaternion(hd), p[s === 'l' ? 'lk' : 'rk'] * D2R); aim(B(s + 'Leg'), B(s + 'Foot'), sh);
    const toe = B(s + 'Toe'); if (toe) { const yawOnly = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), (p.hyaw) * D2R); const fd = RP.get(toe).clone().sub(RP.get(B(s + 'Foot'))).normalize().applyQuaternion(yawOnly).applyAxisAngle(V(1, 0, 0).applyQuaternion(yawOnly), -p[s + 'f'] * D2R);
      if (mode === 'clamp' && Math.abs(p.hp) > 30) fd.applyQuaternion(hd); aim(B(s + 'Foot'), toe, fd); }
    // fist: curl fingers toward the palm
    const fist = p[s === 'l' ? 'fistL' : 'fistR'];
    for (const f of (s === 'l' ? C.fingersL : C.fingersR)) { const kid = f.children.find(c => c.isBone && RP.has(c)); if (!kid || !RP.has(f) || !restW.has(f)) continue; const pd = delta(f.parent);
      const fd = RP.get(kid).clone().sub(RP.get(f)).normalize(); const th1 = M.bones.find(b => new RegExp(`${s === 'l' ? 'Left' : 'Right'}HandThumb1$`).test(b.name)); const pk = M.bones.find(b => new RegExp(`${s === 'l' ? 'Left' : 'Right'}HandPinky1$`).test(b.name));
      const sideV = th1 && pk && RP.has(th1) && RP.has(pk) ? RP.get(th1).clone().sub(RP.get(pk)) : V(0, 0, 1); const palm = new THREE.Vector3().crossVectors(fd, sideV).multiplyScalar(side).normalize();
      const ax = new THREE.Vector3().crossVectors(fd, palm).normalize().applyQuaternion(pd); const seg = /1$/.test(f.name) ? 75 : /2$/.test(f.name) ? 95 : 65;
      setW(f, new THREE.Quaternion().setFromAxisAngle(ax, -fist * seg * D2R).multiply(pd).multiply(restW.get(f))); }
  }
  // hips height: designed offset, then ground (snap feet to floor / never below clearance)
  const placeHips = dy => { const c = RP.get(hips).clone().add(V((p.hx || 0) * C.legLen, dy, p.hz * C.legLen)); hips.position.copy(hips.parent.worldToLocal(root.localToWorld(c.applyQuaternion(F)))); root.updateMatrixWorld(true); };
  placeHips(p.hy * C.legLen);
  const yOf = b => root.worldToLocal(b.getWorldPosition(new THREE.Vector3())).applyQuaternion(C.FI).y;
  let fix = 0;
  if (mode === 'free') { /* airborne / in-water / on-wall: designed height only (hy + air), no floor correction */ }
  else if (mode === 'snap') { const feet = ['lFoot', 'rFoot', 'lToe', 'rToe'].map(B).filter(Boolean); fix = Math.min(...feet.map(b => yOf(b) - RP.get(b).y)); fix = -fix; }
  else { for (const b of M.bones) { const clear = Math.min(RP.get(b).y - C.ground, 0.07 * C.H); const d = C.ground + clear - yOf(b); if (d > fix) fix = d; } }
  let hyNow = p.hy * C.legLen + fix + (p.air || 0) * C.legLen; if (fix || p.air) placeHips(hyNow);
  // ---- foot lock (2-bone IK): planted feet stay on their anchor → no foot sliding in combat / dying states
  if (lock) {
    const posC = b => root.worldToLocal(b.getWorldPosition(new THREE.Vector3())).applyQuaternion(C.FI);
    // if a planted foot is out of reach, lower the hips just enough (never lift: that would detach the other foot)
    let drop = 0;
    for (const s of ['l', 'r']) { const T = lock.anchors?.[s]; const up = B(s + 'UpLeg'), kn = B(s + 'Leg'), ft = B(s + 'Foot'); if (!T || posC(ft).y - RP.get(ft).y > 0.03 * C.H) continue;
      const reach = (RP.get(kn).distanceTo(RP.get(up)) + RP.get(ft).distanceTo(RP.get(kn))) * 0.995; const h = posC(up), dx = Math.hypot(T.pos.x - h.x, T.pos.z - h.z);
      if (h.distanceTo(T.pos) > reach && dx < reach) { const yNeed = T.pos.y + Math.sqrt(reach * reach - dx * dx); drop = Math.max(drop, h.y - yNeed); } }
    if (drop > 0) { hyNow -= drop; placeHips(hyNow); }
    for (const s of ['l', 'r']) {
      const up = B(s + 'UpLeg'), kn = B(s + 'Leg'), ft = B(s + 'Foot'), toe = B(s + 'Toe'); const T = lock.anchors?.[s]; if (!T) continue;
      if (posC(ft).y - RP.get(ft).y > 0.03 * C.H) { // foot designed off the ground (kick / step): free, and re-anchor where it is
        const ap = posC(ft); ap.y = Math.max(RP.get(ft).y, T.pos.y); T.pos.copy(ap); const toe2 = B(s + 'Toe'); if (toe2) { const td = posC(toe2).sub(posC(ft)); td.y = Math.min(td.y, 0); T.toeDir = td.normalize(); } continue; }
      const hipP = posC(up); const a = RP.get(kn).distanceTo(RP.get(up)), b = RP.get(ft).distanceTo(RP.get(kn));
      const toT = T.pos.clone().sub(hipP); let d = Math.min(toT.length(), (a + b) * 0.999); d = Math.max(d, Math.abs(a - b) + 1e-4); const dir = toT.normalize();
      const fwdP = V(0, 0, 1).applyQuaternion(hd); let pole = posC(kn).sub(hipP); pole.sub(dir.clone().multiplyScalar(pole.dot(dir))); if (pole.length() < 0.05 * a || pole.dot(fwdP) < 0) pole = fwdP.clone().sub(dir.clone().multiplyScalar(fwdP.dot(dir))); pole.normalize(); // knees always bend forward
      const cosA = THREE.MathUtils.clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1); const knee = hipP.clone().addScaledVector(dir, a * cosA).addScaledVector(pole, a * Math.sqrt(1 - cosA * cosA));
      aim(up, kn, knee.clone().sub(hipP)); root.updateMatrixWorld(true);
      aim(kn, ft, T.pos.clone().sub(posC(kn))); root.updateMatrixWorld(true);
      if (toe && T.toeDir) aim(ft, toe, p.hp > -40 ? T.toeDir : V(0, 0.75, 0.66).normalize()); root.updateMatrixWorld(true);
    }
    if (mode === 'clamp') { let up2 = 0; for (const b of M.bones) { const clear = Math.min(RP.get(b).y - C.ground, 0.07 * C.H); const d = C.ground + clear - posC(b).y; if (d > up2) up2 = d; } if (up2 > 0) placeHips(hyNow + up2); }
  }
}

/** Build one state clip for model M */
export function buildState(M, name, fps = 30) {
  const st = STATES[name]; if (!st || !GEN[name]) throw new Error('Trạng thái không có trong thư viện: ' + name);
  const C = makeCtx(M); const gen = GEN[name];
  const n = Math.round(st.dur * fps) + 1; const times = []; const Q = new Map(M.bones.map(b => [b, []])); const HP = [];
  const hips = C.B('hips'); const useLock = st.lock ?? !['Walk', 'Run'].includes(name); let lock = null;
  if (useLock) { applyPose(C, gen(0, st.dur), 'snap'); const posC = b => C.root.worldToLocal(b.getWorldPosition(new THREE.Vector3())).applyQuaternion(C.FI);
    lock = { anchors: {} }; for (const s of ['l', 'r']) { const ft = C.B(s + 'Foot'), toe = C.B(s + 'Toe'); lock.anchors[s] = { pos: posC(ft), toeDir: toe ? posC(toe).sub(posC(ft)).normalize() : null }; } }
  for (let i = 0; i < n; i++) {
    const t = st.loop && i === n - 1 ? 0 : i / fps; // exact loop: last frame == first frame
    const pose = gen(Math.min(t, st.dur), st.dur);
    applyPose(C, pose, st.ground || (name === 'Dead' ? 'clamp' : 'snap'), useLock ? lock : null);
    times.push(i / fps);
    for (const b of M.bones) { const q = b.quaternion.toArray(); const arr = Q.get(b); const l = arr[arr.length - 1]; if (l && l[0] * q[0] + l[1] * q[1] + l[2] * q[2] + l[3] * q[3] < 0) q.forEach((x, j) => q[j] = -x); arr.push(q); }
    HP.push(hips.position.toArray());
  }
  toRest(M.bones);
  const tracks = []; const moved = arr => arr.some(q => Math.abs(q[0] - arr[0][0]) + Math.abs(q[1] - arr[0][1]) + Math.abs(q[2] - arr[0][2]) + Math.abs(q[3] - arr[0][3]) > 1e-6);
  for (const [b, arr] of Q) if (b === hips || moved(arr) || C.restW.has(b) && /Hand|Arm|Leg|Foot|Spine|Neck|Head/.test(b.name)) tracks.push(new THREE.QuaternionKeyframeTrack(b.name + '.quaternion', times, arr.flat()));
  tracks.push(new THREE.VectorKeyframeTrack(hips.name + '.position', times, HP.flat()));
  const clip = new THREE.AnimationClip(name, (n - 1) / fps, tracks);
  clip.userData = { state: name, loop: st.loop, group: st.group, grounded: st.grounded, contact: st.contact, description: st.description, procedural: true };
  return clip;
}

/** Repair an imported clip for a given state: quaternion continuity, in-place root (loops), exact loop, grounding */
export function repairForState(M, clip, name, fps = 30) {
  const st = STATES[name] || { loop: false }; let c = fixContinuity(clip); const { canon } = detectMap(M.bones.map(b => b.name)); const hipsName = canon.hips; const notes = ['quaternion liên tục'];
  if (st.group) notes.push(`nhóm ${st.group}, tiếp đất: ${st.contact}${st.grounded ? '' : ' (không chạm đất)'}`);
  const tr = c.tracks.find(t => t.name === hipsName + '.position');
  if (tr && st.loop) { const v = tr.values, x0 = v[0], z0 = v[2], n = v.length / 3; const dx = v[(n - 1) * 3] - x0, dz = v[(n - 1) * 3 + 2] - z0;
    for (let i = 0; i < n; i++) { const a = n > 1 ? i / (n - 1) : 0; v[i * 3] -= dx * a; v[i * 3 + 2] -= dz * a; } notes.push(`bỏ trôi gốc (${dx.toFixed(3)}, ${dz.toFixed(3)})`); }
  if (st.loop) { c = loopBlend(c, Math.max(3, Math.round(fps * 0.15)), fps); notes.push('loop khép kín'); }
  c.name = name; c.userData = { state: name, loop: st.loop, repairedFrom: clip.name };
  return { clip: c, notes };
}

/** Guess which state a clip name belongs to (specific names first, so e.g. CrouchWalk ≠ Walk, StandUp ≠ Idle) */
export function guessState(n) {
  const s = String(n || '').toLowerCase().replace(/[\s_-]+/g, '');
  const rules = [
    [/crouchwalk|sneak|đikhom/, 'CrouchWalk'], [/roundkick|spinkick|đáxoay/, 'RoundKick'],
    [/heavyattack|heavy|bổnặng/, 'HeavyAttack'], [/drawsword|draw|unsheathe|rútkiếm|rutkiem/, 'DrawSword'],
    [/sheathesword|sheathe|trakiếm|trakiem/, 'SheatheSword'], [/getup|standupfrom|đứngdậy|hồisinh/, 'GetUp'],
    [/standup|rise|đứnglên/, 'StandUp'], [/sprint|dashrun|nướcrút/, 'Sprint'],
    [/meditate|meditation|thiền|thien|tọa/, 'Meditate'], [/charge|powerup|tụkhí|tukhi|vậnkhí/, 'Charge'],
    [/kneel|quỳ/, 'Kneel'], [/bow|báilễ|ômquyền/, 'Bow'], [/salute|chàotay/, 'Salute'],
    [/wave|vẫy|chào/, 'Wave'], [/cheer|celebrat|ănmừng/, 'Cheer'], [/clap|vỗtay/, 'Clap'],
    [/throw|ném/, 'Throw'], [/pickup|pick|nhặt/, 'PickUp'], [/push|đẩy/, 'Push'], [/pull|kéo/, 'Pull'],
    [/climb|leo/, 'Climb'], [/swim|bơi/, 'Swim'], [/sit|ngồi/, 'Sit'],
    [/fall|falling|rơi/, 'Fall'], [/land|landing|tiếpđất/, 'Land'], [/roll|lăn/, 'Roll'],
    [/dodge|evade|né/, 'Dodge'], [/jump|nhảy/, 'Jump'], [/crouch|khom|ngồithấp/, 'Crouch'],
    [/victory|win|chiếnthắng/, 'Victory'], [/block|guard|đỡ|phòngthủ/, 'Block'],
    [/skill|cast|vậncông|chiêu/, 'Skill'], [/combo|chuỗi|liên/, 'Combo'],
    [/kick|đá/, 'Kick'], [/melee|slash|swing|chém|bổ/, 'Melee'],
    [/attack|punch|đấm|quyền|tấn/, 'Attack'], [/hit|hurt|trúngđòn|bịđánh/, 'Hit'],
    [/dead|death|die|chết|ngã/, 'Dead'], [/run|jog|chạy/, 'Run'], [/walk|đi/, 'Walk'],
    [/idle|stand|breath|đứng/, 'Idle'],
  ];
  for (const [re, name] of rules) if (re.test(s)) return name;
  return null;
}
export { makeCtx };
