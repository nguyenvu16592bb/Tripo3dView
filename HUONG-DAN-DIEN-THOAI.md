# Mở TripoStudio v1.3 trên điện thoại

Studio chạy **không cần API key** (Tripo đã gỡ khỏi AI Gen từ v1.2; nạp file FBX/GLB tải từ tripo3d.ai vào ô Tripo.ai ở panel Đồng bộ).

## Cách mở đúng

Zip giải nén rồi mở thẳng `index.html` bằng Chrome điện thoại **không chạy**: trình duyệt chặn ES module qua `file://`, và panel xem file trong app chỉ phục vụ 1 file nên các file js/vendor đi kèm không tải được.

Hai cách chạy được:

1. **GitHub Pages (khuyên dùng cho điện thoại):** đẩy thư mục `tripo-studio/` lên repo, bật Pages, mở link Pages trên điện thoại. Phần local (import, Lab Test 14 bài, 14 trạng thái, IK/FK, export FBX 7300/GLB, đồng bộ 4 nguồn) chạy ngay trong trình duyệt, không cần backend, không cần key.
2. **Server cùng Wi-Fi:** trên máy tính chạy `python backend/server.py --host 0.0.0.0 --port 8787`, điện thoại cùng Wi-Fi mở `http://<IP-máy-tính>:8787/`. Cách này có thêm backend (quản lý file FBX; Blender nếu máy có cài).

## Lưu ý

- AI Gen Meshy/Hunyuan vẫn cần key/server riêng — không có thì nút bị khoá, các chức năng còn lại không ảnh hưởng.
- Thao tác FBX qua Blender cần Blender trên máy chạy backend; export FBX tích hợp (7300) không cần Blender.

## Auto Gen AI + khung xương Meshy/Hy3D local (2026-12-22)

- Button nổi **✨ Auto Gen AI** (góc dưới viewport) mở panel một chạm: polygon mục tiêu mặc định 5000 (500–50.000), Quad/Triangle, tick Idle/Walk/Run/Dead, chọn xuất GLB / FBX 7300 (quad thật trong PolygonVertexIndex) / **Mixamo chuẩn** / **mesh-only Auto-Rigger**.
- Luồng local không API key: retopology giảm lưới (gộp triangle→quad greedy, báo tỉ lệ quad thật — không hứa 100% — và lệch bề mặt), chưa rig hoặc rig thiếu đốt ngón (<20/30) thì Smart Rig dựng lại đủ ngón, thêm clip procedural Idle/Walk/Run/Dead từ thư viện 41 clip, chấm Animation QA + sửa tự động (sửa làm điểm tụt thì giữ bản gốc), xuất file với nút tải từng file trong panel kết quả. Loading bar %/bước/ETA/Huỷ, Ctrl+Z khôi phục bản trước retopo.
- Bản **_mixamo.fbx**: FBX 7300 thật, 52 xương `mixamorig:*` đủ 30 đốt ngón đều có weight, không End thừa, cao 1,80 m, tris <50.000, texture nhúng màu gốc, 4 clip — upload Mixamo → Animation → Upload Character. Bản **_mixamo_autorig_meshonly.fbx**: mesh-only 0 xương cao 1,80 m — upload Mixamo Auto-Rigger. Chưa upload Mixamo thật để xác nhận.
- **Tạo khung xương Meshy local / Hy3D local**: hai preset trích cấu trúc khớp từ file user upload (`Team1gantz_nammeshy_output.glb`, `Hy3D_nhanvat2.fbx`), chỉ học cấu trúc, không chép code/tài sản của Meshy/Tencent. Meshy: 28 xương, chỉ ngón Middle mỗi tay (6/30 đốt), Spine1/Spine2, không twist. Hy3D: 52 xương, đủ 30 đốt ngón, Pelvis+Chest thay Spine1/Spine2, không twist/End — gần chuẩn Mixamo 52 hơn. Bấm là áp khung cho nhân vật đang import (căn khớp vai/khuỷu/cổ tay/gối/chân theo hình học đích, skin weights tự động bảo vệ đầu/tay, tay ngoài thân), hiện skeleton, nút Thử pose, xuất GLB/FBX 7300 giữ tên `mixamorig:*` sang Mixamo.
- Giới hạn: quad đạt ~9–15% polygon trên các file test (lưới triangulated irregular), GLB luôn triangulate (quad chỉ giữ ở FBX), clip là procedural không phải mocap, chưa kiểm điện thoại thật/Mixamo thật.

- **Giảm Dung Lượng + Mixamo FBX 7300**: button trong panel Auto Gen AI, tầng texture 2048 giữ nét (mặc định) / 1024 nhẹ / 512 siêu nhẹ, nén JPEG chất lượng cao khi xuất FBX, giữ màu gốc không nhạt/bạc (sửa specular/emissive trắng, diffuse xám), giữ nguyên mesh/UV/hình/tay/chân, tuỳ chọn giảm tris nhẹ về 46.000 khi trên 50.000, rig thiếu đốt ngón thì Smart Rig dựng lại, xuất bản Mixamo 52 xương `mixamorig:*` đủ ngón T-pose cao 1,80 m + bản mesh-only autorig tuỳ chọn. Panel kết quả hiện dung lượng trước→sau + % giảm + tầng texture, nút tải từng file, loading bar %/bước/ETA/Huỷ. Model đang mở không bị sửa.
