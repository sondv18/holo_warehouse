# HOLO Warehouse

Phần mềm quản lý **kho cho thuê**: kho / khu / ô tính theo m² hoặc pallet, cho thuê từng phần (nhiều chủ hàng chung một ô, không vượt sức chứa), sơ đồ lấp đầy, hợp đồng theo kỳ (chủ hàng, người được ủy quyền, cọc, kỳ thanh toán 1–12 tháng, đơn giá theo ngày hiệu lực), phiếu nhập / xuất hàng (kiện, pallet, lô, ảnh, biên bản, xác nhận giao), phí bốc xếp / xe nâng theo lượt, sổ ra vào kho, điện công tơ riêng cho kho lạnh, hóa đơn kỳ lập hàng loạt chống trùng, phụ thu lưu quá hạn, sự cố hàng hư hỏng / thất lạc và bồi thường, thu từng phần, công nợ, thanh lý cấn trừ cọc, ca thu tiền, báo cáo công suất, hàng đang gửi theo chủ hàng và doanh thu. Chạy trên máy Windows không cần mạng (điện thoại của thủ kho vào qua Wi-Fi) hoặc trên VPS gắn tên miền.

Giấy phép: GPL-3.0-or-later. Dựng từ khuôn HOLO Motel; cùng khuôn với HOLO Hotel, HOLO POS và HOLO Content.

## Cách chủ kho dùng

```
Khai báo kho / khu / ô → lập hợp đồng (chủ hàng, lượng thuê, cọc) → phiếu nhập hàng (bốc xếp)
→ hằng kỳ: chốt điện (nếu có) → lập hóa đơn → thu tiền / nhắc nợ → phiếu xuất theo yêu cầu
→ báo trả mặt bằng → xuất hết hàng → thanh lý, cấn trừ cọc, hoàn dư
```

Lõi: kho & vị trí — hợp đồng — hàng ra vào — chỉ số & hóa đơn kỳ — tiền & ca. Phiếu nhập / xuất chỉ **ghi nhận** số kiện / pallet, không thay sổ tồn kho chi tiết của chủ hàng. Đặc tả và mã quy tắc BR: [docs/02-dac-ta.md](docs/02-dac-ta.md). Kế hoạch: [docs/03-ke-hoach.md](docs/03-ke-hoach.md).

## Trạng thái

Bản 0.1: đủ lõi kho cho thuê (xem [docs/01-mo-ta-san-pham.md](docs/01-mo-ta-san-pham.md)); nhân viên & phân quyền (Chủ kho / Quản lý kho / Kế toán / Thủ kho); nhật ký thao tác, xuất Excel, in hóa đơn, dữ liệu mẫu; giao diện sáng/tối, đổi màu, menu ngang/dọc, tiếng Việt/English; bản Windows (launcher, bộ cài), bản VPS (Docker + Caddy). Báo giá, kiểm kê, vị trí lô chi tiết, phân quyền theo kho, in phiếu: giai đoạn 2.

## Chạy khi phát triển

Cần Node 26 và pnpm 10.

```bash
pnpm install
pnpm dev          # máy chủ :48150 (tsx watch) + giao diện Vite :5330
pnpm typecheck && pnpm lint && pnpm test
pnpm build        # apps/web/dist + apps/server/dist/main.cjs
```

Chạy bản đã build:

```bash
WH_WEB_DIR=apps/web/dist node apps/server/dist/main.cjs
```

Mở trình duyệt tại địa chỉ máy chủ in ra, tạo tài khoản chủ kho.

## Cài trên VPS

```bash
curl -fsSL https://raw.githubusercontent.com/sondv18/holo_warehouse/main/deploy/install.sh -o install.sh
sudo bash install.sh
```

Docker + Caddy (HTTPS tự động), sao lưu hằng ngày. Chi tiết: [docs/04-cai-dat-vps.md](docs/04-cai-dat-vps.md).

## Biến môi trường

| Biến | Ý nghĩa | Mặc định |
|---|---|---|
| `WH_DATA_DIR` | Thư mục dữ liệu (`warehouse.db`, `secret.key`, log) | `%LOCALAPPDATA%\WarehouseHoloAI\data` hoặc `~/.local/share/WarehouseHoloAI/data` |
| `WH_PORT` | Cổng | 48150 (chế độ máy tự tìm cổng trống) |
| `WH_WEB_DIR` | Thư mục giao diện đã build | — |
| `WH_SECRET` | Chuỗi bí mật để mã hóa thông tin nhạy cảm (nên đặt trên VPS); nếu trống tự sinh `secret.key` | — |
| `WH_MODE` | `desktop` hoặc `server` (VPS) | desktop |
| `WH_PUBLIC_HOSTS` | Tên miền được phép (chế độ server) | — |
| `WH_SETUP_TOKEN` | Mã bắt buộc khi tạo tài khoản chủ trên VPS | sinh ngẫu nhiên, in ra log và file `setup-token.txt` |
| `WH_HOST`, `WH_ALLOW_LAN` | Địa chỉ lắng nghe (server); cho máy khác trong LAN truy cập (desktop) | 127.0.0.1 ở desktop, 0.0.0.0 ở server |
| `WH_SECURE_COOKIE`, `WH_TRUST_PROXY` | Cookie chỉ qua HTTPS; IP proxy tin cậy (sau Caddy/Nginx) | 1; loopback,uniquelocal |
| `WH_BACKUP_DIR`, `WH_BACKUP_KEEP` | Thư mục sao lưu hằng ngày; số bản giữ lại | `<dữ liệu>/backups`; 14 |

## Cấu trúc

```
apps/server     Fastify 5 + node:sqlite, API /api/v1
apps/web        React 19 + Vite + Tailwind 4 + TanStack Query
packages/shared Kiểu dữ liệu, Zod, vai trò/quyền, bản dịch
tests           Test API bằng vitest
docs            Mô tả, đặc tả, kế hoạch
```

Tài liệu chi tiết: [docs/README.md](docs/README.md).

## Miễn trừ trách nhiệm, điều khoản bổ sung, bảo mật

HOLO Warehouse được cung cấp **nguyên trạng, không có bảo hành**. Tác giả chỉ chịu trách nhiệm về bản phát hành chính thức tại kho mã này; **bản do người khác sửa đổi, đóng gói lại hoặc tải từ nguồn khác thuộc trách nhiệm của người sửa đổi, phân phối**, kể cả lỗi bảo mật do họ gây ra.

- [MIEN-TRU-TRACH-NHIEM.md](MIEN-TRU-TRACH-NHIEM.md): miễn trừ trách nhiệm (tiếng Việt, có tóm tắt tiếng Anh).
- [DIEU-KHOAN-BO-SUNG.md](DIEU-KHOAN-BO-SUNG.md): điều khoản bổ sung theo Điều 7 GPL-3 (bản sửa đổi phải ghi rõ, không dùng tên và thương hiệu HOLO, bồi hoàn).
- [SECURITY.md](SECURITY.md): cơ chế bảo mật và cách báo lỗ hổng (báo riêng, không mở issue công khai).

The additional terms under GPLv3 section 7 in `DIEU-KHOAN-BO-SUNG.md` apply to this program and all modified versions.
