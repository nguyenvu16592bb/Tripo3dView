# Kiểm thử

## Đã kiểm thử khi build

Môi trường: Chrome headless (SwiftShader) cùng `backend/server.py` thật, file mẫu lấy từ three.js examples.

**Import**
- Soldier.glb: 49 xương, 4 clip.
- Xbot.glb: 67 xương, 7 clip.
- Samba Dancing.fbx: Mixamo FBX. FBXLoader tạo xương trùng; hệ thống đã lọc các xương này.
- pirouette.bvh: 57 xương, kiểu Daz.

**Rig và trọng số**
- Validator rig cho ra kết quả pass / warn / fail.
- Auto-rig trên một hình người dựng từ box: 23 xương, validator pass hết.
- Các thao tác trọng số chạy được: heatmap, normalize, limit, mirror, brush, undo.

**Retarget**
- Soldier Walk sang BoxMan: tư thế đúng.
- Samba sang Xbot.
- BVH pirouette sang BoxMan: tỉ lệ 0.01, vì đơn vị là cm.
- Tự retarget Walk lên chính Soldier: sai lệch khoảng 5 cm theo chiều đứng.

**Clip**
- Cắt, đảo, key +/−, làm mượt, loop, ground fix, continuity.
- Phân tích clip.
- Sequencer.

**Xuất file**
- GLB, GLTF, OBJ, STL, BVH, JSON.
- GLB với tên `mixamorig:` đọc lại được.
- BVH ghi ra rồi đọc lại bằng BVHLoader.
- BVH theo tên V2Fun.

**Khác**
- Mocap: chỉ thử bằng landmark tổng hợp (tay trái giơ, tay phải hạ, đầu gối gập), kết quả xương đi đúng hướng.
- Prop kiếm gắn vào RightHand.
- Lưu dự án vào IndexedDB, tải lại trang, mở dự án: đủ 9 clip.

**Backend**
- File API: upload, rename, duplicate, delete vào .trash. Chặn được đường dẫn `../`.
- Pipeline job Blender: chỉ chạy với **Blender giả**, tức một script stub. Phần này chỉ kiểm tra hàng đợi và HTTP, không chạy bpy thật.

## v1.3: đã kiểm thử thêm

**Hoà thượng Xưởng Rig**
- Trước khi sửa: 3 WARN (mesh có 11 956 đỉnh trùng, xương chi tiết thiếu, trọng số chân) và 1 WARN ở bài 14.
- Bấm "Sửa tất cả (an toàn)" rồi sửa bài 14, kết quả còn 12 PASS và 2 WARN:
  - Bài 7: 6 xương không có đỉnh, đó là ngón trỏ mới thêm, vì tay chibi kiểu găng nên không có hình học ngón trỏ riêng.
  - Bài 14: Kick giãn 2,64×, chỉ trên ngưỡng 2,6× một chút.
- Số xương từ 58 lên 77. Ngón tay đủ 15/15 mỗi bên, có 8 xương xoắn, hàm và mắt. IK 4 chi sai 0,00%.

**14 trạng thái**
- Hoà thượng 77 xương: kiểm tra cho 14/14 pass.
- File FBX 7300 có 14 clip: FBXLoader đọc lại đủ. `parse_fbx` của Blender đọc ra phiên bản 7300, 14 AnimationStack, 77 LimbNode.

**Các rig khác (chạy lab, sửa, chạy lại)**
- Soldier, Tripo walk, Meshy: không lỗi chương trình.
- Meshy vẫn còn FAIL ở bài 14: tóc và áo giãn khi Run/Attack, xuyên đất 5% khi Dead.
- Tripo vẫn còn FAIL ở bài 1: 6 cạnh non-manifold do file gốc.

**IK tương tác:** sai số 0 khi kéo đích nằm trong tầm với.

## v1.2: đã kiểm thử thêm
- 7 trạng thái chạy trên 4 rig: Hoà thượng Xưởng Rig (A-pose, chibi), Soldier (T-pose), Tripo walk, Meshy Lệnh Hồ Xung.
  - Kiểm tra 7 trạng thái cho 7/7 pass trên cả 4 rig: không NaN, quaternion liên tục, không rung, chạm đất, loop khép kín, bàn chân khoá.
- FBX 7300 của Hoà thượng với 7 trạng thái (3.27 MB):
  - FBXLoader đọc lại đủ 7 clip, đúng thời lượng.
  - `parse_fbx` của Blender đọc ra phiên bản 7300, 7 AnimationStack, 58 LimbNode.
- File mẫu Hoà thượng đã xuất lại ở định dạng 7300. Chạy lại phần đồng bộ: 10 pass, 2 warn, 0 fail.

## v1.1: đã kiểm thử thêm

**Bộ ghi FBX tích hợp**
- Xuất Soldier, HoaThuong4 (9 clip) và Hoà thượng của Xưởng Rig sang FBX, rồi đọc lại bằng FBXLoader:
  - số xương, số mesh, số clip đều đúng;
  - vị trí bàn tay khi đang chạy animation trùng 3 chữ số thập phân.
- Parser `parse_fbx.py` của Blender (`io_scene_fbx`, chạy không cần bpy) đọc được cả 4 file:
  - 3 file trên;
  - file đồng bộ: 58 LimbNode, 5 mesh, 158 Cluster, 177 AnimationCurve.

**Đồng bộ 4 nguồn**
- Chạy với các mẫu trong `samples/`: 10 pass, 2 warn (Meshy và ô Hunyuan không có animation).
- Tên xương Mixamo giữ nguyên 58/58. Cấu trúc cha-con giống hệt. Bind pose lệch 0.0000%. SHA-256 file chuẩn không đổi.
- File FBX đồng bộ (10 MB) đọc lại vẫn đạt đủ các kiểm tra trên.
- Thử đổi tên xương hoặc auto-rig trên khung đã khoá: bị chặn, có thông báo 🔒.
- Đã chụp ảnh 4 biến thể đang chạy clip Tripo. Kết quả:
  - Hoà thượng, Tripo mannequin và Meshy (Lệnh Hồ Xung): đúng tư thế.
  - Mesh auto-rig: méo ở khuỷu và gối.

**Mocap (landmark tổng hợp)**
- Thân: tay trái giơ lên, tay phải ngang ra, đúng.
- Ngón tay phải cong về phía trước.
- Root motion ra track `Hips.position`.
- Ghi được clip 28 track.

**Khác**
- Giảm poly còn 50% trên Soldier đã skin: skin weights được giữ, chạy clip Run vẫn biến dạng đúng.
- Làm mượt trọng số theo topo: chạy được.

## CHƯA kiểm thử

Máy build không có GPU, webcam, Internet tới CDN hay key API, nên các phần sau chưa được chạy thử (Blender thật 5.1.2 đã chạy cho `anim_qa`/`anim_fix`/`info`, xem mục cuối file):

- Các op còn lại của `blender_scripts/ts_ops.py` trong Blender thật (convert/merge_anims/decimate/remesh/uv_smart/bake_maps… chưa chạy hết). Tên tham số operator có thể khác giữa các bản Blender; script đã lọc kwargs theo RNA để giảm lỗi này.
- Kết nối Blender MCP addon (socket 9876).
- `mcp_server.py` với Claude Desktop.
- FBX của studio khi mở trong Blender, Unity hay Mixamo thật.
- Trợ lý dùng Claude API (`/api/ai/assist`).
- Hand và Face landmarker với camera thật.
- MediaPipe với webcam hoặc video thật.
- API Tripo, Meshy, Hunyuan. Endpoint viết theo tài liệu công khai và chưa gọi thật.
- Xuất USDZ.
- Simplify trên mesh lớn.
- Giao diện trên màn hình nhỏ.

## Tự kiểm tra với Blender thật

1. `BLENDER_PATH=... python backend/server.py`
2. Upload `model.fbx` và vài file anim Mixamo (Without Skin).
3. Tick model trước rồi tick các anim, chọn **Gộp nhiều FBX anim** và chạy.
4. Mở file `workspace/out/*_multiclip.fbx` trong viewport (nút 👁). Thư viện phải hiện đủ các clip.

## v1.3+: Animation QA (3DLabTools) + Python Blender — đã kiểm thử thêm

Môi trường: Chrome headless SwiftShader (`--enable-unsafe-swiftshader`) + backend thật cổng 8789, model mẫu Hoà thượng 58 xương, tạo 14 trạng thái rồi chạy Lab 15 bài.

- Lab 15 bài: **12 pass · 3 warn · 0 fail** (warn cũ: mesh đỉnh trùng, xương chi tiết, IK/FK). Bài 15 Animation **PASS**: 14/14 clip đạt ≥70, điểm TB **99/100**. Điểm từng clip: Idle/Walk/Run/Melee/Jump/Hit/Block/Crouch/Skill/Victory 100, Attack/Combo/Kick 99, Dead 90. Số đo mẫu: Walk trượt chân 25% frame (tại chỗ, không trừ điểm locomotion), tay Walk 0.25H / Run 0.56H, loop seam clip loop 0.04°, trôi gốc 0%H, lật quaternion 0, xuyên đất 0%H (Jump 0.81%H).
- Sửa animation trong trình duyệt: Dead 90→**100**, Attack 99→**100**, Combo 99→**100**, Kick 99→**100** (clip mới `_qa_fix`, gốc giữ nguyên); chạy lại bài 15 trên 18 clip: 18/18 đạt, TB 99/100.
- Export lại FBX 14 trạng thái sau sửa: **FBX 7300 thật** (header), 4.460.076 B, studio đọc lại đủ 14 clip đúng thời lượng. Chưa kiểm bằng FBX2glTF/Blender/Mixamo thật trong vòng này.
- Unit test toán Python: `python3 blender_scripts/test_anim_math.py` → **20 PASS / 0 FAIL** (không cần Blender).
- Blender Python UI (vòng trước): upload `tripo_walk.fbx` vào workspace, tick file, bấm "Test animation (Blender Python)" → hiện đúng **"chưa cấu hình Blender"** vì lúc đó backend chưa dò được Blender ngoài PATH; không có kết quả giả. Vòng sau đã vá và chạy thật, xem mục dưới.
- 0 lỗi JS (pageerror + console error) PC và 390px; điện thoại không tràn ngang (scrollW=390). Chưa thử điện thoại thật.

## v1.3+: anim_qa/anim_fix chạy Blender thật 5.1.2 (2026-12-20)

Môi trường: Blender **5.1.2** headless (`~/workspace/.blender/blender-5.1.2-linux-x64/blender`, ngoài PATH), lệnh `blender -b --factory-startup -noaudio --python-exit-code 3 -P blender_scripts/ts_ops.py -- job.json`.

- **Lỗi thật đầu tiên:** `anim_qa` chết với `'bpy_func' object has no attribute 'fcurves'` — Blender 5.1 layered action: `strip.channelbag` là *method* cần slot, `strip.channelbags` mới là collection (4.4 là property). Đã sửa `_iter_fcurves` xử lý cả hai; `scene_report` đếm fcurve qua cùng hàm.
- **Ground offset sai trục:** bản đầu cộng thẳng kênh `location.z` local của hips → Run còn xuyên đất 1,19%H. Đã sửa map hướng world +Z sang trục location local của hips (giữ scale armature trong ma trận).
- `samples/tripo_walk.fbx` (FBX 7400, 525.644 B): `anim_qa` → `Armature|Mocap` **100/100** (61 frame @30fps, 22 xương, 220 fcurve, 13.420 keyframe, flips 0, jerk p95 3,34, xuyên đất 0%H). `anim_fix` → **100→100**, file mới `tripo_walk_anim_fixed.fbx` 347.340 B, **FBX 7400** (Blender xuất mặc định 7400). Đọc lại: Blender import đủ 1 action; FBX2glTF 0.9.7 chuyển được, 22 joints + 1 animation.
- File 14 trạng thái sau sửa trong trình duyệt (`states-after-anim-fix.fbx`, FBX 7300, 4.460.076 B): `anim_qa` → Attack/Combo/Kick **99**, Dead **90**, Run **91** (loop seam 16,1°), 9 clip còn lại **100**. `anim_fix` → **14/14 clip 100/100** (smoothed 6.720 curve, loop-blend 2.400, bỏ trôi gốc 10 kênh, ground offset 0,0246; đổi lại float ~1,17%H ở đa số clip). File mới 7.881.356 B FBX 7400; Blender import lại đủ 14 action, FBX2glTF đủ **48 joints + 14 animation**. Lưu ý: tên clip bị cộng tiền tố `Armature|` mỗi vòng qua Blender (vd `Armature|Armature|Walk`) — hành vi xuất FBX của Blender, chưa xử lý.
- **Backend tự tìm Blender:** vá `find_blender()` dò thêm `~/workspace/.blender/*/blender`, `~/.blender/*/blender`, `~/blender*/blender`, `/opt/blender*/blender` (mới nhất theo version trong tên thư mục), giữ ưu tiên `BLENDER_PATH` > PATH (đã kiểm cả hai: đặt `BLENDER_PATH` tới 4.2.9 thì dùng 4.2.9). Chạy backend **không** đặt `BLENDER_PATH`: `/api/status` báo `blender: {path: …/blender-5.1.2-linux-x64/blender, version: 5.1.2}`; upload `tripo_walk.fbx` rồi gọi API `anim_qa` → done 100/100, `anim_fix` → done 100→100, output `out/tripo_walk_anim_fixed.fbx` 347.340 B. Server đã tắt sau kiểm.
- Unit test toán: `python3 blender_scripts/test_anim_math.py` → **20 PASS / 0 FAIL** sau sửa (không hồi quy).
- Chưa kiểm: điện thoại thật, Mixamo/3DLabTools thật với file sau sửa, các op Blender còn lại trên Blender thật. Chưa đẩy GitHub Pages.

## Kiểm chứng 2026-12-20 chiều (headless SwiftShader + Blender 5.1.2 thật)

- 41 clip áp + Animation QA + Blender anim_fix thật: người thật chuẩn QA TB 97,3 (trước sửa Crouch/airborne), chibi chuẩn 98,8, chibi võ hiệp 98,4 (thấp nhất RoundKick 84/Clap 88/Dead 90), Hoà thượng 98,9, Lệnh Hồ Xung 99,0; Blender sửa hầu hết clip lên 100, còn Roll/Dodge/Kick/Sprint 97–99 do jerk/xoay tối đa. 0 lỗi JS PC + 390px (scrollW=390).
- FBX thư viện header 7300 cả 4 nhân vật; FBX2glTF 0.9.7 đọc lại đủ 41 animation (người thật/chibi). Unit test python anim math 20 PASS.
- Smart Rig/Remap/Graph + Auto Gen Mocap test thật A–F: chibi+tripo_walk QA 94→tweak 95, người thật+BVH V2Fun tự xuất 78→sửa 90, Hoà thượng+Mixamo 95, chưa rig Smart Rig tự tạo 53 xương QA 97, video thiếu bản ghi dừng đúng bước Source báo rõ, freeze scale 0.01/rotation 90° + map c_* đúng. Chi tiết log ở ../check/ khi đóng gói local.
