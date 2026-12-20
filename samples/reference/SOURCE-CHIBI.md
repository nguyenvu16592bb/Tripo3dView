# Nhân vật chuẩn CHIBI (reference thứ hai) — nguồn & giấy phép

Kiểm tra/dựng ngày 2026-12-20. **Đây là mannequin chibi DỰNG BẰNG CODE** (hình học thủ tục nguyên gốc, không lấy mesh/texture của ai), vì không tìm được file chibi rigged sẵn đạt đồng thời các chuẩn: giấy phép rõ CC0/CC-BY/MIT + đầu to ~1/3 chiều cao + cao ~1,1–1,2 m + xương humanoid **đủ ngón tay**. Chi tiết khảo sát ở mục cuối.

## File chính

| Mục | Giá trị |
|---|---|
| File | `Chibi_Mannequin.glb` (glTF 2.0 binary, tự chứa, không texture/animation ngoài) |
| Cách dựng | `build_chibi_mannequin.py` cùng thư mục (Python + numpy; chạy lại là tái tạo đúng file này) |
| Kích thước | 881.272 byte |
| SHA-256 | `f0384ac94f134245cf33af2c1be9ce1491428f00fa0f650b3e476b774a98efae` |
| Chiều cao | **1,150 m** (bbox Y: 0,000 → 1,150 m; đế giày chạm đất y=0, T-pose lòng bàn tay úp xuống, sải tay 1,214 m, mặt hướng +Z, Left = +X) |
| Đầu | Cao **0,39 m = 33,9% chiều cao** (đầu y 0,76 → 1,15 m, rộng 0,38 m), cổ ngắn chìm trong đầu/thân |
| Skeleton | 1 skin, **52 joint** tên kiểu Mixamo theo preset `~/workspace/UniRig/chibi_preset/chibi.yaml`: `Hips, Spine, Spine1, Spine2, Head, HeadTop` (không xương Neck riêng, thêm HeadTop), `Shoulder/Arm/ForeArm/Hand ×2`, `UpLeg/Leg/Foot/ToeBase ×2`, **đủ 5 ngón mỗi tay × 3 đốt = 30 joint ngón** (`Thumb/Index/Middle/Ring/Pinky 1..3 ×2`) |
| Mesh | 1 mesh, 8 primitive theo material màu phẳng (da/áo/quần/giày/tóc/mắt-miệng/má/khớp), 12.085 vertex, **19.556 triangle**, thuộc tính POSITION/NORMAL/TEXCOORD_0/JOINTS_0/WEIGHTS_0, không texture |
| Skin weight | Kiểm bằng Python đọc trực tiếp GLB: tổng weight mọi vertex = 1,0, 0 vertex weight 0, **cả 52 xương đều có vertex** (ít nhất 56 vertex/xương), inverse-bind-matrix khớp vị trí xương (sai số tối đa 2,8e-8), 0 triangle suy biến |
| Manifest | `manifest-chibi.json` cùng thư mục (`kind: "chibi"`); `manifest.json`/`Mannequin_F.glb` cũ giữ nguyên không đụng |
| Ảnh xem nhanh | `Chibi_Mannequin_preview.png` (trước/bên/trên; vẽ bằng painter phần mềm từ chính GLB, không phải render engine — vệt caro trên tóc là artifact của painter khi hai mặt gần nhau) |

## Giấy phép

- **CC0 1.0 Universal (Public Domain Dedication)** — file do code trong repo này sinh ra từ hình học nguyên gốc (ellipsoid/lathe phân đoạn), không chứa asset của bên thứ ba; người dựng dành tặng CC0: dùng cá nhân/thương mại, sửa, phân phối lại, không bắt buộc ghi công.
- Tên xương `mixamorig:*` chỉ là quy ước đặt tên để tương thích retarget; không phải file của Mixamo/Adobe.
- Tỉ lệ/tên xương tham khảo preset nội bộ `UniRig/chibi_preset/chibi.yaml` (bỏ Neck, thêm HeadTop, giữ đủ ngón) — preset là cấu hình tên xương, không phải asset sao chép.

## Giới hạn trung thực

- Mannequin **phân đoạn** (mỗi chi là một vỏ ellipsoid chồng nhau, weight cứng theo đoạn, thân/cổ/tóc/giày có blend 2 xương) — hợp làm nhân vật chuẩn kiểm rig/retarget/tỉ lệ chibi, không phải mesh liền mạch kiểu nhân vật game hoàn thiện; gập khớp sâu sẽ thấy khe giữa các đoạn.
- Không có clip animation trong file; chưa kiểm nạp thật trong TripoStudio/Mixamo/3DLabTools/điện thoại (việc tích hợp thuộc đội chính) — mới kiểm cấu trúc GLB bằng Python + ảnh painter.
- Mặt chỉ là mắt/mũi/miệng/má khối đơn giản, không blendshape/xương mặt.

## Khảo sát nguồn sẵn (không chọn, ghi để truy vết)

- **KayKit Character Pack: Adventurers** (Kay Lousberg, CC0 — trang chính thức https://kaylousberg.itch.io/kaykit-adventurers, repo https://github.com/KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0): tỉ lệ chibi thật (2–3 đầu), rigged GLTF, nhưng rig chỉ ~23 joint **không có xương ngón** (tay mitten), tên xương riêng (`hips/spine/chest/head`, `upperarm/lowerarm/wrist/hand…`) và nhân vật cao ~2,2 đơn vị ở scale 1 — không đạt chuẩn đủ ngón + cao 1,1–1,2 m + tên Mixamo của studio.
- **Quaternius** (CC0, https://quaternius.com/packs/universalbasecharacters.html): Universal Base Characters/RPG Character Pack tỉ lệ người lớn (Superhero/Regular/Teen), không phải chibi đầu 1/3; mannequin chuẩn người lớn đã có `Mannequin_F.glb` cùng thư mục.
- Khronos glTF-Sample-Assets (CesiumMan/RiggedFigure, CC-BY): 19 joint, tay mitten, tỉ lệ người lớn — không đạt.
- Kết luận: dựng code như trên để đạt đúng mọi chuẩn và giấy phép sạch tuyệt đối.
