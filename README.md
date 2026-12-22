# TRIPO 3D Rig & Animation Studio Pro (web + Blender MCP)

Đây là studio web (Three.js r170, chạy local, **v1.3**) để làm việc với rig và animation:
- Import model.
- Auto-rig (heuristic).
- Vẽ trọng số.
- Timeline và các thao tác trên clip.
- Kiểm tra và sửa animation.
- Retarget Mixamo / V2Fun / BVH.
- Mocap bằng webcam/video.
- Gắn vũ khí.

Ngoài ra có một **backend Python** nối với **Blender**, dùng để tạo / sửa / xoá / gộp / chuyển đổi file **FBX Mixamo**.

## Chạy

```bash
python backend/server.py          # hoặc start.sh / start.bat
# mở http://127.0.0.1:8787
```

- Cần Python 3.9 trở lên. Không cần pip install vì backend chỉ dùng thư viện chuẩn.
- **Đừng mở index.html bằng file://.** Trình duyệt sẽ chặn ES module. Hãy mở qua server ở trên, hoặc một static server bất kỳ. Khi không có backend thì phần FBX/Blender/AI không chạy.

Các biến môi trường tuỳ chọn:

| Biến | Tác dụng |
|---|---|
| `BLENDER_PATH` | Đường dẫn tới blender.exe / Blender. Nếu không đặt, server tự dò PATH, thư mục cài mặc định và bản giải nén ngoài PATH (`~/workspace/.blender/*/blender`, `~/.blender/*/blender`, `~/blender*/blender`, `/opt/blender*/blender` — chọn bản mới nhất theo version trong tên thư mục). Ưu tiên: `BLENDER_PATH` > PATH > tự dò. Cần cho mọi thao tác FBX. |
| `BLENDER_MCP_HOST` / `BLENDER_MCP_PORT` | Socket của addon **Blender MCP** (ahujasid/blender-mcp). Mặc định `localhost:9876`. |
| `TS_WORKSPACE` | Thư mục chứa file làm việc. Mặc định `./workspace`. |
| `MESHY_API_KEY` | Bật Meshy trong AI Gen. Lệnh gọi API thật và tốn credit. **Tripo không dùng API key**: tải FBX/GLB từ tripo3d.ai rồi nạp vào ô Tripo.ai. |
| `HUNYUAN_URL` | URL server Hunyuan3D-2 chạy local (`api_server.py`, dùng các endpoint `/send` và `/status`). |

## Kết nối Blender (2 cách)

1. **Headless (khuyên dùng cho FBX):** backend chạy `blender -b --factory-startup -P blender_scripts/ts_ops.py`. Cách này không động vào scene đang mở.
2. **Blender MCP addon:** cài addon `addon.py` của [blender-mcp](https://github.com/ahujasid/blender-mcp) trong Blender. Ở sidebar *BlenderMCP*, bấm *Connect*. Sau đó studio có thể:
   - đọc scene info,
   - gửi model vào Blender đang mở (`addon_import`),
   - xuất scene Blender về workspace (`addon_export`).
   
   Các thao tác batch trên file thì luôn dùng headless, để không xoá scene của bạn.

Có thể dùng thêm **MCP server cho Claude Desktop / client MCP**: `backend/mcp_server.py` (stdio). Nó cung cấp các tool `list_files`, `blender_op`, `rename_file`, `duplicate_file`, `delete_file`, `blender_scene_info`, `studio_status`. Cấu hình mẫu nằm ở đầu file.

## Thao tác FBX Mixamo (panel *Import/Export Hub → Blender MCP & quản lý file FBX*)

- Upload, xem trong viewport, tải về, đổi tên, nhân bản, xoá. Xoá là chuyển vào `workspace/.trash`, không xoá hẳn.
- **Tạo FBX từ scene:** model hiện tại được xuất GLB, sau đó Blender chuyển thành FBX với preset Mixamo.
- Các thao tác Blender. Kết quả luôn là **file mới** trong `workspace/out`. File gốc được giữ nguyên, kèm backup ở `workspace/.backup`.
  - `convert`: FBX↔GLB/GLTF/OBJ/BVH/USDZ/BLEND, với preset mixamo / unity / unreal / blender.
  - `mixamo_rename`: đổi tên xương thành `mixamorig:*`. Vertex group và action được Blender đổi theo.
  - `merge_anims`: gộp nhiều FBX animation Mixamo thành 1 FBX multi-clip. Tick model gốc trước, sau đó tick các file anim.
  - `strip_mesh`: chỉ giữ armature và animation.
  - `list_actions`, `rename_action`, `delete_action`.
  - `apply_transforms`, `rescale` (sửa lỗi scale 0.01), `set_fps`.
  - `decimate`: giữ vertex group.
  - `remesh`: QuadriFlow. Làm mất skin, nên chỉ dùng cho mesh tĩnh.
  - `uv_smart`, `bake_maps` (AO / Normal bằng Cycles).
  - `bvh_to_fbx` (V2Fun BVH sang FBX, có thể đổi tên theo Mixamo) và `fbx_to_bvh`.

## V2Fun motion capture

V2Fun (v2fun.art / v2fun.ai) xuất animation dạng **BVH / FBX / GLB** và nhận BVH khi import.

**Nhập:** dùng nút *Nhập BVH/FBX/GLB*. File được đưa vào thư viện kèm rig nguồn, sau đó bấm **Retarget → Model hiện tại**. Tên xương được tự nhận diện:
- Mixamo,
- quy ước BVH chuẩn (Hips/Spine/Chest/LeftArm…),
- SMPL (pelvis/left_hip…),
- Daz/CMU (hip/lThigh/rShldr…),
- UE (pelvis/thigh_l…),
- Blender (.L/.R).

**Xuất:** *Xuất BVH (V2Fun)* ghi BVH với tên xương chuẩn để tải lên V2Fun hoặc mở trong Blender. Muốn có FBX thì dùng `bvh_to_fbx`.

Tên xương "V2Fun" là quy ước giả định vì V2Fun không công bố bảng tên. Bạn có thể sửa tại `js/bones.js → CONVENTIONS.v2fun`.

## Mocap bằng webcam / video

- Dùng MediaPipe Pose Landmarker.
- Mặc định tải từ CDN (cdn.jsdelivr.net + storage.googleapis.com). Nếu muốn chạy offline, chạy `python tools/fetch_mediapipe.py` một lần.
- Nếu không tải được, panel hiện **"chưa kết nối"**. Không có dữ liệu giả.
- Bấm **● Ghi** để ghi thành clip trong thư viện.
- Giới hạn:
  - chỉ có body (hand và face chưa làm),
  - không có root motion (hips đứng tại chỗ),
  - chỉ xoay theo hướng xương, độ xoắn kế thừa từ xương cha.

## Nguyên tắc an toàn dữ liệu

- File import luôn được backup vào IndexedDB. Xem ở *Dự án → Bản gốc đã backup*.
- Sửa animation (continuity, làm mượt, loop, ground, cắt, đảo, bake tốc độ) luôn tạo **clip mới**. Bản gốc vẫn ở trong thư viện.
- Undo/Redo cho mọi thao tác: rig, trọng số, UV, giảm poly, clip, key, prop, biến đổi gizmo.
- Auto-save 60 giây một lần vào IndexedDB. Khi mở lại trang sẽ hỏi có khôi phục không.
- Trợ lý chỉ hiển thị kế hoạch, bạn bấm **Xác nhận** thì mới chạy. Trợ lý dùng luật từ khoá, **không phải LLM**.
- AI Gen chỉ chạy khi đã cấu hình key/URL. Nếu chưa, nút bị khoá và có ghi rõ lý do.

## Phím tắt

| Phím | Tác dụng |
|---|---|
| Space | Play |
| ← / → | Lùi / tiến 1 frame |
| Ctrl+Z / Ctrl+Y | Undo / Redo |
| Ctrl+S | Lưu |
| Q / W / E / R | Chọn / Di chuyển / Xoay / Tỉ lệ |
| F | Focus |
| K | Thêm key |
| Delete | Xoá key |
| 1–7 | Chế độ hiển thị |
| Alt+click / Shift+click timeline | Đặt In / Out |
| H | Bảng phím tắt |

## v1.3+: Lab 15 bài — thêm Animation (3DLabTools) + test/sửa animation bằng Python Blender

- **Bài 15 "Animation (3DLabTools)"** học theo tinh thần 3DLabTools Animation Tool (Character → Rig check → Animation preview → Validation), chạy local trong trình duyệt, **không gọi 3dlabtools.com**. Test mọi clip thật trong thư viện khớp model (gồm 14 trạng thái nếu đã tạo; chưa có clip thì báo rõ và nút Sửa tạo 14 trạng thái rồi test): trượt chân, xuyên/lơ lửng đất, tay chuyển động thật (Run/Walk có ngưỡng riêng), độ mượt (góc tối đa/frame + jerk p95), gối/khuỷu gập ngược, loop seam, trôi gốc, lật quaternion. Điểm **0–100/clip, PASS ≥ 70**, bảng chi tiết từng clip khi bấm vào bài.
- **Sửa animation trong trình duyệt:** nút Sửa của bài 15 sửa clip lỗi (quaternion continuity, làm mượt, khép loop, bỏ trôi gốc, nâng chân xuyên đất) thành clip **mới** hậu tố `_qa_fix`, giữ clip gốc, Ctrl+Z hoàn tác, đo lại và hiện điểm trước→sau.
- **Python Blender:** `blender_scripts/ts_ops.py` thêm op `anim_qa` (báo cáo JSON: action/frame/fps/keyframe, lật quaternion, jerk/góc mỗi frame, loop seam, trôi gốc, chân xuyên đất qua pose bone world, điểm 0–100) và `anim_fix` (quaternion continuity, smooth fcurve, khép loop, bỏ trôi gốc ngang clip tại chỗ, ground offset; xuất file **mới**, giữ gốc, báo điểm trước→sau). UI có 2 nút **"Test animation (Blender Python)"** / **"Sửa animation (Blender Python)"** chạy trên file FBX/GLB đang tick trong workspace; chưa có Blender thì hiện rõ **"chưa cấu hình Blender"**, không báo thành công giả.
- Phần toán thuần (quaternion/jerk/seam/drift/slide/score) tách khỏi `bpy`, có unit test `blender_scripts/test_anim_math.py` chạy bằng python3 thường: **20 PASS / 0 FAIL**.
- Job Queue có loading bar **% + bước + thời gian đã chạy + ETA + nút Huỷ** (Lab Test huỷ được giữa các bài/clip; job Blender huỷ chờ, job phía server có thể vẫn chạy).
- **Đã chạy Blender thật 5.1.2 headless (2026-12-20):** `anim_qa` trên `samples/tripo_walk.fbx` → clip `Armature|Mocap` **100/100** (61 frame, 22 xương); `anim_fix` → 100→100, xuất file mới FBX 7400 (Blender xuất mặc định 7400, khác FBX 7300 của studio) đọc lại đủ bằng Blender import + FBX2glTF (22 joints, 1 animation). Trên file 14 trạng thái: điểm trước Attack/Combo/Kick 99, Dead 90, Run 91, còn lại 100 → sau `anim_fix` **14/14 clip 100/100** (đổi lại chân lơ lửng ~1,17% chiều cao do ground offset), FBX2glTF đọc lại đủ 48 joints + 14 animation. Backend không đặt `BLENDER_PATH` tự tìm thấy Blender 5.1.2 ngoài PATH, `/api/status` báo đúng path + version, gọi `anim_qa`/`anim_fix` qua API chạy thật. Chi tiết: `TESTING.md`.
- **Giới hạn còn lại:** chưa thử điện thoại thật, chưa đẩy GitHub Pages; các op Blender khác ngoài `anim_qa`/`anim_fix`/`info` chưa chạy hết trên Blender thật; chưa kiểm file sau sửa trên Mixamo/3DLabTools thật.

## v1.3: 3D Lab Test 14 bài · 14 trạng thái · IK/FK · xương chi tiết 50–100

**Panel "3D Lab Test"** (nay 15 bài, xem mục v1.3+ ở trên) (đầu cột trái). Các nhóm kiểm tra theo kiểu 3dlabtools.com (hình học, topology, UV/texture, vật liệu, hiệu năng, animation), có thêm trọng số theo vùng, xương chi tiết và IK/FK. Mỗi bài cho kết quả PASS/WARN/FAIL kèm số liệu, và có nút **Sửa** khi sửa tự động được. Mọi lần sửa đều hoàn tác được bằng Ctrl+Z.

| # | Bài | Sửa tự động |
|---|---|---|
| 1 | Hình học: NaN, tam giác suy biến, đỉnh trùng, cạnh hở, non-manifold | xoá suy biến + gộp đỉnh trùng (giữ skin/UV) |
| 2 | Pháp tuyến: thiếu, không chuẩn hoá, lật | tính lại / lật winding |
| 3 | Lưới & Retopology: tam giác theo ngân sách Mobile 15k / PC 50k / Cinematic 150k, tam giác mảnh, mật độ | giảm poly giữ skin weights |
| 4 | UV: thiếu, ngoài 0–1, lật, chồng, méo | tạo UV box cho mesh thiếu |
| 5 | Texture: lũy thừa 2, >2048, colorSpace, VRAM, texel density | đổi về lũy thừa 2 ≤ 2048, sửa colorSpace |
| 6 | Vật liệu & thuộc tính: draw call, tangent cho normal map, vertex color, morph, scale | tính tangent |
| 7 | Khung xương: số xương (mục tiêu 50–100), humanoid, độ dài 0, đối xứng | → bài 8 |
| 8 | Xương chi tiết: ngón tay 5×3 mỗi bên, ngón chân, 8 xương xoắn, hàm/mắt/đỉnh đầu | **thêm xương còn thiếu + chia trọng số** (ngón tay, xoắn, hàm) |
| 9–13 | Trọng số theo vùng: **Đầu, Cổ, Tay, Chân, Thân**: sai vùng, lẫn trái/phải, đỉnh không có trọng số | gán lại theo xương của vùng + làm mượt theo topo, chỉ trong vùng đó |
| 14 | **IK / FK & biến dạng 14 trạng thái**: gập 70°/xoắn 90° từng khớp, IK 2 xương cho 4 chi, độ giãn cạnh/xuyên đất/gối ngược qua 14 trạng thái | thả lỏng trọng số quanh các cạnh bị giãn |

- **Đánh giá sai vùng thận trọng:** một đỉnh chỉ bị coi là sai vùng khi vùng của xương chi phối nó xa hơn vùng gần nhất trên 2 lần. Nhờ vậy bàn tay áp vào đùi, áo choàng hay tóc không bị "sửa" nhầm sang chi khác.
- **Chế độ hiển thị "8 Vùng trọng số":** tô màu mesh theo vùng của xương chi phối:
  - đầu: đỏ
  - cổ: cam
  - tay trái: xanh lam
  - tay phải: vàng
  - chân trái: xanh lá
  - chân phải: tím hồng
  - thân: tím
- **IK/FK tương tác:** chọn chi, bấm *Bật IK* rồi kéo quả cầu hồng. Phím K ghi key cho 2 xương của chi đó. Bấm *FK* để quay lại xoay từng xương bằng gizmo.
- **14 trạng thái:** 7 trạng thái cũ, thêm 7 trạng thái mới:
  - Jump (bật nhảy thật),
  - Hit,
  - Block (lặp),
  - Crouch (lặp),
  - Kick (đá vòng),
  - Skill (vận công, song chưởng),
  - Victory.
  
  Xuất FBX 7300 cả 14 trạng thái.
- **Báo cáo HTML** cho cả 15 bài (gồm bảng Animation QA từng clip).

## v1.2: FBX 7300 · bỏ API Tripo · 7 trạng thái game đã sửa lỗi

- **FBX mặc định là 7.3 (7300).** Áp dụng cho mọi nút xuất FBX tích hợp: Export, Đồng bộ, Trạng thái. Panel Trạng thái có thể chọn 7400. Riêng thao tác FBX qua Blender vẫn ra 7400, vì Blender không ghi được 7300.
- **Không dùng API key Tripo.** Đã gỡ Tripo khỏi AI Gen và backend. File Tripo được nạp tay vào ô Tripo.ai.
- **Panel "Trạng thái game":** tạo 7 clip Idle, Walk, Run, Dead, Attack, Melee, Combo cho bất kỳ rig người nào. Không cần mạng hay API.
  - Idle, Walk, Run lặp khép kín, chuyển động tại chỗ.
  - Dead, Attack, Melee, Combo bắt đầu và kết thúc ở tư thế Idle.
  - Chân được đặt chạm đất ở mọi frame.
  - Dead, Attack, Melee, Combo khoá bàn chân bằng IK 2 xương, nên không trượt chân.
  - Dead ngã ngửa và không xuyên đất.
  - Có nút sửa lỗi cho clip đang chọn theo trạng thái (tự đoán theo tên clip):
    - dấu quaternion liên tục,
    - bỏ trôi gốc,
    - loop khép kín.
  - Nút "Kiểm tra 7 trạng thái" phát hiện rung theo dạng dao động răng cưa thật, không còn báo nhầm khi động tác chỉ nhanh.
- Khung nhân vật (dùng chung cho retarget, mocap và trạng thái) lấy trục đứng thật, để mặt đất luôn phẳng.

## v1.1: Đồng bộ 4 nguồn vào 1 file, Mixamo là chuẩn và được khoá 🔒

Panel đầu tiên bên trái là **Đồng bộ Tripo · Meshy · Hunyuan → Mixamo**.

1. **Mixamo chuẩn:** chọn FBX hoặc GLB Mixamo (đã skin, tên `mixamorig:*`).
   - File được lưu nguyên byte kèm **SHA-256** và tự **khoá**.
   - Mọi thao tác chỉ đọc một bản parse mới, không bao giờ ghi lại file này.
   - Khi khung đồng bộ đang mở thì không đổi tên xương được, cũng không auto-rig được.
   - Muốn thay file chuẩn phải bấm *Mở khoá* rồi xác nhận.
2. **Tripo / Meshy / Hunyuan:** chọn file cho từng ô. Studio tự nhận rig đã có hay chưa.
   - Mesh chưa rig (Hunyuan3D thường xuất ra như vậy) sẽ được auto-rig, với lựa chọn *Tự nhận dáng*.
3. **Đồng bộ → 1 file:**
   - Mỗi mesh được ép về bind pose của Mixamo chuẩn (hướng xương).
   - *Khớp tỉ lệ khung chuẩn* kéo tay, chân và thân về độ dài xương chuẩn. Đầu, bàn tay, bàn chân và tóc chỉ dời chỗ, không kéo giãn.
   - Mesh được gắn lại vào **cùng một khung Mixamo**. Trọng số được chuyển theo tên xương: tên Mixamo, rồi tên canonical, rồi xương cha gần nhất.
   - Animation của từng nguồn được retarget sang khung chuẩn và đặt tiền tố `Tripoai_`, `Meshyai_`, `Hunyuan3D_`, `Mixamo_`.
4. Bật/tắt từng biến thể bằng ô tick.
5. **Xuất FBX (1 file)** hoặc **Xuất GLB (1 file)**. Sau khi xuất FBX, studio **đọc lại file** và so với file chuẩn:
   - tên xương,
   - cấu trúc cha-con,
   - bind pose,
   - SHA-256.
6. Nút **Nạp mẫu kiểm thử** nạp sẵn file Hoà thượng của Xưởng Rig 3D (FBX) làm chuẩn, cùng 3 mẫu khác. Xem `samples/README.md`.

## Các giới hạn đã xử lý trong v1.1

- **FBX không cần Blender:** có bộ ghi FBX 7.4 nhị phân tích hợp (`js/fbx.js`). File chứa xương, mesh skin, vật liệu, texture nhúng và nhiều clip. Ghi FBX qua Blender vẫn còn, dưới tên "FBX qua Blender".
- **Mocap:**
  - Thêm **bàn tay**: ngón tay, hướng cổ tay và độ xoay lòng bàn tay.
  - Thêm **khuôn mặt**: blendshape kiểu ARKit, áp vào morph target cùng tên.
  - Thêm **root motion** ước lượng từ 1 camera.
- **Giảm poly trong trình duyệt giữ skin weights:** trọng số được chép từ đỉnh gốc gần nhất.
- **Auto-rig:**
  - Có chế độ *Tự nhận dáng*: tìm độ cao vai theo bề ngang mesh, rồi chọn tỉ lệ người lớn hoặc chibi.
  - Có bước **làm mượt trọng số theo topo** (Laplacian), dùng được cả qua nút *Làm mượt (topo)*.
- **Trợ lý:** nếu backend có `ANTHROPIC_API_KEY`, trợ lý dùng Claude API để lập kế hoạch (`ANTHROPIC_MODEL`, mặc định `claude-haiku-5-5`). Nếu không có key thì dùng luật từ khoá. Kế hoạch luôn hiện để xem trước và chờ xác nhận.

## Giới hạn còn lại (nói thật)

- **Một khung xương cho 4 nhân vật:**
  - Khi tỉ lệ cơ thể khác nhiều, nhân vật bị ép về tỉ lệ của file chuẩn.
  - Chi tiết bị kéo giãn ở chỗ nối khớp.
  - Mesh auto-rig từ nguồn chưa rig thì trọng số vẫn là heuristic.
- **Root motion của mocap** chỉ là ước lượng (1 camera, chiều sâu đoán theo kích thước thân).
- **Face mocap** chỉ ghi được khi model có morph target tên ARKit.
- **Bộ ghi FBX:** cấu trúc đã được parser FBX của chính Blender đọc thành công. Chưa mở trong Blender, Unity hay Mixamo thật.
- Phần chưa chạy thật vẫn như trước: Blender, MCP addon, webcam, API AI, Claude API.

Xem thêm `ARCHITECTURE.md` và `TESTING.md`.

## Nâng cấp 2026-12-20 chiều — thư viện 41 clip, nhân vật chuẩn võ hiệp, Smart Rig/Remap/Auto Gen Mocap

- **Thư viện Animation procedural 41 clip** (tab "Thư viện Animation"): locomotion 11 (Idle/Walk/Run/Sprint/Crouch/CrouchWalk/Jump/Fall/Land/Roll/Dodge), combat 10 (Attack/Melee/Combo/HeavyAttack/Kick/RoundKick/Block/Hit/Dead/GetUp), võ hiệp 7 (DrawSword/SheatheSword/Skill/Charge/Meditate/Kneel/Bow), đời thường 13 (Sit/StandUp/Wave/Salute/Cheer/Clap/Throw/PickUp/Push/Pull/Climb/Swim/Victory). Clip procedural, KHÔNG phải mocap thật. Áp cho nhân vật import bất kỳ rig humanoid qua khung canonical; xuất FBX 7300 multi-clip.
- **Nhân vật chuẩn** (`samples/reference/`, chọn ở panel thư viện, mặc định Chibi võ hiệp): Chibi võ hiệp + Người thật võ hiệp (áo dài, đai, tóc búi+trâm, kiếm tay phải dựng dọc cạnh sắc trước đốc ngoài nắm — trang phục dựng code CC0, skin theo xương sẵn có) và bản thường Chibi/Người thật. Người thật: Quaternius Universal Animation Library 2 Female Mannequin, CC0 1.0. Chibi: dựng code nguyên gốc, CC0, 52 xương mixamorig. Nguồn/giấy phép: `SOURCE.md`, `SOURCE-CHIBI.md`, `SOURCE-WUXIA.md`. "acgc" không xác định được nguồn nhân vật mô phỏng hợp lệ (xem SOURCE.md).
- **Smart Rig (kiểu Auto-Rig Pro)** học quy trình video, không chép code/tài sản thương mại: marker Neck/Chin/Shoulders/Elbows/Wrists/Root/Knees/Feet tự gợi ý từ mesh, kéo marker mặt trước/mặt bên, tuỳ chọn Fingers/Spine count/Twist, Tạo Rig sinh khung mixamorig đủ ngón + skin weights tự động, thử pose.
- **Remap Animation Mixamo**: import FBX animation có/không skin, tự map + bảng sửa map, retarget toàn bộ clip, Auto Scale/In Place, chấm điểm Animation QA + sửa tự động, Graph Editor mini (xem/kéo key, làm mượt/khép loop), export FBX 7300 Universal/Humanoid + GLB.
- **Auto Gen Mocap một chạm**: Character→Rig (chưa rig thì Smart Rig tự gợi ý; đã rig giữ nguyên, nhận diện Mixamo/CC3/Auto-Rig Pro c_*/V2Fun/UE/SMPL/CMU)→Source (Mixamo FBX không skin / V2Fun BVH-FBX-GLB / video mocap MediaPipe)→chuẩn hoá source (Freeze, sửa scale 0.01/rotation 90°, Redefine Rest Pose)→Build Bones List/map + preset .bmap.json lưu/tải→Retarget + Interactive Tweaks (additive rotation/location từng xương, Location Scale Multiplier, khoá chân IK, root/In Place)→QA chấm điểm + sửa tự động→Export FBX 7300 + GLB. Loading bar %/bước/ETA/huỷ; lỗi dừng đúng bước, không kết quả giả. Nhân vật/clip demo là võ hiệp (Idle/Walk/Run/Attack/DrawSword/Skill/Meditate/Jump khinh công), video chỉ học kỹ thuật.
- **Test Blender thật một chạm** trong panel thư viện: xuất FBX 7300, chạy anim_qa/anim_fix bằng Blender thật qua backend, hiện bảng điểm từng clip trước→sau. FBX Blender xuất là 7400, studio 7300.
- Giới hạn: chưa bằng Auto-Rig Pro thật (voxel heat map, facial rig, corrective shape keys, IK pole đầy đủ); video mocap cần MediaPipe CDN/camera, chưa test video người thật; chưa kiểm điện thoại thật/Mixamo/3DLabTools thật; không API key.

## Auto Gen AI + khung xương Meshy/Hy3D local (2026-12-22)

- Button nổi **✨ Auto Gen AI** (góc dưới viewport) mở panel một chạm: polygon mục tiêu mặc định 5000 (500–50.000), Quad/Triangle, tick Idle/Walk/Run/Dead, chọn xuất GLB / FBX 7300 (quad thật trong PolygonVertexIndex) / **Mixamo chuẩn** / **mesh-only Auto-Rigger**.
- Luồng local không API key: retopology giảm lưới (gộp triangle→quad greedy, báo tỉ lệ quad thật — không hứa 100% — và lệch bề mặt), chưa rig hoặc rig thiếu đốt ngón (<20/30) thì Smart Rig dựng lại đủ ngón, thêm clip procedural Idle/Walk/Run/Dead từ thư viện 41 clip, chấm Animation QA + sửa tự động (sửa làm điểm tụt thì giữ bản gốc), xuất file với nút tải từng file trong panel kết quả. Loading bar %/bước/ETA/Huỷ, Ctrl+Z khôi phục bản trước retopo.
- Bản **_mixamo.fbx**: FBX 7300 thật, 52 xương `mixamorig:*` đủ 30 đốt ngón đều có weight, không End thừa, cao 1,80 m, tris <50.000, texture nhúng màu gốc, 4 clip — upload Mixamo → Animation → Upload Character. Bản **_mixamo_autorig_meshonly.fbx**: mesh-only 0 xương cao 1,80 m — upload Mixamo Auto-Rigger. Chưa upload Mixamo thật để xác nhận.
- **Tạo khung xương Meshy local / Hy3D local**: hai preset trích cấu trúc khớp từ file user upload (`Team1gantz_nammeshy_output.glb`, `Hy3D_nhanvat2.fbx`), chỉ học cấu trúc, không chép code/tài sản của Meshy/Tencent. Meshy: 28 xương, chỉ ngón Middle mỗi tay (6/30 đốt), Spine1/Spine2, không twist. Hy3D: 52 xương, đủ 30 đốt ngón, Pelvis+Chest thay Spine1/Spine2, không twist/End — gần chuẩn Mixamo 52 hơn. Bấm là áp khung cho nhân vật đang import (căn khớp vai/khuỷu/cổ tay/gối/chân theo hình học đích, skin weights tự động bảo vệ đầu/tay, tay ngoài thân), hiện skeleton, nút Thử pose, xuất GLB/FBX 7300 giữ tên `mixamorig:*` sang Mixamo.
- Giới hạn: quad đạt ~9–15% polygon trên các file test (lưới triangulated irregular), GLB luôn triangulate (quad chỉ giữ ở FBX), clip là procedural không phải mocap, chưa kiểm điện thoại thật/Mixamo thật.

- **Giảm Dung Lượng + Mixamo FBX 7300**: button trong panel Auto Gen AI, tầng texture 2048 giữ nét (mặc định) / 1024 nhẹ / 512 siêu nhẹ, nén JPEG chất lượng cao khi xuất FBX, giữ màu gốc không nhạt/bạc (sửa specular/emissive trắng, diffuse xám), giữ nguyên mesh/UV/hình/tay/chân, tuỳ chọn giảm tris nhẹ về 46.000 khi trên 50.000, rig thiếu đốt ngón thì Smart Rig dựng lại, xuất bản Mixamo 52 xương `mixamorig:*` đủ ngón T-pose cao 1,80 m + bản mesh-only autorig tuỳ chọn. Panel kết quả hiện dung lượng trước→sau + % giảm + tầng texture, nút tải từng file, loading bar %/bước/ETA/Huỷ. Model đang mở không bị sửa.
