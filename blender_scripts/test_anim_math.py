"""Unit test phần toán animation thuần trong ts_ops.py — chạy bằng python3 thường, KHÔNG cần Blender/bpy.

    python3 blender_scripts/test_anim_math.py
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ts_ops as T  # noqa: E402  (bpy=None khi không có Blender)

PASS = FAIL = 0


def check(name, cond):
    global PASS, FAIL
    if cond:
        PASS += 1
        print("PASS", name)
    else:
        FAIL += 1
        print("FAIL", name)


def qz(deg):
    r = math.radians(deg) / 2
    return (math.cos(r), 0.0, 0.0, math.sin(r))  # Blender quaternion (w,x,y,z)


# quaternion flips + continuity
qs = [qz(0), qz(10), tuple(-x for x in qz(20)), qz(30)]
check("quat_flips đếm đảo dấu", T.quat_flips(qs) == 2)
fixed, cnt = T.fix_quat_continuity(qs)
check("fix_quat_continuity sửa hết đảo dấu", cnt == 1 and T.quat_flips(fixed) == 0)
check("quat_angle_deg 90 độ", abs(T.quat_angle_deg(qz(0), qz(90)) - 90) < 1e-6)
check("angular_series đều 10 độ", all(abs(a - 10) < 1e-6 for a in T.angular_series_deg([qz(0), qz(10), qz(20), qz(30)])))
check("jerk clip đều = 0", all(j < 1e-6 for j in T.jerk_series_deg([qz(0), qz(10), qz(20), qz(30)])))
check("jerk clip giật > 0", max(T.jerk_series_deg([qz(0), qz(30), qz(31), qz(61)])) > 20)
check("loop_seam khép = 0", T.loop_seam_deg([qz(0), qz(90), qz(0)]) < 1e-6)
check("loop_seam lệch 30", abs(T.loop_seam_deg([qz(0), qz(90), qz(30)]) - 30) < 1e-6)

# smooth / loop blend / detrend
sm = T.smooth_series([0, 0, 10, 0, 0], 1)
check("smooth_series giảm đỉnh", 0 < sm[2] < 10 and len(sm) == 5)
bl = T.blend_loop_series([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 3)
check("blend_loop_series key cuối = key đầu", abs(bl[-1] - 0) < 1e-9 and bl[0] == 0)
dt = T.detrend_series([0, 1, 2, 3, 4])
check("detrend_series bỏ trôi tuyến tính", all(abs(v) < 1e-9 for v in dt))
dt2 = T.detrend_series([0, 2, 2, 2, 4])
check("detrend_series giữ dao động, đầu=cuối", abs(dt2[0]) < 1e-9 and abs(dt2[-1]) < 1e-9 and dt2[1] > 0)

# root drift / ground / slide
d = T.root_drift([(0, 0, 1), (0.5, 0, 1), (1, 0, 1)])
check("root_drift đo trôi ngang", abs(d["drift"] - 1) < 1e-9 and abs(d["range"] - 1) < 1e-9)
g = T.ground_stats([0.1, -0.05, 0.2], 0.0)
check("ground_stats xuyên đất", abs(g["penetration"] - 0.05) < 1e-9 and g["float"] == 0)
g2 = T.ground_stats([0.3, 0.4], 0.0)
check("ground_stats lơ lửng", abs(g2["float"] - 0.3) < 1e-9 and g2["penetration"] == 0)
slide = T.foot_slide_pct([(0, 0, 0), (0.1, 0, 0), (0.2, 0, 0)], fps=30, ground_z=0, band=0.03, speed_thresh=0.25)
check("foot_slide_pct trượt 100%", slide == 100.0)
noslide = T.foot_slide_pct([(0, 0, 0), (0, 0, 0.2), (0, 0, 0)], fps=30, ground_z=0, band=0.03, speed_thresh=0.25)
check("foot_slide_pct chân nhấc không tính trượt", noslide == 0.0)
check("percentile p95", T.percentile(list(range(100)), 0.95) == 95)

# scoring
s0, i0 = T.score_animation({"nan": 0, "flips": 0, "penetration_pct": 0, "jerk_p95": 1, "max_ang": 10, "loop": True, "seam_deg": 0, "drift_pct": 0})
check("score clip sạch = 100, không lỗi", s0 == 100 and i0 == [])
s1, i1 = T.score_animation({"nan": 0, "flips": 5, "penetration_pct": 5, "jerk_p95": 12, "max_ang": 60, "loop": True, "seam_deg": 25, "drift_pct": 10})
check("score clip lỗi < 70 và liệt kê lỗi", s1 < 70 and len(i1) >= 5)

print("\n%d PASS / %d FAIL" % (PASS, FAIL))
sys.exit(1 if FAIL else 0)
