// SPDX-License-Identifier: GPL-3.0-or-later
// Chốt chỉ số điện hàng tháng cho hợp đồng có công tơ riêng (kho lạnh / kho mát / ô có điện riêng):
// chỉ số lần trước, nhập chỉ số mới + ảnh đồng hồ.
// Chỉ số đã ghi trong kỳ hiện sẵn; sửa chỉ số chưa lập hóa đơn phải có lý do.
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { WarehouseDto, MeterSheetDto, ReadingDto } from '@warehouse/shared';
import { api, errMsg } from '../lib/api.ts';
import { t, tMsg } from '../lib/i18n.ts';
import { fmtDate } from '../lib/format.ts';
import { toast, useApp } from '../lib/store.ts';
import { newKey } from '../lib/live.ts';
import { dayIso, photoUrl, shiftMonth, thisMonth } from '../lib/warehouse.ts';
import { Button, Card, Empty, Field, Input, Loading, PageHeader, Select } from '../components/ui.tsx';
import { ActionModal, PhotoPicker } from '../components/Kit.tsx';

type Draft = Record<string, { value: string; photo: string[] }>;

export default function Meters() {
  const qc = useQueryClient();
  const can = useApp((s) => s.can);
  const [period, setPeriod] = useState(thisMonth());
  const [warehouse, setWarehouse] = useState('');
  const [readOn, setReadOn] = useState(dayIso());
  const [draft, setDraft] = useState<Draft>({});
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState(newKey);
  const [edit, setEdit] = useState<ReadingDto | null>(null);
  const warehouses = useQuery({ queryKey: ['warehouses'], queryFn: () => api.get<WarehouseDto[]>('/warehouses') });
  const sheet = useQuery({
    queryKey: ['meters', period, warehouse],
    queryFn: () => api.get<MeterSheetDto>(`/meters?period=${period}${warehouse ? `&warehouseId=${warehouse}` : ''}`),
  });
  const rows = sheet.data?.rows ?? [];
  const set = (k: string, p: Partial<Draft[string]>) => setDraft((d) => ({ ...d, [k]: { value: d[k]?.value ?? '', photo: d[k]?.photo ?? [], ...p } }));
  const items = Object.entries(draft)
    .filter(([, v]) => v.value !== '')
    .map(([contractId, v]) => ({ contractId, value: Math.round(Number(v.value)), photoId: v.photo[0] ?? null }));
  const save = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ saved: number; skipped: { contractId: string; reason: string }[] }>('/meters', { clientKey: key, readOn, items });
      toast(t('Đã lưu {n} chỉ số', { n: r.saved }));
      for (const x of r.skipped) toast(`${rows.find((w) => w.contractId === x.contractId)?.slotName ?? ''}: ${tMsg(x.reason)}`, 'error');
      setDraft({});
      setKey(newKey());
      await qc.invalidateQueries();
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const cell = (r: MeterSheetDto['rows'][number]) => {
    const m = r.electric;
    if (m.current)
      return (
        <div className="flex items-center gap-2">
          <span className="font-semibold tabular-nums">{m.current.value}</span>
          {m.last != null && <span className="text-xs text-slate-500">(+{m.current.value - m.last})</span>}
          {m.current.photoId && (
            <a href={photoUrl(m.current.photoId)} target="_blank" rel="noreferrer">
              <img src={photoUrl(m.current.photoId)} alt="" className="h-8 w-8 rounded object-cover" />
            </a>
          )}
          {!m.current.invoiceId && can('meter.read') && (
            <Button size="xs" variant="ghost" onClick={() => setEdit(m.current)}>
              {t('Sửa')}
            </Button>
          )}
        </div>
      );
    const k = r.contractId;
    const v = draft[k]?.value ?? '';
    const bad = v !== '' && m.last != null && Number(v) < m.last;
    return (
      <div className="flex items-center gap-2">
        <Input
          type="number"
          min={0}
          inputMode="numeric"
          className={`w-28 ${bad ? 'border-red-400' : ''}`}
          placeholder={m.last != null ? String(m.last) : ''}
          value={v}
          onChange={(e) => set(k, { value: e.target.value })}
          disabled={!can('meter.read')}
        />
        {v !== '' && m.last != null && !bad && <span className="text-xs text-slate-500">+{Number(v) - m.last}</span>}
        {bad && <span className="text-xs text-red-600">{t('Nhỏ hơn lần trước')}</span>}
        {can('meter.read') && <PhotoPicker compact max={1} value={draft[k]?.photo ?? []} onChange={(p) => set(k, { photo: p })} />}
      </div>
    );
  };
  const done = rows.filter((r) => r.electric.current).length;
  return (
    <div className="space-y-4">
      <PageHeader title={t('Chốt chỉ số điện')} subtitle={sheet.data ? t('Đã chốt {a}/{b} hợp đồng có công tơ riêng', { a: done, b: rows.length }) : undefined} />
      <div data-tour="meters-filter" className="flex flex-wrap items-end gap-2">
        <div className="flex items-center gap-1">
          <Button size="sm" variant="ghost" onClick={() => setPeriod(shiftMonth(period, -1))} aria-label={t('Tháng trước')}>
            <ChevronLeft size={16} />
          </Button>
          <Input type="month" className="w-40" value={period} onChange={(e) => e.target.value && setPeriod(e.target.value)} />
          <Button size="sm" variant="ghost" onClick={() => setPeriod(shiftMonth(period, 1))} aria-label={t('Tháng sau')}>
            <ChevronRight size={16} />
          </Button>
        </div>
        <Select className="max-w-60" value={warehouse} onChange={(e) => setWarehouse(e.target.value)}>
          <option value="">{t('Mọi kho')}</option>
          {warehouses.data?.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
        <Field label={t('Ngày ghi')}>
          <Input type="date" value={readOn} onChange={(e) => setReadOn(e.target.value)} />
        </Field>
        {can('meter.read') && (
          <Button data-tour="meters-save" className="ml-auto" onClick={() => void save()} loading={busy} disabled={items.length === 0}>
            {t('Lưu {n} chỉ số', { n: items.length })}
          </Button>
        )}
      </div>
      <div data-tour="meters-sheet">
        {sheet.isLoading ? (
          <Loading />
        ) : rows.length === 0 ? (
          <Empty title={t('Không có hợp đồng nào có công tơ điện riêng')} />
        ) : (
          <Card>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-slate-500">
                  <tr>
                    <th className="py-1">{t('Vị trí / hợp đồng')}</th>
                    <th>{t('Điện (kWh)')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((r) => (
                    <tr key={r.contractId}>
                      <td className="py-2 pr-3">
                        <div className="font-medium">{r.slotName}</div>
                        <div className="text-xs text-slate-500">
                          {r.warehouseName} · {r.contractCode} · {r.customerName}
                        </div>
                        <div className="text-xs text-slate-400">
                          {t('Lần trước')}: {r.electric.lastOn ? fmtDate(r.electric.lastOn) : '—'}
                        </div>
                      </td>
                      <td className="py-2">{cell(r)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}
      </div>
      {edit && <EditReading r={edit} onClose={() => setEdit(null)} onDone={() => qc.invalidateQueries()} />}
    </div>
  );
}

function EditReading({ r, onClose, onDone }: { r: ReadingDto; onClose: () => void; onDone: () => unknown }) {
  const [value, setValue] = useState(r.value);
  const [reason, setReason] = useState('');
  return (
    <ActionModal
      title={t('Sửa chỉ số ô {slot}', { slot: r.slotName })}
      onClose={onClose}
      onSubmit={async () => {
        await api.put(`/readings/${r.id}`, { value, reason });
        toast(t('Đã sửa chỉ số'));
        await onDone();
      }}
    >
      <Field label={t('Điện')}>
        <Input type="number" min={0} value={value} onChange={(e) => setValue(Math.round(Number(e.target.value)))} autoFocus />
      </Field>
      <Field label={t('Lý do')}>
        <Input value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </ActionModal>
  );
}
