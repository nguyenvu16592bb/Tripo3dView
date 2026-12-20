// Two-bone IK (analytic) + interactive IK/FK posing for arms and legs
import * as THREE from 'three';
import { S, $, toast, log } from './core.js';
import { V } from './viewport.js';
import { detectMap } from './bones.js';
import { charFrame } from './anim.js';

const wp = b => b.getWorldPosition(new THREE.Vector3());
function rotateTo(bone, fromDir, toDir) { // rotate a bone in world space so fromDir becomes toDir
  const q = new THREE.Quaternion().setFromUnitVectors(fromDir.clone().normalize(), toDir.clone().normalize());
  const bw = bone.getWorldQuaternion(new THREE.Quaternion()); const pw = bone.parent.getWorldQuaternion(new THREE.Quaternion());
  bone.quaternion.copy(pw.invert().multiply(q.multiply(bw))); bone.updateMatrixWorld(true);
}
/** Solve upper→lower→end to reach target (world). pole: world direction the middle joint should bend toward. Returns error (world units). */
export function solveTwoBone(upper, lower, end, target, pole) {
  upper.parent.updateMatrixWorld(true); upper.updateMatrixWorld(true);
  const A = wp(upper), B = wp(lower), Cp = wp(end); const a = A.distanceTo(B), b = B.distanceTo(Cp);
  const toT = target.clone().sub(A); const d = THREE.MathUtils.clamp(toT.length(), Math.abs(a - b) + 1e-6, (a + b) * 0.9999); const dir = toT.normalize();
  let pl = pole.clone().sub(dir.clone().multiplyScalar(pole.dot(dir))); if (pl.lengthSq() < 1e-10) pl = B.clone().sub(A).sub(dir.clone().multiplyScalar(B.clone().sub(A).dot(dir))); pl.normalize();
  const cosA = THREE.MathUtils.clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1); const knee = A.clone().addScaledVector(dir, a * cosA).addScaledVector(pl, a * Math.sqrt(1 - cosA * cosA));
  rotateTo(upper, B.clone().sub(A), knee.clone().sub(A));
  const B2 = wp(lower), C2 = wp(end); rotateTo(lower, C2.clone().sub(B2), target.clone().sub(B2));
  return wp(end).distanceTo(target);
}
export const LIMBS = { lArm: ['lArm', 'lForeArm', 'lHand', -1], rArm: ['rArm', 'rForeArm', 'rHand', -1], lLeg: ['lUpLeg', 'lLeg', 'lFoot', 1], rLeg: ['rUpLeg', 'rLeg', 'rFoot', 1] };
export function limbBones(M, limb) { const { canon } = detectMap(M.bones.map(b => b.name)); const by = Object.fromEntries(M.bones.map(b => [b.name, b])); const [u, l, e, s] = LIMBS[limb]; return { u: by[canon[u]], l: by[canon[l]], e: by[canon[e]], poleSign: s }; }
/** Pole direction in world: knees forward (+Z character), elbows backward */
export function poleWorld(M, sign) { M.root.updateMatrixWorld(true); const F = charFrame(M.root, M.bones); return new THREE.Vector3(0, 0, sign).applyQuaternion(F).applyQuaternion(M.root.getWorldQuaternion(new THREE.Quaternion())).normalize(); }

// ---------- interactive IK ----------
export const IK = { on: null, target: null };
export function ikStart(limb) {
  const M = S.model; if (!M) throw new Error('Chưa có model'); const L = limbBones(M, limb); if (!L.u || !L.l || !L.e) throw new Error('Thiếu xương cho ' + limb);
  ikStop(); const t = new THREE.Mesh(new THREE.SphereGeometry(0.045, 16, 12), new THREE.MeshBasicMaterial({ color: 0xff3b8a, depthTest: false })); t.renderOrder = 1001;
  t.position.copy(wp(L.e)); V.scene.add(t); IK.on = { limb, ...L, pole: poleWorld(M, L.poleSign) }; IK.target = t;
  V.tcTarget = t; V.tc.attach(t); V.tc.setMode('translate'); log(`IK bật cho ${limb}: kéo quả cầu hồng; K để key, FK để tắt`, 'o');
}
export function ikStop() { if (IK.target) { if (V.tc.object === IK.target) V.tc.detach(); IK.target.removeFromParent(); } IK.on = null; IK.target = null; V.tcTarget = null; }
export function ikFrame() { if (!IK.on || !IK.target) return; solveTwoBone(IK.on.u, IK.on.l, IK.on.e, IK.target.position, IK.on.pole); }
