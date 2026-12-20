// SPDX-License-Identifier: GPL-3.0-or-later
// Sổ ra vào kho (BR-26): ghi người / xe vào kho (gắn hợp đồng nếu là người của chủ hàng), ghi giờ ra;
// lọc người đang ở trong kho, theo ngày, theo kho. Chỉ là sổ ghi nội bộ.
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LogIn, LogOut } from 'lucide-react';
import type { ContractListItemDto, GateLogDto, WarehouseDto } from '@warehouse/shared';
import { api, errMsg } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtDateTime } from '../lib/format.ts';
import { toast, useApp } from '../lib/store.ts';
import { newKey } from '../lib/live.ts';
import { dayIso } from '../lib/warehouse.ts';
import { Badge, Button, Empty, Field, Input, Loading, PageHeader, Select } from '../components/ui.tsx';
import { ActionModal } from '../components/Kit.tsx';

export default function Gate() {
  const can = useApp((s) => s.can);
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState('1');
  const [date, setDate] = useState(dayIso());
  const [warehouseId, setWarehouse] = useState('');
  const [form, setForm] = useState(false);
  const warehouses = useQuery({ queryKey: ['warehouses'], queryFn: () => api.get<WarehouseDto[]>('/warehouses') });
  const qs = new URLSearchParams({ ...(q && { q }), ...(open ? { open } : date ? { date } : {}), ...(warehouseId && { warehouseId }) }).toString();
  const list = useQuery({ queryKey: ['gate', qs], queryFn: () => api.get<GateLogDto[]>(`/gate?${qs}`) });
  const out = async (g: GateLogDto) => {
    try {
      await api.post(`/gate/${g.id}/out`, {});
      toast(t('Đã ghi ra: {name}', { name: g.person }));
      await qc.invalidateQueries();
    } catch (e) {
      toast(errMsg(e), 'error');
    }
  };
  return (
    <div className="space-y-4">
      <PageHeader
        title={t('Ra vào kho')}
        subtitle={t('Sổ ghi người và xe ra vào kho')}
        actions={
          can('gate.manage') && (
            <Button data-tour="gate-new" onClick={() => setForm(true)}>
              <LogIn size={16} /> {t('Ghi vào kho')}
            </Button>
          )
        }
      />
      <div data-tour="gate-filter" className="flex flex-wrap gap-2">
        <Input className="max-w-xs" placeholder={t('Tìm tên, giấy tờ, biển số…')} value={q} onChange={(e) => setQ(e.target.value)} />
        <Select className="max-w-48" value={open} onChange={(e) => setOpen(e.target.value)}>
          <option value="1">{t('Đang ở trong kho')}</option>
          <option value="">{t('Theo ngày')}</option>
        </Select>
        {!open && <Input type="date" className="max-w-44" value={date} onChange={(e) => setDate(e.target.value)} />}
        {(warehouses.data?.length ?? 0) > 1 && (
          <Select className="max-w-60" value={warehouseId} onChange={(e) => setWarehouse(e.target.value)}>
            <option value="">{t('Mọi kho')}</option>
            {warehouses.data!.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        )}
      </div>
      <div data-tour="gate-list">
        {list.isLoading ? (
          <Loading />
        ) : !list.data?.length ? (
          <Empty title={open ? t('Không có ai đang ở trong kho') : t('Không có lượt ra vào')} />
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs text-slate-500">
                <tr>
                  <th className="px-3 py-2">{t('Người / xe')}</th>
                  <th className="px-3 py-2">{t('Chủ hàng')}</th>
                  <th className="px-3 py-2">{t('Mục đích')}</th>
                  <th className="px-3 py-2">{t('Vào')}</th>
                  <th className="px-3 py-2">{t('Ra')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {list.data.map((g) => (
                  <tr key={g.id}>
                    <td className="px-3 py-2">
                      <div className="font-medium">{g.person}</div>
                      <div className="text-xs text-slate-500">{[g.idNo, g.vehicle, g.warehouseName].filter(Boolean).join(' · ')}</div>
                    </td>
                    <td className="px-3 py-2">{g.customerName ? `${g.customerName} · ${g.contractCode}` : '—'}</td>
                    <td className="px-3 py-2">
                      {g.purpose || '—'}
                      {g.note && <div className="text-xs text-slate-500">{g.note}</div>}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {fmtDateTime(g.inAt)}
                      <div className="text-xs text-slate-500">{g.userName}</div>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {g.outAt ? (
                        fmtDateTime(g.outAt)
                      ) : (
                        <span className="flex items-center gap-2">
                          <Badge color="amber">{t('Đang ở trong')}</Badge>
                          {can('gate.manage') && (
                            <Button size="xs" variant="outline" onClick={() => void out(g)}>
                              <LogOut size={12} /> {t('Ghi ra')}
                            </Button>
                          )}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {form && <GateInModal warehouses={warehouses.data ?? []} onClose={() => setForm(false)} onDone={() => qc.invalidateQueries()} />}
    </div>
  );
}

function GateInModal({ warehouses, onClose, onDone }: { warehouses: WarehouseDto[]; onClose: () => void; onDone: () => unknown }) {
  const contracts = useQuery({ queryKey: ['contracts', 'active-list'], queryFn: () => api.get<ContractListItemDto[]>('/contracts?status=active') });
  const [key] = useState(newKey);
  const [warehouseId, setWarehouse] = useState(warehouses.find((w) => w.active)?.id ?? '');
  const [contractId, setContract] = useState('');
  const [person, setPerson] = useState('');
  const [idNo, setIdNo] = useState('');
  const [vehicle, setVehicle] = useState('');
  const [purpose, setPurpose] = useState('');
  const [note, setNote] = useState('');
  const wh = warehouses.find((w) => w.id === warehouseId);
  return (
    <ActionModal
      title={t('Ghi vào kho')}
      onClose={onClose}
      disabled={!warehouseId}
      onSubmit={async () => {
        await api.post('/gate', { clientKey: key, warehouseId, contractId: contractId || null, person, idNo, vehicle, purpose, note });
        toast(t('Đã ghi vào kho'));
        await onDone();
      }}
    >
      <div className="grid grid-cols-2 gap-2">
        <Field label={t('Kho')}>
          <Select value={warehouseId} onChange={(e) => setWarehouse(e.target.value)}>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('Người của chủ hàng')}>
          <Select value={contractId} onChange={(e) => setContract(e.target.value)}>
            <option value="">{t('Khách / nhà cung cấp khác')}</option>
            {(contracts.data ?? [])
              .filter((c) => !wh || c.warehouseName === wh.name)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.customerName} · {c.slotName}
                </option>
              ))}
          </Select>
        </Field>
        <Field label={t('Họ tên')}>
          <Input value={person} onChange={(e) => setPerson(e.target.value)} autoFocus />
        </Field>
        <Field label={t('Số giấy tờ')}>
          <Input value={idNo} onChange={(e) => setIdNo(e.target.value)} />
        </Field>
        <Field label={t('Biển số xe')}>
          <Input value={vehicle} onChange={(e) => setVehicle(e.target.value)} />
        </Field>
        <Field label={t('Mục đích')}>
          <Input value={purpose} placeholder={t('Giao hàng, nhận hàng, kiểm hàng…')} onChange={(e) => setPurpose(e.target.value)} />
        </Field>
      </div>
      <Field label={t('Ghi chú')}>
        <Input value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </ActionModal>
  );
}
