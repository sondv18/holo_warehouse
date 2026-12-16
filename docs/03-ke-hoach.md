# 03 · Kế hoạch xây dựng — HOLO Warehouse

Nguyên tắc:
- **Dựng từ khuôn HOLO**: sao chép **HOLO Motel** (hợp đồng theo kỳ), giữ đăng nhập, phân quyền, i18n,
  giao diện sáng / tối & màu, launcher Windows, bộ cài, Docker, CI, sao lưu, hợp đồng – cọc – hóa đơn kỳ
  – công nợ – thanh lý; thay phòng bằng **ô kho cho thuê từng phần** (m² / pallet) và thêm **phiếu nhập /
  xuất, bốc xếp, ra vào kho, sự cố hàng, lưu quá hạn**.
- Hàm tính tiền thuần (`packages/shared/src/billing.ts`) dùng chung máy chủ và giao diện; kiểm tra sức
  chứa (`assertCapacity`) luôn trong `ctx.db.tx`.
- **Mỗi giai đoạn kết thúc bằng một bản dùng được.** Test đặt tên theo mã BR trong `02-dac-ta.md`.
- Giấy phép & miễn trừ bắt buộc theo khuôn: `MIEN-TRU-TRACH-NHIEM.md`, `DIEU-KHOAN-BO-SUNG.md`,
  `SECURITY.md`, ô đồng ý ở màn Thiết lập lần đầu.

## Tên

| | Giá trị |
|---|---|
| Tên hiển thị | HOLO Warehouse |
| Tên kỹ thuật (exe, thư mục dữ liệu, registry, mutex) | `WarehouseHoloAI` |
| Repo | GitHub `sondv18/holo_warehouse` (thư mục máy `D:/ai_code/holo_warehouse`) |
| Thư mục dữ liệu Windows | `%LOCALAPPDATA%\WarehouseHoloAI\data` (file `warehouse.db`) |
| Tiền tố biến môi trường | `WH_` (`WH_DATA_DIR`, `WH_WEB_DIR`, `WH_PORT`, `WH_MODE`, `WH_ALLOW_LAN`, `WH_PUBLIC_HOSTS`, `WH_SECRET`) |
| Khóa localStorage | `wh.` |
| Cookie phiên | `whsid` |
| Gói | `@warehouse/shared`, `@warehouse/web`, `@warehouse/server` |
| Cổng mặc định | 48150 (Vite dev 5330) |
| Ảnh Docker | `ghcr.io/sondv18/holo_warehouse` |

> Đã phát hành thì **không đổi tên kỹ thuật** (thư mục dữ liệu, exe, registry) — máy đã cài sẽ mất dữ
> liệu. Chỉ đổi tên hiển thị.

## Giai đoạn 0 — Dựng khung (xong)
- Sao chép HOLO Motel (không lấy node_modules, release, .git, dữ liệu) → đổi tên theo bảng trên; bỏ
  nước, người ở & tạm trú, giới hạn số người.
- Vai trò owner / manager / accountant / staff (Chủ kho / Quản lý kho / Kế toán / Thủ kho) và bảng quyền
  mục 9 `02-dac-ta.md` (thêm `goods.manage`, `gate.manage`).
- Migration `0001_init` (khuôn) + `0002_venue` (kho / khu / ô), `0003_contracts`, `0004_billing`,
  `0005_operations` (phiếu nhập / xuất, sổ ra vào).
- Favicon, biểu tượng đăng nhập, `launcher/assets/app.ico` theo ngành kho; phiên bản 0.1.0 ở 4
  `package.json`.

## Giai đoạn 1 — Lõi kho cho thuê → bản 0.1 (xong)

| STT | Màn hình | Ghi chú |
|---|---|---|
| 1 | Sơ đồ lấp đầy | theo kho / khu, thanh % lấp đầy, phần trống, chủ hàng trong ô, trạng thái suy ra (BR-04), lập hợp đồng từ ô còn chỗ |
| 2 | Hợp đồng | tìm không dấu, lọc trạng thái / kho, xuất Excel; lập hợp đồng (chủ hàng, lượng thuê, đơn giá, hàng gửi, người được ủy quyền, dịch vụ, công tơ riêng, cọc) |
| 3 | Chi tiết hợp đồng | người được ủy quyền, phiếu nhập / xuất & hàng đang gửi, đơn giá theo hiệu lực, chỉ số, hóa đơn, sổ tiền, phát sinh; gia hạn, đổi đơn giá, điều khoản, báo trả, chuyển vị trí, thu cọc, thanh lý có xem trước, hủy |
| 4 | Phiếu nhập / xuất | lọc, xuất Excel, lập phiếu (kiện / pallet / lô / ảnh / bốc xếp), xác nhận giao, hủy |
| 5 | Ra vào kho | ghi vào / ra, người đang ở trong kho |
| 6 | Chốt chỉ số điện | hợp đồng có công tơ riêng, cảnh báo giảm, ảnh đồng hồ |
| 7 | Hóa đơn | lập hàng loạt theo kỳ, thu từng phần, hoàn, điều chỉnh, hủy, in, nhắc nợ; phí chung |
| 8 | Chủ hàng | danh bạ, sửa thông tin, hợp đồng |
| 9 | Sự cố | bảo trì ô, hàng hư hỏng / thất lạc, tính phí chủ hàng, bồi thường |
| 10 | Tổng quan, Báo cáo & ca | công suất, tiền kỳ, công nợ, hàng đang gửi, bốc xếp, ca & đối soát, nhật ký |
| 11 | Kho & vị trí | kho / khu / ô, bảo trì, dịch vụ, giá điện, phí bốc xếp, phụ thu lưu quá hạn |
| 12 | Nhân viên, Cài đặt | kế thừa khuôn; dữ liệu mẫu |

**Xong khi:** typecheck, lint, test, build qua; một kỳ của kho chạy trọn trên dữ liệu mẫu ở cổng 48150:
lập hợp đồng chung ô, nhập hàng có bốc xếp, xuất hàng có xác nhận, ghi ra vào, chốt điện kho lạnh, lập
hóa đơn, thu từng phần, phụ thu lưu quá hạn, sự cố bồi thường, thanh lý cấn trừ cọc, đóng ca.

## Giai đoạn 2 → bản 0.2
1. **Báo giá** trước hợp đồng (có hạn, chuyển thành hợp đồng), giữ chỗ.
2. **Kiểm kê** định kỳ theo chủ hàng: biên bản đối chiếu số kiện / pallet, chênh lệch có lý do.
3. Vị trí chi tiết từng lô trong ô, **chuyển hàng giữa ô** không đổi hợp đồng; thể tích (m³), kệ nhiều tầng.
4. Phân quyền theo kho / chi nhánh; in phiếu nhập / xuất, biên bản bàn giao, phiếu thu K80.
5. Gửi nhắc nợ / hóa đơn qua Zalo OA, SMS, email; mã VietQR theo số tiền.
6. Thay đồng hồ giữa kỳ, đồng hồ tổng & chia điện chung.

## Giai đoạn 3 → bản 1.0
- Nhiều chi nhánh trên VPS, báo cáo hợp nhất; cổng cho chủ hàng xem phiếu, hàng đang gửi, hóa đơn.
- Hóa đơn điện tử, kết nối ngân hàng đối soát chuyển khoản.
- Hướng dẫn sử dụng; chạy thử ở kho thật ít nhất một kỳ hóa đơn; phát hành `v1.0.0`: Setup.exe,
  portable.zip, Docker, `install.sh`.
