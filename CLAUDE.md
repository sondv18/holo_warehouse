# HOLO Warehouse — ghi chú cho Claude

- Phần mềm quản lý kho cho thuê. Lõi: **kho / khu / ô (m² hoặc pallet) cho thuê từng phần — hợp đồng theo kỳ — phiếu nhập / xuất, bốc xếp, ra vào kho — chỉ số điện & hóa đơn kỳ — tiền & ca**. Nghiệp vụ và mã quy tắc BR-01..BR-31 ở `docs/02-dac-ta.md`; test đặt tên theo mã BR (`tests/warehouse.test.ts`, `packages/shared/src/shared.test.ts`).
- Tính tiền là hàm thuần trong `packages/shared/src/billing.ts` (`rentFor`, `rentCoverage`, `capCoverage`, `overdueRange`, `leaseRent`, `utilityCost`, `allocate`), dùng chung máy chủ và giao diện. Đơn giá theo ngày hiệu lực ở `contract_rents` (`rent = round(qty × unit_price)`); biểu giá điện chốt vào `contracts.tariff_json`, dịch vụ chốt vào `contract_services`, phí bốc xếp chốt vào `movements.handling_json`.
- Sức chứa: `assertCapacity` / `slotUsage` (`apps/server/src/app/contracts.ts`, `venue.ts`) — tổng `qty` các hợp đồng hiệu lực ≤ `slots.capacity`, hợp đồng đã báo trả không tính sau ngày trả; luôn gọi trong `ctx.db.tx` (BEGIN IMMEDIATE). Lượng làm tròn bằng `roundQty` (m² 1 số lẻ, pallet nguyên). Mỗi hợp đồng mỗi kỳ một hóa đơn: chỉ mục duy nhất `idx_invoices_period`.
- `contracts.rent_paid_through` là mốc tiền thuê đã lập hóa đơn; hủy hóa đơn trả lại bằng `invoices.prev_paid_through` và nhả chỉ số / khoản phát sinh (`invoice_id = NULL`).
- Phiếu nhập / xuất (`app/movements.ts`) chỉ đếm kiện / pallet (`goodsBalance`), không phải tồn kho chi tiết. Xuất kiểm người yêu cầu (chủ hàng / `contacts` còn hiệu lực, so `normalizeSearch`). Phí bốc xếp thành `contract_charges` kind `handling` (`client_key = mv:{id}:{k}`). Bồi thường sự cố là `contract_charges` kind `compensation` số âm.
- Thanh lý: `settle` trong `app/money.ts` chạy trong giao dịch; xem trước chạy cùng mã rồi ném `Rollback` để hoàn tác. Chặn khi còn phiếu xuất chờ giao; còn hàng thì cần `goodsReason`.
- Trạng thái ô / hợp đồng / hóa đơn suy ra (`slotMap`, `phaseOf`, `totalsOf`), không lưu tay. Hóa đơn đã lập không sửa dòng: điều chỉnh bằng `invoice_adjustments`.
- Thao tác ghi tiền / tạo chứng từ có `clientKey` chống gửi trùng (`seenKey` / `markKey` hoặc cột `client_key` UNIQUE). Sửa / hủy / giảm giá phải có lý do và `ctx.audit`.
- Monorepo pnpm: `apps/server` (Fastify 5 + node:sqlite), `apps/web` (React 19 + Vite 7 + Tailwind 4), `packages/shared` (alias `@warehouse/shared`). Dựng từ khuôn HOLO Motel. Tiền tố env `WH_`, cổng 48150 (Vite 5330), localStorage `wh.`, cookie `whsid`.
- Node 26 portable trên máy dev: `export PATH="/d/ai_code/pos_local/.tools/node:$PATH"` (dạng `D:/` không chạy trong Git Bash); dùng `pnpm exec`, không dùng npx.
- Kiểm tra trước khi commit: `pnpm typecheck && pnpm lint && pnpm test && pnpm build`.
- Giao diện tiếng Việt qua `t()`; câu mới phải có bản tiếng Anh: `node scripts/i18n.mjs missing out.json` rồi `merge out.json "Nhóm"`. Nhãn động (`t(BIEN[...])`) và thông báo lỗi máy chủ không được test i18n bắt: tự thêm vào `packages/shared/src/i18n/en.ts`; lỗi máy chủ có tham số khớp theo mẫu `{x}`.
- Mọi route API nằm trong `apps/server/src/http/routes.ts`; kiểm quyền bằng `requirePerm` (`app/perm.ts`) theo bảng quyền `packages/shared/src/roles.ts`.
- Tiền lưu số nguyên đồng. Thời gian lưu mili-giây UTC; ngày nghiệp vụ `YYYY-MM-DD`, kỳ `YYYY-MM`, theo múi giờ cơ sở (`today(ctx)`).
- Migration chỉ thêm mới trong `db/migrations.ts`, không sửa migration đã phát hành.
- Máy chủ đọc `index.html` một lần lúc khởi động: build lại web thì phải khởi động lại máy chủ.
- File sao chép từ khuôn có thể là CRLF: sửa nhiều dòng bằng Python (đọc tự chuẩn hóa xuống dòng), `perl -0` không khớp được.
- Không font-weight 800; không nhúng khóa / mật khẩu mặc định. Tài liệu sản phẩm: `docs/`.
