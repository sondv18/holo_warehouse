// SPDX-License-Identifier: GPL-3.0-or-later
// Nội dung các tour của HOLO Warehouse. Chỉ là dữ liệu: câu tiếng Việt gốc (dịch ở ../i18n.en.ts) + tên data-tour.
// Thêm tour mới: viết một TourDef, thêm vào TOURS, gắn data-tour="..." vào JSX của màn tương ứng,
// thêm bản dịch tiếng Anh vào ../i18n.en.ts. onboarding.test.ts tự kiểm tra selector có trong mã nguồn.
// Nguyên tắc nội dung: phiếu nhập / xuất chỉ ghi nhận giao nhận, không phải sổ tồn kho chi tiết của chủ hàng.
import type { ChecklistItemDef, JourneyDef, TourDef } from '../types.ts';

const welcome: TourDef = {
  id: 'welcome',
  title: 'Chào mừng đến HOLO Warehouse',
  screen: 'Tổng quan',
  summary: 'Làm quen menu, số liệu tổng quan và danh sách việc cần làm.',
  routes: ['/dashboard'],
  steps: [
    {
      route: '/dashboard',
      title: 'Chào mừng đến HOLO Warehouse',
      body: 'Hướng dẫn sẽ đi lần lượt qua các màn chính theo công việc của kho cho thuê. Bấm "Tiếp" để xem, "Bỏ qua" để dừng; mở lại và tiếp tục bất cứ lúc nào ở mục Hướng dẫn.',
    },
    {
      target: ['nav-main', 'nav-mobile-menu'],
      title: 'Menu chính',
      body: 'Sơ đồ lấp đầy, hợp đồng, phiếu nhập / xuất, ra vào kho, chỉ số điện, hóa đơn, chủ hàng, sự cố, báo cáo. Bạn chỉ thấy các màn mà tài khoản được phép dùng.',
      side: 'right',
    },
    {
      target: 'dash-stats',
      title: 'Số liệu tổng quan',
      body: 'Tỷ lệ lấp đầy theo m² và pallet, vị trí còn trống, tiền đã lập hóa đơn trong tháng và công nợ (quá hạn, cọc đang giữ).',
      side: 'bottom',
    },
    {
      target: 'onb-checklist',
      optional: true,
      title: 'Việc cần làm để bắt đầu',
      body: 'Danh sách 6 việc tự đánh dấu khi bạn làm xong (tính từ dữ liệu kho). Bấm một việc để được hướng dẫn từng bước.',
      side: 'bottom',
    },
    {
      target: 'dash-todo',
      optional: true,
      title: 'Việc trong kỳ',
      body: 'Hợp đồng chưa có hóa đơn, hóa đơn quá hạn, phiếu xuất chờ giao, người còn ở trong kho, hợp đồng sắp hết hạn. Bấm một dòng để đi tới màn cần làm.',
      side: 'top',
    },
    {
      target: 'onb-help',
      title: 'Cần trợ giúp?',
      body: 'Nút ❓ ở góc màn hình mở hướng dẫn từ màn đang xem đến hết, hoặc chỉ màn đó. Trang Hướng dẫn trong menu cho xem lại toàn bộ hoặc tiếp tục từ chỗ dừng.',
      side: 'left',
    },
  ],
};

const storeInfo: TourDef = {
  id: 'store-info',
  title: 'Cài đặt kho',
  screen: 'Cài đặt',
  summary: 'Tên, địa chỉ in trên hóa đơn, tài khoản nhận chuyển khoản, dữ liệu mẫu.',
  routes: ['/settings'],
  perms: ['settings.manage'],
  steps: [
    {
      target: 'settings-shop',
      route: '/settings',
      title: 'Thông tin cơ sở',
      body: 'Điền tên kho, địa chỉ, số điện thoại. Các thông tin này hiện trên hóa đơn gửi chủ hàng. Bấm "Lưu thay đổi" sau khi sửa.',
      side: 'bottom',
    },
    {
      target: 'settings-demo',
      optional: true,
      title: 'Dùng thử với dữ liệu mẫu',
      body: 'Chưa khai báo ô kho nào thì có thể tạo dữ liệu mẫu (2 kho, 12 ô, hợp đồng, phiếu, hóa đơn) để xem phần mềm chạy thế nào trước khi nhập dữ liệu thật.',
      side: 'top',
    },
    {
      target: 'settings-print',
      optional: true,
      title: 'In hóa đơn',
      body: 'Chọn khổ giấy và lời chào cuối hóa đơn. Hóa đơn kỳ cũng in được khổ A5 / A4 từ màn Hóa đơn.',
      side: 'top',
    },
    {
      target: 'settings-tabs',
      title: 'Giao diện và tài khoản',
      body: 'Thẻ Giao diện để đổi ngôn ngữ, chế độ tối, màu chủ đạo, menu ngang hoặc dọc và bật / tắt hướng dẫn. Thẻ Tài khoản để đổi mật khẩu.',
      side: 'bottom',
    },
  ],
};

const venue: TourDef = {
  id: 'venue',
  title: 'Kho, ô và biểu giá',
  screen: 'Kho & vị trí',
  summary: 'Khai báo kho, khu / dãy, ô (m² hoặc pallet), dịch vụ, giá điện và phí bốc xếp.',
  routes: ['/slots'],
  perms: ['venue.manage'],
  steps: [
    {
      target: 'slots-tabs',
      route: '/slots',
      title: 'Ba phần cần khai báo',
      body: 'Kho, khu, ô: mỗi ô tính theo m² hoặc pallet, có sức chứa, đơn giá, loại bảo quản. Dịch vụ theo hợp đồng, theo lượng thuê hoặc theo số lượng (bảo vệ, bảo hiểm hàng, thuê kệ). Giá điện, phí bốc xếp / xe nâng mỗi lượt, phụ thu lưu quá hạn.',
      side: 'bottom',
    },
    {
      target: 'slots-add-warehouse',
      optional: true,
      title: 'Thêm kho',
      body: 'Bắt đầu bằng kho, rồi thêm khu / dãy và ô trong từng kho. Đổi đơn giá ô chỉ áp dụng cho hợp đồng lập sau, hợp đồng đang thuê giữ giá đã ký.',
      side: 'left',
    },
  ],
};

const customers: TourDef = {
  id: 'customers',
  title: 'Chủ hàng',
  screen: 'Chủ hàng',
  summary: 'Danh bạ chủ hàng, thông tin liên hệ, mã số thuế và hợp đồng của từng người.',
  routes: ['/customers'],
  perms: ['slot.view'],
  steps: [
    {
      target: 'customers-search',
      route: '/customers',
      title: 'Tìm chủ hàng',
      body: 'Tìm theo tên, số điện thoại hoặc mã số thuế. Chủ hàng mới được thêm ngay khi lập hợp đồng.',
      side: 'bottom',
    },
    {
      target: 'customers-list',
      optional: true,
      title: 'Hồ sơ chủ hàng',
      body: 'Bấm một chủ hàng để sửa thông tin liên hệ, giấy tờ và xem các hợp đồng thuê kho của họ.',
      side: 'top',
    },
  ],
};

const slotMap: TourDef = {
  id: 'map',
  title: 'Sơ đồ lấp đầy',
  screen: 'Sơ đồ lấp đầy',
  summary: 'Phần đã thuê, phần còn trống của từng ô; lập hợp đồng cho ô còn chỗ.',
  routes: ['/map'],
  perms: ['slot.view'],
  steps: [
    {
      target: 'map-legend',
      route: '/map',
      optional: true,
      title: 'Trạng thái ô',
      body: 'Trống, còn chỗ, đầy, sắp bắt đầu, báo trả mặt bằng, bảo trì. Bấm một trạng thái để chỉ hiện các ô đó.',
      side: 'bottom',
    },
    {
      target: 'map-slots',
      optional: true,
      title: 'Ô kho',
      body: 'Thanh % cho biết đã cho thuê bao nhiêu m² / pallet. Mỗi ô liệt kê các chủ hàng đang thuê chung và số tiền còn nợ. Bấm ô để xem hợp đồng hoặc lập hợp đồng cho phần còn trống.',
      side: 'top',
    },
    {
      target: 'map-new-contract',
      optional: true,
      title: 'Lập hợp đồng thuê kho',
      body: 'Chọn ô, chủ hàng, lượng thuê (m² hoặc pallet), đơn giá, hàng gửi, tiền cọc, kỳ thanh toán, dịch vụ và người được ủy quyền. Máy chặn khi tổng lượng thuê vượt sức chứa của ô.',
      side: 'left',
    },
  ],
};

const contracts: TourDef = {
  id: 'contracts',
  title: 'Hợp đồng thuê kho',
  screen: 'Hợp đồng',
  summary: 'Tìm hợp đồng, gia hạn, đổi đơn giá, chuyển vị trí, thanh lý và hoàn cọc.',
  routes: ['/contracts'],
  perms: ['slot.view'],
  steps: [
    {
      target: 'contracts-filter',
      route: '/contracts',
      title: 'Tìm và lọc',
      body: 'Tìm theo tên chủ hàng, số điện thoại, giấy tờ, vị trí hoặc mã hợp đồng; lọc đang thuê, sắp bắt đầu, sắp hết hạn, còn nợ, đã thanh lý; lọc theo kho.',
      side: 'bottom',
    },
    {
      target: 'contracts-list',
      optional: true,
      title: 'Chi tiết hợp đồng',
      body: 'Bấm một hợp đồng để lập phiếu nhập / xuất, thu cọc, gia hạn, đổi đơn giá, thêm người được ủy quyền, báo trả mặt bằng, chuyển vị trí, hoặc thanh lý: trừ hư hỏng, cấn trừ cọc, hoàn phần dư (xem trước rồi mới chốt).',
      side: 'top',
    },
    {
      target: 'contracts-export',
      optional: true,
      title: 'Xuất Excel',
      body: 'Tải danh sách hợp đồng về máy để lưu trữ hoặc gửi kế toán.',
      side: 'left',
    },
  ],
};

const movements: TourDef = {
  id: 'movements',
  title: 'Phiếu nhập / xuất hàng gửi',
  screen: 'Phiếu nhập / xuất',
  summary: 'Ghi hàng của chủ hàng vào, ra kho: kiện, pallet, lô, ảnh, bốc xếp, xác nhận giao.',
  routes: ['/movements'],
  perms: ['slot.view'],
  steps: [
    {
      target: 'movements-in',
      route: '/movements',
      optional: true,
      title: 'Nhập hàng',
      body: 'Chọn hợp đồng, ghi số kiện, số pallet, khối lượng, lô, biển số xe, tình trạng hàng và chụp ảnh. Ghi số lượt xe nâng / bốc xếp để phí tự vào hóa đơn kỳ tới. Số pallet gửi không vượt số pallet đã thuê.',
      side: 'bottom',
    },
    {
      target: 'movements-out',
      optional: true,
      title: 'Xuất hàng',
      body: 'Người yêu cầu xuất phải là chủ hàng hoặc người được ủy quyền trong hợp đồng; không xuất vượt số đang gửi. Chưa giao ngay thì phiếu ở trạng thái chờ giao, bấm Giao hàng khi bàn giao.',
      side: 'bottom',
    },
    {
      target: 'movements-filter',
      title: 'Tìm và lọc phiếu',
      body: 'Tìm theo mã phiếu, chủ hàng, lô, biển số; lọc nhập / xuất, trạng thái và khoảng ngày.',
      side: 'bottom',
    },
    {
      target: 'movements-list',
      optional: true,
      title: 'Danh sách phiếu',
      body: 'Phiếu chỉ ghi nhận giao nhận, không phải sổ tồn kho chi tiết của chủ hàng. Hủy phiếu phải ghi lý do; phiếu đã có phí bốc xếp vào hóa đơn thì không hủy được.',
      side: 'top',
    },
  ],
};

const gate: TourDef = {
  id: 'gate',
  title: 'Ra vào kho',
  screen: 'Ra vào kho',
  summary: 'Sổ ghi người và xe vào, ra kho; biết ai còn đang ở trong kho.',
  routes: ['/gate'],
  perms: ['gate.manage'],
  steps: [
    {
      target: 'gate-new',
      route: '/gate',
      optional: true,
      title: 'Ghi vào kho',
      body: 'Ghi tên, giấy tờ, biển số xe, chủ hàng liên quan và mục đích (nhận hàng, giao hàng, sửa chữa...). Khi người đó ra, bấm Ghi ra ở dòng tương ứng.',
      side: 'left',
    },
    {
      target: 'gate-filter',
      title: 'Lọc sổ ra vào',
      body: 'Mặc định hiện người đang ở trong kho; chọn Theo ngày để xem lại sổ của một ngày.',
      side: 'bottom',
    },
  ],
};

const meters: TourDef = {
  id: 'meters',
  title: 'Chốt chỉ số điện',
  screen: 'Chỉ số điện',
  summary: 'Ghi số điện hằng kỳ cho hợp đồng có công tơ riêng (kho lạnh, kho mát), có ảnh đồng hồ.',
  routes: ['/meters'],
  perms: ['meter.read'],
  steps: [
    {
      target: 'meters-filter',
      route: '/meters',
      title: 'Kỳ, kho và ngày ghi',
      body: 'Chọn tháng cần chốt, lọc theo kho và ngày đi ghi số. Chỉ hợp đồng có công tơ riêng mới cần chốt.',
      side: 'bottom',
    },
    {
      target: 'meters-sheet',
      optional: true,
      title: 'Ghi số mới',
      body: 'Nhập số điện mới cho từng hợp đồng; ô trống hiện số lần trước. Bấm biểu tượng máy ảnh để chụp ảnh đồng hồ làm bằng chứng. Số nhỏ hơn số cũ sẽ bị chặn.',
      side: 'top',
    },
    {
      target: 'meters-save',
      title: 'Lưu một lần',
      body: 'Bấm "Lưu" để ghi tất cả các số vừa nhập. Sau khi chốt xong, sang màn Hóa đơn để lập hóa đơn kỳ.',
      side: 'left',
    },
  ],
};

const invoices: TourDef = {
  id: 'invoices',
  title: 'Hóa đơn kỳ và thu tiền',
  screen: 'Hóa đơn',
  summary: 'Lập hóa đơn kỳ hàng loạt, thu tiền, nhắc nợ, in hóa đơn, phí chung.',
  routes: ['/invoices'],
  perms: ['slot.view'],
  steps: [
    {
      target: 'invoices-tabs',
      route: '/invoices',
      title: 'Hóa đơn và phí chung',
      body: 'Thẻ Phí chung để ghi các khoản chung của kho (điện chiếu sáng, vệ sinh, bảo vệ...) và chia cho các hợp đồng đều nhau hoặc theo lượng thuê.',
      side: 'bottom',
    },
    {
      target: 'invoices-generate',
      optional: true,
      title: 'Lập hóa đơn kỳ',
      body: 'Một lần bấm lập hóa đơn cho mọi hợp đồng trong kỳ: tiền thuê theo ngày lẻ, phụ thu lưu quá hạn, dịch vụ, điện, phí bốc xếp, phí chung, khoản phát sinh, bồi thường. Mỗi hợp đồng mỗi kỳ chỉ có một hóa đơn.',
      side: 'left',
    },
    {
      target: 'invoices-filter',
      title: 'Lọc hóa đơn',
      body: 'Chọn kỳ, trạng thái (chưa thu, thu một phần, quá hạn...), kho, hoặc tìm theo vị trí, chủ hàng, mã.',
      side: 'bottom',
    },
    {
      target: 'invoices-list',
      optional: true,
      title: 'Thu tiền, nhắc nợ, in',
      body: 'Bấm một hóa đơn để thu tiền (thu từng phần được), chép tin nhắn nhắc nợ, in hóa đơn, điều chỉnh có lý do hoặc hủy hóa đơn chưa thu.',
      side: 'top',
    },
  ],
};

const maintenance: TourDef = {
  id: 'maintenance',
  title: 'Sự cố',
  screen: 'Sự cố',
  summary: 'Bảo trì ô kho, hàng hư hỏng, hàng thất lạc; chi phí và bồi thường.',
  routes: ['/maintenance'],
  perms: ['slot.view'],
  steps: [
    {
      target: 'maint-new',
      route: '/maintenance',
      optional: true,
      title: 'Báo sự cố',
      body: 'Chọn loại (bảo trì ô, hàng hư hỏng, hàng thất lạc), ô và hợp đồng liên quan. Có thể tính chi phí cho chủ hàng, hoặc ghi bồi thường để trừ vào hóa đơn kế tiếp.',
      side: 'left',
    },
    {
      target: 'maint-filter',
      title: 'Theo dõi sự cố',
      body: 'Xem sự cố chưa xong, đang xử lý hoặc tất cả. Bấm một sự cố để cập nhật trạng thái và chi phí.',
      side: 'bottom',
    },
  ],
};

const reports: TourDef = {
  id: 'reports',
  title: 'Báo cáo và ca thu tiền',
  screen: 'Báo cáo',
  summary: 'Lấp đầy, doanh thu, công nợ, hàng đang gửi theo chủ hàng; ca thu tiền; nhật ký thao tác.',
  routes: ['/reports'],
  perms: ['report.view'],
  steps: [
    {
      target: 'reports-tabs',
      route: '/reports',
      title: 'Báo cáo, ca, nhật ký',
      body: 'Báo cáo kỳ; Ca thu tiền để mở ca, đóng ca, đối soát tiền mặt; Nhật ký ai sửa, ai hủy, ai giảm giá kèm lý do.',
      side: 'bottom',
    },
    {
      target: 'reports-filter',
      title: 'Chọn khoảng kỳ',
      body: 'Chọn từ kỳ đến kỳ cần xem.',
      side: 'bottom',
    },
    {
      target: 'reports-stats',
      optional: true,
      title: 'Số liệu tổng',
      body: 'Đã lập hóa đơn, thực thu, cọc thu / hoàn, công nợ hiện tại. Bên dưới là số liệu theo kỳ, theo kho, hàng đang gửi theo chủ hàng và doanh thu bốc xếp.',
      side: 'bottom',
    },
    {
      target: 'reports-export',
      title: 'Xuất sổ thu chi',
      body: 'Tải sổ thu chi trong khoảng kỳ đã chọn về máy (Excel / CSV).',
      side: 'bottom',
    },
  ],
};

// Chưa có tour "Có gì mới": 0.1.0 là bản đầu tiên. Bản sau thêm TourDef với whatsNewVersion (xem docs/onboarding.md).
export const TOURS: TourDef[] = [welcome, storeInfo, venue, customers, slotMap, contracts, movements, gate, meters, invoices, maintenance, reports];

/**
 * Hành trình đầy đủ theo thứ tự công việc của kho cho thuê: cài đặt → kho, ô, biểu giá → chủ hàng → lập hợp đồng
 * (sơ đồ lấp đầy) → quản lý hợp đồng → phiếu nhập / xuất hàng gửi → ra vào kho → chốt điện → hóa đơn và thu tiền
 * → báo cáo. Màn không có quyền thì tự bỏ qua (thủ kho: Tổng quan → Chủ hàng → Sơ đồ lấp đầy → Hợp đồng →
 * Phiếu nhập / xuất → Ra vào kho → Chỉ số điện → Hóa đơn).
 */
export const FULL_JOURNEY: JourneyDef = {
  id: 'journey-full',
  title: 'Hướng dẫn đầy đủ',
  summary: 'Đi lần lượt qua các màn chính, từ cài đặt, khai báo kho và ô, chủ hàng, lập hợp đồng, phiếu nhập / xuất tới lập hóa đơn và xem báo cáo.',
  tourIds: ['welcome', 'store-info', 'venue', 'customers', 'map', 'contracts', 'movements', 'gate', 'meters', 'invoices', 'reports'],
  autoStartRoles: ['owner'],
};
export const JOURNEYS: JourneyDef[] = [FULL_JOURNEY];

/** Checklist người mới (chỉ hiện cho chủ kho, xem CHECKLIST_PERM). */
export const CHECKLIST: ChecklistItemDef[] = [
  { id: 'store-info', title: 'Điền thông tin kho', tourId: 'store-info', fact: 'storeInfo' },
  { id: 'slots', title: 'Khai báo kho, khu, ô', tourId: 'venue', fact: 'hasSlot' },
  { id: 'first-contract', title: 'Lập hợp đồng thuê kho đầu tiên', tourId: 'map', fact: 'hasContract' },
  { id: 'first-movement', title: 'Lập phiếu nhập hàng đầu tiên', tourId: 'movements', fact: 'hasMovement' },
  { id: 'first-invoice', title: 'Lập hóa đơn kỳ đầu tiên', tourId: 'invoices', fact: 'hasInvoice' },
  { id: 'reports', title: 'Xem báo cáo', tourId: 'reports', events: ['visit:/reports'] },
];

/** Quyền cần có để thấy checklist người mới (chủ kho). */
export const CHECKLIST_PERM = 'settings.manage';
