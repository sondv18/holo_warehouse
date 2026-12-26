// SPDX-License-Identifier: GPL-3.0-or-later
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { z } from 'zod';
import {
  AdjustInput,
  BillingSettingsInput,
  WarehouseInput,
  CancelContractInput,
  ChangePasswordInput,
  ChargeInput,
  ContractInput,
  ContractQuery,
  DepositInput,
  ZoneInput,
  GenerateInput,
  InvoiceQuery,
  LoginInput,
  MaintenanceFlagInput,
  MoveOutNoticeInput,
  GateInInput,
  GateQuery,
  MovementConfirmInput,
  MovementInput,
  MovementQuery,
  ContactAddInput,
  ContactLeaveInput,
  PaymentInput,
  PeriodQuery,
  PhotoInput,
  RangeQuery,
  ReadingBatchInput,
  ReadingEditInput,
  RefundInput,
  RenewInput,
  RentChangeInput,
  SlotInput,
  ServiceInput,
  SetupInput,
  SharedCostInput,
  ShiftCloseInput,
  ShiftOpenInput,
  ShopInput,
  CustomerInput,
  TermsInput,
  TerminateInput,
  TicketInput,
  TransferInput,
  UserInput,
  VoidInput,
  permissionsOf,
  type MeDto,
} from '@warehouse/shared';
import type { Actor, AppContext } from '../core/context.ts';
import { forbidden, unauthorized } from '../core/errors.ts';
import * as auth from '../app/auth.ts';
import { resetTopPassword, topAccounts } from '../app/recovery.ts';
import * as users from '../app/users.ts';
import * as shop from '../app/shop.ts';
import * as venue from '../app/venue.ts';
import * as customers from '../app/customers.ts';
import * as contracts from '../app/contracts.ts';
import * as meters from '../app/meters.ts';
import * as invoices from '../app/invoices.ts';
import * as money from '../app/money.ts';
import * as tickets from '../app/tickets.ts';
import * as movements from '../app/movements.ts';
import * as gate from '../app/gate.ts';
import * as reports from '../app/reports.ts';
import { listAudit } from '../app/audit.ts';
import { getBilling } from '../app/common.ts';
import { requirePerm } from '../app/perm.ts';
import * as ordersExcel from '../app/ordersExcel.ts';
import { checkForUpdate } from '../app/updateCheck.ts';
import { EXIT_INSTALL_UPDATE, prepareInstall, startUpdate, updateState } from '../app/selfUpdate.ts';
import { seedDemo } from '../app/demo.ts';
import { SESSION_COOKIE } from './app.ts';
import { backupOptions, createBackup } from '../core/backup.ts';

const actorOf = (req: FastifyRequest): Actor => {
  if (!req.actor) throw unauthorized();
  return req.actor;
};
const Id = z.object({ id: z.string().min(1).max(64) });

export async function registerRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  /** Đóng máy chủ sau khi trả lời xong; launcher đọc mã thoát để biết việc tiếp theo. */
  const exitSoon = (code: number) => {
    if (ctx.opts.exit) return ctx.opts.exit(code);
    setTimeout(() => {
      app.close().finally(() => {
        ctx.db.close();
        process.exit(code);
      });
    }, 100);
  };
  /** Máy khác trong mạng LAN không được đóng phần mềm và mở bộ cài trên máy này. */
  const onThisPc = (req: FastifyRequest) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.ip);
  const ownerHere = (req: FastifyRequest) => {
    if (actorOf(req).role !== 'owner') throw forbidden();
    if (!onThisPc(req)) throw forbidden('Chỉ cập nhật được trên chính máy cài phần mềm');
  };
  const P = '/api/v1';

  // ---------- hệ thống / xác thực
  app.get(`${P}/health`, async () => ({ ok: true, version: ctx.opts.version }));

  // ---------- launcher bản Windows (xác thực bằng token trong file cục bộ, xem app.ts)
  app.post(`${P}/launcher/backup`, async () => {
    if (!auth.isSetupDone(ctx)) return { ok: false };
    return { ok: true, file: path.basename(createBackup(ctx.db, backupOptions(ctx.opts.dataDir), 'thu-cong')) };
  });
  // Đặt lại mật khẩu khi chủ quên (biểu tượng cạnh đồng hồ). Danh sách dạng văn bản: mỗi dòng tên đăng nhập<TAB>họ tên.
  app.get(`${P}/launcher/accounts`, async (_req, reply) => {
    const list = auth.isSetupDone(ctx) ? topAccounts(ctx) : [];
    return reply.type('text/plain; charset=utf-8').send(list.map((a) => `${a.username}\t${a.fullName.replace(/\s+/g, ' ')}\n`).join(''));
  });
  app.post(`${P}/launcher/reset-password`, async (req) => {
    const b = (req.body ?? {}) as { username?: unknown; password?: unknown };
    resetTopPassword(ctx, String(b.username ?? ''), String(b.password ?? ''), 'launcher');
    return { ok: true };
  });
  app.post(`${P}/launcher/shutdown`, async (_req, reply) => {
    if (auth.isSetupDone(ctx)) {
      try {
        createBackup(ctx.db, backupOptions(ctx.opts.dataDir), 'thoat');
      } catch (e) {
        app.log.error(e);
      }
    }
    reply.send({ ok: true });
    exitSoon(0);
    return reply;
  });
  // Có bản phát hành mới hơn không (chỉ báo, không tự tải).
  // Cập nhật ngay (bản cài Windows): tải, sao lưu, rồi thoát để launcher mở bộ cài
  app.post(`${P}/system/update/start`, async (req) => {
    ownerHere(req);
    return startUpdate(ctx);
  });
  app.get(`${P}/system/update/status`, async (req) => {
    ownerHere(req);
    return updateState(ctx);
  });
  app.post(`${P}/system/update/install`, async (req, reply) => {
    ownerHere(req);
    const r = await prepareInstall(ctx, actorOf(req));
    reply.send({ ok: true, ...r });
    exitSoon(EXIT_INSTALL_UPDATE);
    return reply;
  });
  app.get(`${P}/system/update-check`, async (req) => {
    actorOf(req);
    const u = await checkForUpdate(ctx);
    return onThisPc(req) ? u : { ...u, canInstall: false };
  });
  // Mở trang hiện tại trong trình duyệt mặc định (chỉ bản chạy trên máy, chỉ từ chính máy đó).
  app.post(`${P}/system/open-browser`, async (req) => {
    if (ctx.isServer) throw forbidden('Chức năng này chỉ dùng khi chạy trên một máy');
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.ip)) throw forbidden('Chỉ mở được trình duyệt trên chính máy chạy HOLO Warehouse');
    const b = z.object({ path: z.string().max(500).regex(/^\/[\w\-/?=&.%]*$/) }).parse(req.body);
    const url = `http://${req.headers.host ?? '127.0.0.1'}${b.path}`;
    if (process.env.WH_NO_OPEN !== '1') {
      if (process.platform === 'win32') spawn('rundll32', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
    return { ok: true, url };
  });

  app.get(`${P}/setup/status`, async () => ({
    setup: auth.isSetupDone(ctx),
    mode: ctx.isServer ? 'server' : 'desktop',
    needsToken: !!ctx.opts.server?.setupToken,
    version: ctx.opts.version,
  }));
  app.post(`${P}/setup`, async (req) => {
    auth.setup(ctx, SetupInput.parse(req.body));
    return { ok: true };
  });
  app.post(`${P}/auth/login`, async (req, reply) => {
    const r = auth.login(ctx, LoginInput.parse(req.body), req.ip, String(req.headers['user-agent'] ?? ''));
    reply.setCookie(SESSION_COOKIE, r.token, { path: '/', httpOnly: true, sameSite: 'lax', secure: !!ctx.opts.server?.secureCookie, maxAge: 30 * 24 * 3600 });
    return r.me;
  });
  app.post(`${P}/auth/logout`, async (req, reply) => {
    auth.logout(ctx, actorOf(req));
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });
  app.get(`${P}/auth/me`, async (req) => {
    const a = actorOf(req);
    const me: MeDto = { id: a.userId, username: a.username, fullName: a.fullName, role: a.role, permissions: permissionsOf(a.role), csrfToken: req.csrf ?? '' };
    return me;
  });
  app.post(`${P}/auth/password`, async (req) => {
    auth.changePassword(ctx, actorOf(req), ChangePasswordInput.parse(req.body));
    return { ok: true };
  });

  // ---------- thông tin cơ sở
  app.get(`${P}/shop`, async (req) => {
    actorOf(req);
    return shop.getShop(ctx);
  });
  app.put(`${P}/shop`, async (req) => shop.saveShop(ctx, actorOf(req), ShopInput.parse(req.body)));

  // ---------- tài khoản
  app.get(`${P}/users`, async (req) => users.listUsers(ctx, actorOf(req)));
  app.post(`${P}/users`, async (req) => users.saveUser(ctx, actorOf(req), null, UserInput.parse(req.body)));
  app.put(`${P}/users/:id`, async (req) => users.saveUser(ctx, actorOf(req), Id.parse(req.params).id, UserInput.parse(req.body)));

  // ---------- Excel phiếu nhập / xuất hằng ngày (tùy chọn sao lưu, mặc định bật, giữ 5 bản gần nhất)
  app.get(`${P}/backups/orders-excel`, async (req) => {
    requirePerm(actorOf(req), 'settings.manage');
    return { enabled: ordersExcel.ordersExcelEnabled(ctx), keep: ordersExcel.ORDERS_EXCEL_KEEP, items: ordersExcel.listOrdersExcel(ctx) };
  });
  app.put(`${P}/backups/orders-excel`, async (req) => {
    const a = actorOf(req);
    requirePerm(a, 'settings.manage');
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
    ordersExcel.setOrdersExcelEnabled(ctx, enabled);
    ctx.audit(a, 'settings.orders_excel', 'settings', 'backupOrdersExcel', { enabled });
    return { enabled };
  });
  app.get(`${P}/backups/orders-excel/:name/download`, async (req, reply) => {
    requirePerm(actorOf(req), 'settings.manage');
    const name = z.object({ name: z.string().max(80) }).parse(req.params).name;
    return reply
      .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`)
      .send(ordersExcel.readOrdersExcel(ctx, name));
  });

  const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
  const id = (req: FastifyRequest) => Id.parse(req.params).id;
  const csv = (reply: import('fastify').FastifyReply, name: string, body: string) => {
    reply.header('Content-Type', 'text/csv; charset=utf-8').header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
    return body;
  };
  void Day;

  // ---------- kho, khu, ô, dịch vụ, biểu giá
  app.get(`${P}/warehouses`, async (req) => {
    actorOf(req);
    return venue.listWarehouses(ctx);
  });
  app.post(`${P}/warehouses`, async (req) => venue.saveWarehouse(ctx, actorOf(req), null, WarehouseInput.parse(req.body)));
  app.put(`${P}/warehouses/:id`, async (req) => venue.saveWarehouse(ctx, actorOf(req), id(req), WarehouseInput.parse(req.body)));
  app.get(`${P}/zones`, async (req) => {
    actorOf(req);
    return venue.listZones(ctx);
  });
  app.post(`${P}/zones`, async (req) => venue.saveZone(ctx, actorOf(req), null, ZoneInput.parse(req.body)));
  app.put(`${P}/zones/:id`, async (req) => venue.saveZone(ctx, actorOf(req), id(req), ZoneInput.parse(req.body)));
  app.get(`${P}/slots`, async (req) => {
    actorOf(req);
    return venue.listSlots(ctx);
  });
  app.post(`${P}/slots`, async (req) => venue.saveSlot(ctx, actorOf(req), null, SlotInput.parse(req.body)));
  app.put(`${P}/slots/:id`, async (req) => venue.saveSlot(ctx, actorOf(req), id(req), SlotInput.parse(req.body)));
  app.post(`${P}/slots/:id/maintenance`, async (req) => venue.setMaintenance(ctx, actorOf(req), id(req), MaintenanceFlagInput.parse(req.body)));
  app.get(`${P}/services`, async (req) => {
    actorOf(req);
    return venue.listServices(ctx);
  });
  app.post(`${P}/services`, async (req) => venue.saveService(ctx, actorOf(req), null, ServiceInput.parse(req.body)));
  app.put(`${P}/services/:id`, async (req) => venue.saveService(ctx, actorOf(req), id(req), ServiceInput.parse(req.body)));
  app.get(`${P}/billing`, async (req) => {
    actorOf(req);
    return getBilling(ctx);
  });
  app.put(`${P}/billing`, async (req) => venue.saveBilling(ctx, actorOf(req), BillingSettingsInput.parse(req.body)));
  app.get(`${P}/map`, async (req) => {
    requirePerm(actorOf(req), 'slot.view');
    return venue.slotMap(ctx);
  });

  // ---------- chủ hàng
  app.get(`${P}/customers`, async (req) => customers.listCustomers(ctx, actorOf(req), z.object({ q: z.string().max(100).optional() }).parse(req.query).q));
  app.get(`${P}/customers/:id`, async (req) => {
    requirePerm(actorOf(req), 'slot.view');
    return customers.getCustomer(ctx, id(req));
  });
  app.put(`${P}/customers/:id`, async (req) => customers.saveCustomer(ctx, actorOf(req), id(req), CustomerInput.parse(req.body)));

  // ---------- hợp đồng
  app.get(`${P}/contracts`, async (req) => contracts.listContracts(ctx, actorOf(req), ContractQuery.parse(req.query)));
  app.get(`${P}/contracts/export`, async (req, reply) => csv(reply, 'hop-dong.csv', reports.contractsCsv(ctx, actorOf(req))));
  app.post(`${P}/contracts`, async (req) => contracts.createContract(ctx, actorOf(req), ContractInput.parse(req.body)));
  app.get(`${P}/contracts/:id`, async (req) => {
    requirePerm(actorOf(req), 'slot.view');
    return contracts.getContract(ctx, id(req));
  });
  app.post(`${P}/contracts/:id/renew`, async (req) => contracts.renew(ctx, actorOf(req), id(req), RenewInput.parse(req.body)));
  app.post(`${P}/contracts/:id/rent`, async (req) => contracts.changeRent(ctx, actorOf(req), id(req), RentChangeInput.parse(req.body)));
  app.post(`${P}/contracts/:id/terms`, async (req) => contracts.setTerms(ctx, actorOf(req), id(req), TermsInput.parse(req.body)));
  app.post(`${P}/contracts/:id/move-out-notice`, async (req) => contracts.moveOutNotice(ctx, actorOf(req), id(req), MoveOutNoticeInput.parse(req.body)));
  app.post(`${P}/contracts/:id/contacts`, async (req) => contracts.addContact(ctx, actorOf(req), id(req), ContactAddInput.parse(req.body)));
  app.post(`${P}/contacts/:id/leave`, async (req) => contracts.leaveContact(ctx, actorOf(req), id(req), ContactLeaveInput.parse(req.body)));
  app.post(`${P}/contracts/:id/transfer`, async (req) => contracts.transfer(ctx, actorOf(req), id(req), TransferInput.parse(req.body)));
  app.post(`${P}/contracts/:id/cancel`, async (req) => contracts.cancelContract(ctx, actorOf(req), id(req), CancelContractInput.parse(req.body)));
  app.post(`${P}/contracts/:id/deposit`, async (req) => money.addDeposit(ctx, actorOf(req), id(req), DepositInput.parse(req.body)));
  app.post(`${P}/contracts/:id/charges`, async (req) => invoices.addCharge(ctx, actorOf(req), id(req), ChargeInput.parse(req.body)));
  app.post(`${P}/charges/:id/void`, async (req) => invoices.voidCharge(ctx, actorOf(req), id(req), VoidInput.parse(req.body)));
  app.post(`${P}/contracts/:id/terminate/preview`, async (req) => money.previewTerminate(ctx, actorOf(req), id(req), TerminateInput.parse(req.body)));
  app.post(`${P}/contracts/:id/terminate`, async (req) => money.terminate(ctx, actorOf(req), id(req), TerminateInput.parse(req.body)));

  // ---------- chỉ số điện, ảnh
  app.get(`${P}/meters`, async (req) => {
    const q = PeriodQuery.extend({ warehouseId: z.string().max(64).optional() }).parse(req.query);
    return meters.meterSheet(ctx, actorOf(req), q.period, q.warehouseId ?? null);
  });
  app.post(`${P}/meters`, async (req) => meters.saveReadings(ctx, actorOf(req), ReadingBatchInput.parse(req.body)));
  app.put(`${P}/readings/:id`, async (req) => meters.editReading(ctx, actorOf(req), id(req), ReadingEditInput.parse(req.body)));
  app.post(`${P}/photos`, { bodyLimit: 2_000_000 }, async (req) => meters.savePhoto(ctx, actorOf(req), PhotoInput.parse(req.body)));
  app.get(`${P}/photos/:id`, async (req, reply) => {
    const p = meters.getPhoto(ctx, actorOf(req), id(req));
    reply.header('Content-Type', p.mime).header('Cache-Control', 'private, max-age=86400');
    return p.data;
  });

  // ---------- hóa đơn, phí chung
  app.get(`${P}/invoices`, async (req) => invoices.listInvoices(ctx, actorOf(req), InvoiceQuery.parse(req.query)));
  app.get(`${P}/invoices/export`, async (req, reply) => {
    const q = PeriodQuery.parse(req.query);
    return csv(reply, `hoa-don-${q.period}.csv`, reports.invoicesCsv(ctx, actorOf(req), q.period));
  });
  app.post(`${P}/invoices/generate`, async (req) => invoices.generate(ctx, actorOf(req), GenerateInput.parse(req.body)));
  app.get(`${P}/invoices/:id`, async (req) => {
    requirePerm(actorOf(req), 'slot.view');
    return invoices.getInvoice(ctx, id(req));
  });
  app.post(`${P}/invoices/:id/adjust`, async (req) => invoices.adjustInvoice(ctx, actorOf(req), id(req), AdjustInput.parse(req.body)));
  app.post(`${P}/invoices/:id/void`, async (req) => invoices.voidInvoice(ctx, actorOf(req), id(req), VoidInput.parse(req.body)));
  app.post(`${P}/invoices/:id/payments`, async (req) => money.payInvoice(ctx, actorOf(req), id(req), PaymentInput.parse(req.body)));
  app.post(`${P}/invoices/:id/refunds`, async (req) => money.refundInvoice(ctx, actorOf(req), id(req), RefundInput.parse(req.body)));
  app.get(`${P}/shared-costs`, async (req) => invoices.listSharedCosts(ctx, actorOf(req)));
  app.post(`${P}/shared-costs`, async (req) => invoices.addSharedCost(ctx, actorOf(req), SharedCostInput.parse(req.body)));
  app.post(`${P}/shared-costs/:id/void`, async (req) => invoices.voidSharedCost(ctx, actorOf(req), id(req), VoidInput.parse(req.body)));

  // ---------- phiếu nhập / xuất hàng, ra vào kho
  app.get(`${P}/movements`, async (req) => movements.listMovements(ctx, actorOf(req), MovementQuery.parse(req.query)));
  app.get(`${P}/movements/export`, async (req, reply) => csv(reply, 'phieu-nhap-xuat.csv', reports.movementsCsv(ctx, actorOf(req), MovementQuery.parse(req.query))));
  app.post(`${P}/movements`, async (req) => movements.createMovement(ctx, actorOf(req), MovementInput.parse(req.body)));
  app.get(`${P}/movements/:id`, async (req) => {
    requirePerm(actorOf(req), 'slot.view');
    return movements.getMovement(ctx, id(req));
  });
  app.post(`${P}/movements/:id/confirm`, async (req) => movements.confirmMovement(ctx, actorOf(req), id(req), MovementConfirmInput.parse(req.body)));
  app.post(`${P}/movements/:id/void`, async (req) => movements.voidMovement(ctx, actorOf(req), id(req), VoidInput.parse(req.body)));
  app.get(`${P}/gate`, async (req) => gate.listGate(ctx, actorOf(req), GateQuery.parse(req.query)));
  app.post(`${P}/gate`, async (req) => gate.gateIn(ctx, actorOf(req), GateInInput.parse(req.body)));
  app.post(`${P}/gate/:id/out`, async (req) => gate.gateOut(ctx, actorOf(req), id(req)));

  // ---------- sự cố
  app.get(`${P}/tickets`, async (req) => tickets.listTickets(ctx, actorOf(req), z.object({ status: z.string().max(20).optional() }).parse(req.query).status));
  app.post(`${P}/tickets`, async (req) => tickets.saveTicket(ctx, actorOf(req), null, TicketInput.parse(req.body)));
  app.put(`${P}/tickets/:id`, async (req) => tickets.saveTicket(ctx, actorOf(req), id(req), TicketInput.parse(req.body)));

  app.post(`${P}/demo/seed`, async (req) => seedDemo(ctx, actorOf(req)));

  // ---------- ca thu tiền
  app.get(`${P}/shifts/current`, async (req) => ({ shift: money.currentShift(ctx, actorOf(req)) }));
  app.get(`${P}/shifts`, async (req) => money.listShifts(ctx, actorOf(req)));
  app.post(`${P}/shifts/open`, async (req) => money.openShift(ctx, actorOf(req), ShiftOpenInput.parse(req.body)));
  app.post(`${P}/shifts/close`, async (req) => money.closeShift(ctx, actorOf(req), ShiftCloseInput.parse(req.body)));

  // ---------- báo cáo, nhật ký
  app.get(`${P}/dashboard`, async (req) => reports.dashboard(ctx, actorOf(req)));
  app.get(`${P}/reports/summary`, async (req) => {
    const q = RangeQuery.parse(req.query);
    return reports.report(ctx, actorOf(req), q.from, q.to);
  });
  app.get(`${P}/reports/payments.csv`, async (req, reply) => {
    const q = RangeQuery.parse(req.query);
    return csv(reply, `thu-chi-${q.from}-${q.to}.csv`, reports.paymentsCsv(ctx, actorOf(req), q.from, q.to));
  });
  app.get(`${P}/audit`, async (req) => {
    const q = z.object({ entityId: z.string().max(64).optional(), limit: z.coerce.number().int().min(1).max(1000).default(200) }).parse(req.query);
    return listAudit(ctx, actorOf(req), q);
  });

  // ---------- cập nhật tức thời cho các màn hình đang mở (sơ đồ lấp đầy, hợp đồng, hóa đơn)
  const streams = new Set<() => void>();
  app.addHook('onClose', async () => {
    for (const end of [...streams]) end();
  });
  app.get(`${P}/events`, async (req, reply) => {
    actorOf(req);
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('event: hello\ndata: {}\n\n');
    const onChange = (kind: string) => res.write(`event: change\ndata: ${JSON.stringify({ kind })}\n\n`);
    ctx.events.on('change', onChange);
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    const stop = () => {
      clearInterval(ping);
      ctx.events.off('change', onChange);
      streams.delete(end);
    };
    const end = () => {
      stop();
      res.end();
    };
    streams.add(end);
    req.raw.on('close', stop);
  });
}
