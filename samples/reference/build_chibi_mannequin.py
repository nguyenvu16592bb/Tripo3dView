#!/usr/bin/env python3
"""Code-built chibi reference mannequin for TripoStudio (no external assets).

Original procedural geometry (segmented ellipsoids / lathe torso) skinned to a
52-joint Mixamo-style chibi skeleton following UniRig chibi_preset/chibi.yaml:
no separate Neck joint, Head -> HeadTop, full 5-finger chains (30 joints).
Height 1.15 m, head ~0.39 m (~34% of height), T-pose, feet on y=0, +Z front,
character Left = +X. Output: Chibi_Mannequin.glb next to this script.
The generated model is dedicated CC0 1.0 Universal.
"""
import json, math, struct, os
import numpy as np

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "Chibi_Mannequin.glb")

# ---------------------------------------------------------------- skeleton
# name -> (parent, world position). Order = chibi.yaml order (parents first).
BONES = []
def bone(name, parent, pos): BONES.append((name, parent, np.array(pos, float)))

bone("mixamorig:Hips",   None,              (0, 0.52, 0))
bone("mixamorig:Spine",  "mixamorig:Hips",  (0, 0.60, 0))
bone("mixamorig:Spine1", "mixamorig:Spine", (0, 0.67, 0))
bone("mixamorig:Spine2", "mixamorig:Spine1",(0, 0.735, 0))
bone("mixamorig:Head",   "mixamorig:Spine2",(0, 0.80, 0))
bone("mixamorig:HeadTop","mixamorig:Head",  (0, 1.02, 0))

FINGERS = [  # (name, z-offset across palm, total length) ; thumb handled apart
    ("Index",  0.030, 0.075), ("Middle", 0.010, 0.085),
    ("Ring",  -0.010, 0.078), ("Pinky", -0.030, 0.060),
]
SEG = (0.42, 0.33, 0.25)  # finger segment fractions

for side, s in (("Left", 1.0), ("Right", -1.0)):
    bone(f"mixamorig:{side}Shoulder", "mixamorig:Spine2", (s*0.100, 0.745, 0))
    bone(f"mixamorig:{side}Arm",      f"mixamorig:{side}Shoulder", (s*0.175, 0.745, 0))
    bone(f"mixamorig:{side}ForeArm",  f"mixamorig:{side}Arm",      (s*0.310, 0.745, 0))
    bone(f"mixamorig:{side}Hand",     f"mixamorig:{side}ForeArm",  (s*0.430, 0.745, 0))
for side, s in (("Left", 1.0), ("Right", -1.0)):
    bone(f"mixamorig:{side}UpLeg",    "mixamorig:Hips", (s*0.085, 0.500, 0))
    bone(f"mixamorig:{side}Leg",      f"mixamorig:{side}UpLeg", (s*0.085, 0.285, 0))
    bone(f"mixamorig:{side}Foot",     f"mixamorig:{side}Leg",   (s*0.085, 0.075, 0))
    bone(f"mixamorig:{side}ToeBase",  f"mixamorig:{side}Foot",  (s*0.085, 0.035, 0.090))
for side, s in (("Left", 1.0), ("Right", -1.0)):
    # thumb: base on palm front edge, pointing out+forward in the XZ plane
    d = np.array([s*0.75, 0, 0.66]); d /= np.linalg.norm(d)
    p = np.array([s*0.455, 0.745, 0.045]); parent = f"mixamorig:{side}Hand"
    for i, f in enumerate(SEG):
        bone(f"mixamorig:{side}HandThumb{i+1}", parent, p)
        parent = f"mixamorig:{side}HandThumb{i+1}"; p = p + d * (0.065 * f)
    for fname, zoff, length in FINGERS:
        p = np.array([s*0.510, 0.745, zoff]); parent = f"mixamorig:{side}Hand"
        for i, f in enumerate(SEG):
            bone(f"mixamorig:{side}Hand{fname}{i+1}", parent, p)
            parent = f"mixamorig:{side}Hand{fname}{i+1}"
            p = p + np.array([s*length*f, 0, 0])

BIDX = {n: i for i, (n, _, _) in enumerate(BONES)}
BPOS = {n: p for n, _, p in BONES}
assert len(BONES) == 52, len(BONES)

# ---------------------------------------------------------------- geometry
# per-material buckets: dict mat -> dict of lists
MATS = {  # name -> (baseColor RGBA, roughness)
    "M_Skin":  ((0.96, 0.76, 0.62, 1.0), 0.75),
    "M_Shirt": ((0.10, 0.55, 0.60, 1.0), 0.85),
    "M_Pants": ((0.16, 0.22, 0.45, 1.0), 0.85),
    "M_Shoes": ((0.55, 0.16, 0.14, 1.0), 0.70),
    "M_Hair":  ((0.23, 0.14, 0.09, 1.0), 0.90),
    "M_Dark":  ((0.08, 0.06, 0.06, 1.0), 0.60),
    "M_Cheek": ((0.98, 0.55, 0.50, 1.0), 0.80),
    "M_Joint": ((0.85, 0.82, 0.78, 1.0), 0.65),
}
buckets = {m: {"pos": [], "nrm": [], "uv": [], "jnt": [], "wgt": [], "idx": []}
           for m in MATS}

def _w(spec):
    """spec: bone name or [(bone, weight), ...] -> (joints[4], weights[4])"""
    if isinstance(spec, str): spec = [(spec, 1.0)]
    tot = sum(w for _, w in spec)
    j = [BIDX[b] for b, _ in spec] + [0]*(4-len(spec))
    w = [w/tot for _, w in spec] + [0.0]*(4-len(spec))
    return j, w

def add_tri(mat, verts):
    """verts: 3 x (pos, normal, uv, weightspec). Auto-fixes winding."""
    b = buckets[mat]; base = len(b["pos"])
    p = [np.array(v[0], float) for v in verts]
    gn = np.cross(p[1]-p[0], p[2]-p[0])
    if np.dot(gn, sum(np.array(v[1], float) for v in verts)) < 0:
        verts = [verts[0], verts[2], verts[1]]
    for pos, nrm, uv, spec in verts:
        b["pos"].append(pos); b["nrm"].append(nrm); b["uv"].append(uv)
        j, w = _w(spec); b["jnt"].append(j); b["wgt"].append(w)
    b["idx"] += [base, base+1, base+2]

def ellipsoid(mat, center, radii, spec, seg=24, rings=16,
              phi_max=math.pi, spec_fn=None):
    c = np.array(center, float); r = np.array(radii, float)
    def vert(phi, theta):
        d = np.array([math.sin(phi)*math.cos(theta), math.cos(phi),
                      math.sin(phi)*math.sin(theta)])
        pos = c + r*d
        n = d/np.maximum(r, 1e-9); n /= np.linalg.norm(n)
        sp = spec_fn(pos) if spec_fn else spec
        return (pos, n, (theta/(2*math.pi), phi/math.pi), sp)
    for i in range(rings):
        p0, p1 = phi_max*i/rings, phi_max*(i+1)/rings
        for k in range(seg):
            t0, t1 = 2*math.pi*k/seg, 2*math.pi*(k+1)/seg
            a, bb, cc, dd = vert(p0,t0), vert(p0,t1), vert(p1,t1), vert(p1,t0)
            if i > 0: add_tri(mat, [a, bb, cc])
            if i < rings-1 or phi_max < math.pi: add_tri(mat, [a, cc, dd])

def capsule(mat, p0, p1, radius, spec, seg=14):
    """Ellipsoid stretched along p0->p1 (segmented-mannequin limb look)."""
    p0, p1 = np.array(p0, float), np.array(p1, float)
    axis = p1-p0; length = np.linalg.norm(axis); axis /= length
    # build in local space then rotate Y axis onto `axis`
    tmp = {"pos": [], "nrm": [], "uv": [], "jnt": [], "wgt": [], "idx": []}
    saved = buckets[mat]; buckets[mat] = tmp
    ellipsoid(mat, (0,0,0), (radius, length/2+radius*0.55, radius), spec,
              seg=seg, rings=12)
    buckets[mat] = saved
    y = np.array([0,1,0.]); v = np.cross(y, axis); s = np.linalg.norm(v)
    if s < 1e-8:
        R = np.eye(3) if axis[1] > 0 else np.diag([1,-1,1.])
    else:
        v /= s; ang = math.acos(np.clip(np.dot(y, axis), -1, 1))
        K = np.array([[0,-v[2],v[1]],[v[2],0,-v[0]],[-v[1],v[0],0]])
        R = np.eye(3) + math.sin(ang)*K + (1-math.cos(ang))*(K@K)
    mid = (p0+p1)/2
    base = len(saved["pos"])
    for pos, nrm, uv, j, w in zip(tmp["pos"], tmp["nrm"], tmp["uv"],
                                  tmp["jnt"], tmp["wgt"]):
        saved["pos"].append(mid + R@np.array(pos))
        saved["nrm"].append(R@np.array(nrm))
        saved["uv"].append(uv); saved["jnt"].append(j); saved["wgt"].append(w)
    saved["idx"] += [i+base for i in tmp["idx"]]

def lathe(mat, profile, spec_fn, seg=28):
    """profile: [(y, rx, rz), ...] bottom->top, capped both ends."""
    rings = []
    for y, rx, rz in profile:
        ring = []
        for k in range(seg):
            t = 2*math.pi*k/seg
            pos = np.array([rx*math.cos(t), y, rz*math.sin(t)])
            n = np.array([math.cos(t)/rx, 0.25, math.sin(t)/rz])
            n /= np.linalg.norm(n)
            ring.append((pos, n, (k/seg, y), spec_fn(pos)))
        rings.append(ring)
    for i in range(len(rings)-1):
        for k in range(seg):
            a, b = rings[i][k], rings[i][(k+1) % seg]
            c, d = rings[i+1][(k+1) % seg], rings[i+1][k]
            add_tri(mat, [a, b, c]); add_tri(mat, [a, c, d])
    for ring, y, sgn in ((rings[0], profile[0][0], -1),
                         (rings[-1], profile[-1][0], 1)):
        ctr = (np.array([0, y, 0.]), np.array([0, sgn, 0.]), (0.5, y),
               spec_fn(np.array([0, y, 0.])))
        for k in range(seg):
            add_tri(mat, [ctr, ring[k], ring[(k+1) % seg]])

def blend_y(anchors):
    """anchors: [(y, bone), ...] -> spec_fn blending the two nearest by y."""
    def fn(pos):
        y = pos[1]
        if y <= anchors[0][0]: return anchors[0][1]
        if y >= anchors[-1][0]: return anchors[-1][1]
        for (y0, b0), (y1, b1) in zip(anchors, anchors[1:]):
            if y0 <= y <= y1:
                t = (y-y0)/(y1-y0)
                return [(b0, 1-t), (b1, t)] if 0 < t < 1 else (b0 if t == 0 else b1)
    return fn

# ---- body proportions (height 1.15 m; head 0.76..1.15 = 0.39 m = 34%) ----
# head + face + hair
ellipsoid("M_Skin", (0, 0.955, 0), (0.190, 0.195, 0.175), "mixamorig:Head",
          seg=36, rings=24)
ellipsoid("M_Hair", (0, 0.960, -0.008), (0.200, 0.190, 0.188), None,
          seg=36, rings=14, phi_max=math.radians(85),
          spec_fn=blend_y([(0.90, "mixamorig:Head"), (1.05, "mixamorig:HeadTop")]))
for s in (1, -1):
    ellipsoid("M_Skin", (s*0.192, 0.945, 0), (0.028, 0.045, 0.035),
              "mixamorig:Head", seg=14, rings=10)                    # ears
    ellipsoid("M_Dark", (s*0.072, 0.975, 0.163), (0.020, 0.028, 0.012),
              "mixamorig:Head", seg=14, rings=10)                    # eyes
    ellipsoid("M_Cheek", (s*0.118, 0.905, 0.140), (0.034, 0.020, 0.014),
              "mixamorig:Head", seg=14, rings=10)                    # cheeks
ellipsoid("M_Skin", (0, 0.930, 0.176), (0.018, 0.022, 0.018),
          "mixamorig:Head", seg=12, rings=8)                         # nose
ellipsoid("M_Dark", (0, 0.878, 0.168), (0.030, 0.010, 0.010),
          "mixamorig:Head", seg=14, rings=8)                         # mouth
# short buried neck (no Neck joint in chibi preset)
ellipsoid("M_Skin", (0, 0.760, 0), (0.055, 0.075, 0.055), None, seg=18, rings=12,
          spec_fn=blend_y([(0.72, "mixamorig:Spine2"), (0.82, "mixamorig:Head")]))
# torso (shirt) + pelvis (pants)
lathe("M_Shirt",
      [(0.460,0.145,0.095),(0.550,0.155,0.100),(0.650,0.165,0.105),
       (0.730,0.170,0.105),(0.790,0.125,0.082)],
      blend_y([(0.52,"mixamorig:Hips"),(0.60,"mixamorig:Spine"),
               (0.67,"mixamorig:Spine1"),(0.735,"mixamorig:Spine2")]))
ellipsoid("M_Pants", (0, 0.475, 0), (0.155, 0.090, 0.105), "mixamorig:Hips",
          seg=28, rings=16)
# arms (T-pose, palms down) + hands + fingers
for side, s in (("Left", 1.0), ("Right", -1.0)):
    ellipsoid("M_Shirt", (s*0.165, 0.745, 0), (0.078, 0.072, 0.072),
              f"mixamorig:{side}Shoulder", seg=20, rings=14)         # sleeve cap
    capsule("M_Skin", (s*0.185,0.745,0), (s*0.305,0.745,0), 0.052,
            f"mixamorig:{side}Arm")
    ellipsoid("M_Joint", (s*0.310, 0.745, 0), (0.046,)*3,
              f"mixamorig:{side}ForeArm", seg=16, rings=12)          # elbow
    capsule("M_Skin", (s*0.320,0.745,0), (s*0.425,0.745,0), 0.044,
            f"mixamorig:{side}ForeArm")
    ellipsoid("M_Skin", (s*0.470, 0.745, 0), (0.047, 0.019, 0.049),
              f"mixamorig:{side}Hand", seg=20, rings=12)             # palm
    # fingers: one capsule per segment, skinned to its own joint
    chains = [("Thumb", 0.065)]
    chains += [(f, ln) for f, _, ln in FINGERS]
    for fname, length in chains:
        pts = [BPOS[f"mixamorig:{side}Hand{fname}{i+1}"] for i in range(3)]
        end = pts[2] + (pts[2]-pts[1])  # tip past last joint
        for i in range(3):
            capsule("M_Skin", pts[i], end if i == 2 else pts[i+1],
                    (0.0115, 0.0105, 0.0095)[i],
                    f"mixamorig:{side}Hand{fname}{i+1}", seg=10)
# legs + feet (shoe bottom exactly y=0)
for side, s in (("Left", 1.0), ("Right", -1.0)):
    capsule("M_Pants", (s*0.085,0.495,0), (s*0.085,0.300,0), 0.070,
            f"mixamorig:{side}UpLeg")
    ellipsoid("M_Joint", (s*0.085, 0.285, 0), (0.056,)*3,
              f"mixamorig:{side}Leg", seg=16, rings=12)              # knee
    capsule("M_Pants", (s*0.085,0.270,0), (s*0.085,0.095,0), 0.057,
            f"mixamorig:{side}Leg")
    def foot_spec(pos, side=side):
        t = min(1.0, max(0.0, (pos[2]-0.02)/0.10))
        return [(f"mixamorig:{side}Foot", 1-t),
                (f"mixamorig:{side}ToeBase", t)] if 0 < t < 1 else \
               (f"mixamorig:{side}Foot" if t == 0 else f"mixamorig:{side}ToeBase")
    ellipsoid("M_Shoes", (s*0.085, 0.038, 0.045), (0.062, 0.038, 0.115),
              None, seg=22, rings=14, spec_fn=foot_spec)

# ---------------------------------------------------------------- glTF out
bin_parts, buffer_views, accessors = [], [], []
offset = 0
def add_accessor(arr, comp_type, acc_type, normalized=False):
    global offset
    data = arr.tobytes()
    pad = (-len(data)) % 4
    bin_parts.append(data + b"\x00"*pad)
    buffer_views.append({"buffer": 0, "byteOffset": offset,
                         "byteLength": len(data)})
    offset += len(data) + pad
    acc = {"bufferView": len(buffer_views)-1, "componentType": comp_type,
           "count": int(arr.shape[0]), "type": acc_type}
    if normalized: acc["normalized"] = True
    if acc_type == "VEC3" and comp_type == 5126:
        acc["min"] = [float(x) for x in arr.min(axis=0)]
        acc["max"] = [float(x) for x in arr.max(axis=0)]
    accessors.append(acc)
    return len(accessors)-1

primitives, materials = [], []
for mi, (mname, (color, rough)) in enumerate(MATS.items()):
    b = buckets[mname]
    if not b["idx"]: continue
    # weld duplicate vertices (same pos/normal/uv/joints/weights)
    seen, remap = {}, []
    for i in range(len(b["pos"])):
        key = (tuple(np.round(b["pos"][i], 6)), tuple(np.round(b["nrm"][i], 5)),
               tuple(np.round(b["uv"][i], 5)), tuple(b["jnt"][i]),
               tuple(np.round(b["wgt"][i], 5)))
        if key not in seen:
            seen[key] = len(seen)
            for k in ("pos", "nrm", "uv", "jnt", "wgt"):
                b.setdefault("w_"+k, []).append(b[k][i])
        remap.append(seen[key])
    b["idx"] = [remap[i] for i in b["idx"]]
    for k in ("pos", "nrm", "uv", "jnt", "wgt"):
        b[k] = b.pop("w_"+k)
    pos = np.array(b["pos"], np.float32); nrm = np.array(b["nrm"], np.float32)
    nrm /= np.linalg.norm(nrm, axis=1, keepdims=True)
    primitives.append({
        "attributes": {
            "POSITION": add_accessor(pos, 5126, "VEC3"),
            "NORMAL": add_accessor(nrm, 5126, "VEC3"),
            "TEXCOORD_0": add_accessor(np.array(b["uv"], np.float32), 5126, "VEC2"),
            "JOINTS_0": add_accessor(np.array(b["jnt"], np.uint8), 5121, "VEC4"),
            "WEIGHTS_0": add_accessor(np.array(b["wgt"], np.float32), 5126, "VEC4"),
        },
        "indices": add_accessor(np.array(b["idx"], np.uint32), 5125, "SCALAR"),
        "material": mi, "mode": 4})
    materials.append({"name": mname, "doubleSided": mname == "M_Hair",
                      "pbrMetallicRoughness": {"baseColorFactor": list(color),
                      "metallicFactor": 0.0, "roughnessFactor": rough}})

# inverse bind matrices: identity rotation, translation = -world position
ibm = np.zeros((len(BONES), 16), np.float32)
for i, (_, _, p) in enumerate(BONES):
    m = np.eye(4); m[:3, 3] = -p
    ibm[i] = m.T.flatten()  # column-major
ibm_acc = add_accessor(ibm, 5126, "MAT4")

nodes = []
for name, parent, p in BONES:
    t = p - BPOS[parent] if parent else p
    nodes.append({"name": name, "translation": [float(x) for x in t]})
for i, (name, parent, _) in enumerate(BONES):
    if parent:
        nodes[BIDX[parent]].setdefault("children", []).append(i)
mesh_node = len(nodes)
nodes.append({"name": "Chibi_Mannequin", "mesh": 0, "skin": 0})

gltf = {
    "asset": {"version": "2.0",
              "generator": "TripoStudio code-built chibi mannequin (Python, "
                           "no external assets)",
              "extras": {"license": "CC0 1.0 Universal",
                         "kind": "chibi reference mannequin, T-pose"}},
    "scene": 0,
    "scenes": [{"name": "Scene", "nodes": [mesh_node, BIDX["mixamorig:Hips"]]}],
    "nodes": nodes,
    "meshes": [{"name": "Chibi_Mannequin", "primitives": primitives}],
    "materials": materials,
    "skins": [{"name": "ChibiSkeleton", "joints": list(range(len(BONES))),
               "skeleton": BIDX["mixamorig:Hips"],
               "inverseBindMatrices": ibm_acc}],
    "accessors": accessors, "bufferViews": buffer_views,
    "buffers": [{"byteLength": offset}],
}
js = json.dumps(gltf, separators=(",", ":")).encode()
js += b" " * ((-len(js)) % 4)
binblob = b"".join(bin_parts)
total = 12 + 8 + len(js) + 8 + len(binblob)
with open(OUT, "wb") as f:
    f.write(struct.pack("<III", 0x46546C67, 2, total))
    f.write(struct.pack("<II", len(js), 0x4E4F534A)); f.write(js)
    f.write(struct.pack("<II", len(binblob), 0x004E4942)); f.write(binblob)
tris = sum(len(buckets[m]["idx"])//3 for m in MATS)
verts = sum(len(buckets[m]["pos"]) for m in MATS)
print(f"wrote {OUT}: {total} bytes, {len(BONES)} bones, {verts} verts, {tris} tris")
