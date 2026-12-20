# Kiến trúc

```
index.html, css/studio.css   Giao diện tối 16:9 theo ảnh mẫu: toolbar tab, panel trái/phải, viewport, timeline
js/core.js       State S, event bus, log/Error Log, history (undo/redo), job queue, modal, IndexedDB
js/bones.js      Quy ước tên (Mixamo, Tripo, V2Fun/BVH, Hunyuan/UE, Blender, SMPL, Daz), auto-map, phân loại màu, validator rig
js/viewport.js   Renderer, Orbit/TransformControls, gizmo trục, chế độ hiển thị (solid/wire/xray/skeleton/weight/normal/uv), bone viz màu, picking, stats
js/model.js      Loader (GLB/GLTF/FBX/OBJ/BVH/DAE/STL/PLY), exporter (GLB/GLTF/OBJ/STL/USDZ), BVH writer, auto-rig heuristic,
                 trọng số (normalize/limit/mirror/brush), weld, simplify, chiếu UV, đổi tên xương + track
js/anim.js       Thư viện clip, mixer, playback, sequencer crossfade, cắt/đảo/tốc độ/key, phân tích, sửa lỗi, retarget, timeline canvas
js/mocap.js      MediaPipe Pose → xoay xương (dùng không gian nhân vật chuẩn), ghi clip
js/props.js      Vũ khí/prop: gắn vào socket xương, offset/xoay/scale, bù scale, preview
js/blender.js    Client backend: trạng thái, file manager, danh mục op Blender, poll job
js/ai.js         AI Gen qua backend proxy (Tripo/Meshy/Hunyuan) + trợ lý luật có xem trước/xác nhận
js/fbx.js        Bộ ghi FBX 7.4 nhị phân (xương, skin cluster, bind pose, vật liệu, texture nhúng, nhiều AnimationStack)
js/lab.js        3D Lab Test 14 bài + sửa (mesh, normal, retopo, UV, texture, thuộc tính, xương, xương chi tiết, trọng số 5 vùng, IK/FK/biến dạng)
js/ik.js         IK 2 xương giải tích + IK/FK tương tác
js/states.js     7 trạng thái game theo không gian nhân vật chuẩn + khoá chân IK + sửa clip theo trạng thái
js/unify.js      Đồng bộ 4 nguồn: file Mixamo chuẩn (SHA-256, khoá), ép bind pose, khớp tỉ lệ, gắn lại vào khung chuẩn, retarget clip, so khớp với chuẩn
samples/         Mẫu kiểm thử (Hoà thượng Xưởng Rig = Mixamo chuẩn)
js/app.js        Nối UI, import/export, dự án/auto-save/khôi phục, phím tắt
backend/server.py      HTTP stdlib: static, /api/files*, /api/blender/op (hàng đợi job), /api/blender/scene, /api/ai/*
backend/mcp_server.py  MCP stdio server → gọi lại HTTP backend
blender_scripts/ts_ops.py  Các thao tác bpy (headless) + run_addon() cho Blender MCP addon
vendor/three     three.js r170 (build + các addon cần dùng, MIT)
```

## Retarget
Bước 1: Tự map tên xương theo bộ chuẩn canonical gồm 23 xương.

Bước 2: Dựng *khung nhân vật* cho mỗi rig ở tư thế rest:
- X = hướng từ hông phải sang hông trái
- Y = hướng từ hông lên đầu
- Z = hướng mặt

Nhờ khung này, rig quay mặt +Z và rig quay mặt −Z vẫn khớp nhau.

Bước 3: Với mỗi frame, lấy độ lệch xoay world của xương nguồn so với rest: `delta = Q_src(t) · Q_src_rest⁻¹`.

Bước 4: Xoay world mong muốn của xương đích là `delta · Q_tgt_rest`. Đổi sang xoay local theo xương cha đã tính.

Bước 5: Hông:
- Phương ngang: lấy chuyển động so với frame 0, nhân tỉ lệ chiều cao hông.
- Phương đứng: đo từ "mặt đất nguồn", tức mắt cá thấp nhất trong cả clip.

Bước 6: Bake ra clip mới.

## Bảo vệ backend
- Chỉ bind 127.0.0.1.
- POST chỉ nhận Origin là localhost/127.0.0.1.
- Mọi đường dẫn bị khoá trong `workspace`.
- Upload không ghi đè file đã có.
- Xoá là chuyển vào `.trash`.
- `/api/blender/exec` (chạy Python tuỳ ý) tắt mặc định, phải bật bằng `--allow-exec`.
