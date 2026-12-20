// SPDX-License-Identifier: GPL-3.0-or-later
// Báo cáo kỳ (lấp đầy theo lượng thuê × ngày, đã lập hóa đơn, thực thu, cọc, phí bốc xếp, công nợ theo chủ hàng,
// theo kho, hàng đang gửi theo chủ hàng, số phiếu nhập / xuất),
// ca thu tiền & đối soát tiền mặt, nhật ký thao tác; xuất Excel.
import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { LINE_KIND_LABELS, type AuditDto, type LedgerMethod, type LineKind, type ReportDto, type ShiftDto } from '@warehouse/shared';
import { api, download, errMsg } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtDate, fmtDateTime, fmtVnd } from '../lib/format.ts';
import { toast, useApp } from '../lib/store.ts';
import { METHOD_LABELS, fmtMonth, shiftMonth, thisMonth } from '../lib/warehouse.ts';
import { Button, Card, Field, Input, Loading, PageHeader, Tabs, cx } from '../components/ui.tsx';

type Tab = 'summary' | 'shift' | 'audit';

export default function Reports() {
  const can = useApp((s) => s.can);
  const [tab, setTab] = useState<Tab>('summary');
  return (
    <div>
      <PageHeader title={t('Báo cáo & ca')} />
      <div data-tour="reports-tabs">
        <Tabs
          value={tab}
          onChange={setTab}
          items={[
            { id: 'summary', label: t('Báo cáo kỳ') },
            { id: 'shift', label: t('Ca thu tiền') },
            ...(can('audit.view') ? [{ id: 'audit' as Tab, label: t('Nhật ký thao tác') }] : []),
          ]}
        />
      </div>
      {tab === 'summary' && <Summary />}
      {tab === 'shift' && <Shifts />}
      {tab === 'audit' && <Audit />}
    </div>
  );
}

function Summary() {
  const [from, setFrom] = useState(shiftMonth(thisMonth(), -2));
  const [to, setTo] = useState(thisMonth());
  const q = useQuery({ queryKey: ['report', from, to], queryFn: () => api.get<ReportDto>(`/reports/summary?from=${from}&to=${to}`) });
  const r = q.data;
  const exportCsv = () => download(`/reports/payments.csv?from=${from}&to=${to}`, `thu-chi-${from}-${to}.csv`).catch((e) => toast(errMsg(e), 'error'));
  return (
    <div className="mt-4 space-y-4">
      <div data-tour="reports-filter" className="flex flex-wrap items-end gap-2">
        <Field label={t('Từ kỳ')}>
          <Input type="month" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} />
        </Field>
        <Field label={t('Đến kỳ')}>
          <Input type="month" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} />
        </Field>
        <Button data-tour="reports-export" variant="outline" onClick={() => void exportCsv()}>
          <Download size={16} /> {t('Xuất sổ thu chi')}
        </Button>
      </div>
      {!r ? (
        <div data-tour="reports-stats">
          <Loading />
        </div>
      ) : (
        <>
          <div data-tour="reports-stats" className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label={t('Đã lập hóa đơn')} value={fmtVnd(r.invoiced)} sub={r.adjustments ? `${t('Điều chỉnh')}: ${fmtVnd(r.adjustments)}` : undefined} />
            <Stat label={t('Thực thu')} value={fmtVnd(r.collected)} sub={`${t('Đã hoàn')}: ${fmtVnd(r.refunded)}`} />
            <Stat label={t('Cọc thu / hoàn')} value={`${fmtVnd(r.depositIn)} / ${fmtVnd(r.depositOut)}`} />
            <Stat label={t('Công nợ hiện tại')} value={fmtVnd(r.outstanding)} sub={t('{a} hợp đồng mới · {b} thanh lý', { a: r.newContracts, b: r.endedContracts })} />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title={t('Theo kỳ')}>
              <table className="w-full text-sm tabular-nums">
                <thead className="text-left text-xs text-slate-500">
                  <tr>
                    <th className="py-1">{t('Kỳ')}</th>
                    <th className="text-right">{t('Lấp đầy')}</th>
                    <th className="text-right">{t('Đã lập')}</th>
                    <th className="text-right">{t('Đã thu')}</th>
                    <th className="text-right">{t('Nhập / xuất')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {r.months.map((m) => (
                    <tr key={m.period}>
                      <td className="py-1">{fmtMonth(m.period)}</td>
                      <td className="text-right">{m.occupancy}%</td>
                      <td className="text-right">{fmtVnd(m.invoiced)}</td>
                      <td className="text-right">{fmtVnd(m.collected)}</td>
                      <td className="text-right">
                        {m.movementsIn} / {m.movementsOut}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
            <Card title={t('Cơ cấu hóa đơn & hình thức thu')}>
              <div className="grid grid-cols-2 gap-4 text-sm">
                <div className="space-y-1">
                  {Object.entries(r.byKind).map(([k, v]) => (
                    <Row key={k} label={t(LINE_KIND_LABELS[k as LineKind] ?? k)} value={v} />
                  ))}
                </div>
                <div className="space-y-1">
                  {Object.entries(r.byMethod).map(([k, v]) => (
                    <Row key={k} label={t(METHOD_LABELS[k as LedgerMethod] ?? k)} value={v} />
                  ))}
                </div>
              </div>
            </Card>
            <Card title={t('Theo kho')}>
              <table className="w-full text-sm tabular-nums">
                <thead className="text-left text-xs text-slate-500">
                  <tr>
                    <th className="py-1">{t('Kho')}</th>
                    <th className="text-right">{t('Lấp đầy')}</th>
                    <th className="text-right">{t('Đã lập')}</th>
                    <th className="text-right">{t('Còn nợ')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {r.byWarehouse.map((b) => (
                    <tr key={b.warehouseName}>
                      <td className="py-1">{b.warehouseName}</td>
                      <td className="text-right">
                        {b.occupancy}% · {t('{n} ô', { n: b.slots })}
                      </td>
                      <td className="text-right">{fmtVnd(b.invoiced)}</td>
                      <td className="text-right">{fmtVnd(b.debt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
            <Card title={t('Hàng đang gửi theo chủ hàng')} actions={<span className="text-sm text-slate-600">{t('Phí bốc xếp trong kỳ')}: {fmtVnd(r.handlingRevenue)}</span>}>
              {r.stockByCustomer.length === 0 ? (
                <p className="text-sm text-slate-500">{t('Không có hàng đang gửi.')}</p>
              ) : (
                <table className="w-full text-sm tabular-nums">
                  <thead className="text-left text-xs text-slate-500">
                    <tr>
                      <th className="py-1">{t('Chủ hàng')}</th>
                      <th>{t('Đang thuê')}</th>
                      <th className="text-right">{t('Kiện')}</th>
                      <th className="text-right">Pallet</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {r.stockByCustomer.map((x) => (
                      <tr key={x.customerName}>
                        <td className="py-1">{x.customerName}</td>
                        <td>{x.leased}</td>
                        <td className="text-right">{x.packages}</td>
                        <td className="text-right">{x.pallets}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <p className="mt-2 text-xs text-slate-500">{t('Đếm theo phiếu nhập − phiếu xuất, không phải sổ tồn kho chi tiết của chủ hàng.')}</p>
            </Card>
            <Card title={t('Công nợ theo chủ hàng')}>
              {r.debtors.length === 0 ? (
                <p className="text-sm text-slate-500">{t('Không có công nợ.')}</p>
              ) : (
                <ul className="divide-y divide-slate-100 text-sm">
                  {r.debtors.map((d) => (
                    <li key={d.contractId} className="flex justify-between py-1">
                      <Link to={`/contracts/${d.contractId}`} className="hover:underline">
                        {d.slotName} · {d.customerName}
                        <span className="ml-1 text-xs text-slate-500">
                          {t('hạn sớm nhất')} {fmtDate(d.oldestDue)}
                        </span>
                      </Link>
                      <span className="font-medium text-red-600">{fmtVnd(d.debt)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="text-sm text-slate-500">{label}</div>
      <div className="mt-1 text-xl font-bold tabular-nums">{value}</div>
      {sub && <div className="mt-1 text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

function Shifts() {
  const qc = useQueryClient();
  const can = useApp((s) => s.can);
  const cur = useQuery({ queryKey: ['shift'], queryFn: () => api.get<{ shift: ShiftDto | null }>('/shifts/current') });
  const list = useQuery({ queryKey: ['shifts'], queryFn: () => api.get<ShiftDto[]>('/shifts') });
  const [opening, setOpening] = useState(0);
  const [counted, setCounted] = useState(0);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (path: string, body: unknown, ok: string) => {
    setBusy(true);
    try {
      await api.post(path, body);
      await qc.invalidateQueries({ queryKey: ['shift'] });
      await qc.invalidateQueries({ queryKey: ['shifts'] });
      toast(ok);
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const s = cur.data?.shift;
  return (
    <div className="mt-4 space-y-4">
      {can('shift.manage') && (
        <Card title={s ? t('Ca đang mở từ {at}', { at: fmtDateTime(s.openedAt) }) : t('Chưa mở ca')}>
          {!s ? (
            <div className="flex flex-wrap items-end gap-2">
              <Field label={t('Tiền mặt đầu ca')}>
                <Input type="number" min={0} value={opening || ''} onChange={(e) => setOpening(Math.max(0, Math.round(Number(e.target.value))))} />
              </Field>
              <Button loading={busy} onClick={() => void run('/shifts/open', { openingCash: opening }, t('Đã mở ca'))}>
                {t('Mở ca')}
              </Button>
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-1 text-sm">
                <Row label={t('Tiền mặt đầu ca')} value={s.openingCash} />
                <Row label={t('Thu tiền mặt')} value={s.cashIn} />
                <Row label={t('Hoàn tiền mặt')} value={-s.cashOut} />
                <Row label={t('Tiền mặt theo sổ')} value={s.expectedCash} bold />
                {Object.entries(s.byMethod).map(([m, v]) => (
                  <Row key={m} label={`${t('Ròng')} ${t(METHOD_LABELS[m as LedgerMethod] ?? m)}`} value={v} />
                ))}
              </div>
              <div className="space-y-2">
                <Field label={t('Tiền mặt đếm thực tế')}>
                  <Input type="number" min={0} value={counted || ''} onChange={(e) => setCounted(Math.max(0, Math.round(Number(e.target.value))))} />
                </Field>
                {counted > 0 && counted !== s.expectedCash && <div className="text-sm font-semibold text-red-600">{t('Chênh lệch {n}', { n: fmtVnd(counted - s.expectedCash) })}</div>}
                <Field label={t('Ghi chú / lý do chênh lệch')}>
                  <Input value={note} onChange={(e) => setNote(e.target.value)} />
                </Field>
                <Button loading={busy} onClick={() => void run('/shifts/close', { countedCash: counted, note }, t('Đã đóng ca'))}>
                  {t('Đóng ca & đối soát')}
                </Button>
              </div>
            </div>
          )}
        </Card>
      )}
      <Card title={t('Các ca gần đây')}>
        {!list.data ? (
          <Loading />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-slate-500">
                <tr>
                  <th className="py-1">{t('Nhân viên')}</th>
                  <th>{t('Mở')}</th>
                  <th>{t('Đóng')}</th>
                  <th className="text-right">{t('Theo sổ')}</th>
                  <th className="text-right">{t('Đếm được')}</th>
                  <th className="text-right">{t('Chênh lệch')}</th>
                  <th className="pl-3">{t('Ghi chú')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {list.data.map((x) => (
                  <tr key={x.id}>
                    <td className="py-1.5">{x.userName}</td>
                    <td>{fmtDateTime(x.openedAt)}</td>
                    <td>{x.closedAt ? fmtDateTime(x.closedAt) : t('Đang mở')}</td>
                    <td className="text-right">{fmtVnd(x.expectedCash)}</td>
                    <td className="text-right">{x.countedCash == null ? '' : fmtVnd(x.countedCash)}</td>
                    <td className={cx('text-right', x.diff ? 'font-semibold text-red-600' : '')}>{x.diff == null ? '' : fmtVnd(x.diff)}</td>
                    <td className="pl-3">{x.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function Row({ label, value, bold }: { label: string; value: number; bold?: boolean }) {
  return (
    <div className={cx('flex justify-between', bold && 'font-semibold')}>
      <span>{label}</span>
      <span>{fmtVnd(value)}</span>
    </div>
  );
}

function Audit() {
  const q = useQuery({ queryKey: ['audit'], queryFn: () => api.get<AuditDto[]>('/audit?limit=300') });
  if (!q.data) return <Loading />;
  return (
    <Card className="mt-4">
      <div className="space-y-1 text-xs">
        {q.data.map((a) => (
          <div key={a.id} className="flex flex-wrap gap-2 border-b border-slate-50 py-1">
            <span className="w-32 shrink-0 text-slate-400">{fmtDateTime(a.createdAt)}</span>
            <span className="w-32 shrink-0 font-semibold">{a.userName}</span>
            <span className="w-40 shrink-0">{a.action}</span>
            <span className="min-w-0 flex-1 truncate text-slate-500">{a.meta ? JSON.stringify(a.meta) : ''}</span>
          </div>
        ))}
      </div>
    </Card>
  );
}
