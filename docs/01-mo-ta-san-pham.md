# 01 · Mô tả sản phẩm — HOLO Warehouse

**HOLO Warehouse** là phần mềm quản lý **kho cho thuê** (kho thường, kho mát, kho lạnh, kho pallet) của
chủ kho quy mô nhỏ – vừa: một đến vài kho, vài chục đến vài trăm ô / kệ. Chạy trên một máy Windows không
cần mạng (thủ kho dùng điện thoại qua Wi-Fi) hoặc trên VPS gắn tên miền để chủ kho xem từ xa.

Mục tiêu: chủ kho **không còn sổ tay và bảng tính**: biết ngay ô nào còn chỗ bao nhiêu m² / pallet, chủ
hàng nào đang gửi gì, hợp đồng nào sắp hết; ghi phiếu nhập / xuất hàng có ảnh và người giao nhận; cuối kỳ
bấm một lần ra hóa đơn cả kho (tiền thuê, bốc xếp, điện kho lạnh, phụ thu lưu quá hạn); thu từng phần,
biết ai còn nợ; trả mặt bằng tính đúng tiền và hoàn cọc minh bạch.

## Khác biệt cốt lõi so với nhà trọ (khuôn HOLO Motel)
| HOLO Motel | HOLO Warehouse |
|---|---|
| Một phòng – một hợp đồng | **Ô kho cho thuê từng phần**: nhiều chủ hàng chung một ô, tổng lượng thuê không vượt sức chứa |
| Giá phòng / tháng | **Đơn giá / m² hoặc / pallet / tháng** × lượng thuê; ô có loại bảo quản, tải trọng |
| Người ở cùng, tạm trú | **Người được ủy quyền** giao / nhận hàng thay chủ hàng |
| Điện nước mọi phòng | **Điện công tơ riêng** chỉ cho hợp đồng cần (kho lạnh / mát); không có nước |
| — | **Phiếu nhập / xuất hàng** (kiện, pallet, lô, ảnh, biên bản, người giao / nhận) — chỉ ghi nhận, không quản lý tồn kho chi tiết của chủ hàng |
| — | **Phí bốc xếp / xe nâng** theo lượt, chốt giá vào phiếu, vào hóa đơn kỳ tới |
| — | **Sổ ra vào kho** (người, xe, mục đích, giờ vào / ra) |
| Quá hạn hợp đồng chỉ là nhắc | **Lưu quá hạn**: thu theo tháng kèm **phụ thu %** |
| Bảo trì phòng | **Sự cố**: bảo trì ô, hàng hư hỏng, hàng thất lạc; tính phí chủ hàng hoặc **bồi thường** trừ vào hóa đơn |

Giữ từ khuôn Motel: hợp đồng theo kỳ, cọc, giá theo ngày hiệu lực, hóa đơn kỳ hàng loạt chống trùng,
phí chung, khoản phát sinh, thanh lý cấn trừ cọc, ca thu tiền, nhật ký, `clientKey`, i18n, sáng / tối,
launcher, VPS.

## Năm lõi nghiệp vụ
1. **Kho & vị trí** — kho, khu / dãy, ô (m² hoặc pallet, sức chứa, đơn giá, tải trọng, loại bảo quản,
   bảo trì), dịch vụ (bảo vệ, bảo hiểm hàng theo m², thuê kệ…), biểu giá điện, biểu phí bốc xếp.
2. **Hợp đồng** — chủ hàng (công ty / cá nhân, mã số thuế), lượng thuê, đơn giá, hàng gửi, cọc, kỳ thanh
   toán, đơn giá theo ngày hiệu lực, gia hạn, báo trả mặt bằng, chuyển vị trí, thanh lý, hủy trước ngày
   bắt đầu; người được ủy quyền.
3. **Hàng ra vào** — phiếu nhập / xuất (xác nhận giao hàng, kiểm người yêu cầu), phí bốc xếp theo lượt,
   sổ ra vào kho, sự cố hàng hư hỏng / thất lạc.
4. **Chỉ số & hóa đơn** — điện công tơ riêng, hóa đơn kỳ (thuê, dịch vụ, điện, bốc xếp, phí chung, phát
   sinh, phụ thu lưu quá hạn, bồi thường), điều chỉnh có lịch sử, hủy hóa đơn chưa thu.
5. **Tiền & ca** — thu từng phần nhiều hình thức, hoàn tiền, cọc, công nợ, ca & đối soát tiền mặt,
   báo cáo công suất, hàng đang gửi theo chủ hàng, doanh thu bốc xếp.

## Quy trình
```
Khai báo kho / khu / ô → lập hợp đồng (chủ hàng, lượng thuê, cọc, chỉ số điện đầu nếu có)
→ phiếu nhập hàng (bốc xếp) → hằng kỳ: chốt điện → lập hóa đơn → thu tiền / nhắc nợ
→ phiếu xuất theo yêu cầu (chủ hàng / người được ủy quyền, xác nhận giao) → (gia hạn, đổi giá,
chuyển vị trí) → báo trả mặt bằng → xuất hết hàng → thanh lý: hư hỏng, cấn trừ cọc, hoàn dư
```

## Trạng thái ô (suy ra, không lưu tay — BR-04)
**Trống**, **Còn chỗ** (thuê một phần), **Đầy**, **Sắp bắt đầu** (chỉ có hợp đồng chưa tới ngày),
**Báo trả mặt bằng**, **Bảo trì**. Sơ đồ lấp đầy hiện thanh % lấp đầy, phần còn trống, các chủ hàng trong
ô, nợ / quá hạn.

## Phạm vi theo giai đoạn
- **0.1 (bản này):** toàn bộ lõi trên; vai trò Chủ kho / Quản lý kho / Kế toán / Thủ kho; tổng quan &
  nhắc việc; báo cáo kỳ; xuất Excel (hợp đồng, hóa đơn, sổ thu chi, phiếu nhập / xuất); in hóa đơn;
  dữ liệu mẫu; tiếng Việt / English.
- **0.2:** báo giá trước hợp đồng, kiểm kê định kỳ theo chủ hàng (biên bản đối chiếu), chuyển hàng giữa
  ô không đổi hợp đồng, vị trí chi tiết từng lô trong ô, phân quyền theo kho / chi nhánh, in phiếu nhập /
  xuất và biên bản bàn giao, thể tích (m³) và kệ nhiều tầng.
- **1.0:** nhiều chi nhánh trên VPS, hóa đơn điện tử, cổng cho chủ hàng xem phiếu / hóa đơn, chạy thử ở
  kho thật.
