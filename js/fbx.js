// FBX binary writer (default 7.3 = FBX 2013 / 7300; 7400 optional) (no Blender needed). Structure follows Blender "stable FBX IO" output so that
// Blender / Unity / Unreal / Mixamo can read it. Ported from the studio's earlier bvh.html FBX module to three.js.
//  • units: values written in metres, GlobalSettings.UnitScaleFactor = 100 (1 unit = 100 cm)
//  • axes: Y up, Z front, X side   • Lcl Rotation: Euler XYZ degrees (R = Rz·Ry·Rx = three.js order 'ZYX')
//  • Cluster.Transform = boneBind⁻¹ · meshWorld, TransformLink = boneBind (world)   • KTime = 46 186 158 000 / s
import * as THREE from 'three';
import { zlibSync } from 'three/addons/libs/fflate.module.js';

const TICKS = 46186158000n, te = new TextEncoder();
const MAGIC = 'Kaydara FBX Binary  \x00';
const FILE_ID = [0x28, 0xb3, 0x2a, 0xeb, 0xb6, 0x24, 0xcc, 0xc2, 0xbf, 0xc8, 0xb0, 0x2a, 0xa9, 0x2b, 0xfc, 0xf1];
const FOOT_ID = [0xfa, 0xbc, 0xab, 0x09, 0xd0, 0xc8, 0xd4, 0x66, 0xb1, 0x76, 0xfb, 0x83, 0x1c, 0xf7, 0x26, 0x7e];
const FOOT_MAGIC = [0xf8, 0x5a, 0x8c, 0x6a, 0xde, 0xf5, 0xd9, 0x7e, 0xec, 0xe9, 0x0c, 0xe3, 0x75, 0x8f, 0x29, 0x0b];

// ---------- binary node encoding ----------
const I = v => ({ t: 'I', v }), D = v => ({ t: 'D', v }), L = v => ({ t: 'L', v: BigInt(v) }), S = v => ({ t: 'S', v: String(v) }), C = v => ({ t: 'C', v }),
  Rb = v => ({ t: 'R', v }), dA = v => ({ t: 'd', v }), fA = v => ({ t: 'f', v }), iA = v => ({ t: 'i', v }), lA = v => ({ t: 'l', v });
function enc(p) {
  const t = p.t;
  if (t === 'S' || t === 'R') { const b = t === 'S' ? te.encode(p.v) : p.v; const o = new Uint8Array(5 + b.length); o[0] = t.charCodeAt(0); new DataView(o.buffer).setUint32(1, b.length, true); o.set(b, 5); return o; }
  if ('dfilb'.includes(t)) {
    const arr = t === 'd' ? Float64Array.from(p.v) : t === 'f' ? Float32Array.from(p.v) : t === 'i' ? Int32Array.from(p.v) : t === 'l' ? BigInt64Array.from(p.v, x => BigInt(x)) : Uint8Array.from(p.v);
    let b = new Uint8Array(arr.buffer); let encd = 0;
    if (b.length > 128) { b = zlibSync(b, { level: 6 }); encd = 1; }
    const o = new Uint8Array(13 + b.length); const dv = new DataView(o.buffer); o[0] = t.charCodeAt(0);
    dv.setUint32(1, arr.length, true); dv.setUint32(5, encd, true); dv.setUint32(9, b.length, true); o.set(b, 13); return o;
  }
  const sz = { Y: 2, C: 1, I: 4, F: 4, D: 8, L: 8 }[t]; const o = new Uint8Array(1 + sz); const dv = new DataView(o.buffer); o[0] = t.charCodeAt(0);
  if (t === 'Y') dv.setInt16(1, p.v, true); else if (t === 'C') o[1] = p.v ? 1 : 0; else if (t === 'I') dv.setInt32(1, p.v, true); else if (t === 'F') dv.setFloat32(1, p.v, true);
  else if (t === 'D') dv.setFloat64(1, p.v, true); else dv.setBigInt64(1, p.v, true);
  return o;
}
const N = (name, props = [], kids = null) => ({ name, props, kids });
const P = (name, type, label, flags, ...vals) => N('P', [S(name), S(type), S(label), S(flags), ...vals]);
const P70 = (...ps) => N('Properties70', [], ps);
class Wr { constructor() { this.chunks = []; this.len = 0; } u8(a) { this.chunks.push(a); this.len += a.length; } u32(v) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v, true); this.u8(b); }
  bytes() { const o = new Uint8Array(this.len); let p = 0; for (const c of this.chunks) { o.set(c, p); p += c.length; } return o; } }
const ALWAYS_SENTINEL = new Set(['AnimationStack', 'AnimationLayer']);
function writeNode(w, n, isLast) {
  const pb = n.props.map(enc); const plen = pb.reduce((s, b) => s + b.length, 0); const nb = te.encode(n.name);
  const hdr = new Uint8Array(13 + nb.length); const dv = new DataView(hdr.buffer);
  dv.setUint32(4, n.props.length, true); dv.setUint32(8, plen, true); hdr[12] = nb.length; hdr.set(nb, 13); w.u8(hdr); pb.forEach(b => w.u8(b));
  if (n.kids && n.kids.length) { n.kids.forEach((k, i) => writeNode(w, k, i === n.kids.length - 1)); w.u8(new Uint8Array(13)); }
  else if ((!n.props.length && !isLast) || ALWAYS_SENTINEL.has(n.name)) w.u8(new Uint8Array(13));
  dv.setUint32(0, w.len, true); // absolute end offset
}
function serialize(top, ver = 7300) {
  const w = new Wr(); const hdr = new Uint8Array(27); hdr.set(te.encode(MAGIC)); hdr[21] = 0x1a; hdr[22] = 0; new DataView(hdr.buffer).setUint32(23, ver, true); w.u8(hdr);
  top.forEach((n, i) => writeNode(w, n, false)); w.u8(new Uint8Array(13));
  w.u8(Uint8Array.from(FOOT_ID)); w.u8(new Uint8Array(4)); const ofs = w.len; let pad = ((ofs + 15) & ~15) - ofs; if (pad === 0) pad = 16; w.u8(new Uint8Array(pad));
  w.u32(ver); w.u8(new Uint8Array(120)); w.u8(Uint8Array.from(FOOT_MAGIC));
  return w.bytes();
}
const ktime = s => BigInt(Math.round(s * 1e6)) * TICKS / 1000000n;

// ---------- helpers ----------
const isDup = b => !!(b.parent && b.parent.isBone && b.parent.name === b.name);
function normScale(m) { const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(); m.decompose(p, q, s); return new THREE.Matrix4().compose(p, q, new THREE.Vector3(1, 1, 1)); }
const unwrap = (prev, e) => prev ? e.map((v, i) => { let x = v; while (x - prev[i] > 180) x -= 360; while (x - prev[i] < -180) x += 360; return x; }) : e;
const toDeg = 180 / Math.PI;
async function imageBytes(tex, transparent = false) {
  const img = tex?.image; if (!img || !img.width) return null;
  try { const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height; cv.getContext('2d').drawImage(img, 0, 0);
    const blob = transparent ? await new Promise(r => cv.toBlob(r, 'image/png'))
      : await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.92));
    return { bytes: new Uint8Array(await blob.arrayBuffer()), ext: transparent ? 'png' : 'jpg' }; } catch { return null; }
}

/**
 * Export a three.js model to FBX binary.
 * @param model {root, bones, meshes, format} (studio model)
 * @param clips AnimationClip[] bound to model.root
 * @param opts {fps=30, mixamoColon=true, name, onlyVisible=false}
 */
export async function exportFBX(model, clips = [], opts = {}) {
  const fps = opts.fps || 30; const root = model.root;
  const nameOf = n => opts.mixamoColon !== false && /^mixamorig(?!:)\d*_?/.test(n) ? n.replace(/^mixamorig\d*_?/, 'mixamorig:') : n;
  // keep the app's current pose; bind matrices come from boneInverses (not from the live pose)
  const saved = model.bones.map(b => [b, b.position.clone(), b.quaternion.clone(), b.scale.clone()]);
  root.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const box = new THREE.Box3(); for (const m of model.meshes) { m.geometry.computeBoundingBox(); box.union(m.geometry.boundingBox.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(rootInv, m.matrixWorld))); }
  for (const b of model.bones) box.expandByPoint(new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().multiplyMatrices(rootInv, b.matrixWorld)));
  const hRoot = (box.max.y - box.min.y) || 1; const toM = opts.toM ?? (hRoot > 20 ? 0.01 : 1); // root-space units → metres
  const S_ = new THREE.Matrix4().makeScale(toM, toM, toM), Si = new THREE.Matrix4().makeScale(1 / toM, 1 / toM, 1 / toM);
  const globalOf = o => normScale(new THREE.Matrix4().multiplyMatrices(S_, new THREE.Matrix4().multiplyMatrices(rootInv, o.matrixWorld)).multiply(Si));
  const bones = model.bones.filter(b => !isDup(b)); const bset = new Set(bones);
  const boneParent = b => { let p = b.parent; while (p && !bset.has(p)) p = p.parent; return p && bset.has(p) ? p : null; };
  const byName = new Map(bones.map(b => [b.name, b]));
  const bindRoot = new Map();
  for (const m of model.meshes) if (m.isSkinnedMesh) {
    const toRoot = new THREE.Matrix4().multiplyMatrices(rootInv, m.matrixWorld); const ib = m.bindMatrix.clone().invert();
    m.skeleton.bones.forEach((b, i) => { const k = byName.get(b.name); if (k && !bindRoot.has(k)) bindRoot.set(k, toRoot.clone().multiply(ib).multiply(m.skeleton.boneInverses[i].clone().invert())); });
  }
  const bind = new Map(bones.map(b => [b, bindRoot.has(b) ? normScale(S_.clone().multiply(bindRoot.get(b)).multiply(Si)) : globalOf(b)]));
  let nextId = 1000000000 + Math.floor(Math.random() * 1000) * 1000000; const id = () => nextId++;
  const objs = [], cons = []; const modelId = new Map();
  // ---- bones
  for (const b of bones) {
    const mid = id(), aid = id(); modelId.set(b, mid); const par = boneParent(b);
    const loc = par ? bind.get(par).clone().invert().multiply(bind.get(b)) : bind.get(b);
    const p = new THREE.Vector3(), q = new THREE.Quaternion(); loc.decompose(p, q, new THREE.Vector3()); const e = new THREE.Euler().setFromQuaternion(q, 'ZYX');
    objs.push(N('NodeAttribute', [L(aid), S(nameOf(b.name) + '\x00\x01NodeAttribute'), S('LimbNode')], [N('TypeFlags', [S('Skeleton')]), P70(P('Size', 'double', 'Number', '', D(3.3)))]));
    objs.push(N('Model', [L(mid), S(nameOf(b.name) + '\x00\x01Model'), S('LimbNode')], [N('Version', [I(232)]),
      P70(P('Lcl Translation', 'Lcl Translation', '', 'A', D(p.x), D(p.y), D(p.z)), P('Lcl Rotation', 'Lcl Rotation', '', 'A', D(e.x * toDeg), D(e.y * toDeg), D(e.z * toDeg)),
        P('Lcl Scaling', 'Lcl Scaling', '', 'A', D(1), D(1), D(1)), P('DefaultAttributeIndex', 'int', 'Integer', '', I(0)), P('InheritType', 'enum', '', '', I(1))),
      N('MultiLayer', [I(0)]), N('MultiTake', [I(0)]), N('Shading', [C(true)]), N('Culling', [S('CullingOff')])]));
    cons.push(['OO', aid, mid], ['OO', mid, par ? modelId.get(par) : 0]);
  }
  // ---- meshes
  const poseNodes = []; let nGeo = 0, nMat = 0, nTex = 0, nDef = 0; const v = new THREE.Vector3(), nrm = new THREE.Vector3();
  const meshes = model.meshes.filter(m => opts.onlyVisible ? m.visible : true);
  let mi = 0;
  for (const m of meshes) {
    const g = m.geometry; const pa = g.attributes.position; if (!pa) continue; const nv = pa.count;
    const toRoot = new THREE.Matrix4().multiplyMatrices(rootInv, m.matrixWorld); const nmat = new THREE.Matrix3().getNormalMatrix(toRoot);
    const pos = new Float64Array(nv * 3), nr = new Float64Array(nv * 3);
    for (let i = 0; i < nv; i++) { v.fromBufferAttribute(pa, i); v.applyMatrix4(toRoot).multiplyScalar(toM); pos.set([v.x, v.y, v.z], i * 3);
      if (g.attributes.normal) { nrm.fromBufferAttribute(g.attributes.normal, i).applyMatrix3(nmat).normalize(); nr.set([nrm.x, nrm.y, nrm.z], i * 3); } }
    const idx = g.index ? Array.from(g.index.array) : Array.from({ length: nv }, (_, i) => i);
    const ntri = Math.floor(idx.length / 3);
    // Quad thật: geometry.userData.quadPairs ([a,u,b,v] từ Auto Gen AI retopology)
    // -> PolygonVertexIndex ghi polygon 4 đỉnh; tam giác còn lại ghi 3 đỉnh.
    const polygons = []; const usedTri = new Uint8Array(ntri);
    // khớp tam giác theo vị trí (đỉnh seam UV trùng vị trí khác index vẫn ghép được)
    const posKey = vi => `${Math.round(pos[vi * 3] * 1e5)},${Math.round(pos[vi * 3 + 1] * 1e5)},${Math.round(pos[vi * 3 + 2] * 1e5)}`;
    const triKey = (a, b, c) => [posKey(a), posKey(b), posKey(c)].sort().join('|');
    const triByKey = new Map();
    for (let t = 0; t < ntri; t++) { const k = triKey(idx[t * 3], idx[t * 3 + 1], idx[t * 3 + 2]); if (!triByKey.has(k)) triByKey.set(k, t); }
    for (const q of (g.userData?.quadPairs || [])) {
      if (!Array.isArray(q) || q.length !== 4) continue;
      const t1 = triByKey.get(triKey(q[0], q[1], q[3])), t2 = triByKey.get(triKey(q[1], q[2], q[3])); // quad [a,u,b,v], đường chéo chung u-v
      if (t1 === undefined || t2 === undefined || usedTri[t1] || usedTri[t2]) continue;
      usedTri[t1] = usedTri[t2] = 1;
      polygons.push({ verts: [...q], tri: t1 });
    }
    for (let t = 0; t < ntri; t++) if (!usedTri[t]) polygons.push({ verts: [idx[t * 3], idx[t * 3 + 1], idx[t * 3 + 2]], tri: t });
    const pv = polygons.flatMap(p => p.verts);
    const poly = new Int32Array(pv.length);
    { let o = 0; for (const p of polygons) { p.verts.forEach((vi, i) => { poly[o++] = i === p.verts.length - 1 ? ~vi : vi; }); } }
    const nrmPV = new Float64Array(pv.length * 3); for (let k = 0; k < pv.length; k++) { const vi = pv[k]; nrmPV[k * 3] = nr[vi * 3]; nrmPV[k * 3 + 1] = nr[vi * 3 + 1]; nrmPV[k * 3 + 2] = nr[vi * 3 + 2]; }
    const gid = id(), mmid = id(), nm = (m.name || 'Mesh').replace(/[^\w\-]/g, '_') + (mi ? '_' + mi : ''); mi++; nGeo++;
    const kids = [P70(), N('GeometryVersion', [I(124)]), N('Vertices', [dA(pos)]), N('PolygonVertexIndex', [iA(poly)]),
      N('LayerElementNormal', [I(0)], [N('Version', [I(101)]), N('Name', [S('')]), N('MappingInformationType', [S('ByPolygonVertex')]), N('ReferenceInformationType', [S('Direct')]), N('Normals', [dA(nrmPV)])])];
    const layer = [N('Version', [I(100)]), N('LayerElement', [], [N('Type', [S('LayerElementNormal')]), N('TypedIndex', [I(0)])])];
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    const map0 = mats.find(x => x?.map)?.map; const flipV = map0 ? map0.flipY === false : ['glb', 'gltf', 'gen'].includes(model.format);
    const uvA = g.attributes.uv;
    if (uvA) { const uv = new Float64Array(nv * 2); for (let i = 0; i < nv; i++) { uv[i * 2] = uvA.getX(i); uv[i * 2 + 1] = flipV ? 1 - uvA.getY(i) : uvA.getY(i); }
      kids.push(N('LayerElementUV', [I(0)], [N('Version', [I(101)]), N('Name', [S('UVMap')]), N('MappingInformationType', [S('ByPolygonVertex')]), N('ReferenceInformationType', [S('IndexToDirect')]), N('UV', [dA(uv)]), N('UVIndex', [iA(pv)])]));
      layer.push(N('LayerElement', [], [N('Type', [S('LayerElementUV')]), N('TypedIndex', [I(0)])])); }
    // material per polygon (geometry groups) or all same
    let matIdx = [0], mapping = 'AllSame';
    if (mats.length > 1 && g.groups.length) { const triMat = new Int32Array(ntri); for (const gr of g.groups) for (let t = Math.floor(gr.start / 3); t < Math.min(ntri, Math.floor((gr.start + gr.count) / 3)); t++) triMat[t] = gr.materialIndex || 0; matIdx = Int32Array.from(polygons.map(p => triMat[p.tri])); mapping = 'ByPolygon'; }
    kids.push(N('LayerElementMaterial', [I(0)], [N('Version', [I(101)]), N('Name', [S('')]), N('MappingInformationType', [S(mapping)]), N('ReferenceInformationType', [S('IndexToDirect')]), N('Materials', [iA(matIdx)])]));
    layer.push(N('LayerElement', [], [N('Type', [S('LayerElementMaterial')]), N('TypedIndex', [I(0)])]));
    kids.push(N('Layer', [I(0)], layer));
    objs.push(N('Geometry', [L(gid), S(nm + '\x00\x01Geometry'), S('Mesh')], kids));
    objs.push(N('Model', [L(mmid), S(nm + '\x00\x01Model'), S('Mesh')], [N('Version', [I(232)]), P70(P('Visibility', 'Visibility', '', 'A', D(m.visible ? 1 : 0)), P('DefaultAttributeIndex', 'int', 'Integer', '', I(0)), P('InheritType', 'enum', '', '', I(1))),
      N('MultiLayer', [I(0)]), N('MultiTake', [I(0)]), N('Shading', [C(true)]), N('Culling', [S('CullingOff')])]));
    cons.push(['OO', mmid, 0], ['OO', gid, mmid]); poseNodes.push([mmid, new THREE.Matrix4()]);
    for (let k = 0; k < mats.length; k++) {
      const mt = mats[k] || {}; const matId = id(); nMat++; const c = mt.color || new THREE.Color(0.8, 0.8, 0.8);
      objs.push(N('Material', [L(matId), S((mt.name || nm + '_mat' + k).replace(/[^\w\-]/g, '_') + '\x00\x01Material'), S('')], [N('Version', [I(102)]), N('ShadingModel', [S('Phong')]), N('MultiLayer', [I(0)]),
        P70(P('DiffuseColor', 'Color', '', 'A', D(c.r), D(c.g), D(c.b)), P('DiffuseFactor', 'Number', '', 'A', D(1)), P('SpecularFactor', 'Number', '', 'A', D(0.1)), P('Opacity', 'Number', '', 'A', D(mt.opacity ?? 1)))]));
      cons.push(['OO', matId, mmid]);
      const img = mt.map && uvA ? await imageBytes(mt.map, mt.transparent) : null;
      if (img) { const bytes = img.bytes; const tid = id(), vid = id(), fn = `${nm}_${k}_basecolor.${img.ext}`; nTex++;
        objs.push(N('Video', [L(vid), S(fn + '\x00\x01Video'), S('Clip')], [N('Type', [S('Clip')]), P70(P('Path', 'KString', 'Url', '', S(fn))), N('UseMipMap', [I(0)]), N('Filename', [S(fn)]), N('RelativeFilename', [S(fn)]), N('Content', [Rb(bytes)])]));
        objs.push(N('Texture', [L(tid), S('base_color\x00\x01Texture'), S('')], [N('Type', [S('TextureVideoClip')]), N('Version', [I(202)]), N('TextureName', [S('base_color\x00\x01Texture')]),
          N('Media', [S(fn + '\x00\x01Video')]), N('FileName', [S(fn)]), N('RelativeFilename', [S(fn)]), P70(P('UseMaterial', 'bool', '', '', I(1)))]));
        cons.push(['OO', vid, tid], ['OP', tid, matId, 'DiffuseColor']); }
    }
    // skin: skinned mesh, or rigid mesh under a bone (props) → weight 1 to that bone
    let jnt = null, wgt = null, jbones = null;
    if (m.isSkinnedMesh) { jbones = m.skeleton.bones.map(b => byName.get(b.name) || null); jnt = g.attributes.skinIndex; wgt = g.attributes.skinWeight; }
    else { let p = m.parent; while (p && !bset.has(p)) p = p.parent; if (p) { jbones = [p]; jnt = { getComponent: (i, c) => 0 }; wgt = { getComponent: (i, c) => c === 0 ? 1 : 0 }; } }
    if (jbones) {
      const skid = id(); nDef++; objs.push(N('Deformer', [L(skid), S('Armature\x00\x01Deformer'), S('Skin')], [N('Version', [I(101)]), N('Link_DeformAcuracy', [D(50)])])); cons.push(['OO', skid, gid]);
      const per = new Map();
      for (let i = 0; i < nv; i++) for (let c2 = 0; c2 < 4; c2++) { const w = wgt.getComponent(i, c2); if (w > 1e-5) { const b = jbones[jnt.getComponent(i, c2)]; if (!b) continue; if (!per.has(b)) per.set(b, { i: [], w: [] }); per.get(b).i.push(i); per.get(b).w.push(w); } }
      for (const [b, d] of per) { const cid = id(); nDef++; const link = bind.get(b), tr = link.clone().invert();
        objs.push(N('Deformer', [L(cid), S(nameOf(b.name) + '\x00\x01SubDeformer'), S('Cluster')], [N('Version', [I(100)]), N('UserData', [S(''), S('')]),
          N('Indexes', [iA(d.i)]), N('Weights', [dA(d.w)]), N('Transform', [dA(tr.elements)]), N('TransformLink', [dA(link.elements)]), N('TransformAssociateModel', [dA(new THREE.Matrix4().elements)])]));
        cons.push(['OO', cid, skid], ['OO', modelId.get(b), cid]); }
    }
  }
  if (poseNodes.length && bones.length) { for (const b of bones) poseNodes.push([modelId.get(b), bind.get(b)]);
    const pid = id(); objs.push(N('Pose', [L(pid), S('BindPose\x00\x01Pose'), S('BindPose')], [N('Type', [S('BindPose')]), N('Version', [I(100)]), N('NbPoseNodes', [I(poseNodes.length)]),
      ...poseNodes.map(([nid, mm]) => N('PoseNode', [], [N('Node', [L(nid)]), N('Matrix', [dA(mm.elements)])]))])); }
  // ---- animation (sampled at fps)
  const takes = []; let nStack = 0, nCN = 0, nCurve = 0, tMax = 0;
  const mixer = new THREE.AnimationMixer(root);
  for (const clip of clips) {
    const n = Math.max(2, Math.round(clip.duration * fps) + 1); const dur = (n - 1) / fps; tMax = Math.max(tMax, dur);
    const act = mixer.clipAction(clip); act.play();
    const R = new Map(bones.map(b => [b, [[], [], []]])), T = new Map(bones.map(b => [b, [[], [], []]])); const prevE = new Map();
    for (let k = 0; k < n; k++) {
      act.time = Math.min(clip.duration, k / fps); mixer.update(0); root.updateMatrixWorld(true);
      const G = new Map(bones.map(b => [b, globalOf(b)]));
      for (const b of bones) { const par = boneParent(b); const loc = par ? G.get(par).clone().invert().multiply(G.get(b)) : G.get(b);
        const p = new THREE.Vector3(), q = new THREE.Quaternion(); loc.decompose(p, q, new THREE.Vector3()); const eu = new THREE.Euler().setFromQuaternion(q, 'ZYX');
        const e = unwrap(prevE.get(b), [eu.x * toDeg, eu.y * toDeg, eu.z * toDeg]); prevE.set(b, e);
        const r = R.get(b), t = T.get(b); for (let c = 0; c < 3; c++) { r[c].push(e[c]); t[c].push(p.getComponent(c)); } }
    }
    act.stop(); mixer.uncacheAction(clip);
    const stId = id(), lyId = id(); nStack++; const stop = ktime(dur); const nm = clip.name || 'Take';
    objs.push(N('AnimationStack', [L(stId), S(nm + '\x00\x01AnimStack'), S('')], [P70(P('LocalStop', 'KTime', 'Time', '', L(stop)), P('ReferenceStop', 'KTime', 'Time', '', L(stop)))]));
    objs.push(N('AnimationLayer', [L(lyId), S(nm + '\x00\x01AnimLayer'), S('')], []));
    cons.push(['OO', lyId, stId]);
    const kt = Array.from({ length: n }, (_, k) => ktime(k / fps));
    const curveNode = (b, which, arr) => { const cnId = id(); nCN++;
      objs.push(N('AnimationCurveNode', [L(cnId), S(which + '\x00\x01AnimCurveNode'), S('')], [P70(P('d|X', 'Number', '', 'A', D(arr[0][0])), P('d|Y', 'Number', '', 'A', D(arr[1][0])), P('d|Z', 'Number', '', 'A', D(arr[2][0])))]));
      cons.push(['OO', cnId, lyId], ['OP', cnId, modelId.get(b), which === 'R' ? 'Lcl Rotation' : 'Lcl Translation']);
      'XYZ'.split('').forEach((cmp, c) => { const cid = id(); nCurve++;
        objs.push(N('AnimationCurve', [L(cid), S('\x00\x01AnimCurve'), S('')], [N('Default', [D(arr[c][0])]), N('KeyVer', [I(4008)]), N('KeyTime', [lA(kt)]), N('KeyValueFloat', [fA(arr[c])]),
          N('KeyAttrFlags', [iA([24836])]), N('KeyAttrDataFloat', [fA([0, 0, 0, 0])]), N('KeyAttrRefCount', [iA([n])])]));
        cons.push(['OP', cid, cnId, 'd|' + cmp]); }); };
    const moves = a => a.some(ch => { let lo = Infinity, hi = -Infinity; for (const x of ch) { lo = Math.min(lo, x); hi = Math.max(hi, x); } return hi - lo > 1e-5; });
    for (const b of bones) { curveNode(b, 'R', R.get(b)); if (!boneParent(b) || moves(T.get(b))) curveNode(b, 'T', T.get(b)); }
    takes.push(N('Take', [S(nm)], [N('FileName', [S(nm + '.tak')]), N('LocalTime', [L(0), L(stop)]), N('ReferenceTime', [L(0), L(stop)])]));
  }
  mixer.uncacheRoot(root);
  for (const [b, p, q, sc] of saved) { b.position.copy(p); b.quaternion.copy(q); b.scale.copy(sc); } root.updateMatrixWorld(true);
  // ---- document
  const now = new Date(); const tStop = ktime(tMax); const ver = opts.version || 7300; const creator = `TRIPO 3D Studio FBX writer (FBX ${ver / 1000} binary)`;
  const tmplNode = N('PropertyTemplate', [S('FbxNode')], [P70(P('Lcl Translation', 'Lcl Translation', '', 'A', D(0), D(0), D(0)), P('Lcl Rotation', 'Lcl Rotation', '', 'A', D(0), D(0), D(0)),
    P('Lcl Scaling', 'Lcl Scaling', '', 'A', D(1), D(1), D(1)), P('RotationOrder', 'enum', '', '', I(0)), P('InheritType', 'enum', '', '', I(0)), P('PreRotation', 'Vector3D', 'Vector', '', D(0), D(0), D(0)),
    P('PostRotation', 'Vector3D', 'Vector', '', D(0), D(0), D(0)), P('RotationActive', 'bool', '', '', I(0)), P('Visibility', 'Visibility', '', 'A', D(1)))]);
  const defs = [['GlobalSettings', 1], ['NodeAttribute', bones.length], ['Geometry', nGeo], ['Model', bones.length + nGeo], ['Pose', poseNodes.length && bones.length ? 1 : 0], ['Deformer', nDef], ['Material', nMat],
    ['Texture', nTex], ['Video', nTex], ['AnimationStack', nStack], ['AnimationLayer', nStack], ['AnimationCurveNode', nCN], ['AnimationCurve', nCurve]].filter(x => x[1] > 0);
  const timeMode = { 24: 11, 30: 6, 60: 3, 25: 10, 50: 4, 120: 1 }[fps] ?? 14;
  const top = [
    N('FBXHeaderExtension', [], [N('FBXHeaderVersion', [I(1003)]), N('FBXVersion', [I(ver)]), N('EncryptionType', [I(0)]),
      N('CreationTimeStamp', [], [N('Version', [I(1000)]), N('Year', [I(now.getFullYear())]), N('Month', [I(now.getMonth() + 1)]), N('Day', [I(now.getDate())]), N('Hour', [I(now.getHours())]), N('Minute', [I(now.getMinutes())]), N('Second', [I(now.getSeconds())]), N('Millisecond', [I(now.getMilliseconds())])]),
      N('Creator', [S(creator)]),
      N('SceneInfo', [S('GlobalInfo\x00\x01SceneInfo'), S('UserData')], [N('Type', [S('UserData')]), N('Version', [I(100)]),
        N('MetaData', [], [N('Version', [I(100)]), N('Title', [S(opts.name || model.name || '')]), N('Subject', [S('')]), N('Author', [S('')]), N('Keywords', [S('mixamo')]), N('Revision', [S('')]), N('Comment', [S(opts.comment || '')])]),
        P70(P('DocumentUrl', 'KString', 'Url', '', S('/export.fbx')), P('SrcDocumentUrl', 'KString', 'Url', '', S('/export.fbx')), P('Original', 'Compound', '', ''),
          P('Original|ApplicationVendor', 'KString', '', '', S('TRIPO 3D Studio')), P('Original|ApplicationName', 'KString', '', '', S('TRIPO 3D Studio')), P('Original|ApplicationVersion', 'KString', '', '', S('1.1')))])]),
    N('FileId', [Rb(Uint8Array.from(FILE_ID))]), N('CreationTime', [S('1970-01-01 10:00:00:000')]), N('Creator', [S(creator)]),
    N('GlobalSettings', [], [N('Version', [I(1000)]), P70(P('UpAxis', 'int', 'Integer', '', I(1)), P('UpAxisSign', 'int', 'Integer', '', I(1)), P('FrontAxis', 'int', 'Integer', '', I(2)),
      P('FrontAxisSign', 'int', 'Integer', '', I(1)), P('CoordAxis', 'int', 'Integer', '', I(0)), P('CoordAxisSign', 'int', 'Integer', '', I(1)), P('OriginalUpAxis', 'int', 'Integer', '', I(1)),
      P('OriginalUpAxisSign', 'int', 'Integer', '', I(1)), P('UnitScaleFactor', 'double', 'Number', '', D(100)), P('OriginalUnitScaleFactor', 'double', 'Number', '', D(100)),
      P('AmbientColor', 'ColorRGB', 'Color', '', D(0), D(0), D(0)), P('DefaultCamera', 'KString', '', '', S('Producer Perspective')), P('TimeMode', 'enum', '', '', I(timeMode)),
      P('TimeSpanStart', 'KTime', 'Time', '', L(0)), P('TimeSpanStop', 'KTime', 'Time', '', L(tStop)), P('CustomFrameRate', 'double', 'Number', '', D(fps)))]),
    N('Documents', [], [N('Count', [I(1)]), N('Document', [L(id()), S('Scene'), S('Scene')], [P70(P('SourceObject', 'object', '', ''), P('ActiveAnimStackName', 'KString', '', '', S(clips[0]?.name || ''))), N('RootNode', [L(0)])])]),
    N('References', [], []),
    N('Definitions', [], [N('Version', [I(100)]), N('Count', [I(defs.reduce((s, x) => s + x[1], 0))]), ...defs.map(([t, n]) => N('ObjectType', [S(t)], t === 'Model' ? [N('Count', [I(n)]), tmplNode] : [N('Count', [I(n)])]))]),
    N('Objects', [], objs),
    N('Connections', [], cons.map(c => N('C', [S(c[0]), L(c[1]), L(c[2]), ...(c[3] ? [S(c[3])] : [])]))),
    N('Takes', [], [N('Current', [S(clips[0]?.name || '')]), ...takes]),
  ];
  return { bytes: serialize(top, ver), stats: { version: ver, bones: bones.length, meshes: nGeo, materials: nMat, textures: nTex, clusters: nDef - meshes.filter(m => m.isSkinnedMesh).length, clips: clips.length, toM } };
}
