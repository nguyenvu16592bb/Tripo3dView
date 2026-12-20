# Nhân vật chuẩn (reference) — nguồn & giấy phép

Kiểm tra/tải ngày 2026-12-20. File giữ **nguyên vẹn byte-for-byte** như bản trong pack gốc, không sửa mesh/rig/texture, không dựng thay.

## File chính

| Mục | Giá trị |
|---|---|
| File | `Mannequin_F.glb` (glTF 2.0 binary, generator: Khronos glTF Blender I/O v4.3.47) |
| Nhân vật | Female Mannequin trong pack **Universal Animation Library 2 [Standard]** của **Quaternius** |
| Kích thước | 1.442.824 byte |
| SHA-256 | `2ee6cc3fe888d9b144afa8cc4b2ab7bfc5d13a0d5b7548df777f61f64ad65fa6` |
| Chiều cao | **1,806 m** (bbox Y: 0,002 → 1,808 m; chân chạm đất y≈0, T-pose, sải tay 1,762 m) |
| Skeleton | 1 skin, **65 joint** kiểu UE mannequin: `root, pelvis, spine_01..03, neck_01, Head, clavicle/upperarm/lowerarm/hand ×2`, **đủ 5 ngón mỗi tay** (`thumb/index/middle/ring/pinky _01.._03` + `_04_leaf`), `thigh/calf/foot/ball/ball_leaf ×2` |
| Mesh | 1 mesh, 2 primitive (M_Main + M_Joints, không texture), 25.636 vertex, **14.612 triangle**, thuộc tính POSITION/NORMAL/TEXCOORD_0/JOINTS_0/WEIGHTS_0 |
| Skin weight | Đã kiểm bằng Python đọc trực tiếp GLB: tổng weight mọi vertex = 1,0 (min 0,9999999 / max 1,0000001), 0 vertex weight 0 |
| Animation | Không có clip trong file (pack ghi rõ mannequin nữ không kèm animation, retarget từ thư viện cùng rig) |
| Manifest | `manifest.json` cùng thư mục để studio tự nạp |

## Giấy phép

- **CC0 1.0 Universal (Public Domain Dedication)** — dùng cá nhân/thương mại, sửa, phân phối lại, **không bắt buộc ghi công**.
- Kiểm từ nguồn chính thức của tác giả: trang itch.io của Quaternius ghi *"Free to use in personal, educational and commercial projects. (CC0 License)"* — https://quaternius.itch.io/universal-animation-library-2
- File `License.txt` đi kèm trong pack (đã copy nguyên vẹn vào thư mục này, 320 byte, SHA-256 `d77329b05c4c206e76c83285ecdd1e5f2b3df2350ec80657ebdb5a706a0fc0de`) ghi: *"License: CC0 1.0 Universal (CC0 1.0) Public Domain Dedication — Models by @Quaternius"*.
- Attribution (không bắt buộc, ghi để truy vết): **Models by Quaternius — Universal Animation Library 2 (CC0)**.
- Không phải Mixamo/Adobe; tên xương là chuẩn UE mannequin, không có tiền tố `mixamorig:`.

## Đường tải thực tế (truy vết)

Trang chính thức phân phối qua itch.io (cần bấm qua trang tải, không có link file trực tiếp ổn định), nên file được lấy từ bản mirror nguyên pack trên GitHub — vẫn là file gốc của pack, kèm đúng `License.txt` của pack:

- Mirror: https://github.com/NafisRayan/Animate-Rigged-Humanoid-No-Blender (HEAD `5821923af517ac5fdc82505faa92a0d575fc1b1a`)
- Đường dẫn trong mirror: `Universal Animation Library 2[Standard]/Universal Animation Library 2[Standard]/Female Mannequin/Unreal-Godot/Mannequin_F.glb`
- URL raw đã tải: https://raw.githubusercontent.com/NafisRayan/Animate-Rigged-Humanoid-No-Blender/HEAD/Universal%20Animation%20Library%202%5BStandard%5D/Universal%20Animation%20Library%202%5BStandard%5D/Female%20Mannequin/Unreal-Godot/Mannequin_F.glb
- README trong pack (`Female Mannequin/README.txt`) ghi mannequin nữ dùng chung rig và tỉ lệ gần như mannequin chính của thư viện.

Lưu ý trung thực: chưa tải trực tiếp từ itch.io để đối chiếu hash hai bản; giấy phép thì đã đối chiếu ở trang chính thức của tác giả + file license trong pack. Nếu cần tuyệt đối, tải pack Standard miễn phí từ itch.io rồi so SHA-256 ở trên.

## Phương án khác đã kiểm nhưng không chọn

- **Quaternius Universal Base Characters [Standard] — Superhero_Male_FullBody** (cùng tác giả, CC0, trang chính thức https://quaternius.com/packs/universalbasecharacters.html): người nam có texture da/mắt/lông mày, 65 joint đủ ngón, cao 1,820 m, 14.318 triangle. Không chọn làm file chính vì bản glTF gốc tách `.gltf + .bin + 7 PNG 2048` (~15 MB khi đóng GLB, nặng cho điện thoại) và 2 tham chiếu normal-map trong `.gltf` trỏ tới tên file không tồn tại trong pack (`T_Hair_1_Normal_png.png`, `T_Eye_Normal_png.png`); bản FBX Unity 7400 thì không kèm texture. Có thể bổ sung sau nếu cần nhân vật có da/mặt.
- **Khronos glTF-Sample-Assets — CesiumMan / RiggedFigure** (CC-BY 4.0, © Cesium): chỉ 19 joint, tay mitten không ngón — không đạt yêu cầu đủ ngón.
- **MakeHuman** (asset/output CC0 theo LICENSE.md chính thức của makehumancommunity): hợp lệ về giấy phép nhưng không có sẵn file GLB rigged chính thức để tải thẳng; phải tự export bằng MakeHuman/MPFB.
- Mixamo/Adobe: loại theo yêu cầu (quyền phân phối lại file gốc không rõ).

## Về "acgc"

Không xác định được "acgc" là một nguồn nhân vật mô phỏng hợp lệ nào. Tìm web ngày 2026-12-20, "ACGC" chỉ khớp: (1) *Animal Crossing: GameCube* và các bản port/decompilation của nó (asset thuộc Nintendo, không dùng được), (2) Advent Christian General Conference (acgc.us, không liên quan 3D), (3) khả năng gõ nhầm của **AIGC** (AI-Generated Content — nội dung do AI tạo, là khái niệm chung chứ không phải một kho nhân vật có giấy phép cụ thể). Kết luận: **không dùng "acgc" làm nguồn nhân vật** cho tới khi có tên/URL cụ thể để kiểm giấy phép.
