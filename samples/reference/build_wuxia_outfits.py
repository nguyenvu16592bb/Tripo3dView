#!/usr/bin/env python3
"""Code-built wuxia (vo hiep) outfits for the two TripoStudio reference mannequins.

Reads Mannequin_F.glb (Quaternius CC0, 65 joints) and Chibi_Mannequin.glb
(code-built CC0, 52 mixamorig joints) WITHOUT modifying them: the original
mesh primitives, nodes, skin and materials are kept byte-identical and the
outfit is appended as extra primitives on the same mesh/skin, skinned to the
existing bones (robe->spine/hips/thighs, sleeves->arm/forearm, hair->head,
sword->right hand). All outfit geometry is original procedural geometry
(lathe / ellipsoid / ribbon / prism) written for this file; no external
assets. The outfit additions are dedicated CC0 1.0 Universal.

Outputs (next to this script, new files only):
  Mannequin_Wuxia.glb, Chibi_Wuxia.glb,
  manifest-wuxia.json, manifest-chibi-wuxia.json,
  Mannequin_Wuxia_preview.png, Chibi_Wuxia_preview.png (Blender headless)

Sword grip standard (vohiep_dao_v4): blade vertical tip-up in T-pose, sharp
edge facing front (+Z), grip axis through the centre of the right palm,
guard above the palm, pommel below/outside the fist, blade clear of the
hand and body. Front = +Z, character Right = -X in both source files.

Usage: python3 build_wuxia_outfits.py [--no-render]
"""
import copy, hashlib, json, math, os, struct, subprocess, sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
BLENDER = os.path.expanduser("~/workspace/.blender/blender-5.1.2-linux-x64/blender")

# ------------------------------------------------------------------ GLB I/O
CT = {5120: 'i1', 5121: 'u1', 5122: 'i2', 5123: 'u2', 5125: 'u4', 5126: 'f4'}
NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}

def load_glb(path):
    d = open(path, 'rb').read()
    assert d[:4] == b'glTF', path
    ln = struct.unpack('<I', d[12:16])[0]
    g = json.loads(d[20:20 + ln])
    off = 20 + ln
    ln2 = struct.unpack('<I', d[off:off + 4])[0]
    return g, d[off + 8:off + 8 + ln2]

def acc_data(g, b, i):
    a = g['accessors'][i]; bv = g['bufferViews'][a['bufferView']]
    return np.frombuffer(b, dtype=CT[a['componentType']],
                         count=a['count'] * NC[a['type']],
                         offset=bv.get('byteOffset', 0) + a.get('byteOffset', 0)
                         ).reshape(a['count'], NC[a['type']])

def write_glb(path, g, binblob):
    js = json.dumps(g, separators=(',', ':')).encode()
    js += b' ' * ((-len(js)) % 4)
    total = 12 + 8 + len(js) + 8 + len(binblob)
    with open(path, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, total))
        f.write(struct.pack('<II', len(js), 0x4E4F534A)); f.write(js)
        f.write(struct.pack('<II', len(binblob), 0x004E4942)); f.write(binblob)
    return total

def sha256(path):
    return hashlib.sha256(open(path, 'rb').read()).hexdigest()

# ------------------------------------------------------------- geometry kit
class Builder:
    """Per-material triangle buckets; verts carry (pos, normal, uv, weightspec).
    weightspec: bone name or [(bone, weight), ...] (normalised on output)."""
    def __init__(self, joint_index):
        self.jidx = joint_index
        self.buckets = {}
        self.part = None
        self.parts = {}          # part name -> list of positions (for checks)

    def bucket(self, mat):
        return self.buckets.setdefault(
            mat, {"pos": [], "nrm": [], "uv": [], "jnt": [], "wgt": [], "idx": []})

    def _w(self, spec):
        if isinstance(spec, str):
            spec = [(spec, 1.0)]
        merged = {}
        for b, w in spec:
            if w > 1e-6:
                merged[b] = merged.get(b, 0.0) + w
        spec = list(merged.items())
        assert 1 <= len(spec) <= 4, spec
        tot = sum(w for _, w in spec)
        j = [self.jidx[b] for b, _ in spec] + [0] * (4 - len(spec))
        w = [w / tot for _, w in spec] + [0.0] * (4 - len(spec))
        return j, w

    def tri(self, mat, verts):
        b = self.bucket(mat); base = len(b["pos"])
        p = [np.array(v[0], float) for v in verts]
        gn = np.cross(p[1] - p[0], p[2] - p[0])
        if np.linalg.norm(gn) < 1e-12:
            return
        if np.dot(gn, sum(np.array(v[1], float) for v in verts)) < 0:
            verts = [verts[0], verts[2], verts[1]]
        for pos, nrm, uv, spec in verts:
            b["pos"].append(np.array(pos, float))
            n = np.array(nrm, float); n /= (np.linalg.norm(n) or 1.0)
            b["nrm"].append(n); b["uv"].append(uv)
            j, w = self._w(spec); b["jnt"].append(j); b["wgt"].append(w)
            if self.part:
                self.parts.setdefault(self.part, []).append(np.array(pos, float))
        b["idx"] += [base, base + 1, base + 2]

    def quad(self, mat, a, b, c, d):
        self.tri(mat, [a, b, c]); self.tri(mat, [a, c, d])

    @staticmethod
    def _densify(profile, max_step):
        """Subdivide profile segments so skin weights blend gradually
        between neighbouring rings instead of jumping bone-to-bone."""
        out = [profile[0]]
        for a, b in zip(profile, profile[1:]):
            n = max(1, int(math.ceil(abs(b[0] - a[0]) / max_step)))
            for i in range(1, n + 1):
                t = i / n
                out.append(tuple(a[k] + (b[k] - a[k]) * t
                                 for k in range(len(a))))
        return out

    # -- lathe around Y: profile [(y, rx, rz, cz)], theta: x=rx cos, z=cz+rz sin
    def lathe_y(self, mat, profile, spec_fn, seg=36, th0=0.0, th1=2 * math.pi,
                cap_bottom=False, cap_top=False, cx=0.0):
        profile = self._densify(profile, 0.04)
        full = abs((th1 - th0) - 2 * math.pi) < 1e-9
        n = seg if full else seg + 1
        rings = []
        for (y, rx, rz, cz) in profile:
            ring = []
            for k in range(n):
                t = th0 + (th1 - th0) * k / seg
                pos = np.array([cx + rx * math.cos(t), y, cz + rz * math.sin(t)])
                nrm = np.array([math.cos(t) / rx, 0.12, math.sin(t) / rz])
                ring.append((pos, nrm, (k / seg, y), spec_fn(pos)))
            rings.append(ring)
        for i in range(len(rings) - 1):
            for k in range(seg):
                a, b = rings[i][k], rings[i][(k + 1) % n]
                c, d = rings[i + 1][(k + 1) % n], rings[i + 1][k]
                self.quad(mat, a, b, c, d)
        for ring, (y, rx, rz, cz), sgn, cap in (
                (rings[0], profile[0], -1, cap_bottom),
                (rings[-1], profile[-1], 1, cap_top)):
            if not cap:
                continue
            ctr_pos = np.array([cx, y, cz])
            ctr = (ctr_pos, np.array([0, sgn, 0.]), (0.5, y), spec_fn(ctr_pos))
            for k in range(seg):
                self.tri(mat, [ctr, ring[k], ring[(k + 1) % n]])

    # -- lathe around X (sleeves): profile [(x, ry, rz, cy, cz)]
    def lathe_x(self, mat, profile, spec_fn, seg=28):
        profile = self._densify(profile, 0.03)
        rings = []
        for (x, ry, rz, cy, cz) in profile:
            ring = []
            for k in range(seg):
                t = 2 * math.pi * k / seg
                pos = np.array([x, cy + ry * math.cos(t), cz + rz * math.sin(t)])
                nrm = np.array([0.0, math.cos(t) / ry, math.sin(t) / rz])
                ring.append((pos, nrm, (k / seg, x), spec_fn(pos)))
            rings.append(ring)
        for i in range(len(rings) - 1):
            for k in range(seg):
                self.quad(mat, rings[i][k], rings[i][(k + 1) % seg],
                          rings[i + 1][(k + 1) % seg], rings[i + 1][k])

    def ellipsoid(self, mat, center, radii, spec, seg=24, rings=16,
                  phi_max=math.pi, spec_fn=None):
        c = np.array(center, float); r = np.array(radii, float)
        def vert(phi, theta):
            d = np.array([math.sin(phi) * math.cos(theta), math.cos(phi),
                          math.sin(phi) * math.sin(theta)])
            pos = c + r * d
            n = d / np.maximum(r, 1e-9)
            return (pos, n, (theta / (2 * math.pi), phi / math.pi),
                    spec_fn(pos) if spec_fn else spec)
        for i in range(rings):
            p0, p1 = phi_max * i / rings, phi_max * (i + 1) / rings
            for k in range(seg):
                t0, t1 = 2 * math.pi * k / seg, 2 * math.pi * (k + 1) / seg
                a, b, cc, dd = vert(p0, t0), vert(p0, t1), vert(p1, t1), vert(p1, t0)
                if i > 0:
                    self.tri(mat, [a, b, cc])
                if i < rings - 1 or phi_max < math.pi:
                    self.tri(mat, [a, cc, dd])

    def cylinder(self, mat, p0, p1, r0, r1, spec, seg=16, cap=True):
        p0, p1 = np.array(p0, float), np.array(p1, float)
        axis = p1 - p0; axis /= np.linalg.norm(axis)
        helper = np.array([0, 0, 1.]) if abs(axis[2]) < 0.9 else np.array([1., 0, 0])
        u = np.cross(axis, helper); u /= np.linalg.norm(u)
        v = np.cross(axis, u)
        rings = []
        for p, r in ((p0, r0), (p1, r1)):
            ring = []
            for k in range(seg):
                t = 2 * math.pi * k / seg
                d = math.cos(t) * u + math.sin(t) * v
                ring.append((p + r * d, d, (k / seg, 0), spec))
            rings.append(ring)
        for k in range(seg):
            self.quad(mat, rings[0][k], rings[0][(k + 1) % seg],
                      rings[1][(k + 1) % seg], rings[1][k])
        if cap:
            for ring, p, sgn in ((rings[0], p0, -1), (rings[1], p1, 1)):
                ctr = (p, sgn * axis, (0.5, 0.5), spec)
                for k in range(seg):
                    self.tri(mat, [ctr, ring[k], ring[(k + 1) % seg]])

    def box(self, mat, center, half, spec, rot=None):
        c = np.array(center, float); h = np.array(half, float)
        R = rot if rot is not None else np.eye(3)
        faces = [  # (normal, corner signs)
            ((1, 0, 0), [(1, -1, -1), (1, 1, -1), (1, 1, 1), (1, -1, 1)]),
            ((-1, 0, 0), [(-1, -1, 1), (-1, 1, 1), (-1, 1, -1), (-1, -1, -1)]),
            ((0, 1, 0), [(-1, 1, -1), (1, 1, -1), (1, 1, 1), (-1, 1, 1)]),
            ((0, -1, 0), [(-1, -1, 1), (1, -1, 1), (1, -1, -1), (-1, -1, -1)]),
            ((0, 0, 1), [(-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1)]),
            ((0, 0, -1), [(1, -1, -1), (-1, -1, -1), (-1, 1, -1), (1, 1, -1)]),
        ]
        for nrm, corners in faces:
            vs = [(c + R @ (h * np.array(s, float)), R @ np.array(nrm, float),
                   (0, 0), spec) for s in corners]
            self.quad(mat, *vs)

    def ribbon(self, mat, centerline, width, spec_fn, width_dir=None):
        """Flat strip along centerline; width_dir fixed vector or per-point fn.
        Default width direction: horizontal perpendicular in the XY plane."""
        raw = [np.array(p, float) for p in centerline]
        pts = [raw[0]]
        for a, b in zip(raw, raw[1:]):
            n = max(1, int(math.ceil(np.linalg.norm(b - a) / 0.035)))
            for i in range(1, n + 1):
                pts.append(a + (b - a) * (i / n))
        rows = []
        for i, p in enumerate(pts):
            if width_dir is not None:
                wd = np.array(width_dir(p) if callable(width_dir) else width_dir, float)
            else:
                tangent = pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]
                wd = np.array([-tangent[1], tangent[0], 0.0])
                if np.linalg.norm(wd) < 1e-9:
                    wd = np.array([1., 0, 0])
            wd = wd / np.linalg.norm(wd)
            tangent = pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]
            nrm = np.cross(wd, tangent)
            if np.linalg.norm(nrm) < 1e-9:
                nrm = np.array([0, 0, 1.])
            if nrm[2] < 0:
                nrm = -nrm
            rows.append([(p - wd * width / 2, nrm, (0, i), spec_fn(p)),
                         (p + wd * width / 2, nrm, (1, i), spec_fn(p))])
        for i in range(len(rows) - 1):
            self.quad(mat, rows[i][0], rows[i][1], rows[i + 1][1], rows[i + 1][0])

    def blade(self, mat, cx, cz, y0, y_tip, half_w, half_t, spec):
        """Jian blade: diamond cross-section, edges on +/-Z (front edge +Z),
        flat sides on +/-X, tapering to a point. Vertical, tip up."""
        # (y, width scale, thickness scale)
        prof = [(y0, 1.0, 1.0), (y0 + (y_tip - y0) * 0.55, 0.94, 0.92),
                (y0 + (y_tip - y0) * 0.86, 0.78, 0.75),
                (y0 + (y_tip - y0) * 0.965, 0.42, 0.45)]
        rings = []
        for y, ws, ts in prof:
            ring = [np.array([cx + half_t * ts, y, cz]),
                    np.array([cx, y, cz + half_w * ws]),      # front edge +Z
                    np.array([cx - half_t * ts, y, cz]),
                    np.array([cx, y, cz - half_w * ws])]      # back edge -Z
            rings.append(ring)
        tip = np.array([cx, y_tip, cz])
        def flat_tri(a, b, c):
            n = np.cross(b - a, c - a)
            self.tri(mat, [(a, n, (0, 0), spec), (b, n, (0, 0), spec),
                           (c, n, (0, 0), spec)])
        for i in range(len(rings) - 1):
            for k in range(4):
                a, b = rings[i][k], rings[i][(k + 1) % 4]
                c, d = rings[i + 1][(k + 1) % 4], rings[i + 1][k]
                flat_tri(a, b, c); flat_tri(a, c, d)
        for k in range(4):
            flat_tri(rings[-1][k], rings[-1][(k + 1) % 4], tip)
        ctr = np.array([cx, y0, cz])
        for k in range(4):
            flat_tri(ctr, rings[0][(k + 1) % 4], rings[0][k])

# ------------------------------------------------------------ weight helpers
def blend_y(anchors):
    """anchors [(y, bone), ...] ascending -> spec_fn blending nearest two."""
    def fn(pos):
        y = pos[1]
        if y <= anchors[0][0]:
            return anchors[0][1]
        if y >= anchors[-1][0]:
            return anchors[-1][1]
        for (y0, b0), (y1, b1) in zip(anchors, anchors[1:]):
            if y0 <= y <= y1:
                t = (y - y0) / (y1 - y0)
                return [(b0, 1 - t), (b1, t)] if 0 < t < 1 else (b0 if t == 0 else b1)
    return fn

def blend_absx(anchors):
    """anchors [(|x|, bone), ...] ascending -> spec_fn for sleeves."""
    def fn(pos):
        x = abs(pos[0])
        if x <= anchors[0][0]:
            return anchors[0][1]
        if x >= anchors[-1][0]:
            return anchors[-1][1]
        for (x0, b0), (x1, b1) in zip(anchors, anchors[1:]):
            if x0 <= x <= x1:
                t = (x - x0) / (x1 - x0)
                return [(b0, 1 - t), (b1, t)] if 0 < t < 1 else (b0 if t == 0 else b1)
    return fn

def smoothstep(a, b, x):
    t = min(1.0, max(0.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)

# ------------------------------------------------------------------ outfits
# Material table: name -> (baseColor RGBA linear, roughness, metallic, doubleSided)
def materials(palette):
    # palette values are authored as sRGB; glTF baseColorFactor is linear
    palette = {k: tuple(c ** 2.2 for c in v[:3]) + (v[3],)
               for k, v in palette.items()}
    return {
        "W_Robe":      (palette["robe"],     0.85, 0.0, True),
        "W_RobePanel": (palette["panel"],    0.85, 0.0, True),
        "W_Trim":      (palette["trim"],     0.70, 0.0, True),
        "W_Inner":     (palette["inner"],    0.90, 0.0, True),
        "W_Belt":      (palette["belt"],     0.80, 0.0, False),
        "W_Trouser":   (palette["trouser"],  0.90, 0.0, False),
        "W_Hair":      (palette["hair"],     0.90, 0.0, True),
        "W_Shoe":      (palette["shoe"],     0.85, 0.0, False),
        "W_Sole":      (palette["sole"],     0.95, 0.0, False),
        "W_Steel":     (tuple(c ** 2.2 for c in (0.72, 0.76, 0.82)) + (1.0,), 0.28, 0.90, False),
        "W_Gold":      (tuple(c ** 2.2 for c in (0.80, 0.58, 0.20)) + (1.0,), 0.38, 0.85, False),
        "W_Grip":      (tuple(c ** 2.2 for c in (0.15, 0.09, 0.07)) + (1.0,), 0.90, 0.0, False),
        "W_Tassel":    (palette["tassel"],   0.90, 0.0, False),
        "W_Jade":      (tuple(c ** 2.2 for c in (0.15, 0.55, 0.42)) + (1.0,), 0.45, 0.0, False),
    }

ADULT = dict(
    src="Mannequin_F.glb", out="Mannequin_Wuxia.glb",
    bones=dict(hips="pelvis", spine=["spine_01", "spine_02", "spine_03"],
               neck="neck_01", head="Head",
               clav_l="clavicle_l", clav_r="clavicle_r",
               upper_l="upperarm_l", upper_r="upperarm_r",
               fore_l="lowerarm_l", fore_r="lowerarm_r", hand_r="hand_r",
               thigh_l="thigh_l", thigh_r="thigh_r",
               calf_l="calf_l", calf_r="calf_r",
               foot_l="foot_l", foot_r="foot_r", toe_l="ball_l", toe_r="ball_r"),
    palette=dict(robe=(0.10, 0.23, 0.45, 1), panel=(0.14, 0.31, 0.56, 1),
                 trim=(0.85, 0.68, 0.35, 1), inner=(0.93, 0.89, 0.80, 1),
                 belt=(0.55, 0.10, 0.14, 1), trouser=(0.16, 0.18, 0.30, 1),
                 hair=(0.08, 0.06, 0.05, 1), shoe=(0.12, 0.12, 0.16, 1),
                 sole=(0.88, 0.84, 0.76, 1), tassel=(0.62, 0.12, 0.16, 1)),
    spine_anchors=[(0.92, 0), (1.05, 0), (1.17, 1), (1.31, 2), (1.47, 2)],  # idx into spine, 0=hips handled below
    skirt=dict(y_top=0.92, y_hem=0.30, max_share=0.65, x_soft=0.20),
    robe_profile=[(0.68, 0.215, 0.155, 0.0), (0.78, 0.210, 0.145, 0.0),
                  (0.88, 0.205, 0.140, 0.0), (0.98, 0.188, 0.140, 0.0),
                  (1.08, 0.175, 0.135, 0.005), (1.18, 0.148, 0.126, 0.025),
                  (1.30, 0.166, 0.164, 0.030), (1.40, 0.172, 0.150, 0.020),
                  (1.47, 0.152, 0.116, 0.010), (1.52, 0.090, 0.088, 0.005)],
    panel_front=[(0.34, 0.240, 0.180, 0.005), (0.50, 0.228, 0.168, 0.0),
                 (0.68, 0.222, 0.160, 0.0), (0.85, 0.218, 0.152, 0.0),
                 (1.02, 0.192, 0.146, 0.005)],
    panel_back=[(0.30, 0.245, 0.185, 0.0), (0.50, 0.230, 0.170, 0.0),
                (0.68, 0.224, 0.162, 0.0), (0.85, 0.220, 0.154, 0.0),
                (1.02, 0.194, 0.148, 0.005)],
    panel_half_angle=0.92,
    belt_profile=[(1.03, 0.192, 0.152, 0.003), (1.08, 0.188, 0.150, 0.005),
                  (1.13, 0.180, 0.144, 0.008)],
    buckle=(0, 1.08, 0.158), buckle_half=(0.036, 0.028, 0.012),
    belt_ribbons=[[(0.045, 1.05, 0.152), (0.055, 0.92, 0.160), (0.060, 0.78, 0.165)],
                  [(-0.045, 1.05, 0.152), (-0.055, 0.92, 0.160), (-0.060, 0.78, 0.165)]],
    belt_ribbon_w=0.040,
    inner_profile=[(1.18, 0.154, 0.134, 0.026), (1.32, 0.172, 0.174, 0.030),
                   (1.45, 0.172, 0.156, 0.018), (1.52, 0.098, 0.094, 0.006)],
    collar_profile=[(1.475, 0.082, 0.078, 0.005), (1.52, 0.078, 0.074, 0.005),
                    (1.55, 0.072, 0.068, 0.008)],
    collar_bands=[  # giao linh cross bands (left under, right over)
        [(-0.050, 1.53, 0.072), (-0.010, 1.40, 0.181), (0.045, 1.29, 0.198),
         (0.090, 1.18, 0.142)],
        [(0.050, 1.53, 0.072), (0.010, 1.40, 0.186), (-0.045, 1.29, 0.203),
         (-0.090, 1.18, 0.147)]],
    collar_band_w=(0.058, 0.042),
    sleeve_profile=[(0.09, 0.090, 0.085, 1.448, -0.045), (0.18, 0.085, 0.082, 1.445, -0.055),
                    (0.30, 0.086, 0.082, 1.443, -0.060), (0.42, 0.094, 0.086, 1.435, -0.062),
                    (0.52, 0.110, 0.094, 1.418, -0.064), (0.60, 0.128, 0.100, 1.400, -0.065)],
    sleeve_cuff=[(0.565, 0.122, 0.100, 1.408, -0.065), (0.605, 0.133, 0.105, 1.398, -0.065)],
    sleeve_anchors=[(0.09, "clav"), (0.20, "upper"), (0.44, "fore")],
    shoulder_cap=dict(x=0.160, y=1.448, z=-0.050, r=(0.092, 0.090, 0.090)),
    trouser_x=0.089,
    trouser_profile=[(0.14, 0.078, 0.078, -0.030), (0.30, 0.082, 0.084, -0.040),
                     (0.50, 0.088, 0.088, -0.030), (0.68, 0.095, 0.092, -0.010),
                     (0.80, 0.100, 0.095, 0.0)],
    trouser_anchors=[(0.28, "calf"), (0.72, "thigh")],
    ankle=dict(y0=0.07, y1=0.17, r=0.052, cz=-0.030),
    shoe=dict(x=0.089, cy=0.042, cz=0.040, r=(0.064, 0.042, 0.150),
              sole_half=(0.062, 0.012, 0.150), sole_cy=0.012, sole_cz=0.042,
              toe=(0.045, 0.178), toe_r=(0.048, 0.036, 0.038)),
    hair_cap=dict(center=(0, 1.705, -0.018), r=(0.096, 0.118, 0.110),
                  phi_max=math.radians(108)),
    hair_back=dict(center=(0, 1.60, -0.075), r=(0.088, 0.160, 0.058)),
    bun=dict(center=(0, 1.848, -0.045), r=(0.058, 0.052, 0.058)),
    pin=dict(y=1.855, z=-0.045, half_len=0.110, r=0.006, bead_r=0.013),
    hair_ribbons=[[(0.030, 1.83, -0.080), (0.045, 1.62, -0.145), (0.050, 1.45, -0.150)],
                  [(-0.030, 1.83, -0.080), (-0.045, 1.62, -0.145), (-0.050, 1.45, -0.150)]],
    hair_ribbon_w=0.030,
    sword=dict(grip_x=-0.709, grip_z=-0.067, pommel_y0=1.330, pommel_y1=1.365,
               grip_y1=1.490, guard_y=1.498, blade_y0=1.512, tip_y=2.260,
               grip_r=0.016, half_w=0.023, half_t=0.0045,
               guard_r=(0.028, 0.012, 0.055), pommel_r=0.021, tassel_y=1.205),
)

CHIBI = dict(
    src="Chibi_Mannequin.glb", out="Chibi_Wuxia.glb",
    bones=dict(hips="mixamorig:Hips",
               spine=["mixamorig:Spine", "mixamorig:Spine1", "mixamorig:Spine2"],
               neck="mixamorig:Spine2", head="mixamorig:Head",
               clav_l="mixamorig:LeftShoulder", clav_r="mixamorig:RightShoulder",
               upper_l="mixamorig:LeftArm", upper_r="mixamorig:RightArm",
               fore_l="mixamorig:LeftForeArm", fore_r="mixamorig:RightForeArm",
               hand_r="mixamorig:RightHand",
               thigh_l="mixamorig:LeftUpLeg", thigh_r="mixamorig:RightUpLeg",
               calf_l="mixamorig:LeftLeg", calf_r="mixamorig:RightLeg",
               foot_l="mixamorig:LeftFoot", foot_r="mixamorig:RightFoot",
               toe_l="mixamorig:LeftToeBase", toe_r="mixamorig:RightToeBase"),
    palette=dict(robe=(0.62, 0.12, 0.16, 1), panel=(0.70, 0.17, 0.21, 1),
                 trim=(0.88, 0.70, 0.34, 1), inner=(0.94, 0.90, 0.82, 1),
                 belt=(0.05, 0.30, 0.34, 1), trouser=(0.20, 0.16, 0.28, 1),
                 hair=(0.23, 0.14, 0.09, 1), shoe=(0.10, 0.26, 0.30, 1),
                 sole=(0.88, 0.84, 0.76, 1), tassel=(0.88, 0.70, 0.34, 1)),
    spine_anchors=[(0.52, 0), (0.60, 0), (0.67, 1), (0.735, 2), (0.80, 2)],
    skirt=dict(y_top=0.52, y_hem=0.14, max_share=0.80, x_soft=0.13),
    robe_profile=[(0.40, 0.200, 0.135, 0.0), (0.48, 0.190, 0.130, 0.0),
                  (0.56, 0.175, 0.120, 0.0), (0.64, 0.175, 0.118, 0.0),
                  (0.72, 0.185, 0.122, 0.0), (0.78, 0.165, 0.110, 0.0),
                  (0.83, 0.100, 0.085, 0.0)],
    panel_front=[(0.16, 0.205, 0.150, 0.0), (0.28, 0.200, 0.145, 0.0),
                 (0.40, 0.205, 0.140, 0.0), (0.52, 0.195, 0.135, 0.0),
                 (0.60, 0.185, 0.128, 0.0)],
    panel_back=[(0.14, 0.210, 0.155, 0.0), (0.28, 0.205, 0.148, 0.0),
                (0.40, 0.208, 0.143, 0.0), (0.52, 0.198, 0.137, 0.0),
                (0.60, 0.188, 0.130, 0.0)],
    panel_half_angle=0.92,
    belt_profile=[(0.565, 0.192, 0.134, 0.0), (0.595, 0.190, 0.132, 0.0),
                  (0.625, 0.184, 0.128, 0.0)],
    buckle=(0, 0.595, 0.138), buckle_half=(0.032, 0.024, 0.011),
    belt_ribbons=[[(0.040, 0.575, 0.135), (0.050, 0.47, 0.145), (0.055, 0.36, 0.150)],
                  [(-0.040, 0.575, 0.135), (-0.050, 0.47, 0.145), (-0.055, 0.36, 0.150)]],
    belt_ribbon_w=0.035,
    inner_profile=[(0.62, 0.179, 0.122, 0.0), (0.70, 0.187, 0.126, 0.0),
                   (0.77, 0.170, 0.114, 0.0), (0.83, 0.104, 0.089, 0.0)],
    collar_profile=[(0.735, 0.105, 0.095, 0.0), (0.77, 0.100, 0.090, 0.0),
                    (0.80, 0.092, 0.084, 0.0)],
    collar_bands=[
        [(-0.045, 0.80, 0.078), (-0.010, 0.72, 0.126), (0.040, 0.66, 0.130),
         (0.085, 0.615, 0.112)],
        [(0.045, 0.80, 0.078), (0.010, 0.72, 0.131), (-0.040, 0.66, 0.135),
         (-0.085, 0.615, 0.117)]],
    collar_band_w=(0.050, 0.036),
    sleeve_profile=[(0.11, 0.078, 0.072, 0.748, 0.0), (0.19, 0.075, 0.070, 0.746, 0.0),
                    (0.28, 0.080, 0.074, 0.742, 0.0), (0.36, 0.094, 0.084, 0.730, 0.0),
                    (0.405, 0.108, 0.090, 0.718, 0.0)],
    sleeve_cuff=[(0.375, 0.102, 0.090, 0.724, 0.0), (0.410, 0.113, 0.095, 0.716, 0.0)],
    sleeve_anchors=[(0.11, "clav"), (0.20, "upper"), (0.36, "fore")],
    shoulder_cap=dict(x=0.160, y=0.748, z=0.0, r=(0.080, 0.078, 0.078)),
    trouser_x=0.085,
    trouser_profile=[(0.12, 0.075, 0.075, 0.0), (0.24, 0.080, 0.080, 0.0),
                     (0.36, 0.088, 0.085, 0.0), (0.46, 0.095, 0.090, 0.0)],
    trouser_anchors=[(0.16, "calf"), (0.46, "thigh")],
    ankle=dict(y0=0.06, y1=0.14, r=0.048, cz=0.0),
    shoe=dict(x=0.085, cy=0.042, cz=0.045, r=(0.066, 0.042, 0.120),
              sole_half=(0.064, 0.011, 0.120), sole_cy=0.011, sole_cz=0.048,
              toe=(0.055, 0.160), toe_r=(0.050, 0.028, 0.032)),
    hair_cap=dict(center=(0, 1.090, -0.030), r=(0.140, 0.102, 0.130),
                  phi_max=math.pi),  # crown filler over the base hair cap
    hair_back=None,
    bun=dict(center=(0, 1.150, -0.050), r=(0.082, 0.072, 0.082)),
    pin=dict(y=1.162, z=-0.050, half_len=0.140, r=0.007, bead_r=0.016),
    hair_ribbons=[[(0.035, 1.14, -0.100), (0.050, 1.00, -0.205), (0.055, 0.87, -0.200)],
                  [(-0.035, 1.14, -0.100), (-0.050, 1.00, -0.205), (-0.055, 0.87, -0.200)]],
    hair_ribbon_w=0.034,
    sword=dict(grip_x=-0.470, grip_z=0.0, pommel_y0=0.645, pommel_y1=0.675,
               grip_y1=0.795, guard_y=0.802, blade_y0=0.815, tip_y=1.400,
               grip_r=0.015, half_w=0.021, half_t=0.004,
               guard_r=(0.026, 0.011, 0.050), pommel_r=0.020, tassel_y=0.555),
)

def build_outfit(cfg, joint_index):
    B = Builder(joint_index)
    bn = cfg["bones"]
    # spine_anchors gives 5 heights: hips, spine[0], spine[1], spine[2], spine[2]
    ys = [y for y, _ in cfg["spine_anchors"]]
    anchors = [(ys[0], bn["hips"]), (ys[1], bn["spine"][0]),
               (ys[2], bn["spine"][1]), (ys[3], bn["spine"][2]),
               (ys[4], bn["spine"][2])]
    torso_fn = blend_y(anchors)
    sk = cfg["skirt"]

    def robe_fn(pos):
        y = pos[1]
        if y >= sk["y_top"]:
            # shoulder area: blend in clavicle by |x| near the top
            spec = torso_fn(pos)
            top_y = cfg["robe_profile"][-2][0]
            if y > top_y - 0.16:
                share = (0.55 * smoothstep(0.05, 0.15, abs(pos[0]))
                         * smoothstep(top_y - 0.16, top_y - 0.02, y))
                if share > 0.01:
                    clav = bn["clav_l"] if pos[0] >= 0 else bn["clav_r"]
                    if isinstance(spec, str):
                        spec = [(spec, 1 - share), (clav, share)]
                    else:
                        spec = [(b, w * (1 - share)) for b, w in spec] + [(clav, share)]
            return spec
        t = min(1.0, (sk["y_top"] - y) / (sk["y_top"] - sk["y_hem"]))
        thigh_share = sk["max_share"] * (t ** 0.8)
        left_frac = min(1.0, max(0.0, 0.5 + pos[0] / (2 * sk["x_soft"])))
        return [(bn["hips"], 1 - thigh_share),
                (bn["thigh_l"], thigh_share * left_frac),
                (bn["thigh_r"], thigh_share * (1 - left_frac))]

    # ---- robe body (ao dai / ao choang than) + inner layer + collar
    B.part = "robe"
    B.lathe_y("W_Robe", cfg["robe_profile"], robe_fn, seg=40)
    B.part = "inner"
    B.lathe_y("W_Inner", cfg["inner_profile"], robe_fn, seg=32,
              th0=math.pi / 2 - 0.70, th1=math.pi / 2 + 0.70)
    B.part = "collar"
    collar_fn = blend_y([(cfg["collar_profile"][0][0], bn["spine"][2]),
                         (cfg["collar_profile"][-1][0], bn["neck"])])
    B.lathe_y("W_Inner", cfg["collar_profile"], collar_fn, seg=28)
    # giao linh cross bands: trim underlay + inner-colour band on top
    B.part = "collar_bands"
    for band in cfg["collar_bands"]:
        B.ribbon("W_Trim", band, cfg["collar_band_w"][0], torso_fn)
        raised = [(x, y, z + 0.005) for x, y, z in band]
        B.ribbon("W_Inner", raised, cfg["collar_band_w"][1], torso_fn)

    # ---- front / back panels (vat truoc / vat sau) with hem trim, side slits
    ha = cfg["panel_half_angle"]
    for name, profile, centre in (("panel_front", cfg["panel_front"], math.pi / 2),
                                  ("panel_back", cfg["panel_back"], -math.pi / 2)):
        B.part = name
        B.lathe_y("W_RobePanel", profile, robe_fn, seg=28,
                  th0=centre - ha, th1=centre + ha)
        # hem trim band (bottom 6 cm of panel, slightly proud of surface)
        y0, rx0, rz0, cz0 = profile[0]
        y1, rx1, rz1, cz1 = profile[1]
        t = 0.06 / (y1 - y0)
        trim_prof = [(y0, rx0 + 0.004, rz0 + 0.004, cz0),
                     (y0 + 0.06, rx0 + (rx1 - rx0) * t + 0.004,
                      rz0 + (rz1 - rz0) * t + 0.004, cz0 + (cz1 - cz0) * t)]
        B.lathe_y("W_Trim", trim_prof, robe_fn, seg=28,
                  th0=centre - ha, th1=centre + ha)

    # ---- belt (dai that lung) + buckle + hanging ribbons
    B.part = "belt"
    B.lathe_y("W_Belt", cfg["belt_profile"], torso_fn, seg=40)
    B.box("W_Gold", cfg["buckle"], cfg["buckle_half"], bn["spine"][0])
    B.part = "belt_ribbons"
    for rib in cfg["belt_ribbons"]:
        B.ribbon("W_Belt", rib, cfg["belt_ribbon_w"], robe_fn)

    # ---- wide sleeves (tay ao rong, cuff flares and droops below the arm)
    for side, s in (("l", 1.0), ("r", -1.0)):
        role = {"clav": bn[f"clav_{side}"], "upper": bn[f"upper_{side}"],
                "fore": bn[f"fore_{side}"]}
        sleeve_fn = blend_absx([(x, role[r]) for x, r in cfg["sleeve_anchors"]])
        prof = [(s * x, ry, rz, cy, cz) for x, ry, rz, cy, cz in cfg["sleeve_profile"]]
        cuff = [(s * x, ry, rz, cy, cz) for x, ry, rz, cy, cz in cfg["sleeve_cuff"]]
        B.part = f"sleeve_{side}"
        B.lathe_x("W_Robe", prof, sleeve_fn, seg=30)
        B.lathe_x("W_Trim", cuff, sleeve_fn, seg=30)
        sc = cfg["shoulder_cap"]
        B.ellipsoid("W_Robe", (s * sc["x"], sc["y"], sc["z"]), sc["r"], None,
                    seg=22, rings=14,
                    spec_fn=lambda p, a=role["clav"], b=role["upper"]:
                    [(a, 0.45), (b, 0.55)])

    # ---- wide trousers (quan ong rong) + ankle wraps + cloth shoes (giay vai)
    for side, s in (("l", 1.0), ("r", -1.0)):
        trouser_fn = blend_y([(y, bn[f"{r}_{side}"]) for y, r in cfg["trouser_anchors"]])
        B.part = f"trouser_{side}"
        B.lathe_y("W_Trouser", cfg["trouser_profile"], trouser_fn, seg=26,
                  cx=s * cfg["trouser_x"])
        an = cfg["ankle"]
        B.lathe_y("W_Inner", [(an["y0"], an["r"], an["r"], an["cz"]),
                              (an["y1"], an["r"] + 0.004, an["r"] + 0.004, an["cz"])],
                  blend_y([(an["y0"], bn[f"foot_{side}"]),
                           (an["y1"], bn[f"calf_{side}"])]),
                  seg=20, cx=s * cfg["trouser_x"])
        sh = cfg["shoe"]
        def shoe_fn(pos, side=side):
            t = smoothstep(0.02, 0.12, pos[2])
            return [(bn[f"foot_{side}"], 1 - t), (bn[f"toe_{side}"], t)] \
                if 0 < t < 1 else (bn[f"foot_{side}"] if t == 0 else bn[f"toe_{side}"])
        B.part = f"shoe_{side}"
        B.ellipsoid("W_Shoe", (s * sh["x"], sh["cy"], sh["cz"]), sh["r"], None,
                    seg=24, rings=14, spec_fn=shoe_fn)
        B.ellipsoid("W_Shoe", (s * sh["x"], sh["toe"][0], sh["toe"][1]),
                    sh["toe_r"], None, seg=18, rings=10, spec_fn=shoe_fn)
        B.box("W_Sole", (s * sh["x"], sh["sole_cy"], sh["sole_cz"]),
              sh["sole_half"], bn[f"foot_{side}"])

    # ---- hair: cap + back fall (adult), bun (toc bui) + pin (tram) + ribbons
    if cfg["hair_cap"]:
        B.part = "hair_cap"
        hc = cfg["hair_cap"]
        B.ellipsoid("W_Hair", hc["center"], hc["r"], bn["head"],
                    seg=32, rings=18, phi_max=hc["phi_max"])
    if cfg["hair_back"]:
        B.part = "hair_back"
        hb = cfg["hair_back"]
        B.ellipsoid("W_Hair", hb["center"], hb["r"], None, seg=24, rings=16,
                    spec_fn=blend_y([(hb["center"][1] - hb["r"][1], bn["spine"][2]),
                                     (hb["center"][1] + hb["r"][1] * 0.4, bn["head"])]))
    B.part = "bun"
    B.ellipsoid("W_Hair", cfg["bun"]["center"], cfg["bun"]["r"], bn["head"],
                seg=24, rings=16)
    # band around the bun base
    bc = cfg["bun"]["center"]
    B.cylinder("W_Belt", (bc[0], bc[1] - cfg["bun"]["r"][1] * 0.55, bc[2]),
               (bc[0], bc[1] - cfg["bun"]["r"][1] * 0.25, bc[2]),
               cfg["bun"]["r"][0] * 0.92, cfg["bun"]["r"][0] * 0.98,
               bn["head"], seg=20, cap=False)
    B.part = "hairpin"
    pin = cfg["pin"]
    B.cylinder("W_Gold", (-pin["half_len"], pin["y"], pin["z"]),
               (pin["half_len"], pin["y"], pin["z"]), pin["r"], pin["r"],
               bn["head"], seg=10)
    for s in (1, -1):
        B.ellipsoid("W_Jade", (s * pin["half_len"], pin["y"], pin["z"]),
                    (pin["bead_r"],) * 3, bn["head"], seg=14, rings=10)
    B.part = "hair_ribbons"
    rib_top = cfg["hair_ribbons"][0][0][1]
    rib_bot = cfg["hair_ribbons"][0][-1][1]
    rib_fn = blend_y([(rib_bot, bn["spine"][2]), ((rib_bot + rib_top) / 2, bn["neck"]),
                      (rib_top, bn["head"])])
    # keep ribbons mostly with the head so they do not lag through the robe:
    # head share 0.55 at the tail -> 1.0 at the bun, rest follows neck/spine
    def hair_rib_fn(pos, _fn=rib_fn):
        head_share = 0.55 + 0.45 * smoothstep(rib_bot, rib_top, pos[1])
        spec = _fn(pos)
        if isinstance(spec, str):
            spec = [(spec, 1.0)]
        out = [(bn["head"], head_share)]
        for b, w in spec:
            if b != bn["head"]:
                out.append((b, w * (1 - head_share)))
        return out
    for rib in cfg["hair_ribbons"]:
        B.ribbon("W_Tassel", rib, cfg["hair_ribbon_w"], hair_rib_fn,
                 width_dir=(0.7, 0, 0.7))

    # ---- sword (kiem) in the right hand, vohiep_dao_v4 grip standard
    sw = cfg["sword"]; hand = bn["hand_r"]
    gx, gz = sw["grip_x"], sw["grip_z"]
    B.part = "sword_blade"
    B.blade("W_Steel", gx, gz, sw["blade_y0"], sw["tip_y"],
            sw["half_w"], sw["half_t"], hand)
    B.part = "sword_guard"
    B.ellipsoid("W_Gold", (gx, sw["guard_y"], gz), sw["guard_r"], hand,
                seg=22, rings=12)
    B.part = "sword_grip"
    B.cylinder("W_Grip", (gx, sw["pommel_y1"], gz), (gx, sw["grip_y1"], gz),
               sw["grip_r"], sw["grip_r"] * 0.92, hand, seg=16)
    # grip wrap rings
    n_rings = 5
    for i in range(n_rings):
        y = sw["pommel_y1"] + (sw["grip_y1"] - sw["pommel_y1"]) * (i + 0.5) / n_rings
        B.cylinder("W_Tassel", (gx, y - 0.004, gz), (gx, y + 0.004, gz),
                   sw["grip_r"] + 0.0018, sw["grip_r"] + 0.0018, hand,
                   seg=16, cap=False)
    B.part = "sword_pommel"
    B.cylinder("W_Gold", (gx, sw["pommel_y0"], gz), (gx, sw["pommel_y1"], gz),
               sw["pommel_r"], sw["pommel_r"] * 0.9, hand, seg=16)
    B.ellipsoid("W_Gold", (gx, sw["pommel_y0"], gz),
                (sw["pommel_r"], sw["pommel_r"] * 0.55, sw["pommel_r"]),
                hand, seg=16, rings=10)
    B.part = "sword_tassel"
    B.ellipsoid("W_Jade", (gx, sw["pommel_y0"] - 0.012, gz), (0.011,) * 3,
                hand, seg=12, rings=8)
    B.cylinder("W_Tassel", (gx, sw["tassel_y"], gz),
               (gx, sw["pommel_y0"] - 0.018, gz),
               0.020, 0.007, hand, seg=14)
    B.part = None
    return B

# ------------------------------------------------------- append outfit to GLB
def append_outfit(cfg):
    src = os.path.join(HERE, cfg["src"])
    out = os.path.join(HERE, cfg["out"])
    assert os.path.abspath(src) != os.path.abspath(out)
    g0, bin0 = load_glb(src)
    g = copy.deepcopy(g0)
    joints = g["skins"][0]["joints"]
    joint_index = {g["nodes"][j]["name"]: i for i, j in enumerate(joints)}
    B = build_outfit(cfg, joint_index)
    mats = materials(cfg["palette"])

    bin_parts = [bin0 + b"\x00" * ((-len(bin0)) % 4)]
    offset = len(bin_parts[0])
    mat_offset = len(g.get("materials", []))
    new_prims, stats = [], {}

    def add_accessor(arr, comp_type, acc_type):
        nonlocal offset
        data = arr.tobytes()
        pad = (-len(data)) % 4
        bin_parts.append(data + b"\x00" * pad)
        g["bufferViews"].append({"buffer": 0, "byteOffset": offset,
                                 "byteLength": len(data)})
        offset += len(data) + pad
        acc = {"bufferView": len(g["bufferViews"]) - 1,
               "componentType": comp_type, "count": int(arr.shape[0]),
               "type": acc_type}
        if acc_type == "VEC3" and comp_type == 5126:
            acc["min"] = [float(x) for x in arr.min(axis=0)]
            acc["max"] = [float(x) for x in arr.max(axis=0)]
        g["accessors"].append(acc)
        return len(g["accessors"]) - 1

    for mi, (mname, (color, rough, metal, dbl)) in enumerate(mats.items()):
        b = B.buckets.get(mname)
        if not b or not b["idx"]:
            continue
        # weld duplicate vertices
        seen, remap = {}, []
        welded = {k: [] for k in ("pos", "nrm", "uv", "jnt", "wgt")}
        for i in range(len(b["pos"])):
            key = (tuple(np.round(b["pos"][i], 6)), tuple(np.round(b["nrm"][i], 5)),
                   tuple(np.round(b["uv"][i], 5)), tuple(b["jnt"][i]),
                   tuple(np.round(b["wgt"][i], 5)))
            if key not in seen:
                seen[key] = len(seen)
                for k in welded:
                    welded[k].append(b[k][i])
            remap.append(seen[key])
        idx = np.array([remap[i] for i in b["idx"]], np.uint32)
        pos = np.array(welded["pos"], np.float32)
        nrm = np.array(welded["nrm"], np.float32)
        nrm /= np.linalg.norm(nrm, axis=1, keepdims=True)
        prim = {"attributes": {
                    "POSITION": add_accessor(pos, 5126, "VEC3"),
                    "NORMAL": add_accessor(nrm, 5126, "VEC3"),
                    "TEXCOORD_0": add_accessor(np.array(welded["uv"], np.float32),
                                               5126, "VEC2"),
                    "JOINTS_0": add_accessor(np.array(welded["jnt"], np.uint8),
                                             5121, "VEC4"),
                    "WEIGHTS_0": add_accessor(np.array(welded["wgt"], np.float32),
                                              5126, "VEC4")},
                "indices": add_accessor(idx, 5125, "SCALAR"),
                "material": mat_offset + mi, "mode": 4}
        new_prims.append(prim)
        stats[mname] = dict(verts=int(len(pos)), tris=int(len(idx) // 3),
                            bbox_min=[round(float(x), 4) for x in pos.min(axis=0)],
                            bbox_max=[round(float(x), 4) for x in pos.max(axis=0)])

    for mname, (color, rough, metal, dbl) in mats.items():
        g.setdefault("materials", []).append({
            "name": mname, "doubleSided": dbl,
            "pbrMetallicRoughness": {"baseColorFactor": list(color),
                                     "metallicFactor": metal,
                                     "roughnessFactor": rough}})
    n_orig_prims = len(g["meshes"][0]["primitives"])
    g["meshes"][0]["primitives"].extend(new_prims)
    g["buffers"][0]["byteLength"] = offset
    g["asset"]["generator"] = (g["asset"].get("generator", "") +
                               " + TripoStudio wuxia outfit (code-built CC0)")
    extras = g["asset"].setdefault("extras", {})
    extras.update({"outfit": "wuxia (vo hiep), original procedural geometry, CC0",
                   "outfit_builder": "samples/reference/build_wuxia_outfits.py",
                   "base_file": cfg["src"]})
    size = write_glb(out, g, b"".join(bin_parts))
    part_bbox = {}
    for name, pts in B.parts.items():
        q = np.array(pts)
        part_bbox[name] = dict(min=[round(float(x), 4) for x in q.min(axis=0)],
                               max=[round(float(x), 4) for x in q.max(axis=0)],
                               verts=len(pts))
    return dict(out=cfg["out"], size=size, sha256=sha256(out),
                orig_prims=n_orig_prims, new_prims=len(new_prims),
                materials=stats, parts=part_bbox)

# ------------------------------------------------------------------ checks
def node_world_matrices(g):
    parent = {}
    for i, n in enumerate(g["nodes"]):
        for c in n.get("children", []):
            parent[c] = i
    def local(n):
        if "matrix" in n:
            return np.array(n["matrix"], float).reshape(4, 4).T
        x, y, z, w = n.get("rotation", [0, 0, 0, 1])
        R = np.array([[1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w)],
                      [2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w)],
                      [2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y)]])
        M = np.eye(4)
        M[:3, :3] = R @ np.diag(n.get("scale", [1, 1, 1]))
        M[:3, 3] = n.get("translation", [0, 0, 0])
        return M
    cache = {}
    def world(i):
        if i not in cache:
            M = local(g["nodes"][i])
            cache[i] = world(parent[i]) @ M if i in parent else M
        return cache[i]
    return [world(i) for i in range(len(g["nodes"]))], parent

def prim_arrays(g, b, prim):
    a = prim["attributes"]
    return (acc_data(g, b, a["POSITION"]).astype(float),
            acc_data(g, b, a["JOINTS_0"]).astype(int),
            acc_data(g, b, a["WEIGHTS_0"]).astype(float),
            acc_data(g, b, prim["indices"]).astype(int).ravel())

def check(cfg, build_info):
    src_g, src_b = load_glb(os.path.join(HERE, cfg["src"]))
    g, b = load_glb(os.path.join(HERE, cfg["out"]))
    rep = {}
    # originals untouched inside the new file
    rep["nodes_unchanged"] = g["nodes"] == src_g["nodes"]
    rep["skins_unchanged"] = g["skins"] == src_g["skins"]
    rep["orig_materials_unchanged"] = \
        g["materials"][:len(src_g["materials"])] == src_g["materials"]
    n0 = build_info["orig_prims"]
    rep["orig_prims_unchanged"] = all(
        g["meshes"][0]["primitives"][i] == src_g["meshes"][0]["primitives"][i]
        for i in range(n0))
    rep["orig_buffer_prefix_unchanged"] = b[:len(src_b)] == src_b

    joints = g["skins"][0]["joints"]
    jname = [g["nodes"][j]["name"] for j in joints]
    W, parent = node_world_matrices(g)
    ibm = acc_data(g, b, g["skins"][0]["inverseBindMatrices"]).astype(float)
    ibm = np.array([m.reshape(4, 4).T for m in ibm])
    skin_mats = np.array([W[joints[i]] @ ibm[i] for i in range(len(joints))])

    all_pos, new_pos = [], []
    wsum_min, wsum_max, zero_w, nan_ct, degen = 1e9, -1e9, 0, 0, 0
    joint_used = set()
    max_adj_dw = 0.0
    posed_edges = []   # (bind_len, posed_len) for outfit primitives
    # FK test pose: world-axis rotations applied to joint subtrees
    bn = cfg["bones"]
    pose = [(bn["thigh_l"], (1, 0, 0), -40), (bn["thigh_r"], (1, 0, 0), 30),
            (bn["calf_l"], (1, 0, 0), 50),
            (bn["fore_r"], (0, 1, 0), 70), (bn["fore_l"], (0, 1, 0), -70),
            (bn["spine"][1], (1, 0, 0), 18), (bn["head"], (0, 1, 0), 35)]
    name2node = {n.get("name"): i for i, n in enumerate(g["nodes"])}
    children = {i: n.get("children", []) for i, n in enumerate(g["nodes"])}
    def subtree(root):
        out, stack = [], [root]
        while stack:
            i = stack.pop(); out.append(i); stack += children.get(i, [])
        return out
    posed_W = [M.copy() for M in W]
    for bone_name, axis, deg in pose:
        node = name2node[bone_name]
        pivot = W[node][:3, 3]
        ax = np.array(axis, float); th = math.radians(deg)
        K = np.array([[0, -ax[2], ax[1]], [ax[2], 0, -ax[0]], [-ax[1], ax[0], 0]])
        R = np.eye(3) + math.sin(th) * K + (1 - math.cos(th)) * (K @ K)
        T = np.eye(4); T[:3, :3] = R; T[:3, 3] = pivot - R @ pivot
        for i in subtree(node):
            posed_W[i] = T @ posed_W[i]
    posed_skin = np.array([posed_W[joints[i]] @ ibm[i] for i in range(len(joints))])

    bind_err = 0.0
    stretch_by_mat = {}
    outfit_joints = set()
    mat_names_all = [m.get("name") for m in g["materials"]]
    for pi, prim in enumerate(g["meshes"][0]["primitives"]):
        pos, jnt, wgt, idx = prim_arrays(g, b, prim)
        all_pos.append(pos)
        ws = wgt.sum(axis=1)
        wsum_min, wsum_max = min(wsum_min, ws.min()), max(wsum_max, ws.max())
        zero_w += int((ws < 1e-6).sum())
        nan_ct += int(np.isnan(pos).sum() + np.isnan(wgt).sum())
        joint_used |= set(jnt[wgt > 1e-6].tolist())
        tris = idx.reshape(-1, 3)
        e1 = pos[tris[:, 1]] - pos[tris[:, 0]]
        e2 = pos[tris[:, 2]] - pos[tris[:, 0]]
        degen += int((np.linalg.norm(np.cross(e1, e2), axis=1) < 1e-10).sum())
        if pi < n0:
            continue
        new_pos.append(pos)
        # bind-pose skinning must reproduce the authored positions
        hom = np.hstack([pos, np.ones((len(pos), 1))])
        skinned = np.zeros_like(pos)
        posed = np.zeros_like(pos)
        for k in range(4):
            skinned += wgt[:, k:k+1] * np.einsum(
                'ni,nji->nj', hom, skin_mats[jnt[:, k]])[:, :3]
            posed += wgt[:, k:k+1] * np.einsum(
                'ni,nji->nj', hom, posed_skin[jnt[:, k]])[:, :3]
        bind_err = max(bind_err, float(np.abs(skinned - pos).max()))
        edges = set()
        for a, bb, c in tris:
            for u, v in ((a, bb), (bb, c), (c, a)):
                edges.add((min(u, v), max(u, v)))
        edges = np.array(sorted(edges))
        bl = np.linalg.norm(pos[edges[:, 0]] - pos[edges[:, 1]], axis=1)
        pl = np.linalg.norm(posed[edges[:, 0]] - posed[edges[:, 1]], axis=1)
        ok = bl > 1e-7
        posed_edges.append(np.stack([bl[ok], pl[ok]], axis=1))
        outfit_joints |= set(jnt[wgt > 1e-6].tolist())
        r = (pl[ok] / bl[ok])
        wi = int(np.argmax(r))
        we = edges[ok][wi]
        stretch_by_mat[mat_names_all[prim["material"]]] = dict(
            max=round(float(r.max()), 3),
            p99=round(float(np.percentile(r, 99)), 3),
            worst_at=[round(float(x), 3)
                      for x in (pos[we[0]] + pos[we[1]]) / 2])
        # adjacent-vertex weight delta (tear risk)
        wfull = np.zeros((len(pos), len(joints)))
        for k in range(4):
            np.add.at(wfull, (np.arange(len(pos)), jnt[:, k]), wgt[:, k])
        dw = np.abs(wfull[edges[:, 0]] - wfull[edges[:, 1]]).max()
        max_adj_dw = max(max_adj_dw, float(dw))

    all_pos = np.vstack(all_pos); new_pos = np.vstack(new_pos)
    rep["bbox_total"] = dict(min=[round(float(x), 4) for x in all_pos.min(axis=0)],
                             max=[round(float(x), 4) for x in all_pos.max(axis=0)])
    rep["bbox_outfit"] = dict(min=[round(float(x), 4) for x in new_pos.min(axis=0)],
                              max=[round(float(x), 4) for x in new_pos.max(axis=0)])
    rep["weight_sum"] = [float(wsum_min), float(wsum_max)]
    rep["zero_weight_verts"] = zero_w
    rep["nan_count"] = nan_ct
    rep["degenerate_tris"] = degen
    rep["joints_total"] = len(joints)
    rep["joints_used_by_mesh"] = len(joint_used)
    rep["bind_skin_max_err_m"] = bind_err
    rep["max_adjacent_weight_delta"] = round(max_adj_dw, 4)
    pe = np.vstack(posed_edges)
    ratio = pe[:, 1] / pe[:, 0]
    rep["fk_pose_edge_stretch"] = dict(
        pose="thigh_l -40X, thigh_r +30X, calf_l +50X, fore_r +70Y, "
             "fore_l -70Y, spine +18X, head +35Y (world axes)",
        max=round(float(ratio.max()), 3),
        p99=round(float(np.percentile(ratio, 99)), 3),
        pct_over_1_8=round(float((ratio > 1.8).mean() * 100), 3),
        edges=int(len(ratio)),
        by_material=stretch_by_mat)
    rep["outfit_joints"] = [jname[i] for i in sorted(outfit_joints)]

    # ---- sword vs right palm (palm = verts dominated by the hand joint)
    hand_idx = jname.index(bn["hand_r"])
    palm = []
    for prim in src_g["meshes"][0]["primitives"]:
        pos, jnt, wgt, _ = prim_arrays(src_g, src_b, prim)
        m = np.zeros(len(pos), bool)
        for k in range(4):
            m |= (jnt[:, k] == hand_idx) & (wgt[:, k] > 0.5)
        if m.sum():
            palm.append(pos[m])
    palm = np.vstack(palm)
    sw = cfg["sword"]
    mat_name = {i: m.get("name") for i, m in enumerate(g["materials"])}
    by_mat = {}
    for prim in g["meshes"][0]["primitives"][n0:]:
        pos, jnt, wgt, _ = prim_arrays(g, b, prim)
        by_mat.setdefault(mat_name[prim["material"]], []).append((pos, jnt, wgt))
    steel = np.vstack([p for p, _, _ in by_mat["W_Steel"]])
    grip = np.vstack([p for p, _, _ in by_mat["W_Grip"]])
    gold_near = np.vstack([p for p, _, _ in by_mat["W_Gold"]])
    gold_near = gold_near[(np.abs(gold_near[:, 0] - sw["grip_x"]) < 0.08) &
                          (np.abs(gold_near[:, 2] - sw["grip_z"]) < 0.08)]
    guard = gold_near[gold_near[:, 1] > palm[:, 1].max()]
    pommel = gold_near[gold_near[:, 1] < palm[:, 1].min()]
    sword_joints = set()
    for mat in ("W_Steel", "W_Grip"):
        for _, jnt, wgt in by_mat[mat]:
            sword_joints |= set(jnt[wgt > 1e-6].tolist())
    rep["sword"] = dict(
        palm_bbox_min=[round(float(x), 4) for x in palm.min(axis=0)],
        palm_bbox_max=[round(float(x), 4) for x in palm.max(axis=0)],
        palm_center=[round(float(x), 4) for x in (palm.min(axis=0) + palm.max(axis=0)) / 2],
        grip_axis_xz=[sw["grip_x"], sw["grip_z"]],
        grip_axis_inside_palm_xz=bool(
            palm[:, 0].min() <= sw["grip_x"] <= palm[:, 0].max() and
            palm[:, 2].min() <= sw["grip_z"] <= palm[:, 2].max()),
        grip_y_range=[round(float(grip[:, 1].min()), 4),
                      round(float(grip[:, 1].max()), 4)],
        guard_y_min=round(float(guard[:, 1].min()), 4),
        guard_above_palm_top_m=round(float(guard[:, 1].min() - palm[:, 1].max()), 4),
        pommel_y_max=round(float(pommel[:, 1].max()), 4),
        pommel_below_palm_bottom_m=round(float(palm[:, 1].min() - pommel[:, 1].max()), 4),
        blade_tip_y=round(float(steel[:, 1].max()), 4),
        blade_base_y=round(float(steel[:, 1].min()), 4),
        blade_front_edge_z=round(float(steel[:, 2].max()), 4),
        blade_back_edge_z=round(float(steel[:, 2].min()), 4),
        blade_thickness_x=round(float(steel[:, 0].max() - steel[:, 0].min()), 4),
        blade_axis_x_range=[round(float(steel[:, 0].min()), 4),
                            round(float(steel[:, 0].max()), 4)],
        grip_axis_dist_to_body_axis_m=round(abs(sw["grip_x"]), 4),
        sword_skin_joints=[jname[i] for i in sorted(sword_joints)],
    )
    return rep

# ------------------------------------------------------------------ render
def blender_render():
    """Run inside Blender: -- glb_path out_prefix total_height_m"""
    import bpy
    from mathutils import Vector
    argv = sys.argv[sys.argv.index("--blender-render") + 1:]
    glb, prefix, height = argv[0], argv[1], float(argv[2])
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=glb)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 24
    scene.cycles.device = "CPU"
    scene.render.resolution_x = 640
    scene.render.resolution_y = 880
    scene.render.film_transparent = False
    world = bpy.data.worlds.new("W")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs[0].default_value = (0.82, 0.85, 0.88, 1)
    bg.inputs[1].default_value = 0.85
    # glTF import: height -> Blender Z, character front (+Z glTF) -> -Y,
    # character Right (-X glTF) stays -X.
    cz = height / 2
    def add_light(name, loc, energy, size=3.0):
        data = bpy.data.lights.new(name, "AREA")
        data.energy = energy; data.shape = "DISK"; data.size = size
        obj = bpy.data.objects.new(name, data)
        scene.collection.objects.link(obj)
        obj.location = loc
        direction = Vector((0, 0, cz)) - Vector(loc)
        obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    add_light("Key", (-3.5, -4.5, height + 1.5), 900)
    add_light("Fill", (4.0, -2.0, cz + 0.5), 350)
    add_light("Rim", (1.5, 4.5, height + 1.0), 500)
    cam_data = bpy.data.cameras.new("Cam")
    cam_data.type = "ORTHO"
    cam_data.ortho_scale = height * 1.06
    cam = bpy.data.objects.new("Cam", cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam
    views = {"front": (0, -6, cz), "side": (-6, 0, cz)}  # side = sword side
    for name, loc in views.items():
        cam.location = loc
        direction = Vector((0, 0, cz)) - Vector(loc)
        cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = f"{prefix}_{name}.png"
        bpy.ops.render.render(write_still=True)
        print("rendered", scene.render.filepath)

def composite_preview(prefix, out_png, title):
    from PIL import Image, ImageDraw
    front = Image.open(f"{prefix}_front.png").convert("RGB")
    side = Image.open(f"{prefix}_side.png").convert("RGB")
    label_h = 34
    sheet = Image.new("RGB", (front.width + side.width,
                              front.height + label_h), (245, 245, 245))
    sheet.paste(front, (0, label_h))
    sheet.paste(side, (front.width, label_h))
    d = ImageDraw.Draw(sheet)
    d.text((12, 10), f"{title} - FRONT", fill=(20, 20, 20))
    d.text((front.width + 12, 10), f"{title} - SIDE (sword side)",
           fill=(20, 20, 20))
    sheet.save(out_png)
    os.remove(f"{prefix}_front.png")
    os.remove(f"{prefix}_side.png")
    return out_png

# -------------------------------------------------------------------- main
def main():
    if "--blender-render" in sys.argv:
        blender_render()
        return
    orig_hashes = {f: sha256(os.path.join(HERE, f)) for f in
                   ("Mannequin_F.glb", "Chibi_Mannequin.glb",
                    "manifest.json", "manifest-chibi.json")}
    report = {}
    for cfg in (ADULT, CHIBI):
        info = append_outfit(cfg)
        rep = check(cfg, info)
        report[cfg["out"]] = dict(build=info, check=rep)
        print(f"== {cfg['out']}: {info['size']} bytes, "
              f"{info['orig_prims']} orig + {info['new_prims']} outfit prims")
        print(json.dumps(rep, indent=1, ensure_ascii=False))
        outfit_tris = sum(s["tris"] for s in info["materials"].values())
        outfit_verts = sum(s["verts"] for s in info["materials"].values())
        print(f"   outfit: {outfit_verts} verts, {outfit_tris} tris; parts:")
        for name, bb in info["parts"].items():
            print(f"   {name}: y {bb['min'][1]}..{bb['max'][1]}  "
                  f"x {bb['min'][0]}..{bb['max'][0]}  z {bb['min'][2]}..{bb['max'][2]}")
    # originals must be untouched on disk
    for f, h in orig_hashes.items():
        now = sha256(os.path.join(HERE, f))
        assert now == h, f"original modified: {f}"
    print("originals untouched:", orig_hashes)

    # manifests (same schema as manifest.json / manifest-chibi.json + extras)
    adult_h = round(report["Mannequin_Wuxia.glb"]["build"]["parts"]["bun"]["max"][1], 3)
    chibi_h = round(report["Chibi_Wuxia.glb"]["build"]["parts"]["bun"]["max"][1], 3)
    manifests = {
        "manifest-wuxia.json": {
            "bones": 65, "file": "Mannequin_Wuxia.glb", "height_m": adult_h,
            "license": "CC0 1.0 Universal",
            "name": "Mannequin Wuxia (Quaternius CC0 base + code-built wuxia outfit)",
            "source": "base: https://quaternius.itch.io/universal-animation-library-2"
                      " (Mannequin_F.glb, CC0); outfit: code-built original geometry"
                      " in samples/reference/build_wuxia_outfits.py (CC0)",
            "outfit": "wuxia", "base_file": "Mannequin_F.glb"},
        "manifest-chibi-wuxia.json": {
            "bones": 52, "file": "Chibi_Wuxia.glb", "height_m": chibi_h,
            "kind": "chibi", "license": "CC0 1.0 Universal",
            "name": "Chibi Wuxia (code-built chibi + code-built wuxia outfit)",
            "source": "code-built: samples/reference/build_chibi_mannequin.py +"
                      " build_wuxia_outfits.py (original procedural geometry,"
                      " no external assets)",
            "outfit": "wuxia", "base_file": "Chibi_Mannequin.glb"},
    }
    for fname, data in manifests.items():
        with open(os.path.join(HERE, fname), "w") as f:
            json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
        print("wrote", fname, data)

    if "--no-render" not in sys.argv:
        for cfg, title in ((ADULT, "Mannequin_Wuxia"), (CHIBI, "Chibi_Wuxia")):
            total_h = report[cfg["out"]]["check"]["bbox_total"]["max"][1]
            prefix = os.path.join(HERE, f".{title}_render")
            cmd = [BLENDER, "-b", "--python", os.path.abspath(__file__),
                   "--", "--blender-render",
                   os.path.join(HERE, cfg["out"]), prefix, str(total_h)]
            print("render:", " ".join(cmd))
            r = subprocess.run(cmd, capture_output=True, text=True, timeout=900)
            print(r.stdout[-2000:])
            if r.returncode != 0:
                print("BLENDER FAILED", r.returncode, r.stderr[-2000:])
                continue
            out_png = composite_preview(
                prefix, os.path.join(HERE, f"{title}_preview.png"), title)
            print("preview:", out_png, os.path.getsize(out_png), "bytes")
    with open(os.path.join(HERE, ".wuxia_report.json"), "w") as f:
        json.dump(report, f, indent=1, ensure_ascii=False)

if __name__ == "__main__":
    main()
