# Quản Lý Lương của Hải (V7.1)

Ứng dụng web quản lý bảng lương, chấm công ca ngày/đêm, in phiếu lương A4 và phân tích thu nhập, tối ưu cho cả **PC** và **điện thoại** (hỗ trợ cài PWA lên màn hình chính) và đồng bộ thời gian thực qua **Firebase Realtime Database (Private + Auth)**.

## Điểm nổi bật
- **Bảo mật Private nhiều người dùng (Mới ở V7.1)**:
  - Hỗ trợ **đồng thời 2 cách đăng nhập**:
    1. **Tài khoản (Email hoặc Tên đăng nhập/Mã NV) + Mật khẩu** — chạy tốt cả trong trình duyệt nhúng Zalo/Facebook, hỗ trợ tự đổi mật khẩu và khôi phục mật khẩu qua email.
    2. **Đăng nhập bằng Google** (1 chạm).
  - **Phân quyền tách biệt hoàn toàn**: Mỗi nhân sự sau khi được Quản trị viên duyệt/cấp tài khoản chỉ xem và sửa được **duy nhất hồ sơ lương của chính mình** (`employees/{empId}`, `users/{empId}/salaryState`). Không thể xem trộm hay sửa dữ liệu của người khác kể cả qua DevTools/API.
  - **Bảng quản trị ngay trên app (`Thành viên & Rules`)**:
    - **Chờ duyệt**: Duyệt/từ chối yêu cầu nhân sự mới, gắn vào Mã NV có sẵn hoặc tạo mã mới.
    - **Đã duyệt**: Đổi Mã NV liên kết, cấp/gỡ quyền Admin phụ, hoặc thu hồi quyền tức thì.
    - **+ Tạo TK**: Admin tạo trực tiếp tài khoản & mật khẩu cho nhân sự (hoặc tạo tài khoản Admin đăng nhập bằng mật khẩu) mà không bị đăng xuất, kèm nút Copy thông tin gửi Zalo 1 chạm.
    - **🔒 Rules**: Tự kiểm tra database Public/Private và tạo sẵn `database.rules.json` điền sẵn Gmail Admin.
  - Tự động xóa bộ nhớ đệm cục bộ (`localStorage`) khi đăng xuất để an toàn trên máy dùng chung.
- **Giữ nguyên 100% công thức tính lương & cấu trúc Firebase** (`employees/{empId}`, `users/{empId}/salaryState/monthsData/{YYYY-MM}`) — hoàn toàn tương thích với dữ liệu hiện có, không làm mất dữ liệu.
- **Đồng bộ Firebase an toàn theo từng tháng**: Chỉ cập nhật nhánh tháng đang chỉnh sửa thay vì ghi đè toàn bộ lịch sử các tháng, kèm giám sát trạng thái mạng `.info/connected` và cache xem ngoại tuyến theo từng tài khoản.
- **Giao diện tối ưu PC & Điện thoại**:
  - **PC**: Sidebar cố định, bảng giờ công rõ ràng, bộ lọc `Tất cả / Có giờ`, thẻ Tổng Kết dính khi cuộn, biểu đồ so sánh lịch sử nhiều tháng.
  - **Điện thoại**: Thanh điều hướng đáy cố định (Bottom Tab Bar), thẻ nhập liệu không cần cuộn ngang, chọn tháng kiểu tiếng Việt, chấm công bottom-sheet kèm chip `+OT` nhanh, phiếu in vừa khít màn hình.
- **Lũy kế thu nhập từng ngày**: Thẻ động lực đầu trang (*"Hôm nay kiếm được +... ₫"* + nút chấm nhanh 1 chạm Ca Ngày/Ca Đêm + chuỗi ngày công + ngày cao nhất 🏆), hiển thị tiền trực tiếp trên từng ô lịch (`Tiền ngày` / `Lũy kế`), và biểu đồ lũy kế thu nhập theo ngày trong tab Phân Tích.
- **Tiện ích bổ sung**: Chế độ Sáng/Tối mượt mà, sao chép tóm tắt gửi Zalo, xuất CSV (Excel), sao lưu JSON, in phiếu A4 chuẩn.

## Hướng dẫn kích hoạt Firebase Private (4 bước)
1. **Sao lưu dữ liệu trước**: Vào Firebase Console → **Realtime Database** → tab **Data** → bấm `⋮` → **Export JSON**.
2. **Bật cả 2 phương thức đăng nhập**: Vào **Authentication** → **Sign-in method** → bật cả **Email/Password** và **Google**, sau đó bấm **Save**.
3. **Cấp phép tên miền web**: Vào **Authentication** → **Settings** → **Authorized domains** → thêm tên miền Vercel của bạn (ví dụ `ten-app.vercel.app`).
4. **Dán Rules khóa Private**:
   - Đăng nhập web bằng **Gmail Quản trị (Google)** lần đầu → mở **Thành viên & Rules** → tab **🔒 Rules** → bấm **Sao chép Rules** (hoặc mở `database.rules.json` và thay `thay_bang_email_admin@gmail.com` bằng Gmail viết thường của bạn).
   - Vào Firebase Console → **Realtime Database** → tab **Rules** → dán Rules vào và bấm **Publish**.
   - Bấm **Kiểm tra lại** trên app để xác nhận hiện **🟢 Firebase đã khóa Private an toàn**.
   - *(Tùy chọn)* Nếu muốn đăng nhập Admin bằng **Tài khoản + Mật khẩu** (ví dụ `admin` / mật khẩu riêng), vào **Thành viên & Rules → + Tạo TK**, tích chọn **Cấp quyền Quản trị (Admin)** rồi bấm Tạo!

## Cấu trúc mã nguồn
- `index.html`: Giao diện HTML5 ngữ nghĩa, màn hình đăng nhập/đăng ký, đổi mật khẩu, modal quản trị thành viên + PWA metadata
- `css/styles.css`: Hệ thống thiết kế Vanilla CSS hiện đại (Light/Dark mode, PC + Mobile)
- `js/calculator.js`: Toàn bộ công thức tính lương thuần (đã kiểm thử khớp 100% với bản gốc)
- `js/firebase-sync.js`: Lớp Firebase Auth (Google + Email/Username Password) & đồng bộ RTDB an toàn theo phân quyền
- `js/app.js`: Bộ điều khiển giao diện, phân quyền, quản trị thành viên, chấm công, phiếu in và biểu đồ
- `database.rules.json`: Mẫu Firebase Realtime Database Rules khóa Private cho nhiều người dùng
- `manifest.json` & `icons/icon.svg`: Cấu hình cài đặt PWA