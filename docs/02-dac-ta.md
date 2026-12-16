# 02 · Đặc tả nghiệp vụ và kỹ thuật — HOLO Warehouse

Tiền lưu **số nguyên đồng**. Thời gian lưu **mili-giây UTC**; ngày nghiệp vụ (ngày bắt đầu thuê, ngày
phiếu, ngày lập hóa đơn, hạn trả, mã chứng từ trong ngày) tính theo **múi giờ của cơ sở** (Cài đặt → Cơ
sở; để trống thì theo máy chủ). Ngày nghiệp vụ lưu dạng `YYYY-MM-DD`, kỳ hóa đơn dạng `YYYY-MM`.

Nguyên tắc giữ từ khuôn HOLO: máy chủ **luôn tự tính tiền** (không tin số giao diện gửi lên); đơn giá,
biểu giá điện, dịch vụ và phí bốc xếp **chốt (snapshot)** vào chứng từ; mỗi thao tác tạo chứng từ / ghi
tiền có `clientKey` chống gửi trùng; mọi thao tác sửa / hủy / giảm giá ghi **người, thời điểm, lý do**
vào nhật ký (`audit_log`); chứng từ đã lập không sửa, chỉ điều chỉnh bằng chứng từ liên kết.

Mã quy tắc **BR-xx** dùng làm tên test (`tests/warehouse.test.ts`, `packages/shared/src/shared.test.ts`).

---

## 1. Kho & vị trí
- **Kho** (`warehouses`): `name`, `address`, `sort`, `active`.
- **Khu / dãy** (`zones`): `warehouse_id`, `name`, `sort`, `active`.
- **Ô** (`slots`): `zone_id`, `name`, `unit` (`m2` / `pallet`), `capacity` (sức chứa: m² một chữ số lẻ
  hoặc số pallet nguyên), `price` (đơn giá niêm yết / đơn vị / tháng, chỉ gợi ý khi lập hợp đồng),
  `max_load` (kg / đơn vị, tham khảo), `storage` (`normal` thường, `dry` khô ráo, `cool` mát, `cold`
  lạnh), `note`, `active`, `maintenance` + `maintenance_note`. Không ngừng dùng / đổi đơn vị ô đang có
  hợp đồng; không giảm sức chứa dưới lượng đang cho thuê (BR-29).
- **Dịch vụ** (`services`): bảo vệ, bảo hiểm hàng hóa, thuê kệ…; `price` / tháng, `charge_by`:
  `contract` (mỗi hợp đồng), `unit` (nhân lượng thuê m² / pallet), `qty` (theo số lượng ghi trong hợp
  đồng, vd. số kệ); `default_on`.
- **Thiết lập tính tiền** (cài đặt `billing`): biểu giá điện `flat` (cố định / kWh) hoặc `tiered` (bậc
  thang lũy tiến, `upTo` tăng dần, bậc cuối không giới hạn); `handling` — biểu phí bốc xếp / xe nâng mỗi
  lượt (tên, giá); `overduePct` — phụ thu lưu quá hạn (% tiền thuê, 0 = tắt); `dueDays` (hạn trả sau
  ngày lập, mặc định 5); `expiringDays` (nhắc sắp hết hạn, mặc định 30); `requirePhoto` (bắt buộc ảnh
  đồng hồ khi bắt đầu / chuyển / trả mặt bằng).

## 2. Chủ hàng & hợp đồng
- **Chủ hàng** (`customers`): tên (công ty / hộ kinh doanh / cá nhân), SĐT, loại giấy tờ (`tax` mã số
  thuế / `cccd` / `other`) & số, địa chỉ, ghi chú. API lập hợp đồng nhận `id` chủ hàng đã có hoặc thông
  tin chủ hàng mới.
- **Hợp đồng** (`contracts`, mã `HTyymmddnnnn`): `slot_id`, `customer_id`, `qty` (lượng thuê theo đơn
  vị của ô, làm tròn theo BR-02), `goods` (hàng gửi, điều kiện bảo quản), `metered` (có công tơ điện
  riêng), `start_date`, `end_date`, `deposit`, `cycle_months` (1 / 2 / 3 / 6 / 12), `due_days`,
  `tariff_json` (biểu giá điện chốt khi lập), `rent_paid_through` (tiền thuê đã lập hóa đơn tới ngày),
  `planned_move_out` (báo trả mặt bằng), `move_out_date`, `status` (`active` / `ended` / `cancelled`).
- **Đơn giá theo ngày hiệu lực** (`contract_rents`): `effective_from`, `unit_price`, `rent` = `round(qty
  × unit_price)` (`leaseRent`), lý do. Đổi lượng thuê khi chuyển vị trí cũng thêm một bậc.
- **Dịch vụ của hợp đồng** (`contract_services`): giá, cách tính, số lượng chốt khi lập.
- **Người được ủy quyền** (`contacts`): họ tên, SĐT, số giấy tờ, `from_date` / `to_date`; được yêu cầu
  xuất hàng thay chủ hàng trong thời gian hiệu lực.
- **Lịch sử vị trí** (`contract_slots`): ô, lượng thuê, từ ngày / đến ngày, lý do.
- Trạng thái hiển thị (suy ra): **Sắp bắt đầu**, **Đang thuê**, **Sắp hết hạn** (còn ≤ `expiringDays`
  ngày), **Lưu quá hạn** (qua ngày hết hạn mà chưa thanh lý), **Đã thanh lý**, **Đã hủy**.

## 3. Hàng ra vào
- **Phiếu nhập / xuất** (`movements`, mã `PNyymmddnnnn` / `PXyymmddnnnn`): hợp đồng, ô, `kind`
  (`in` / `out`), `status` (`pending` chờ giao / `done` đã thực hiện / `void` đã hủy), ngày, số kiện,
  số pallet, khối lượng, lô / số tham chiếu, mô tả, người giao (nhập) hoặc người yêu cầu (xuất), người
  nhận, biển số xe, tình trạng hàng / biên bản, ảnh (tối đa 6), `handling_json` (lượt bốc xếp đã chốt
  giá). Phiếu nhập thực hiện ngay; phiếu xuất giao ngay hoặc chờ xác nhận giao.
- **Hàng đang gửi** (`goodsBalance`) = Σ nhập đã thực hiện − Σ xuất đã thực hiện (khi kiểm xuất thì trừ
  cả phiếu xuất chờ giao). Đây là **số đếm theo phiếu**, không phải sổ tồn kho chi tiết của chủ hàng.
- **Sổ ra vào kho** (`gate_logs`): kho, hợp đồng (nếu là người của chủ hàng), họ tên, số giấy tờ, biển
  số, mục đích, giờ vào, giờ ra, người ghi.
- **Sự cố** (`tickets`): ô, hợp đồng liên quan, loại `maintenance` (bảo trì ô) / `damage` (hàng hư
  hỏng) / `loss` (hàng thất lạc), nội dung, trạng thái **Mới báo / Đang xử lý / Đã xong / Đã hủy**, chi
  phí xử lý, tính chi phí cho chủ hàng, bồi thường cho chủ hàng.

## 4. Chỉ số điện (`meter_readings`)
- Chỉ hợp đồng `metered` mới có chỉ số. Mỗi chỉ số: ô, hợp đồng, kiểu (`open` khi bắt đầu, `monthly`
  chốt kỳ, `close` khi trả / chuyển), giá trị, ngày ghi, ảnh đồng hồ, người ghi, `invoice_id`.
- Màn **Chốt chỉ số điện** liệt kê hợp đồng có công tơ riêng đang thuê; nhập nhiều hợp đồng một lần.
- Ảnh: giao diện thu nhỏ (cạnh dài 1280px, JPEG) rồi gửi; máy chủ nhận tối đa 1 MB, lưu trong cơ sở dữ
  liệu (`photos`).

## 5. Tính tiền (hàm thuần trong `@warehouse/shared` — `billing.ts`)
- **Tiền thuê một khoảng ngày** `rentFor(from, to, steps)`: tách theo tháng lịch và bậc giá hiệu lực;
  tháng đủ đúng tiền tháng; tháng lẻ `round(tiền tháng × số ngày / số ngày của tháng)`.
- **Kỳ thanh toán** `rentCoverage` + `capCoverage`: hóa đơn kỳ thu tiền thuê (và dịch vụ) từ ngày sau
  `rent_paid_through` (hoặc ngày bắt đầu) đến hết tháng cuối của kỳ `cycle` tháng, **nhưng không quá
  ngày hết hạn hợp đồng**; sau ngày hết hạn thu từng tháng một.
- **Phụ thu lưu quá hạn** `overdueRange`: phần ngày sau ngày hết hạn trong khoảng tính tiền × `overduePct`.
- **Dịch vụ**: như tiền thuê theo số ngày; `unit` nhân lượng thuê, `qty` nhân số lượng.
- **Điện** `utilityCost(units, tariff)`: `flat` = số dùng × giá; `tiered` = lũy tiến từng bậc. Số dùng =
  cộng dồn chênh lệch các chỉ số chưa tính tiền (kể cả qua chuyển vị trí).
- **Phí chung** `allocate(amount, weights)`: chia đều theo hợp đồng hoặc theo lượng thuê (trọng số
  `round(qty × 10)`); làm tròn đồng, phần lẻ dồn vào phần đầu.

## 6. Hóa đơn & tiền
- **Hóa đơn** (`invoices`, mã `HDyymmddnnnn`): `kind` `monthly` (hóa đơn kỳ), `final` (thanh lý),
  `forfeit` (phí hủy hợp đồng); `period`, `issued_on`, `due_date`, `rent_from` / `rent_to`,
  `prev_paid_through`, `subtotal`, `voided` + lý do.
  Dòng (`invoice_lines`): `rent`, `overdue`, `service`, `electric`, `shared`, `charge`, `handling`,
  `damage`, `compensation` (số âm), `credit` (hoàn trừ, số âm). Khoản bồi thường làm hóa đơn âm thì để
  lại cho hóa đơn sau.
- **Điều chỉnh** (`invoice_adjustments`): số âm / dương + lý do + người + thời điểm.
- **Khoản phát sinh** (`contract_charges`): `charge` phát sinh, `damage` hư hỏng, `shared` phần phí chung,
  `handling` bốc xếp (gắn phiếu), `compensation` bồi thường (âm, gắn sự cố); chờ đến hóa đơn kế tiếp; bỏ
  khoản chưa vào hóa đơn phải có lý do.
- **Sổ tiền** (`payments`, phiếu thu `PT…` / phiếu chi `PC…`): `deposit_in`, `deposit_out`, `payment`,
  `refund`; hình thức `cash`, `transfer`, `card`, `deposit` (cấn trừ cọc), `offset`; gắn ca đang mở.
- Trạng thái hóa đơn suy ra: **Chưa thu**, **Thu một phần**, **Đã thu đủ**, **Đã hủy**; **quá hạn** khi
  còn nợ và đã qua hạn trả. Cọc đang giữ = thu cọc − hoàn / cấn trừ cọc.

## 7. Ca thu tiền (`shifts`)
Mở ca (tiền mặt đầu ca) → các phiếu thu / chi tiền mặt của người đó cộng vào ca → đóng ca: đếm tiền mặt,
lệch phải ghi lý do; báo cáo ròng theo hình thức.

## 8. Quy tắc nghiệp vụ
| Mã | Quy tắc |
|---|---|
| BR-01 | **Cho thuê từng phần**: một ô có nhiều hợp đồng cùng lúc; tổng lượng thuê của các hợp đồng hiệu lực tại mọi ngày **không vượt sức chứa**. Hợp đồng đã báo trả mặt bằng nhường chỗ từ sau ngày trả; lùi ngày trả không được chồng lên hợp đồng đã nhận chỗ đó. Kiểm tra trong giao dịch `BEGIN IMMEDIATE`. |
| BR-02 | Lượng thuê làm tròn theo đơn vị của ô: m² một chữ số lẻ, pallet số nguyên; tiền thuê tháng = `round(lượng × đơn giá)`. |
| BR-03 | Ô **bảo trì** hoặc ngừng dùng không lập / chuyển hợp đồng mới vào; hợp đồng đang thuê không bị ảnh hưởng. |
| BR-04 | Trạng thái ô **suy ra**: Bảo trì › Báo trả mặt bằng › Đầy › Còn chỗ › Sắp bắt đầu › Trống; % lấp đầy = lượng đang thuê / sức chứa. |
| BR-05 | Chỉ số điện **không giảm**, ngày ghi không trước ngày ghi trước; mỗi kỳ một chỉ số (gửi lại thì bỏ qua); chỉ hợp đồng có công tơ riêng; sửa phải có lý do, không sửa chỉ số đã tính vào hóa đơn. Bật `requirePhoto` thì chỉ số đầu / cuối bắt buộc ảnh. |
| BR-06 | Tiền thuê tháng đủ đúng tiền tháng; tháng lẻ tính theo **tỷ lệ số ngày** của tháng đó. |
| BR-07 | Điện tính theo **biểu giá đã chốt** của hợp đồng: cố định hoặc bậc thang lũy tiến. |
| BR-08 | Dịch vụ tính theo hợp đồng / theo lượng thuê / theo số lượng, giá chốt trong hợp đồng. |
| BR-09 | Mỗi hợp đồng mỗi kỳ **một hóa đơn kỳ**; lập hàng loạt bỏ qua hợp đồng đã có; thiếu chỉ số điện thì vẫn lập và cảnh báo. |
| BR-10 | Kỳ thanh toán n tháng: hóa đơn đầu kỳ thu trước tiền thuê & dịch vụ cả kỳ; điện vẫn hằng tháng. |
| BR-11 | Phí chung chia cho các hợp đồng đang thuê của kho, đều theo hợp đồng hoặc theo lượng thuê, phần lẻ dồn vào phần đầu; vào hóa đơn kỳ tới; đã vào hóa đơn thì không bỏ. |
| BR-12 | Thu **từng phần**, nhiều lần, nhiều hình thức; không thu vượt số còn nợ; trạng thái hóa đơn suy ra. |
| BR-13 | Hóa đơn đã lập không sửa dòng: điều chỉnh bằng chứng từ có lý do; **hủy** chỉ hóa đơn kỳ chưa thu, là hóa đơn mới nhất của hợp đồng; hủy thì trả lại chỉ số, khoản phát sinh và ngày đã thu tiền thuê để lập lại. |
| BR-14 | Lập hợp đồng, hóa đơn, phiếu nhập / xuất, lượt ra vào, thu / hoàn tiền, thu cọc, phát sinh, phí chung, chuyển vị trí, thanh lý có `clientKey`: gửi lại không tạo chứng từ thứ hai. |
| BR-15 | Đổi đơn giá theo **ngày hiệu lực**: các ngày trước giữ giá cũ; không đổi cho khoảng tiền thuê đã lập hóa đơn. |
| BR-16 | Gia hạn: ngày hết hạn mới phải sau ngày cũ; có lý do, ghi nhật ký. |
| BR-17 | Chuyển vị trí: ô mới phải đủ chỗ (BR-01) cho lượng thuê mới; khác đơn vị thì phải nhập lượng và đơn giá mới; có công tơ thì chốt chỉ số cuối ô cũ và đầu ô mới; giữ lịch sử; tiền thuê đổi từ ngày chuyển. |
| BR-18 | Thanh lý: hóa đơn thanh lý gồm tiền thuê đến ngày trả (hoặc **hoàn trừ** tiền đã thu sau ngày trả), điện (nếu có), phát sinh, hư hỏng mặt bằng; **cấn trừ cọc** vào các hóa đơn còn nợ; thu thêm hoặc **hoàn phần cọc dư**. Còn thiếu thì phải có quyền ghi nợ và lý do. Xem trước chạy đúng mã thanh lý rồi hoàn tác. |
| BR-19 | Đóng ca: tiền mặt đếm được lệch với sổ phải ghi lý do. |
| BR-20 | Biểu giá điện và giá dịch vụ **chốt vào hợp đồng**; đổi thiết lập chỉ áp cho hợp đồng mới, hoặc khi chủ động áp biểu giá hiện hành cho hợp đồng (có lý do). |
| BR-21 | Máy chủ kiểm quyền theo vai trò cho mọi thao tác (không tin giao diện). |
| BR-22 | **Hủy hợp đồng** chỉ trước khi có hóa đơn và phiếu nhập / xuất; hoàn một phần hoặc toàn bộ cọc, phần giữ lại thành hóa đơn **phí hủy** thu bằng cọc. |
| BR-23 | **Phiếu nhập / xuất** chỉ đếm kiện / pallet theo hợp đồng; phải có số kiện hoặc pallet; ngày phiếu không trước ngày bắt đầu. Người yêu cầu xuất phải là **chủ hàng hoặc người được ủy quyền còn hiệu lực** (so tên không dấu); **không xuất quá số đang gửi** (tính cả phiếu xuất chờ giao). Hủy phiếu có lý do; không hủy phiếu nhập khi hàng của nó đã được xuất. |
| BR-24 | Nhắc việc ở **Tổng quan**: hóa đơn quá hạn, hợp đồng sắp / quá hạn, hợp đồng chưa chốt điện, chưa có hóa đơn kỳ, sự cố chưa xong, phiếu xuất chờ giao, người đang ở trong kho. |
| BR-25 | **Phí bốc xếp / xe nâng** theo lượt: giá chốt vào phiếu khi lập; thành khoản phát sinh khi phiếu thực hiện; hủy phiếu bỏ khoản chưa vào hóa đơn; đã vào hóa đơn thì không hủy phiếu (điều chỉnh hóa đơn). |
| BR-26 | **Sổ ra vào kho**: ghi vào (tên bắt buộc, `clientKey`), ghi ra một lần; lọc người đang ở trong kho. Chỉ là sổ ghi nội bộ. |
| BR-27 | **Lưu quá hạn**: hóa đơn kỳ không thu trước quá ngày hết hạn; sau ngày hết hạn tính tiền thuê từng tháng và **phụ thu** `overduePct` % trên tiền thuê của những ngày quá hạn. |
| BR-28 | **Sự cố** hàng hư hỏng / thất lạc phải gắn hợp đồng của chủ hàng. Chi phí có thể tính cho chủ hàng (cần quyền lập hóa đơn); **bồi thường** cho chủ hàng (cần quyền điều chỉnh hóa đơn, chỉ một lần mỗi sự cố) thành khoản âm trừ vào hóa đơn kế tiếp. |
| BR-29 | Không giảm **sức chứa** ô dưới lượng đang cho thuê; không đổi đơn vị hoặc ngừng dùng ô đang có hợp đồng. |
| BR-30 | Thanh lý khi theo phiếu **còn hàng trong ô** phải ghi lý do; còn **phiếu xuất chờ giao** thì phải xác nhận hoặc hủy trước. Xem trước thanh lý hiện số hàng còn lại. |
| BR-31 | Ô tính theo pallet: số pallet đang gửi theo phiếu không vượt số pallet đã thuê. |

## 9. Phân quyền
| Vai trò | Quyền |
|---|---|
| Chủ kho (owner) | toàn quyền |
| Quản lý kho (manager) | như chủ, trừ cài đặt và tài khoản |
| Kế toán (accountant) | xem, chốt chỉ số, lập hóa đơn, thu tiền, ca, báo cáo, nhật ký |
| Thủ kho (staff) | xem, chủ hàng & người được ủy quyền, phiếu nhập / xuất, ra vào kho, chốt chỉ số, sự cố, thu tiền, ca |

Quyền: `slot.view`, `customer.manage`, `goods.manage`, `gate.manage`, `contract.create`, `contract.edit`,
`contract.terminate`, `meter.read`, `invoice.create`, `invoice.void`, `price.override`, `payment.collect`,
`payment.refund`, `payment.debt`, `maintenance.update`, `shift.manage`, `report.view`, `audit.view`,
`venue.manage`, `settings.manage`, `users.manage`. **Phân quyền theo kho / chi nhánh** để giai đoạn 2.

## 10. Báo cáo
- **Tổng quan**: lấp đầy (% và m² / pallet), ô trống hẳn, hợp đồng đang thuê / sắp bắt đầu, bảo trì, đã
  lập hóa đơn và đã thu trong tháng, công nợ, quá hạn, cọc đang giữ, việc cần làm (BR-24), phiếu nhập /
  xuất hôm nay, ô còn chỗ.
- **Báo cáo kỳ** (tối đa 36 tháng): **công suất** theo tháng (Σ lượng × ngày / sức chứa × ngày), đã
  lập / đã thu, số phiếu nhập / xuất; cơ cấu hóa đơn theo loại dòng, thực thu theo hình thức, cọc, công
  nợ theo chủ hàng, theo kho, **hàng đang gửi theo chủ hàng**, doanh thu bốc xếp.
- Xuất Excel (CSV UTF-8): hợp đồng, hóa đơn theo kỳ, sổ thu chi, phiếu nhập / xuất.
- Nhật ký thao tác (chủ, quản lý, kế toán).

## 11. Kiểm soát chung
- Người / thời điểm / lý do cho mọi sửa, hủy, điều chỉnh, đổi giá, gia hạn, thôi ủy quyền, sửa chỉ số,
  hủy phiếu.
- Chứng từ liên kết: hóa đơn ↔ dòng ↔ điều chỉnh ↔ phiếu thu chi; chỉ số ↔ hóa đơn; phiếu nhập / xuất ↔
  phí bốc xếp ↔ hóa đơn; sự cố ↔ khoản phí / bồi thường.
- Chống gửi trùng (`clientKey`) — BR-14.
- Tìm kiếm không dấu (tên, SĐT, mã số thuế, ô, mã, lô, biển số), lọc, xuất Excel; sao lưu hằng ngày
  (kế thừa khuôn); đối soát cuối ca (BR-19) và cuối kỳ (báo cáo kỳ).
- Giao diện tiếng Việt / English, sáng / tối.

## 12. API chính (`/api/v1`)
| Nhóm | Đường dẫn |
|---|---|
| Kho & vị trí | `GET/POST /warehouses`, `PUT /warehouses/:id`, `GET/POST /zones`, `PUT /zones/:id`, `GET/POST /slots`, `PUT /slots/:id`, `POST /slots/:id/maintenance`, `GET/POST /services`, `PUT /services/:id`, `GET/PUT /billing`, `GET /map` |
| Chủ hàng | `GET /customers?q=`, `GET/PUT /customers/:id` |
| Hợp đồng | `GET /contracts?q=&status=&warehouseId=`, `GET /contracts/export`, `POST /contracts`, `GET /contracts/:id`, `POST /contracts/:id/{renew,rent,terms,move-out-notice,contacts,transfer,cancel,deposit,charges,terminate/preview,terminate}`, `POST /contacts/:id/leave`, `POST /charges/:id/void` |
| Hàng ra vào | `GET /movements?q=&kind=&status=&from=&to=`, `GET /movements/export`, `POST /movements`, `GET /movements/:id`, `POST /movements/:id/{confirm,void}`, `GET /gate?open=&date=&warehouseId=&q=`, `POST /gate`, `POST /gate/:id/out` |
| Chỉ số | `GET /meters?period=&warehouseId=`, `POST /meters`, `PUT /readings/:id`, `POST /photos`, `GET /photos/:id` |
| Hóa đơn | `GET /invoices?period=&status=&warehouseId=&q=`, `GET /invoices/export?period=`, `POST /invoices/generate`, `GET /invoices/:id`, `POST /invoices/:id/{adjust,void,payments,refunds}`, `GET/POST /shared-costs`, `POST /shared-costs/:id/void` |
| Sự cố | `GET /tickets?status=`, `POST /tickets`, `PUT /tickets/:id` |
| Ca, báo cáo | `GET /shifts/current`, `GET /shifts`, `POST /shifts/{open,close}`, `GET /dashboard`, `GET /reports/summary?from=&to=`, `GET /reports/payments.csv`, `GET /audit` |
| Khác (khuôn) | thiết lập, đăng nhập, tài khoản, cơ sở, sao lưu, `POST /demo/seed`, `GET /events` (SSE) |
