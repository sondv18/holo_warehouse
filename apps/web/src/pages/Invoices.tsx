// SPDX-License-Identifier: GPL-3.0-or-later
// Hóa đơn: lập hóa đơn tháng hàng loạt theo kỳ, danh sách lọc theo kỳ / trạng thái / kho, xuất Excel;
// phí chung chia cho các hợp đồng.
import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Download, FilePlus2, Plus } from 'lucide-react';
import {
  INVOICE_KIND_LABELS,
  INVOICE_STATUS_LABELS,
  SHARE_LABELS,
  type ShareMethod,

  type WarehouseDto,
  type GenerateResultDto,
  type InvoiceListItemDto,
  type SharedCostDto,
} from '@warehouse/shared';
import { api, download, errMsg } from '../lib/api.ts';
import { t, tMsg } from '../lib/i18n.ts';
import { fmtDate, fmtDateTime, fmtVnd } from '../lib/format.ts';
import { toast, useApp } from '../lib/store.ts';
import { newKey } from '../lib/live.ts';
import { INVOICE_COLOR, fmtMonth, shiftMonth, thisMonth } from '../lib/warehouse.ts';
import { Badge, Button, Card, Empty, Field, Input, Loading, Modal, PageHeader, Select, Tabs } from '../components/ui.tsx';
import { ActionModal, MoneyInput } from '../components/Kit.tsx';
import { InvoiceView } from '../components/InvoiceView.tsx';

const STATUS = [
  ['', 'Tất cả'],
  ['open', 'Còn nợ'],
  ['overdue', 'Quá hạn'],
  ['unpaid', 'Chưa thu'],
  ['partial', 'Thu một phần'],
  ['paid', 'Đã thu đủ'],
  ['void', 'Đã hủy'],
] as const;

export default function Invoices() {
  const [tab, setTab] = useState<'list' | 'shared'>('list');
  return (
    <div className="space-y-4">
      <PageHeader title={t('Hóa đơn')} />
      <div data-tour="invoices-tabs">
        <Tabs
          value={tab}
          onChange={setTab}
          items={[
            { id: 'list', label: t('Hóa đơn') },
            { id: 'shared', label: t('Phí chung') },
          ]}
        />
      </div>
      {tab === 'list' ? <InvoiceList /> : <SharedCosts />}
    </div>
  );
}

function InvoiceList() {
  const can = useApp((s) => s.can);
  const [period, setPeriod] = useState(thisMonth());
  const [allPeriods, setAll] = useState(false);
  const [status, setStatus] = useState('');
  const [warehouse, setWarehouse] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [gen, setGen] = useState(false);
  const warehouses = useQuery({ queryKey: ['warehouses'], queryFn: () => api.get<WarehouseDto[]>('/warehouses') });
  const params = new URLSearchParams({ ...(allPeriods ? {} : { period }), ...(status ? { status } : {}), ...(warehouse ? { warehouseId: warehouse } : {}), ...(q ? { q } : {}) });
  const list = useQuery({ queryKey: ['invoices', params.toString()], queryFn: () => api.get<InvoiceListItemDto[]>(`/invoices?${params}`) });
  const rows = list.data ?? [];
  const sum = rows.filter((r) => r.status !== 'void').reduce((a, r) => ({ total: a.total + r.total, paid: a.paid + r.paid, balance: a.balance + r.balance }), { total: 0, paid: 0, balance: 0 });
  return (
    <>
      <div data-tour="invoices-filter" className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Button size="sm" variant="ghost" onClick={() => setPeriod(shiftMonth(period, -1))} disabled={allPeriods} aria-label={t('Tháng trước')}>
            <ChevronLeft size={16} />
          </Button>
          <Input type="month" className="w-40" value={period} onChange={(e) => e.target.value && setPeriod(e.target.value)} disabled={allPeriods} />
          <Button size="sm" variant="ghost" onClick={() => setPeriod(shiftMonth(period, 1))} disabled={allPeriods} aria-label={t('Tháng sau')}>
            <ChevronRight size={16} />
          </Button>
        </div>
        <label className="flex items-center gap-1 text-sm">
          <input type="checkbox" checked={allPeriods} onChange={(e) => setAll(e.target.checked)} /> {t('Mọi kỳ')}
        </label>
        <Select className="max-w-60" value={status} onChange={(e) => setStatus(e.target.value)}>
          {STATUS.map(([v, l]) => (
            <option key={v} value={v}>
              {t(l)}
            </option>
          ))}
        </Select>
        <Select className="max-w-60" value={warehouse} onChange={(e) => setWarehouse(e.target.value)}>
          <option value="">{t('Mọi kho')}</option>
          {warehouses.data?.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
        <Input className="max-w-xs" placeholder={t('Tìm vị trí, chủ hàng, mã…')} value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="ml-auto flex gap-2">
          {can('report.view') && (
            <Button data-tour="invoices-export" variant="outline" onClick={() => void download(`/invoices/export?period=${period}`, `hoa-don-${period}.csv`).catch((e) => toast(errMsg(e), 'error'))}>
              <Download size={16} /> {t('Xuất Excel')}
            </Button>
          )}
          {can('invoice.create') && (
            <Button data-tour="invoices-generate" onClick={() => setGen(true)}>
              <FilePlus2 size={16} /> {t('Lập hóa đơn tháng')}
            </Button>
          )}
        </div>
      </div>
      <div data-tour="invoices-list">
        {list.isLoading ? (
          <Loading />
        ) : rows.length === 0 ? (
          <Empty title={t('Không có hóa đơn')}>{!allPeriods && t('Chốt chỉ số điện (nếu có) rồi bấm Lập hóa đơn tháng cho kỳ {p}.', { p: fmtMonth(period) })}</Empty>
        ) : (
          <Card>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-slate-500">
                  <tr>
                    <th className="py-1">{t('Mã')}</th>
                    <th>{t('Vị trí')}</th>
                    <th>{t('Chủ hàng')}</th>
                    <th>{t('Kỳ')}</th>
                    <th>{t('Hạn trả')}</th>
                    <th className="text-right">{t('Tổng')}</th>
                    <th className="text-right">{t('Đã thu')}</th>
                    <th className="text-right">{t('Còn nợ')}</th>
                    <th className="text-right">{t('Trạng thái')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((i) => (
                    <tr key={i.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setOpen(i.id)}>
                      <td className="py-1.5 font-medium text-brand-700">
                        {i.code}
                        {i.kind !== 'monthly' && <div className="text-xs text-slate-500">{t(INVOICE_KIND_LABELS[i.kind])}</div>}
                      </td>
                      <td>
                        {i.slotName}
                        <div className="text-xs text-slate-500">{i.warehouseName}</div>
                      </td>
                      <td>
                        <Link to={`/contracts/${i.contractId}`} className="hover:underline" onClick={(e) => e.stopPropagation()}>
                          {i.customerName}
                        </Link>
                      </td>
                      <td>{fmtMonth(i.period)}</td>
                      <td className={i.overdue ? 'font-medium text-red-600' : ''}>{fmtDate(i.dueDate)}</td>
                      <td className="text-right tabular-nums">{fmtVnd(i.total)}</td>
                      <td className="text-right tabular-nums">{fmtVnd(i.paid)}</td>
                      <td className="text-right tabular-nums">{i.balance ? fmtVnd(i.balance) : '—'}</td>
                      <td className="text-right">
                        <Badge color={INVOICE_COLOR[i.status]}>{t(INVOICE_STATUS_LABELS[i.status])}</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t border-slate-200 font-semibold">
                  <tr>
                    <td className="py-2" colSpan={5}>
                      {t('{n} hóa đơn', { n: rows.length })}
                    </td>
                    <td className="text-right tabular-nums">{fmtVnd(sum.total)}</td>
                    <td className="text-right tabular-nums">{fmtVnd(sum.paid)}</td>
                    <td className="text-right tabular-nums text-red-600">{fmtVnd(sum.balance)}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          </Card>
        )}
      </div>
      {open && <InvoiceView id={open} onClose={() => setOpen(null)} />}
      {gen && <GenerateModal period={period} warehouses={warehouses.data ?? []} onClose={() => setGen(false)} />}
    </>
  );
}

function GenerateModal({ period: p0, warehouses, onClose }: { period: string; warehouses: WarehouseDto[]; onClose: () => void }) {
  const qc = useQueryClient();
  const [key, setKey] = useState(newKey);
  const [period, setPeriod] = useState(p0);
  const [warehouseId, setB] = useState('');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<GenerateResultDto | null>(null);
  const go = async () => {
    setBusy(true);
    try {
      const r = await api.post<GenerateResultDto>('/invoices/generate', { clientKey: key, period, warehouseId: warehouseId || null });
      setRes(r);
      setKey(newKey());
      toast(t('Đã lập {n} hóa đơn', { n: r.created.length }));
      await qc.invalidateQueries();
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={t('Lập hóa đơn tháng')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Đóng')}
          </Button>
          <Button onClick={() => void go()} loading={busy}>
            {t('Lập hóa đơn')}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p className="text-slate-500">
          {t('Lập cho mọi hợp đồng đang thuê chưa có hóa đơn kỳ này: tiền thuê theo kỳ thanh toán, điện theo chỉ số đã chốt, phí bốc xếp, dịch vụ, phí chung và khoản phát sinh. Bấm lại không tạo trùng.')}
        </p>
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('Kỳ')}>
            <Input type="month" value={period} onChange={(e) => e.target.value && setPeriod(e.target.value)} />
          </Field>
          <Field label={t('Kho')}>
            <Select value={warehouseId} onChange={(e) => setB(e.target.value)}>
              <option value="">{t('Mọi kho')}</option>
              {warehouses.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {res && (
          <div className="space-y-2">
            <div className="font-semibold text-emerald-700">{t('Đã lập {n} hóa đơn', { n: res.created.length })}</div>
            {res.created.length > 0 && (
              <ul className="max-h-40 overflow-auto rounded border border-slate-200 px-2">
                {res.created.map((c) => (
                  <li key={c.id} className="flex justify-between py-0.5">
                    <span>
                      {c.code} · {c.slotName}
                    </span>
                    <span>{fmtVnd(c.total)}</span>
                  </li>
                ))}
              </ul>
            )}
            {res.warnings.length > 0 && (
              <div>
                <div className="font-medium text-amber-700">{t('Lưu ý')}</div>
                {res.warnings.map((w, i) => (
                  <div key={i}>
                    {w.slotName}: {tMsg(w.message)}
                  </div>
                ))}
              </div>
            )}
            {res.skipped.length > 0 && (
              <div>
                <div className="font-medium text-slate-600">{t('Bỏ qua')}</div>
                {res.skipped.map((s, i) => (
                  <div key={i} className="text-slate-500">
                    {s.slotName}: {tMsg(s.reason)}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

function SharedCosts() {
  const qc = useQueryClient();
  const can = useApp((s) => s.can);
  const list = useQuery({ queryKey: ['shared-costs'], queryFn: () => api.get<SharedCostDto[]>('/shared-costs') });
  const warehouses = useQuery({ queryKey: ['warehouses'], queryFn: () => api.get<WarehouseDto[]>('/warehouses') });
  const [add, setAdd] = useState(false);
  const voidIt = async (id: string) => {
    const reason = window.prompt(t('Lý do hủy khoản phí chung'));
    if (!reason) return;
    try {
      await api.post(`/shared-costs/${id}/void`, { reason });
      toast(t('Đã hủy'));
      await qc.invalidateQueries();
    } catch (e) {
      toast(errMsg(e), 'error');
    }
  };
  return (
    <>
      <div className="flex items-center justify-between">
        <p className="text-sm text-slate-500">{t('Chi phí chung của kho (điện chiếu sáng, bảo vệ, sửa chung…) chia cho các hợp đồng đang thuê, vào hóa đơn kỳ tới.')}</p>
        {can('invoice.create') && (
          <Button onClick={() => setAdd(true)}>
            <Plus size={16} /> {t('Thêm phí chung')}
          </Button>
        )}
      </div>
      {list.isLoading ? (
        <Loading />
      ) : !list.data?.length ? (
        <Empty title={t('Chưa có phí chung')} />
      ) : (
        <div className="space-y-3">
          {list.data.map((s) => (
            <Card
              key={s.id}
              title={`${s.name} · ${fmtVnd(s.amount)}`}
              actions={
                can('invoice.create') && s.allocations.every((a) => !a.billed) ? (
                  <Button size="xs" variant="ghost" onClick={() => void voidIt(s.id)}>
                    {t('Hủy')}
                  </Button>
                ) : undefined
              }
            >
              <div className="mb-1 text-xs text-slate-500">
                {s.warehouseName} · {t(SHARE_LABELS[s.method])} · {fmtDateTime(s.createdAt)} {s.note && `· ${s.note}`}
              </div>
              <div className="flex flex-wrap gap-2 text-sm">
                {s.allocations.map((a) => (
                  <span key={a.contractCode} className="rounded bg-slate-100 px-2 py-0.5">
                    {a.slotName}: {fmtVnd(a.amount)} {a.billed && <span className="text-xs text-emerald-700">✓</span>}
                  </span>
                ))}
              </div>
            </Card>
          ))}
        </div>
      )}
      {add && <SharedCostModal warehouses={warehouses.data ?? []} onClose={() => setAdd(false)} onDone={() => qc.invalidateQueries()} />}
    </>
  );
}

function SharedCostModal({ warehouses, onClose, onDone }: { warehouses: WarehouseDto[]; onClose: () => void; onDone: () => unknown }) {
  const [key] = useState(newKey);
  const [warehouseId, setB] = useState(warehouses[0]?.id ?? '');
  const [name, setName] = useState('');
  const [amount, setAmount] = useState(0);
  const [method, setMethod] = useState<ShareMethod>('qty');
  const [note, setNote] = useState('');
  return (
    <ActionModal
      title={t('Thêm phí chung')}
      onClose={onClose}
      onSubmit={async () => {
        await api.post('/shared-costs', { clientKey: key, warehouseId, name, amount, method, note });
        toast(t('Đã chia phí chung'));
        await onDone();
      }}
    >
      <Field label={t('Kho')}>
        <Select value={warehouseId} onChange={(e) => setB(e.target.value)}>
          {warehouses.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t('Nội dung')}>
        <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      </Field>
      <Field label={t('Số tiền')}>
        <MoneyInput value={amount} onChange={setAmount} />
      </Field>
      <Field label={t('Cách chia')}>
        <Select value={method} onChange={(e) => setMethod(e.target.value as ShareMethod)}>
          {(['qty', 'contract'] as const).map((m) => (
            <option key={m} value={m}>
              {t(SHARE_LABELS[m])}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t('Ghi chú')}>
        <Input value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </ActionModal>
  );
}
