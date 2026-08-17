# Kiểm soát Hóa đơn nháp - Pancake Dashboard

Trang web nội bộ giúp bạn xem tất cả hóa đơn **chưa phát hành (nháp)** trên
Pancake POS ở một nơi duy nhất, kèm cảnh báo tự động các lỗi hay gặp
(thiếu tên/SĐT khách, thiếu địa chỉ, chênh lệch tổng tiền, thiếu MST...).

---

## PHẦN 1 — Chạy thử trên máy tính của bạn

### Bước 1: Cài Node.js (chỉ làm 1 lần)
Vào https://nodejs.org , tải bản **LTS**, cài như cài phần mềm bình thường
(Next → Next → Finish).

### Bước 2: Điền API key (chưa cần Shop ID vội)
1. Trong thư mục dự án, tìm file `.env.example`.
2. Đổi tên nó thành `.env` (bỏ chữ `.example`).
3. Mở file `.env` bằng Notepad, điền `PANCAKE_API_KEY` = API key bạn lấy
   từ Pancake POS. Dòng `PANCAKE_SHOP_ID` cứ để trống, làm bước 3 xong sẽ
   quay lại điền.
4. Lưu file lại.

### Bước 3: Chạy thử và tự động tìm Shop ID
Mở **Command Prompt** (Windows) hoặc **Terminal** (Mac), gõ lần lượt:

```
cd đường-dẫn-tới-thư-mục-pancake-invoice-dashboard
npm install
npm start
```

Sau đó mở trình duyệt, vào: `http://localhost:3000/api/shops`

Bạn sẽ thấy danh sách các shop/kho gắn với API key này, mỗi shop có một
`"id"`. Copy đúng `id` của kho bạn muốn xem hóa đơn nháp, dán vào
`PANCAKE_SHOP_ID` trong file `.env`, lưu lại, tắt Terminal (Ctrl+C) rồi
chạy lại `npm start`.

Giờ mở lại: `http://localhost:3000`

Nếu thấy bảng dữ liệu hiện ra — thành công! 🎉
Nếu thấy dòng lỗi màu đỏ — chụp màn hình gửi lại cho mình, mình sẽ sửa.

> ⚠️ Rất có thể ở lần chạy đầu tiên, việc "nhận diện hóa đơn nháp" trong
> file `server.js` (hàm `isDraftInvoice`) chưa khớp 100% với dữ liệu thật
> của Pancake, vì tài liệu API công khai không liệt kê đầy đủ tên field.
> Đây là điều bình thường — bạn gửi lại kết quả của bước Test Connection
> bên dưới, mình sẽ chỉnh lại chính xác trong 1-2 phút.

### Kiểm tra dữ liệu thô (để mình chỉnh cho đúng)
Mở trình duyệt vào: `http://localhost:3000/api/test-connection`
Copy toàn bộ nội dung hiện ra, gửi lại cho mình (che/xóa số điện thoại,
tên khách nếu muốn bảo mật, giữ lại phần tên field là đủ).

---

## PHẦN 2 — Đưa lên mạng để cả team dùng chung (miễn phí, không cần biết code)

Dùng **Render.com** — chỉ click chuột, không cần dòng lệnh nào.

1. Tạo tài khoản tại https://render.com (đăng nhập bằng GitHub cho nhanh).
2. Tạo tài khoản GitHub tại https://github.com nếu chưa có.
3. Vào https://github.com/new → đặt tên repo (vd: `pancake-dashboard`) → Create.
4. Trong trang repo vừa tạo, bấm **"uploading an existing file"**, kéo thả
   toàn bộ các file trong thư mục dự án vào (trừ file `.env` — không upload
   file này lên vì nó chứa mật khẩu/API key).
5. Quay lại Render.com → **New +** → **Web Service** → chọn repo vừa tạo.
6. Ở phần cấu hình:
   - Build Command: `npm install`
   - Start Command: `npm start`
7. Kéo xuống mục **Environment Variables**, bấm **Add Environment Variable**,
   thêm 3 dòng giống hệt nội dung file `.env` của bạn:
   - `PANCAKE_API_KEY`
   - `PANCAKE_SHOP_ID`
   - `PANCAKE_BASE_URL`
8. Bấm **Create Web Service**. Đợi vài phút, Render sẽ cho bạn 1 đường link
   dạng `https://pancake-dashboard.onrender.com` — gửi link này cho team,
   ai cũng vào xem được, không cần cài gì.

---

## PHẦN 3 — Thiết lập gửi báo cáo qua Telegram (gửi thủ công, bấm nút mới gửi)

### Bước 1: Tạo Bot Telegram (lấy TELEGRAM_BOT_TOKEN)
1. Mở Telegram, tìm và nhắn chuyện với tài khoản tên **@BotFather** (có dấu tick xanh).
2. Gõ lệnh: `/newbot`
3. Đặt tên hiển thị cho bot (tuỳ ý, vd: "Kochiha Invoice Bot").
4. Đặt username cho bot, phải kết thúc bằng "bot" (vd: `kochiha_invoice_bot`).
5. BotFather sẽ trả về một đoạn mã dài dạng: `123456789:AAExxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx`
   → Đây chính là **TELEGRAM_BOT_TOKEN**, copy lại.

### Bước 2: Lấy Chat ID (lấy TELEGRAM_CHAT_ID)
Chat ID là "địa chỉ" nơi bot sẽ gửi báo cáo tới — có thể là chat riêng với bạn,
hoặc 1 nhóm (group) chung với đồng nghiệp.

**Nếu gửi vào chat riêng với bạn:**
1. Tìm đúng bot vừa tạo (theo username ở bước 1), bấm **Start** để bắt đầu chat với nó.
2. Mở trình duyệt, vào đường dẫn (thay TOKEN bằng token thật của bạn):
   `https://api.telegram.org/botTOKEN/getUpdates`
3. Tìm số nằm sau `"chat":{"id":` trong kết quả trả về — đó là **TELEGRAM_CHAT_ID**
   (có thể là số âm, vd: `-123456789`, cứ copy cả dấu trừ nếu có).

**Nếu gửi vào nhóm (group) chung với team:**
1. Tạo nhóm Telegram, thêm bot vừa tạo vào nhóm đó.
2. Gửi thử 1 tin nhắn bất kỳ trong nhóm.
3. Vào đường dẫn như trên (`.../getUpdates`), tìm `"chat":{"id":` — với nhóm,
   số này thường có dấu trừ ở đầu (vd: `-123456789`).

### Bước 3: Điền vào .env
Mở file `.env`, điền:
```
TELEGRAM_BOT_TOKEN=token_bạn_vừa_lấy
TELEGRAM_CHAT_ID=id_bạn_vừa_lấy
```
Lưu lại, khởi động lại server (Ctrl+C rồi `npm start`).

### Bước 4: Cách gửi báo cáo (không có lịch tự động)
**Không có lịch tự động gửi.** Báo cáo chỉ được gửi khi bạn chủ động bấm nút
**"📨 Gửi Telegram ngay"** trên giao diện web (`http://localhost:3000` hoặc
link Render sau khi deploy).

Nếu muốn test qua dòng lệnh thay vì bấm nút, mở Command Prompt, gõ:
```
curl -X POST http://localhost:3000/api/send-telegram-now
```
Nếu thấy tin nhắn báo cáo xuất hiện trong Telegram — thành công! 🎉

---

Chỉ cần nói với mình "thêm cảnh báo lỗi X", mình sẽ sửa trong hàm
`detectIssues` ở file `server.js` rồi gửi lại bản cập nhật.

## Vì sao mở trang lên là thấy dữ liệu ngay, không phải chờ?
Server tự quét dữ liệu Pancake ở **chế độ nền** ngay khi khởi động,
và lặp lại mỗi 15 phút. Trang web luôn hiển thị kết quả lần quét gần
nhất (xem góc trên bên phải: "Cập nhật lúc..."). Nếu vừa có thay đổi
mới bên Pancake mà bạn muốn xem ngay, bấm nút "🔄 Làm mới dữ liệu" để
quét lại tức thì (sẽ mất 30-90 giây tuỳ số lượng đơn).

Lưu ý: cửa sổ Command Prompt chạy `npm start` phải luôn để mở thì
việc quét nền mới hoạt động. Nếu đóng cửa sổ đó, server dừng hẳn.
