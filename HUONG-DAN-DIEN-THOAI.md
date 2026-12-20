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
