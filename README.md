# Lazy Warriors Farm Auto

Bản userscript **tự động hóa** cho SSV Farm.

## Tệp trong thư mục

- `script.user.js`: userscript tự động Hạ Giới.
- `script.meta.js`: metadata cập nhật Hạ Giới.
- `script.tien-gioi.user.js`: userscript tự động Tiên giới.
- `script.tien-gioi.meta.js`: metadata cập nhật Tiên giới.

## Cài đặt

1. Cài trình quản lý userscript (Tampermonkey/Userscripts).
2. Cài [script.user.js](https://raw.githubusercontent.com/thanhnguyenduyy/lazy-warriors-farm-auto/refs/heads/main/script.user.js) để tự động Hạ Giới.
3. Cài [script.tien-gioi.user.js](https://raw.githubusercontent.com/thanhnguyenduyy/lazy-warriors-farm-auto/refs/heads/main/script.tien-gioi.user.js) để tự động Tiên giới.
4. Mở `https://at-sp.ssvhue.work/` và tải lại trang. Dùng **⭐** để mở cài đặt Tiên giới hoặc **🌾** để mở cài đặt Hạ Giới.

## Ghi chú

- Đây là bản tách riêng khỏi Guild Chat. Nếu cần chat, cài thêm bản chat chung (`lazy-warriors-farm-chat`).
- Hai bảng điều khiển có tùy chọn riêng theo từng thế giới và lưu vị trí độc lập.
- Cài đặt Tiên giới được chia theo tab **Chung**, **Nhân vật**, **Động phủ**, **Chế tạo**, **Săn**, **Thử thách** và **Tông Môn**.
- Tab **Chung** chọn chu kỳ kiểm tra tác vụ Tiên giới: **0.5 giây**, **1 giây** (mặc định), **1 phút** hoặc **20 phút**.
- Tab **Chế tạo** có công tắc **Luyện đan** và chọn công thức tự luyện (mặc định **Tụ Khí Đan**); chọn **Không chọn** để tắt tự luyện.
- Tiên giới có tùy chọn bật/tắt riêng cho **Thu tu vi**.
- Mỗi vòng chạy kiểm tra theo thứ tự **Nhân vật → Động phủ/Linh điền → Chế tạo/Luyện đan → Săn/Tầm bảo**.
- Tab **Săn** có một công tắc **Tầm bảo**: tự nhận đồ rồi đi đến địa điểm đã chọn (mặc định **Linh Sơn**). Nút Tiên giới có class `.ghost` sẽ được bỏ qua; **Mở lò** được kiểm tra trong **Chế tạo → Luyện đan**.
- Tab **Thử thách** có công tắc **Boss Tiên giới** (mặc định bật): khi tự động Tiên giới đang chạy, từ **20:30 đến 21:00** theo giờ máy script chỉ xử lý Boss, chọn vũ khí khắc hệ khi hệ Boss được tiết lộ và bảo đảm **AUTO** đang bật; sau **21:00** đóng trang trận và tiếp tục các tác vụ khác đang bật. Các bước và trạng thái Boss được ghi log trong console, có chống lặp để tránh spam.
- Động phủ có công tắc riêng và chọn cây Linh điền (mặc định **Linh Thảo**); tự động thu hết khi khả dụng rồi mở **Gieo hết** và gieo cây đã chọn.
- `@updateURL`/`@downloadURL` trỏ tới repo `thanhnguyenduyy/lazy-warriors-farm-auto`. Khi phát hành, hãy đồng bộ `@version` trong từng cặp file `.meta.js` và `.user.js`.

## Chạy 24/7 trên Render (không cần bật máy)

Thư mục `render-runner/` chạy userscript trong Chromium headless trên server: tự đăng nhập, tự bấm **Bật tự động Tiên giới**, tự khởi động lại khi trang lỗi, dùng giờ Việt Nam cho Boss Tiên giới.

### Triển khai

1. Đẩy repo lên GitHub (đã có `render.yaml`).
2. Vào [dashboard.render.com](https://dashboard.render.com) → **New → Blueprint** → chọn repo này.
3. Điền biến môi trường:
   - `GAME_USERNAME`, `GAME_PASSWORD`: tài khoản web app.
   - `PANEL_PASSWORD`: mật khẩu tự đặt cho trang điều khiển.
   - `START_LOWER` *(mặc định `false`)*: đặt `true` nếu muốn chạy thêm Hạ Giới; khi đó có thể thêm `GEMINI_API_KEY` cho Đố vui nhà nông.
   - `AT_SP_SETTINGS` *(tùy chọn)*: cài đặt của script, xem bên dưới.
4. Deploy xong, mở URL `https://<tên-service>.onrender.com` (user để trống hoặc bất kỳ, mật khẩu = `PANEL_PASSWORD`) để xem màn hình game, bấm, gõ và xem log.

### Mang cài đặt từ máy lên server

Trên máy đang chạy Tampermonkey, mở game → F12 → Console, chạy:

```js
copy(JSON.stringify(Object.fromEntries(Object.keys(localStorage).filter(k => k.startsWith("at-sp.")).map(k => [k, localStorage.getItem(k)]))))
```

Dán kết quả vào biến `AT_SP_SETTINGS`. Nếu đổi cài đặt trực tiếp trên trang điều khiển, bấm **Xuất cài đặt** rồi dán lại vào `AT_SP_SETTINGS` để giữ sau khi server khởi động lại.

### Lưu ý gói Free của Render

- Service free **ngủ sau 15 phút không có request**; runner tự ping chính nó mỗi 10 phút. Nên thêm [UptimeRobot](https://uptimerobot.com) ping `https://<tên-service>.onrender.com/healthz` mỗi 5 phút cho chắc.
- RAM 512 MB khá sát với Chromium. Nếu log báo crash liên tục, nâng lên gói Starter.
- Free có 750 giờ/tháng, vừa đủ chạy 1 service 24/7.
- Server khởi động lại (deploy mới, bảo trì) sẽ mất cài đặt đổi trên trang điều khiển nếu chưa lưu vào `AT_SP_SETTINGS`.
