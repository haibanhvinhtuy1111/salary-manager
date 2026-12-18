# Quản Lý Lương của Hải (V7.0)

Ứng dụng web quản lý bảng lương, chấm công ca ngày/đêm, in phiếu lương A4 và phân tích thu nhập, tối ưu cho cả **PC** và **điện thoại** (hỗ trợ cài PWA lên màn hình chính) và đồng bộ thời gian thực qua **Firebase Realtime Database**.

## Điểm nổi bật
- **Giữ nguyên 100% công thức tính lương & cấu trúc Firebase** (`employees/{empId}`, `users/{empId}/salaryState/monthsData/{YYYY-MM}`) — hoàn toàn tương thích với dữ liệu hiện có, không làm mất dữ liệu.
- **Đồng bộ Firebase an toàn theo từng tháng**: Chỉ cập nhật nhánh tháng đang chỉnh sửa thay vì ghi đè toàn bộ lịch sử các tháng, kèm giám sát trạng thái mạng `.info/connected` và cache xem ngoại tuyến.
- **Giao diện tối ưu PC & Điện thoại**:
  - **PC**: Sidebar cố định, bảng giờ công rõ ràng, bộ lọc `Tất cả / Có giờ`, thẻ Tổng Kết dính khi cuộn, biểu đồ so sánh lịch sử nhiều tháng.
  - **Điện thoại**: Thanh điều hướng đáy cố định (Bottom Tab Bar), thẻ nhập liệu không cần cuộn ngang, chọn tháng kiểu tiếng Việt, chấm công bottom-sheet kèm chip `+OT` nhanh, phiếu in vừa khít màn hình.
- **Lũy kế thu nhập từng ngày**: Thẻ động lực đầu trang (*"Hôm nay kiếm được +... ₫"* + nút chấm nhanh 1 chạm Ca Ngày/Ca Đêm + chuỗi ngày công + ngày cao nhất 🏆), hiển thị tiền trực tiếp trên từng ô lịch (`Tiền ngày` / `Lũy kế`), và biểu đồ lũy kế thu nhập theo ngày trong tab Phân Tích.
- **Tiện ích bổ sung**: Chế độ Sáng/Tối mượt mà, sao chép tóm tắt gửi Zalo, xuất CSV (Excel), sao lưu JSON, in phiếu A4 chuẩn.

## Cấu trúc mã nguồn
- `index.html`: Giao diện HTML5 ngữ nghĩa + PWA metadata
- `css/styles.css`: Hệ thống thiết kế Vanilla CSS hiện đại (không phụ thuộc Tailwind Play CDN)
- `js/calculator.js`: Toàn bộ công thức tính lương thuần (đã kiểm thử khớp 100% với bản gốc)
- `js/firebase-sync.js`: Lớp đồng bộ Firebase RTDB an toàn theo từng tháng
- `js/app.js`: Bộ điều khiển giao diện, chấm công, phiếu in, biểu đồ và modal tùy biến
- `manifest.json` & `icons/icon.svg`: Cấu hình cài đặt PWA