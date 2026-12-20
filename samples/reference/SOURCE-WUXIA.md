# Trang phục VÕ HIỆP cho 2 nhân vật chuẩn — nguồn & giấy phép

Dựng ngày 2026-12-20 bằng `build_wuxia_outfits.py` cùng thư mục (Python + numpy;
render preview bằng Blender 5.1.2 headless Cycles). Chạy lại script là tái tạo
đúng 2 file GLB + 2 manifest + 2 ảnh preview dưới đây.

## Cách dựng (không đụng file gốc)

- `Mannequin_F.glb` (Quaternius, CC0, 65 xương) và `Chibi_Mannequin.glb`
  (dựng code, CC0, 52 xương `mixamorig:*`) được đọc và **giữ nguyên vẹn**:
  node/skin/material/primitive gốc và phần đầu buffer trong file mới giống hệt
  file gốc (đã kiểm bằng Python: `nodes/skins/materials/prims/buffer-prefix
  unchanged = True`); SHA-256 hai file gốc + hai manifest cũ không đổi sau khi dựng.
- Trang phục là **hình học thủ tục nguyên gốc viết trong script này**
  (lathe/ellipsoid/ribbon/lăng trụ kim cương), không lấy mesh/texture của ai,
  không texture ngoài — chỉ màu phẳng `baseColorFactor`. Phần trang phục được
  **thêm thành primitive mới trên cùng mesh + cùng skin** (14 primitive/file,
  material tiền tố `W_`), skin theo xương sẵn có nên 41 clip procedural của
  studio (`js/states.js`) chạy trên đúng rig cũ, không cần retarget lại.
- Hướng chuẩn như file gốc: mặt hướng **+Z**, tay phải ở **−X**, chân chạm y=0, T-pose.

## File

| Mục | Người thật | Chibi |
|---|---|---|
| File | `Mannequin_Wuxia.glb` | `Chibi_Wuxia.glb` |
| Kích thước | 2.217.368 byte | 1.471.872 byte |
| SHA-256 | `b410eb0f047371ba1590d1beed0d2f18c35bb268b1704012c0fadbb1ecc88f28` | `bd95b2c0d9090eb69303c32527443b017f50e8a44e566cc7a7492a9f719b11ac` |
| Manifest | `manifest-wuxia.json` | `manifest-chibi-wuxia.json` (`kind:"chibi"`) |
| Ảnh xem nhanh | `Mannequin_Wuxia_preview.png` | `Chibi_Wuxia_preview.png` |
| Skeleton | 65 joint UE mannequin (nguyên gốc) | 52 joint `mixamorig:*` (nguyên gốc) |
| Trang phục thêm | 14 primitive, 10.464 vertex, 17.752 triangle | 14 primitive, 8.013 vertex, 13.040 triangle |
| Chiều cao tới đỉnh búi tóc | 1,900 m (thân gốc 1,806 m) | 1,222 m (thân gốc 1,150 m) |
| BBox tổng | x −0,881..0,881 · y 0..2,260 (mũi kiếm) · z −0,189..0,215 | x −0,607..0,607 · y 0..1,400 (mũi kiếm) · z −0,217..0,194 |
| Màu áo | xanh lam đậm, đai đỏ, viền vàng kem | đỏ, đai xanh ngọc đậm, viền vàng kem |

`height_m` trong manifest là chiều cao tới đỉnh búi tóc (không tính mũi kiếm).

## Trang phục gồm gì, skin theo xương nào

- **Áo dài/áo choàng võ hiệp**: thân áo lathe (người thật y 0,68..1,52; chibi
  0,40..0,83) + lớp áo trong kem + **cổ giao lĩnh** hai dải chéo + vòng cổ;
  weight blend `pelvis/Hips → spine_01..03/Spine..Spine2`, vai blend thêm
  `clavicle/Shoulder` theo |x|.
- **Vạt trước / vạt sau** (panel lathe một phần ±53°, viền gấu vàng, **xẻ tà hai
  bên**): người thật vạt trước y 0,34..1,02, vạt sau 0,30..1,02; chibi trước
  0,16..0,60, sau 0,14..0,60. Dưới hông weight chuyển dần sang hai đùi
  (`thigh_l/r`, `Left/RightUpLeg`, tối đa 65–80% ở gấu, chia theo x) kiểu váy
  để chân bước không rách vạt.
- **Tay áo rộng** loe + rủ dưới cánh tay, viền cổ tay vàng: người thật
  |x| 0,09..0,605, đáy cổ tay y 1,265 (dưới trục tay 1,441); chibi
  |x| 0,11..0,410, đáy y 0,603. Weight `clavicle→upperarm→lowerarm` /
  `Shoulder→Arm→ForeArm` theo |x|; cổ tay theo cẳng tay, không theo bàn tay.
- **Đai thắt lưng** + khóa vàng + 2 dải đai rủ trước (người thật y 1,03..1,13,
  dải rủ tới 0,78; chibi 0,565..0,625, rủ tới 0,36), theo spine/hông.
- **Tóc búi + trâm + dải buộc**: người thật thêm chỏm tóc + tóc sau
  (y 1,44..1,76), búi đỉnh 1,900, trâm ngang ±0,110 đầu ngọc; chibi búi trên
  tóc sẵn có, đỉnh 1,222, trâm ±0,140. Dải buộc rủ sau lưng (người thật tới
  y 1,45; chibi tới 0,87), weight chủ yếu `Head` (55% ở đuôi → 100% ở búi),
  phần còn lại neck/spine để không lag xuyên áo.
- **Quần ống rộng** theo `thigh→calf`/`UpLeg→Leg`, **giày vải** mũi cong +
  đế kem + cổ chân trắng, theo `foot→ball`/`Foot→ToeBase`, đế chạm y=0.
- **Kiếm cầm tay phải** theo chuẩn `vohiep_dao_v4` (mục dưới), 100% weight
  xương bàn tay phải.

## Kiếm — số đo so bàn tay phải (kiểm bằng Python đọc GLB)

Lòng bàn tay đo từ vertex weight trội (>0,5) của xương bàn tay phải trong file gốc.

| Mục | Người thật (`hand_r`) | Chibi (`mixamorig:RightHand`) |
|---|---|---|
| BBox lòng bàn tay | x −0,766..−0,652 · y 1,403..1,468 · z −0,118..−0,016 | x −0,517..−0,423 · y 0,726..0,764 · z −0,049..0,049 |
| Tâm lòng bàn tay | (−0,709; 1,435; −0,067) | (−0,470; 0,745; 0) |
| Trục cán (x,z) | (−0,709; −0,067) — **giữa lòng bàn tay** | (−0,470; 0) — **giữa lòng bàn tay** |
| Hướng lưỡi | dựng dọc, mũi lên trời; cạnh sắc trước +Z (z −0,044), cạnh sau −0,090, dày x 0,009 | dựng dọc, mũi lên; cạnh trước z +0,021, sau −0,021, dày x 0,008 |
| Chắn tay (guard) | y 1,486..1,510, **trên mặt trên lòng bàn tay 18,5 mm** | y 0,791..0,813, **trên 27 mm** |
| Đốc (pommel) | y 1,319..1,365, **dưới mặt dưới lòng bàn tay 38,3 mm** (ngoài nắm tay) | y 0,634..0,675, **dưới 51 mm** |
| Lưỡi | y 1,512..2,260 (dài 0,748 m) | y 0,815..1,400 (dài 0,585 m) |
| Cán | y 1,365..1,490, r 0,016, vòng quấn đỏ | y 0,675..0,795, r 0,015, vòng quấn vàng |
| Tua kiếm | y 1,205..1,329 dưới đốc | y 0,555..0,644 dưới đốc |
| Cách trục thân | 0,709 m (cổ tay áo kết thúc |x|=0,605, lưỡi không xuyên tay/thân ở T-pose) | 0,470 m (cổ tay áo |x|=0,410) |

Ở T-pose lòng bàn tay úp xuống, ngón duỗi: đoạn cán trong khoảng y của lòng
bàn tay nằm giữa lòng bàn tay (tiếp xúc cầm nắm), lưỡi bắt đầu trên chắn tay
nên **lưỡi không xuyên tay**; khi clip gập ngón/cổ tay, kiếm đi theo xương
bàn tay phải như vũ khí gắn tay.

## Kiểm chứng đã chạy (Python đọc trực tiếp GLB xuất)

- Tổng weight mọi vertex = 1,0 (người thật 0,9999999..1,0000001; chibi
  0,99999996..1,00000004), 0 vertex weight 0, 0 NaN, 0 triangle suy biến.
- Skinning ở bind pose tái tạo đúng vị trí đã dựng: sai số tối đa
  6,3e-7 m (người thật) / 4,1e-8 m (chibi) — inverse-bind-matrix khớp.
- Trang phục dùng 21/65 joint (người thật) và 20/52 joint (chibi): hông, spine,
  cổ, đầu, clavicle/shoulder, upperarm/arm, lowerarm/forearm, tay phải, đùi,
  bắp chân, bàn chân, ngón chân — đúng các xương nêu ở trên, không xương lạ.
- **Test pose FK sâu** (xoay trục thế giới: đùi trái −40°X, đùi phải +30°X,
  bắp chân trái +50°X, cẳng tay phải +70°Y, trái −70°Y, spine +18°X, đầu
  +35°Y): giãn cạnh trang phục max **1,768×** (người thật) / **1,798×**
  (chibi), p99 1,51×, **0% cạnh >1,8×** — dưới ngưỡng fail 1,8× của Lab Test
  studio, mesh liền nên không rách. Đây là test pose tự dựng, **không phải**
  chạy thật 41 clip trong studio/điện thoại.
- Preview trước/bên render Blender 5.1.2 headless (Cycles, ortho, phía bên là
  phía tay kiếm) và đã xem bằng mắt: áo/vạt/đai/tay áo/búi/trâm/giày/kiếm
  dựng dọc đúng vị trí, không thấy xuyên thân ở T-pose.

## Giấy phép

- **Trang phục + kiếm + tóc thêm: CC0 1.0 Universal** — hình học nguyên gốc
  dựng bằng code trong `build_wuxia_outfits.py`, không asset bên thứ ba;
  người dựng dành tặng CC0: dùng cá nhân/thương mại, sửa, phân phối lại,
  không bắt buộc ghi công.
- Thân người thật: Quaternius Universal Animation Library 2, **CC0**
  (chi tiết `SOURCE.md`); thân chibi: dựng code, **CC0** (`SOURCE-CHIBI.md`).
  Cả file vì vậy là CC0 toàn bộ.

## Giới hạn trung thực

- Trang phục **phân đoạn** (lathe/ellipsoid/ribbon chồng nhau, weight blend
  theo đoạn) — hợp nhân vật chuẩn kiểm rig/retarget/animation, không phải
  mesh vải liền mạch kiểu nhân vật game hoàn thiện; không mô phỏng vải
  (cloth sim), vạt/dải đai/tua kiếm đi theo xương chứ không bay theo gió/quán tính.
- Pose sâu (ngồi xếp bằng, ngã, đá cao) vạt áo/quần có thể xuyên chân nhẹ
  hoặc giãn ở tâm vạt trước/sau; test FK ở trên không thay cho kiểm thật
  từng clip trong TripoStudio/Mixamo/3DLabTools/điện thoại — việc nạp thật
  thuộc đội chính (manifest mới chưa được nối vào nút "Nạp nhân vật chuẩn",
  studio hiện vẫn nạp `manifest.json`/`manifest-chibi.json` cũ).
- Mặt/tay/cổ người thật vẫn là mannequin tím gốc, chibi giữ mặt gốc; màu áo là
  màu phẳng không họa tiết/thêu.
- File nặng hơn bản gốc (2,22 MB / 1,47 MB) do thêm ~17,8k/13,0k triangle
  trang phục; chưa giảm poly.
