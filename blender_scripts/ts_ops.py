"""
TRIPO 3D Studio — Blender operations (Blender 3.6 – 5.1; uses only public bpy operators.
anim_qa/anim_fix đã chạy thật trên Blender 5.1.2 headless 2026-12-20)

Headless:  blender -b --factory-startup -P ts_ops.py -- job.json
Addon   :  source is sent to the Blender MCP addon (execute_code) followed by run_addon('<json>')

job.json = {"op": "...", "inputs": [abs paths], "params": {...}, "out_dir": "...", "result_path": "..."}
Rules: input files are never overwritten — every op writes a NEW file into out_dir.
"""
import json, os, re, sys, time, traceback

try:
    import bpy
except ImportError:  # unit test phần toán thuần bằng python3 thường, không cần Blender
    bpy = None

MIXAMO = {
    "hips": "Hips", "spine": "Spine", "spine1": "Spine1", "spine2": "Spine2", "neck": "Neck", "head": "Head", "headTop": "HeadTop_End",
    "lShoulder": "LeftShoulder", "lArm": "LeftArm", "lForeArm": "LeftForeArm", "lHand": "LeftHand",
    "rShoulder": "RightShoulder", "rArm": "RightArm", "rForeArm": "RightForeArm", "rHand": "RightHand",
    "lUpLeg": "LeftUpLeg", "lLeg": "LeftLeg", "lFoot": "LeftFoot", "lToe": "LeftToeBase",
    "rUpLeg": "RightUpLeg", "rLeg": "RightLeg", "rFoot": "RightFoot", "rToe": "RightToeBase",
}
ALIAS = {
    "hips": ["hips", "pelvis", "root", "hip"], "spine": ["spine", "spine01", "abdomen", "spine001"], "spine1": ["spine1", "spine02", "chest", "spine002"],
    "spine2": ["spine2", "spine03", "upperchest", "spine3", "spine003"], "neck": ["neck", "neck01", "spine004"], "head": ["head", "spine006"], "headTop": ["headtopend", "headend", "headtop"],
    "lShoulder": ["leftshoulder", "claviclel", "shoulderl", "leftcollar"], "rShoulder": ["rightshoulder", "clavicler", "shoulderr", "rightcollar"],
    "lArm": ["leftarm", "upperarml", "leftupperarm"], "rArm": ["rightarm", "upperarmr", "rightupperarm"],
    "lForeArm": ["leftforearm", "lowerarml", "forearml", "leftlowerarm", "leftelbow"], "rForeArm": ["rightforearm", "lowerarmr", "forearmr", "rightlowerarm", "rightelbow"],
    "lHand": ["lefthand", "handl", "leftwrist"], "rHand": ["righthand", "handr", "rightwrist"],
    "lUpLeg": ["leftupleg", "thighl", "leftthigh", "leftupperleg", "lefthip"], "rUpLeg": ["rightupleg", "thighr", "rightthigh", "rightupperleg", "righthip"],
    "lLeg": ["leftleg", "calfl", "shinl", "leftlowerleg", "leftknee"], "rLeg": ["rightleg", "calfr", "shinr", "rightlowerleg", "rightknee"],
    "lFoot": ["leftfoot", "footl", "leftankle"], "rFoot": ["rightfoot", "footr", "rightankle"],
    "lToe": ["lefttoebase", "lefttoe", "balll", "toel"], "rToe": ["righttoebase", "righttoe", "ballr", "toer"],
}
NORM2CANON = {a: k for k, v in ALIAS.items() for a in v}


def norm(n):
    n = re.sub(r"^.*[:|]", "", n)
    n = re.sub(r"^mixamorig\d*_?", "", n, flags=re.I)
    n = re.sub(r"\.([lLrR])$", lambda m: "_" + m.group(1).lower(), n)
    return re.sub(r"[_\-.\s]", "", n.lower())


# ---------------------------------------------------------------- operator helpers
def call(opfunc, **kw):
    """Call an operator passing only the keyword args it supports in this Blender version."""
    try:
        props = opfunc.get_rna_type().properties.keys()
        kw = {k: v for k, v in kw.items() if k in props}
    except Exception:
        pass
    return opfunc(**kw)


def import_any(path):
    ext = os.path.splitext(path)[1].lower()
    before = set(bpy.data.objects)
    if ext == ".fbx":
        call(bpy.ops.import_scene.fbx, filepath=path, automatic_bone_orientation=False, ignore_leaf_bones=True)
    elif ext in (".glb", ".gltf"):
        call(bpy.ops.import_scene.gltf, filepath=path)
    elif ext == ".obj":
        (bpy.ops.wm.obj_import if hasattr(bpy.ops.wm, "obj_import") else bpy.ops.import_scene.obj)(filepath=path)
    elif ext == ".bvh":
        call(bpy.ops.import_anim.bvh, filepath=path, update_scene_fps=True, update_scene_duration=True, axis_forward="-Z", axis_up="Y", rotate_mode="NATIVE")
    elif ext in (".usd", ".usda", ".usdc", ".usdz"):
        bpy.ops.wm.usd_import(filepath=path)
    elif ext == ".stl":
        (bpy.ops.wm.stl_import if hasattr(bpy.ops.wm, "stl_import") else bpy.ops.import_mesh.stl)(filepath=path)
    elif ext == ".ply":
        (bpy.ops.wm.ply_import if hasattr(bpy.ops.wm, "ply_import") else bpy.ops.import_mesh.ply)(filepath=path)
    elif ext == ".dae":
        bpy.ops.wm.collada_import(filepath=path)
    elif ext == ".blend":
        with bpy.data.libraries.load(path, link=False) as (src, dst):
            dst.objects = src.objects
        for o in dst.objects:
            if o:
                bpy.context.scene.collection.objects.link(o)
    else:
        raise RuntimeError("không hỗ trợ import " + ext)
    return [o for o in bpy.data.objects if o not in before]


FBX_PRESETS = {
    "mixamo": dict(global_scale=1.0, apply_unit_scale=True, apply_scale_options="FBX_SCALE_NONE", axis_forward="-Z", axis_up="Y", add_leaf_bones=False, primary_bone_axis="Y", secondary_bone_axis="X", armature_nodetype="NULL"),
    "unity": dict(global_scale=1.0, apply_unit_scale=True, apply_scale_options="FBX_SCALE_ALL", axis_forward="-Z", axis_up="Y", add_leaf_bones=False),
    "unreal": dict(global_scale=1.0, apply_unit_scale=True, apply_scale_options="FBX_SCALE_NONE", axis_forward="-Y", axis_up="Z", add_leaf_bones=False),
    "blender": dict(global_scale=1.0, apply_unit_scale=True, add_leaf_bones=False),
}


def export_any(path, preset="mixamo", all_actions=True, global_scale=None):
    ext = os.path.splitext(path)[1].lower()
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if ext == ".fbx":
        kw = dict(FBX_PRESETS.get(preset, FBX_PRESETS["mixamo"]))
        if global_scale:
            kw["global_scale"] = float(global_scale)
        call(bpy.ops.export_scene.fbx, filepath=path, use_selection=False, object_types={"ARMATURE", "MESH", "EMPTY", "OTHER"}, bake_anim=True,
             bake_anim_use_all_actions=all_actions, bake_anim_use_nla_strips=False, bake_anim_force_startend_keying=True, bake_anim_simplify_factor=0.0, path_mode="COPY", embed_textures=True, **kw)
    elif ext in (".glb", ".gltf"):
        call(bpy.ops.export_scene.gltf, filepath=path, export_format="GLB" if ext == ".glb" else "GLTF_SEPARATE", export_animations=True,
             export_animation_mode="ACTIONS", export_nla_strips=True, export_skins=True, export_yup=True)
    elif ext == ".obj":
        (bpy.ops.wm.obj_export if hasattr(bpy.ops.wm, "obj_export") else bpy.ops.export_scene.obj)(filepath=path)
    elif ext == ".usdz" or ext == ".usd":
        bpy.ops.wm.usd_export(filepath=path)
    elif ext == ".bvh":
        arm = first_armature()
        if not arm:
            raise RuntimeError("không có armature để xuất BVH")
        select_only(arm)
        act = arm.animation_data.action if arm.animation_data else None
        fr = act.frame_range if act else (1, 1)
        call(bpy.ops.export_anim.bvh, filepath=path, frame_start=int(fr[0]), frame_end=int(fr[1]), rotate_mode="NATIVE", root_transform_only=False)
    elif ext == ".blend":
        bpy.ops.wm.save_as_mainfile(filepath=path, copy=True)
    else:
        raise RuntimeError("không hỗ trợ export " + ext)
    return path


def first_armature():
    for o in bpy.context.scene.objects:
        if o.type == "ARMATURE":
            return o
    return None


def select_only(ob):
    for o in bpy.context.scene.objects:
        o.select_set(False)
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob


def out_path(spec, src, suffix, ext):
    base = os.path.splitext(os.path.basename(src))[0] if src else "scene"
    d = spec["out_dir"]
    p = os.path.join(d, "%s_%s.%s" % (base, suffix, ext))
    i = 1
    while os.path.exists(p):
        p = os.path.join(d, "%s_%s_%d.%s" % (base, suffix, i, ext))
        i += 1
    return p


def scene_report():
    rep = {"objects": [], "armatures": [], "actions": [], "meshes": [], "fps": bpy.context.scene.render.fps}
    for o in bpy.context.scene.objects:
        rep["objects"].append({"name": o.name, "type": o.type, "scale": [round(x, 4) for x in o.scale], "rotation": [round(x, 4) for x in o.rotation_euler]})
        if o.type == "ARMATURE":
            names = [b.name for b in o.data.bones]
            canon = {NORM2CANON.get(norm(n)) for n in names} - {None}
            rep["armatures"].append({"name": o.name, "bones": len(names), "bone_names": names[:300], "humanoid_matched": len(canon), "action": o.animation_data.action.name if o.animation_data and o.animation_data.action else None})
        if o.type == "MESH":
            me = o.data
            rep["meshes"].append({"name": o.name, "verts": len(me.vertices), "faces": len(me.polygons), "vertex_groups": len(o.vertex_groups), "uv_layers": len(me.uv_layers), "materials": len(me.materials)})
    for a in bpy.data.actions:
        rep["actions"].append({"name": a.name, "frames": [round(a.frame_range[0], 2), round(a.frame_range[1], 2)], "fcurves": len(_iter_fcurves(a))})
    return rep


def remove_objects(objs):
    for o in list(objs):
        if o.name in bpy.data.objects:
            bpy.data.objects.remove(o, do_unlink=True)


def rename_to_mixamo():
    n = 0
    for arm in [o for o in bpy.context.scene.objects if o.type == "ARMATURE"]:
        used = set()
        for b in arm.data.bones:
            c = NORM2CANON.get(norm(b.name))
            new = "mixamorig:" + (MIXAMO[c] if c and c not in used else re.sub(r"^.*[:|]", "", b.name))
            if c:
                used.add(c)
            if b.name != new:
                b.name = new  # Blender also renames vertex groups + action fcurve paths
                n += 1
    return n


def apply_modifier_first(ob, mod):
    with bpy.context.temp_override(object=ob, active_object=ob, selected_objects=[ob], selected_editable_objects=[ob]):
        bpy.ops.object.modifier_move_to_index(modifier=mod.name, index=0)
        bpy.ops.object.modifier_apply(modifier=mod.name)


# ---------------------------------------------------------------- animation QA math (pure python, no bpy)
# Phần toán thuần tách riêng để unit test bằng python3 thường (blender_scripts/test_anim_math.py).
import math as _math


def quat_dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def quat_norm(q):
    n = _math.sqrt(sum(x * x for x in q)) or 1.0
    return tuple(x / n for x in q)


def quat_flips(quats):
    """Số lần đảo dấu quaternion giữa 2 key kề nhau (dot < 0)."""
    return sum(1 for i in range(1, len(quats)) if quat_dot(quats[i], quats[i - 1]) < 0)


def fix_quat_continuity(quats):
    """Lật dấu các quaternion bị đảo để dot với key trước >= 0. Trả (list_mới, số_lần_sửa)."""
    out, fixed = [], 0
    for q in quats:
        q = tuple(q)
        if out and quat_dot(q, out[-1]) < 0:
            q = tuple(-x for x in q)
            fixed += 1
        out.append(q)
    return out, fixed


def quat_angle_deg(a, b):
    d = min(1.0, abs(quat_dot(quat_norm(a), quat_norm(b))))
    return 2.0 * _math.degrees(_math.acos(d))


def angular_series_deg(quats):
    """Góc xoay mỗi frame (độ) giữa các quaternion kề nhau."""
    return [quat_angle_deg(quats[i - 1], quats[i]) for i in range(1, len(quats))]


def jerk_series_deg(quats):
    """Jerk góc: thay đổi của vận tốc góc mỗi frame (độ/frame^2), xấp xỉ bằng hiệu góc kề."""
    ang = angular_series_deg(quats)
    return [abs(ang[i] - ang[i - 1]) for i in range(1, len(ang))]


def percentile(values, p):
    if not values:
        return 0.0
    v = sorted(values)
    return v[min(len(v) - 1, int(len(v) * p))]


def smooth_series(values, window=1):
    """Làm mượt moving-average có trọng số tam giác, giữ nguyên độ dài."""
    n = len(values)
    if n < 3 or window < 1:
        return list(values)
    out = []
    for i in range(n):
        acc, wsum = 0.0, 0.0
        for k in range(-window, window + 1):
            j = min(n - 1, max(0, i + k))
            w = window + 1 - abs(k)
            acc += values[j] * w
            wsum += w
        out.append(acc / wsum)
    return out


def loop_seam_deg(quats):
    if len(quats) < 2:
        return 0.0
    return quat_angle_deg(quats[0], quats[-1])


def blend_loop_series(values, frames=6):
    """Khép loop cho 1 kênh số: blend `frames` key cuối về giá trị key đầu."""
    out = list(values)
    n = len(out)
    if n < frames + 2:
        return out
    first = out[0]
    for k in range(frames):
        i = n - frames + k
        a = (k + 1) / frames
        out[i] = out[i] * (1 - a) + first * a
    return out


def root_drift(positions):
    """positions: [(x,y,z)...] world. Trả trôi ngang đầu→cuối + biên độ ngang."""
    if len(positions) < 2:
        return {"drift": 0.0, "range": 0.0}
    a, b = positions[0], positions[-1]
    xs = [p[0] for p in positions]
    ys = [p[1] for p in positions]
    return {
        "drift": _math.hypot(b[0] - a[0], b[1] - a[1]),
        "range": _math.hypot(max(xs) - min(xs), max(ys) - min(ys)),
    }


def detrend_series(values):
    """Bỏ xu hướng tuyến tính đầu→cuối (bỏ trôi gốc 1 kênh), giữ dao động quanh điểm đầu."""
    n = len(values)
    if n < 2:
        return list(values)
    a, b = values[0], values[-1]
    return [v - (b - a) * (i / (n - 1)) for i, v in enumerate(values)]


def ground_stats(foot_zs, ground_z=0.0):
    """foot_zs: cao độ chân thấp nhất mỗi frame (Blender Z-up)."""
    if not foot_zs:
        return {"penetration": 0.0, "float": 0.0, "min_z": 0.0}
    mn = min(foot_zs)
    return {"penetration": max(0.0, ground_z - mn), "float": max(0.0, mn - ground_z), "min_z": mn}


def foot_slide_pct(positions, fps, ground_z, band, speed_thresh):
    """% frame chân chạm đất (z trong band trên mặt đất) mà vẫn trượt ngang nhanh hơn ngưỡng."""
    if len(positions) < 2:
        return 0.0
    slide = 0
    for i in range(1, len(positions)):
        a, b = positions[i - 1], positions[i]
        if a[2] < ground_z + band and b[2] < ground_z + band:
            if _math.hypot(b[0] - a[0], b[1] - a[1]) * fps > speed_thresh:
                slide += 1
    return 100.0 * slide / (len(positions) - 1)


def score_animation(m):
    """Chấm điểm 0–100 từ metrics (cùng thang với bài 15 trong trình duyệt, PASS >= 70)."""
    score, issues = 100.0, []
    if m.get("nan"):
        score -= 40
        issues.append("%d giá trị NaN" % m["nan"])
    if m.get("flips"):
        score -= min(15, 3 + m["flips"])
        issues.append("lật quaternion x%d" % m["flips"])
    pen = m.get("penetration_pct", 0)
    if pen > 1:
        score -= min(20, pen * 2)
        issues.append("chân xuyên đất %.2f%%H" % pen)
    if m.get("jerk_p95", 0) > 6:
        score -= min(15, (m["jerk_p95"] - 6) * 1.2)
        issues.append("giật jerk p95 %.2f" % m["jerk_p95"])
    if m.get("max_ang", 0) > 45:
        score -= min(10, (m["max_ang"] - 45) * 0.3)
        issues.append("xoay tối đa %.1f do/frame" % m["max_ang"])
    if m.get("loop") and m.get("seam_deg", 0) > 5:
        score -= min(15, (m["seam_deg"] - 5) * 0.8)
        issues.append("loop seam %.1f do" % m["seam_deg"])
    if m.get("loop") and m.get("drift_pct", 0) > 3:
        score -= min(12, m["drift_pct"] - 3)
        issues.append("trôi gốc %.2f%%H" % m["drift_pct"])
    return max(0, min(100, round(score))), issues


# ---------------------------------------------------------------- animation QA / fix (bpy)
def _iter_fcurves(action):
    """F-Curves của action, tương thích cả legacy và layered action (Blender 4.4+).

    Blender 5.1 (đã chạy thật): strip.channelbag là *method* cần slot
    (strip.channelbag(slot)), còn strip.channelbags là collection các bag.
    Blender 4.4: strip.channelbag là property. Xử lý cả hai.
    """
    fcs = getattr(action, "fcurves", None)
    if fcs:
        return list(fcs)
    out = []
    for layer in getattr(action, "layers", []) or []:
        for strip in getattr(layer, "strips", []) or []:
            bags = []
            cbs = getattr(strip, "channelbags", None)
            if cbs:
                bags = list(cbs)
            else:
                bag = getattr(strip, "channelbag", None)
                if callable(bag):
                    for slot in getattr(action, "slots", []) or []:
                        try:
                            b = bag(slot)
                        except Exception:
                            b = None
                        if b is not None:
                            bags.append(b)
                elif bag is not None:
                    bags = [bag]
            for bag in bags:
                out.extend(list(getattr(bag, "fcurves", []) or []))
    return out


def _canon_bone(arm, key):
    for b in arm.data.bones:
        if NORM2CANON.get(norm(b.name)) == key:
            return b.name
    return None


def anim_qa_report():
    """Đọc mọi action trên armature đầu tiên, đo chất lượng animation, trả dict JSON."""
    arm = first_armature()
    if not arm:
        raise RuntimeError("không có armature để test animation")
    if arm.animation_data is None:
        arm.animation_data_create()
    scene = bpy.context.scene
    fps = scene.render.fps / max(1, scene.render.fps_base)
    # chiều cao ước lượng từ rest pose (Z-up)
    zs = [(arm.matrix_world @ b.head_local).z for b in arm.data.bones] + [(arm.matrix_world @ b.tail_local).z for b in arm.data.bones]
    height = (max(zs) - min(zs)) if zs else 1.0
    height = height or 1.0
    foot_names = [n for n in (_canon_bone(arm, k) for k in ("lFoot", "rFoot", "lToe", "rToe")) if n]
    hips_name = _canon_bone(arm, "hips")
    rest_foot_z = min([(arm.matrix_world @ arm.data.bones[n].head_local).z for n in foot_names], default=0.0)
    actions = []
    for act in bpy.data.actions:
        arm.animation_data.action = act
        f0, f1 = int(act.frame_range[0]), int(act.frame_range[1])
        fcs = _iter_fcurves(act)
        keys = sum(len(fc.keyframe_points) for fc in fcs)
        nan = 0
        for fc in fcs:
            for kp in fc.keyframe_points:
                if not _math.isfinite(kp.co[1]):
                    nan += 1
        # lật quaternion theo fcurve (nhóm 4 kênh rotation_quaternion)
        flips = 0
        by_path = {}
        for fc in fcs:
            if fc.data_path.endswith("rotation_quaternion"):
                by_path.setdefault(fc.data_path, {})[fc.array_index] = fc
        for chans in by_path.values():
            if len(chans) < 4:
                continue
            n = min(len(chans[i].keyframe_points) for i in range(4))
            quats = [tuple(chans[i].keyframe_points[k].co[1] for i in range(4)) for k in range(n)]
            flips += quat_flips(quats)
        # lấy mẫu pose world mỗi frame
        foot_zs, foot_pos, hips_pos = [], {n: [] for n in foot_names}, []
        bone_quats = {}
        for fr in range(f0, f1 + 1):
            scene.frame_set(fr)
            bpy.context.view_layer.update()
            for pb in arm.pose.bones:
                bone_quats.setdefault(pb.name, []).append(tuple(pb.matrix_basis.to_quaternion()))
            zs_now = []
            for n in foot_names:
                p = arm.matrix_world @ arm.pose.bones[n].head
                foot_pos[n].append((p.x, p.y, p.z))
                zs_now.append(p.z)
            if zs_now:
                foot_zs.append(min(zs_now))
            if hips_name:
                p = arm.matrix_world @ arm.pose.bones[hips_name].head
                hips_pos.append((p.x, p.y, p.z))
        max_ang, jerks, seam = 0.0, [], 0.0
        for quats in bone_quats.values():
            ang = angular_series_deg(quats)
            if ang:
                max_ang = max(max_ang, max(ang))
            jerks.extend(jerk_series_deg(quats))
            seam = max(seam, loop_seam_deg(quats))
        g = ground_stats(foot_zs, rest_foot_z)
        drift = root_drift(hips_pos)
        slide = max([foot_slide_pct(foot_pos[n], fps, rest_foot_z, 0.03 * height, 0.25 * height) for n in foot_names], default=0.0)
        is_loop = bool(re.search(r"idle|walk|run|block|crouch", act.name, re.I))
        m = {
            "name": act.name, "frames": max(0, f1 - f0 + 1), "frame_range": [f0, f1], "fps": round(fps, 2),
            "fcurves": len(fcs), "keyframes": keys, "nan": nan, "flips": flips,
            "max_ang": round(max_ang, 2), "jerk_p95": round(percentile(jerks, 0.95), 2),
            "seam_deg": round(seam, 2), "loop": is_loop,
            "penetration_pct": round(100.0 * g["penetration"] / height, 2),
            "float_pct": round(100.0 * g["float"] / height, 2),
            "slide_pct": round(slide, 2),
            "drift_pct": round(100.0 * drift["drift"] / height, 2),
            "drift_range_pct": round(100.0 * drift["range"] / height, 2),
        }
        m["score"], m["issues"] = score_animation(m)
        actions.append(m)
    return {"armature": arm.name, "bones": len(arm.data.bones), "height": round(height, 3), "actions": actions}


def anim_fix_all(params):
    """Sửa mọi action tại chỗ trong scene (file xuất là file MỚI, gốc không đổi). Trả thống kê sửa."""
    arm = first_armature()
    if not arm:
        raise RuntimeError("không có armature để sửa animation")
    smooth_w = int(params.get("smooth", 1))
    loop_mode = str(params.get("loop", "auto"))
    stats = {"quat_fixed": 0, "smoothed_curves": 0, "loop_blended": 0, "drift_removed": 0, "ground_offset": 0.0}
    hips_name = _canon_bone(arm, "hips")
    for act in bpy.data.actions:
        fcs = _iter_fcurves(act)
        is_loop = loop_mode == "1" or (loop_mode == "auto" and bool(re.search(r"idle|walk|run|block|crouch", act.name, re.I)))
        # 1) quaternion continuity theo nhóm 4 kênh
        by_path = {}
        for fc in fcs:
            if fc.data_path.endswith("rotation_quaternion"):
                by_path.setdefault(fc.data_path, {})[fc.array_index] = fc
        for chans in by_path.values():
            if len(chans) < 4:
                continue
            n = min(len(chans[i].keyframe_points) for i in range(4))
            quats = [tuple(chans[i].keyframe_points[k].co[1] for i in range(4)) for k in range(n)]
            fixed, cnt = fix_quat_continuity(quats)
            if cnt:
                stats["quat_fixed"] += cnt
                for k in range(n):
                    for i in range(4):
                        chans[i].keyframe_points[k].co[1] = fixed[k][i]
        # 2) làm mượt fcurve + 3) khép loop
        for fc in fcs:
            kps = fc.keyframe_points
            if len(kps) < 3:
                continue
            vals = [kp.co[1] for kp in kps]
            if smooth_w > 0:
                vals = smooth_series(vals, smooth_w)
                stats["smoothed_curves"] += 1
            if is_loop:
                vals = blend_loop_series(vals, 6)
                stats["loop_blended"] += 1
            for kp, v in zip(kps, vals):
                kp.co[1] = v
            fc.update()
        # 4) bỏ trôi gốc ngang cho clip tại chỗ (loop): detrend kênh location x/y của hips
        if is_loop and hips_name:
            for fc in fcs:
                if fc.data_path == 'pose.bones["%s"].location' % hips_name and fc.array_index in (0, 1) and len(fc.keyframe_points) >= 2:
                    vals = detrend_series([kp.co[1] for kp in fc.keyframe_points])
                    for kp, v in zip(fc.keyframe_points, vals):
                        kp.co[1] = v
                    fc.update()
                    stats["drift_removed"] += 1
    # 5) ground offset: nâng toàn bộ theo mức xuyên đất đo được.
    # Kênh location của pose bone nằm trong trục local của xương rest, KHÔNG phải
    # trục world: map hướng world +Z sang trục location của hips rồi mới cộng
    # (cộng thẳng vào kênh z local có thể đẩy ngang/xuống tuỳ hướng xương).
    rep = anim_qa_report()
    worst_pen = max([a["penetration_pct"] for a in rep["actions"]], default=0.0)
    if worst_pen > 1 and hips_name:
        from mathutils import Vector
        dy = worst_pen / 100.0 * rep["height"]
        bone = arm.data.bones[hips_name]
        # giữ nguyên scale trong ma trận: delta ra đúng đơn vị location local
        m = (arm.matrix_world @ bone.matrix_local).to_3x3()
        delta = m.inverted() @ Vector((0.0, 0.0, dy))
        for act in bpy.data.actions:
            for fc in _iter_fcurves(act):
                if fc.data_path == 'pose.bones["%s"].location' % hips_name and fc.array_index in (0, 1, 2):
                    d = delta[fc.array_index]
                    if abs(d) < 1e-9:
                        continue
                    for kp in fc.keyframe_points:
                        kp.co[1] += d
                    fc.update()
        stats["ground_offset"] = round(dy, 4)
    return stats


# ---------------------------------------------------------------- operations
def op_run(spec):
    op, P, ins = spec["op"], spec.get("params") or {}, spec.get("inputs") or []
    src = ins[0] if ins else None
    outs, msg, extra = [], "", {}
    to = (P.get("to") or "").lower()

    def load_first():
        if not src:
            raise RuntimeError("thiếu file đầu vào")
        import_any(src)

    def default_ext():
        e = os.path.splitext(src)[1][1:].lower() if src else "fbx"
        return to or (e if e in ("fbx", "glb", "gltf", "obj", "blend") else "fbx")

    if op == "info":
        load_first(); extra["report"] = scene_report(); msg = "đã đọc thông tin"
    elif op == "list_actions":
        load_first(); extra["report"] = {"actions": scene_report()["actions"]}; msg = "%d action" % len(bpy.data.actions)
    elif op == "convert":
        load_first(); to = to or "fbx"
        outs.append(export_any(out_path(spec, src, "conv", to), P.get("preset", "mixamo"))); msg = "đã chuyển sang " + to.upper()
    elif op == "mixamo_rename":
        load_first(); n = rename_to_mixamo()
        outs.append(export_any(out_path(spec, src, "mixamorig", default_ext()), "mixamo")); msg = "đổi tên %d xương" % n
    elif op == "merge_anims":
        if len(ins) < 2:
            raise RuntimeError("cần model gốc + ít nhất 1 file anim")
        import_any(ins[0])
        base_arm = first_armature()
        if not base_arm:
            raise RuntimeError("file gốc không có armature")
        if base_arm.animation_data is None:
            base_arm.animation_data_create()
        names = []
        for p in ins[1:]:
            before_act = set(bpy.data.actions)
            new_objs = import_any(p)
            acts = [a for a in bpy.data.actions if a not in before_act]
            stem = os.path.splitext(os.path.basename(p))[0]
            for i, a in enumerate(acts):
                a.name = stem if len(acts) == 1 else "%s_%d" % (stem, i)
                a.use_fake_user = True
                names.append(a.name)
            remove_objects(new_objs)
        if names:
            base_arm.animation_data.action = bpy.data.actions[names[0]]
        outs.append(export_any(out_path(spec, ins[0], "multiclip", "fbx"), "mixamo", all_actions=True))
        msg = "gộp %d clip: %s" % (len(names), ", ".join(names))
    elif op == "strip_mesh":
        load_first(); remove_objects([o for o in bpy.context.scene.objects if o.type == "MESH"])
        outs.append(export_any(out_path(spec, src, "anim_only", "fbx"), "mixamo")); msg = "đã bỏ mesh"
    elif op == "rename_action":
        load_first(); a = bpy.data.actions.get(P.get("old", ""))
        if not a:
            raise RuntimeError("không có action '%s'. Có: %s" % (P.get("old"), [x.name for x in bpy.data.actions]))
        a.name = P.get("new") or a.name
        outs.append(export_any(out_path(spec, src, "renamed", default_ext()), "mixamo")); msg = "đổi tên action → " + a.name
    elif op == "delete_action":
        load_first(); a = bpy.data.actions.get(P.get("name", ""))
        if not a:
            raise RuntimeError("không có action '%s'. Có: %s" % (P.get("name"), [x.name for x in bpy.data.actions]))
        for o in bpy.context.scene.objects:
            if o.animation_data and o.animation_data.action == a:
                o.animation_data.action = None
        bpy.data.actions.remove(a)
        outs.append(export_any(out_path(spec, src, "noaction", default_ext()), "mixamo")); msg = "đã xoá action"
    elif op == "apply_transforms":
        load_first()
        for o in bpy.context.scene.objects:
            o.select_set(o.type in ("MESH", "ARMATURE"))
        bpy.context.view_layer.objects.active = first_armature() or next(iter(bpy.context.scene.objects), None)
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
        outs.append(export_any(out_path(spec, src, "applied", default_ext()), "mixamo"))
        msg = "đã apply rotation/scale (kiểm tra lại animation location nếu armature có scale)"
    elif op == "rescale":
        load_first(); k = float(P.get("scale", 1))
        for o in bpy.context.scene.objects:
            if o.parent is None:
                o.scale = [s * k for s in o.scale]
        outs.append(export_any(out_path(spec, src, "x%g" % k, default_ext()), "mixamo")); msg = "scale x%g" % k
    elif op == "set_fps":
        load_first(); bpy.context.scene.render.fps = int(P.get("fps", 30))
        outs.append(export_any(out_path(spec, src, "%sfps" % P.get("fps", 30), default_ext()), "mixamo")); msg = "fps = %s" % P.get("fps")
    elif op == "decimate":
        load_first(); r = float(P.get("ratio", 0.5)); before = after = 0
        for o in [o for o in bpy.context.scene.objects if o.type == "MESH"]:
            before += len(o.data.polygons)
            m = o.modifiers.new("TS_Decimate", "DECIMATE"); m.ratio = r
            apply_modifier_first(o, m)
            after += len(o.data.polygons)
        outs.append(export_any(out_path(spec, src, "dec%d" % int(r * 100), default_ext()), "mixamo")); msg = "faces %d → %d (vertex groups giữ nguyên)" % (before, after)
    elif op == "remesh":
        load_first(); n = int(P.get("faces", 5000)); warn = []
        for o in [o for o in bpy.context.scene.objects if o.type == "MESH"]:
            if o.vertex_groups:
                warn.append(o.name)
            with bpy.context.temp_override(object=o, active_object=o, selected_objects=[o]):
                bpy.ops.object.quadriflow_remesh(target_faces=n)
        outs.append(export_any(out_path(spec, src, "quad", to or "glb"), "mixamo"))
        msg = "QuadriFlow %d faces" % n + (" — CẢNH BÁO mất skin weights trên: %s (cần rig lại)" % warn if warn else "")
    elif op == "uv_smart":
        load_first()
        for o in [o for o in bpy.context.scene.objects if o.type == "MESH"]:
            select_only(o)
            bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.select_all(action="SELECT")
            bpy.ops.uv.smart_project(); bpy.ops.object.mode_set(mode="OBJECT")
        outs.append(export_any(out_path(spec, src, "uv", to or "glb"), "mixamo")); msg = "Smart UV xong"
    elif op == "bake_maps":
        load_first(); size = int(P.get("size", 1024)); maps = [m.strip() for m in str(P.get("maps", "ao")).split(",") if m.strip()]
        bpy.context.scene.render.engine = "CYCLES"; bpy.context.scene.cycles.samples = 32
        meshes = [o for o in bpy.context.scene.objects if o.type == "MESH" and o.data.uv_layers]
        if not meshes:
            raise RuntimeError("không có mesh có UV (chạy uv_smart trước)")
        for kind in maps:
            img = bpy.data.images.new("TS_%s" % kind, size, size)
            for o in meshes:
                if not o.data.materials:
                    o.data.materials.append(bpy.data.materials.new("TS_mat"))
                for mat in o.data.materials:
                    mat.use_nodes = True
                    nd = mat.node_tree.nodes.new("ShaderNodeTexImage"); nd.image = img; mat.node_tree.nodes.active = nd
            for o in meshes:
                o.select_set(True)
            bpy.context.view_layer.objects.active = meshes[0]
            bpy.ops.object.bake(type="AO" if kind == "ao" else "NORMAL", use_clear=True, margin=4)
            p = out_path(spec, src, "bake_" + kind, "png"); img.filepath_raw = p; img.file_format = "PNG"; img.save(); outs.append(p)
        msg = "đã bake: " + ", ".join(maps)
    elif op == "bvh_to_fbx":
        load_first()
        if str(P.get("mixamo", "1")) == "1":
            rename_to_mixamo()
        outs.append(export_any(out_path(spec, src, "from_bvh", "fbx"), "mixamo")); msg = "BVH → FBX"
    elif op == "anim_qa":
        load_first(); extra["report"] = anim_qa_report()
        acts = extra["report"]["actions"]
        msg = "Test animation: " + (", ".join("%s %d/100" % (a["name"], a["score"]) for a in acts) or "không có action")
    elif op == "anim_fix":
        load_first()
        before = anim_qa_report()
        stats = anim_fix_all(P)
        after = anim_qa_report()
        extra["report"] = {"before": before, "after": after, "fix_stats": stats, "actions": after["actions"]}
        outs.append(export_any(out_path(spec, src, "anim_fixed", default_ext()), "mixamo"))
        msg = "Sửa animation xong (file mới, gốc giữ nguyên): " + ", ".join(
            "%s %d→%d/100" % (b["name"], b["score"], a["score"]) for b, a in zip(before["actions"], after["actions"]))
    elif op == "fbx_to_bvh":
        load_first(); outs.append(export_any(out_path(spec, src, "mocap", "bvh"))); msg = "FBX → BVH"
    else:
        raise RuntimeError("op không hỗ trợ ở chế độ headless: " + op)
    return {"ok": True, "message": msg, "outputs": outs, **extra}


def op_addon(spec):
    """Ops that act on the user's OPEN Blender scene (never wipe it)."""
    op, P, ins = spec["op"], spec.get("params") or {}, spec.get("inputs") or []
    if op == "addon_import":
        objs = import_any(ins[0]); return {"ok": True, "message": "đã import %d object vào scene đang mở" % len(objs), "outputs": []}
    if op == "addon_export":
        p = os.path.join(spec["out_dir"], "%s.%s" % (re.sub(r"[^\w\-]+", "_", P.get("name", "from_blender")), P.get("to", "fbx")))
        i = 1
        while os.path.exists(p):
            p = os.path.join(spec["out_dir"], "%s_%d.%s" % (P.get("name", "from_blender"), i, P.get("to", "fbx"))); i += 1
        return {"ok": True, "message": "đã xuất scene", "outputs": [export_any(p, "mixamo")]}
    if op in ("info", "scene_info"):
        return {"ok": True, "message": "scene info", "outputs": [], "report": scene_report()}
    return {"ok": False, "error": "Op '%s' cần Blender headless (BLENDER_PATH) để không phá scene đang mở trong Blender." % op}


def run_addon(spec_json):
    spec = json.loads(spec_json)
    try:
        res = op_addon(spec)
    except Exception as e:
        res = {"ok": False, "error": "%s\n%s" % (e, traceback.format_exc()[-1500:])}
    print("TS_RESULT:" + json.dumps(res))


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    with open(argv[0], encoding="utf-8") as f:
        spec = json.load(f)
    t0 = time.time()
    try:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        res = op_run(spec)
    except Exception as e:
        traceback.print_exc()
        res = {"ok": False, "error": str(e)}
    res["seconds"] = round(time.time() - t0, 2)
    res["blender"] = bpy.app.version_string
    with open(spec["result_path"], "w", encoding="utf-8") as f:
        json.dump(res, f, ensure_ascii=False)
    print("TS_RESULT:" + json.dumps(res, ensure_ascii=False))


if __name__ == "__main__" and "--" in sys.argv:
    main()
