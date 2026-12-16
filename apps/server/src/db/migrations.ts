// SPDX-License-Identifier: GPL-3.0-or-later
// Migration chỉ THÊM MỚI, không sửa migration đã phát hành. Thời gian lưu mili-giây UTC.
// Mô hình kho cho thuê: kho (warehouses), khu / dãy (zones), ô / vị trí (slots: m² hoặc pallet, sức chứa),
// dịch vụ (services) — chủ hàng (customers), hợp đồng (contracts + contract_rents, contract_services, contacts,
// contract_slots) — chỉ số điện (meter_readings) — phiếu nhập / xuất hàng (movements), ra vào kho (gate_logs),
// sự cố (tickets) — hóa đơn (invoices, invoice_lines, invoice_adjustments) — sổ tiền (payments) — ca (shifts).
// Xem docs/02-dac-ta.md.

export interface Migration {
  name: string;
  sql: string;
}

export const MIGRATIONS: Migration[] = [
  {
    name: '0001_init',
    sql: `
CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at INTEGER NOT NULL);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','manager','accountant','staff')),
  active INTEGER NOT NULL DEFAULT 1,
  last_login_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE audit_log (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  meta_json TEXT,
  ip TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_audit_time ON audit_log(created_at);
`,
  },
  {
    // Kho, khu / dãy, ô / vị trí (đơn vị m² hoặc pallet, sức chứa, giá / đơn vị / tháng, tải trọng, điều kiện
    // lưu trữ), dịch vụ, ảnh (đồng hồ, hàng hóa).
    name: '0002_venue',
    sql: `
CREATE TABLE warehouses (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE zones (
  id TEXT PRIMARY KEY,
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  name TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_zones_warehouse ON zones(warehouse_id, sort);

-- unit: m2 (sức chứa / lượng thuê một chữ số lẻ) hoặc pallet (số nguyên). price = giá niêm yết / đơn vị / tháng.
CREATE TABLE slots (
  id TEXT PRIMARY KEY,
  zone_id TEXT NOT NULL REFERENCES zones(id),
  name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'm2' CHECK (unit IN ('m2','pallet')),
  capacity REAL NOT NULL DEFAULT 0 CHECK (capacity >= 0),
  price INTEGER NOT NULL DEFAULT 0,
  max_load INTEGER NOT NULL DEFAULT 0,
  storage TEXT NOT NULL DEFAULT 'normal' CHECK (storage IN ('normal','dry','cool','cold')),
  note TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  maintenance INTEGER NOT NULL DEFAULT 0,
  maintenance_note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_slots_zone ON slots(zone_id, sort);

CREATE TABLE services (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT '',
  price INTEGER NOT NULL DEFAULT 0,
  charge_by TEXT NOT NULL DEFAULT 'contract' CHECK (charge_by IN ('contract','unit','qty')),
  default_on INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Ảnh (đồng hồ điện, hàng hóa khi nhập / xuất) đã thu nhỏ ở trình duyệt. Chỉ người đăng nhập xem được.
CREATE TABLE photos (
  id TEXT PRIMARY KEY,
  mime TEXT NOT NULL,
  data BLOB NOT NULL,
  created_by TEXT,
  created_at INTEGER NOT NULL
);
`,
  },
  {
    // Chủ hàng, hợp đồng (lượng thuê, giá theo hiệu lực, biểu giá + dịch vụ chốt), người được ủy quyền giao / nhận
    // hàng, lịch sử vị trí. Tổng lượng thuê trong một ô không vượt sức chứa (BR-01, kiểm trong BEGIN IMMEDIATE).
    name: '0003_contracts',
    sql: `
CREATE TABLE customers (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  id_type TEXT NOT NULL DEFAULT 'tax',
  id_no TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  search_text TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE contracts (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  client_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('active','ended','cancelled')),
  slot_id TEXT NOT NULL REFERENCES slots(id),
  customer_id TEXT NOT NULL REFERENCES customers(id),
  qty REAL NOT NULL CHECK (qty > 0),
  goods TEXT NOT NULL DEFAULT '',
  metered INTEGER NOT NULL DEFAULT 0,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  planned_move_out TEXT,
  move_out_date TEXT,
  deposit INTEGER NOT NULL DEFAULT 0,
  cycle_months INTEGER NOT NULL DEFAULT 1,
  due_days INTEGER NOT NULL DEFAULT 5,
  rent_paid_through TEXT,
  tariff_json TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  cancel_reason TEXT NOT NULL DEFAULT '',
  search_text TEXT NOT NULL DEFAULT '',
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (end_date > start_date)
);
CREATE INDEX idx_contracts_slot ON contracts(slot_id, status);
CREATE INDEX idx_contracts_status ON contracts(status);

-- Giá thuê theo ngày hiệu lực (BR-15): unit_price = giá / đơn vị / tháng, rent = tiền thuê tháng = lượng × đơn giá.
CREATE TABLE contract_rents (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  effective_from TEXT NOT NULL,
  unit_price INTEGER NOT NULL,
  rent INTEGER NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_by TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_contract_rents ON contract_rents(contract_id, effective_from);

-- Dịch vụ của hợp đồng: giá chốt lúc lập / áp lại (BR-20).
CREATE TABLE contract_services (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  service_id TEXT NOT NULL,
  name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT '',
  price INTEGER NOT NULL,
  charge_by TEXT NOT NULL,
  qty INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX idx_contract_services ON contract_services(contract_id);

-- Người được chủ hàng ủy quyền giao / nhận hàng (xuất hàng cần người yêu cầu thuộc danh sách này — BR-23).
CREATE TABLE contacts (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  id_no TEXT NOT NULL DEFAULT '',
  from_date TEXT NOT NULL,
  to_date TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_contacts_contract ON contacts(contract_id);

-- Lịch sử vị trí của hợp đồng (chuyển vị trí — BR-17).
CREATE TABLE contract_slots (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  slot_id TEXT NOT NULL REFERENCES slots(id),
  qty REAL NOT NULL DEFAULT 0,
  from_date TEXT NOT NULL,
  to_date TEXT,
  reason TEXT NOT NULL DEFAULT '',
  user_id TEXT
);
CREATE INDEX idx_contract_slots ON contract_slots(contract_id);
`,
  },
  {
    // Chỉ số điện (công tơ riêng của hợp đồng), khoản phát sinh / phí chung chờ vào hóa đơn, hóa đơn + dòng +
    // điều chỉnh, sổ tiền (thu, hoàn, cọc), ca thu tiền, sự cố (bảo trì / hư hỏng / thất lạc).
    name: '0004_billing',
    sql: `
-- Chỉ số công tơ: mỗi hợp đồng có công tơ riêng đặt tại ô (slot_id + contract_id). open = đầu, monthly = chốt
-- tháng, close = cuối (chuyển vị trí / thanh lý). invoice_id = hóa đơn đã tính phần tiêu thụ kết thúc ở chỉ số này.
CREATE TABLE meter_readings (
  id TEXT PRIMARY KEY,
  slot_id TEXT NOT NULL REFERENCES slots(id),
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  kind TEXT NOT NULL DEFAULT 'electric' CHECK (kind IN ('electric')),
  type TEXT NOT NULL CHECK (type IN ('open','monthly','close')),
  value INTEGER NOT NULL CHECK (value >= 0),
  read_on TEXT NOT NULL,
  photo_id TEXT REFERENCES photos(id),
  note TEXT NOT NULL DEFAULT '',
  invoice_id TEXT,
  created_by TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_readings_slot ON meter_readings(slot_id, contract_id, read_on);
CREATE INDEX idx_readings_contract ON meter_readings(contract_id, kind);

-- Khoản phát sinh / hư hỏng / phần phí chung / phí bốc xếp / bồi thường (số âm) chờ đưa vào hóa đơn kế tiếp.
CREATE TABLE contract_charges (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  client_key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('charge','damage','shared','handling','compensation')),
  name TEXT NOT NULL,
  amount INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  shared_cost_id TEXT,
  movement_id TEXT,
  ticket_id TEXT,
  invoice_id TEXT,
  voided INTEGER NOT NULL DEFAULT 0,
  void_reason TEXT NOT NULL DEFAULT '',
  created_by TEXT,
  created_at INTEGER NOT NULL,
  CHECK ((kind = 'compensation' AND amount < 0) OR (kind <> 'compensation' AND amount > 0))
);
CREATE INDEX idx_charges_contract ON contract_charges(contract_id, invoice_id);

CREATE TABLE shared_costs (
  id TEXT PRIMARY KEY,
  client_key TEXT NOT NULL UNIQUE,
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  name TEXT NOT NULL,
  amount INTEGER NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('contract','qty')),
  note TEXT NOT NULL DEFAULT '',
  voided INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at INTEGER NOT NULL
);

-- Hóa đơn: monthly (mỗi hợp đồng mỗi kỳ một hóa đơn còn hiệu lực — BR-09), final (thanh lý), forfeit (phí hủy).
CREATE TABLE invoices (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  kind TEXT NOT NULL CHECK (kind IN ('monthly','final','forfeit')),
  period TEXT NOT NULL,
  issued_on TEXT NOT NULL,
  due_date TEXT NOT NULL,
  rent_from TEXT,
  rent_to TEXT,
  prev_paid_through TEXT,
  subtotal INTEGER NOT NULL DEFAULT 0,
  voided INTEGER NOT NULL DEFAULT 0,
  void_reason TEXT NOT NULL DEFAULT '',
  voided_by TEXT,
  voided_at INTEGER,
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX idx_invoices_period ON invoices(contract_id, period) WHERE kind = 'monthly' AND voided = 0;
CREATE INDEX idx_invoices_contract ON invoices(contract_id);
CREATE INDEX idx_invoices_period_all ON invoices(period);

CREATE TABLE invoice_lines (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  qty REAL NOT NULL DEFAULT 1,
  unit_price INTEGER NOT NULL DEFAULT 0,
  amount INTEGER NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_invoice_lines ON invoice_lines(invoice_id);

-- Hóa đơn đã lập không sửa dòng: điều chỉnh bằng chứng từ liên kết (BR-13).
CREATE TABLE invoice_adjustments (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES invoices(id),
  amount INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_by TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_invoice_adj ON invoice_adjustments(invoice_id);

-- Ca thu tiền: đối soát tiền mặt cuối ca.
CREATE TABLE shifts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  opened_at INTEGER NOT NULL,
  opening_cash INTEGER NOT NULL DEFAULT 0,
  closed_at INTEGER,
  counted_cash INTEGER,
  expected_cash INTEGER,
  note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_shifts_user ON shifts(user_id, closed_at);

-- Sổ tiền. deposit_in / deposit_out: cọc vào / ra (hoàn hoặc cấn trừ); payment / refund: theo hóa đơn.
-- method deposit = cấn trừ từ cọc, offset = bù trừ giữa hai hóa đơn (không phải tiền thật).
CREATE TABLE payments (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  client_key TEXT NOT NULL UNIQUE,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  invoice_id TEXT REFERENCES invoices(id),
  kind TEXT NOT NULL CHECK (kind IN ('deposit_in','deposit_out','payment','refund')),
  method TEXT NOT NULL CHECK (method IN ('cash','transfer','card','deposit','offset')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  note TEXT NOT NULL DEFAULT '',
  shift_id TEXT REFERENCES shifts(id),
  created_by TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_payments_contract ON payments(contract_id);
CREATE INDEX idx_payments_invoice ON payments(invoice_id);
CREATE INDEX idx_payments_time ON payments(created_at);

-- Sự cố: maintenance (bảo trì ô), damage (hàng hư hỏng), loss (thất lạc). Có thể tính chi phí cho chủ hàng
-- hoặc bồi thường cho chủ hàng (khoản giảm trừ vào hóa đơn kế tiếp — BR-28).
CREATE TABLE tickets (
  id TEXT PRIMARY KEY,
  slot_id TEXT NOT NULL REFERENCES slots(id),
  contract_id TEXT REFERENCES contracts(id),
  type TEXT NOT NULL DEFAULT 'maintenance' CHECK (type IN ('maintenance','damage','loss')),
  title TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('open','doing','done','cancelled')),
  cost INTEGER NOT NULL DEFAULT 0,
  charged_contract_id TEXT,
  compensation INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  closed_at INTEGER
);
CREATE INDEX idx_tickets_slot ON tickets(slot_id, status);
`,
  },
  {
    // Phiếu nhập / xuất hàng của chủ hàng vào ô (chỉ ghi nhận kiện / pallet / lô, không quản lý tồn chi tiết —
    // BR-23) kèm phí bốc xếp / xe nâng theo lượt (BR-25); sổ ra vào kho (BR-26).
    name: '0005_operations',
    sql: `
-- kind in = nhập, out = xuất. status: done (đã thực hiện), pending (phiếu xuất chờ giao), void (đã hủy).
CREATE TABLE movements (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  client_key TEXT NOT NULL UNIQUE,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  slot_id TEXT NOT NULL REFERENCES slots(id),
  kind TEXT NOT NULL CHECK (kind IN ('in','out')),
  status TEXT NOT NULL CHECK (status IN ('pending','done','void')),
  move_date TEXT NOT NULL,
  packages INTEGER NOT NULL DEFAULT 0 CHECK (packages >= 0),
  pallets INTEGER NOT NULL DEFAULT 0 CHECK (pallets >= 0),
  weight_kg INTEGER NOT NULL DEFAULT 0 CHECK (weight_kg >= 0),
  lot TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  requested_by TEXT NOT NULL DEFAULT '',
  handled_by TEXT NOT NULL DEFAULT '',
  vehicle TEXT NOT NULL DEFAULT '',
  condition_note TEXT NOT NULL DEFAULT '',
  photo_ids TEXT NOT NULL DEFAULT '[]',
  handling_json TEXT NOT NULL DEFAULT '[]',
  confirmed_at INTEGER,
  confirmed_by TEXT,
  void_reason TEXT NOT NULL DEFAULT '',
  search_text TEXT NOT NULL DEFAULT '',
  created_by TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_movements_contract ON movements(contract_id, status);
CREATE INDEX idx_movements_date ON movements(move_date);

-- Sổ ra vào kho: người, xe, mục đích, giờ vào / ra (ms UTC).
CREATE TABLE gate_logs (
  id TEXT PRIMARY KEY,
  client_key TEXT NOT NULL UNIQUE,
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  contract_id TEXT REFERENCES contracts(id),
  person TEXT NOT NULL,
  id_no TEXT NOT NULL DEFAULT '',
  vehicle TEXT NOT NULL DEFAULT '',
  purpose TEXT NOT NULL DEFAULT '',
  movement_id TEXT,
  in_at INTEGER NOT NULL,
  out_at INTEGER,
  note TEXT NOT NULL DEFAULT '',
  search_text TEXT NOT NULL DEFAULT '',
  created_by TEXT,
  closed_by TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_gate_open ON gate_logs(warehouse_id, out_at);
CREATE INDEX idx_gate_time ON gate_logs(in_at);
`,
  },
];
