// SPDX-License-Identifier: GPL-3.0-or-later
// Kho & vị trí: kho → khu / dãy → ô (đơn vị m² hoặc pallet, sức chứa, đơn giá, tải trọng, loại bảo quản, bảo trì);
// dịch vụ (bảo vệ, bảo hiểm hàng, thuê kệ…); biểu giá điện, biểu phí bốc xếp / xe nâng, phụ thu lưu quá hạn.
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import {
  CHARGE_BY,
  CHARGE_BY_LABELS,
  DEFAULT_BILLING,
  SLOT_UNITS,
  SLOT_UNIT_LABELS,
  STORAGE_LABELS,
  STORAGE_TYPES,
  type SlotUnit,
  type StorageType,
  type BillingSettings,
  type WarehouseDto,
  type ChargeBy,
  type ZoneDto,
  type SlotDto,
  type ServiceDto,
  type UtilityTariff,
} from '@warehouse/shared';
import { api, errMsg } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtVnd } from '../lib/format.ts';
import { qtyText, unitText } from '../lib/warehouse.ts';
import { toast } from '../lib/store.ts';
import { Badge, Button, Card, Empty, Field, Input, Loading, PageHeader, Select, Tabs } from '../components/ui.tsx';
import { ActionModal, MoneyInput, Toggle } from '../components/Kit.tsx';

type Tab = 'slots' | 'services' | 'billing';

export default function Slots() {
  const [tab, setTab] = useState<Tab>('slots');
  return (
    <div>
      <PageHeader title={t('Kho & vị trí')} />
      <div data-tour="slots-tabs">
        <Tabs
          value={tab}
          onChange={setTab}
          items={[
            { id: 'slots', label: t('Kho, khu, ô') },
            { id: 'services', label: t('Dịch vụ') },
            { id: 'billing', label: t('Giá điện, bốc xếp & hóa đơn') },
          ]}
        />
      </div>
      <div className="mt-4">
        {tab === 'slots' && <Venue />}
        {tab === 'services' && <Services />}
        {tab === 'billing' && <Billing />}
      </div>
    </div>
  );
}

const int = (v: string) => Math.max(0, Math.round(Number(v) || 0));

type Edit =
  | { kind: 'warehouse'; v: WarehouseDto | null }
  | { kind: 'zone'; v: ZoneDto | null; warehouseId: string }
  | { kind: 'slot'; v: SlotDto | null; zoneId: string }
  | { kind: 'maint'; v: SlotDto };

function Venue() {
  const qc = useQueryClient();
  const b = useQuery({ queryKey: ['warehouses'], queryFn: () => api.get<WarehouseDto[]>('/warehouses') });
  const f = useQuery({ queryKey: ['zones'], queryFn: () => api.get<ZoneDto[]>('/zones') });
  const r = useQuery({ queryKey: ['slots'], queryFn: () => api.get<SlotDto[]>('/slots') });
  const [edit, setEdit] = useState<Edit | null>(null);
  const done = () => qc.invalidateQueries();
  if (!b.data || !f.data || !r.data)
    return (
      <div data-tour="slots-add-warehouse">
        <Loading />
      </div>
    );
  return (
    <div className="space-y-4">
      <div className="flex justify-between gap-2">
        <p className="text-sm text-slate-500">{t('Đổi đơn giá ô chỉ áp dụng cho hợp đồng lập sau; hợp đồng đang thuê giữ giá đã ký.')}</p>
        <Button data-tour="slots-add-warehouse" onClick={() => setEdit({ kind: 'warehouse', v: null })}>
          <Plus size={16} /> {t('Thêm kho')}
        </Button>
      </div>
      {b.data.length === 0 && <Empty title={t('Chưa có kho')}>{t('Thêm kho, khu rồi ô; hoặc nạp dữ liệu mẫu ở Cài đặt.')}</Empty>}
      {b.data.map((bd) => (
        <Card
          key={bd.id}
          title={
            <span className="flex items-center gap-2">
              {bd.name} {!bd.active && <Badge>{t('Ngừng dùng')}</Badge>}
              {bd.address && <span className="text-xs font-normal text-slate-500">{bd.address}</span>}
            </span>
          }
          actions={
            <span className="flex gap-1">
              <Button size="xs" variant="outline" onClick={() => setEdit({ kind: 'zone', v: null, warehouseId: bd.id })}>
                {t('Thêm khu')}
              </Button>
              <Button size="xs" variant="ghost" onClick={() => setEdit({ kind: 'warehouse', v: bd })}>
                {t('Sửa')}
              </Button>
            </span>
          }
        >
          <div className="space-y-3">
            {f.data
              .filter((x) => x.warehouseId === bd.id)
              .map((fl) => (
                <div key={fl.id}>
                  <div className="mb-1 flex items-center gap-2 text-sm font-semibold text-slate-700">
                    {fl.name} {!fl.active && <Badge>{t('Ngừng dùng')}</Badge>}
                    <Button size="xs" variant="ghost" onClick={() => setEdit({ kind: 'zone', v: fl, warehouseId: bd.id })}>
                      {t('Sửa')}
                    </Button>
                    <Button size="xs" variant="ghost" onClick={() => setEdit({ kind: 'slot', v: null, zoneId: fl.id })}>
                      <Plus size={12} /> {t('Ô')}
                    </Button>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                    {r.data
                      .filter((x) => x.zoneId === fl.id)
                      .map((rm) => (
                        <div key={rm.id} className={`rounded-lg border p-2 text-sm ${rm.active ? 'border-slate-200' : 'border-dashed border-slate-200 text-slate-400'}`}>
                          <div className="flex items-center justify-between">
                            <span className="font-semibold">{rm.name}</span>
                            {rm.maintenance && <Badge color="slate">{t('Bảo trì')}</Badge>}
                          </div>
                          <div className="text-xs text-slate-500">
                            {qtyText(rm.capacity, rm.unit)} · {fmtVnd(rm.price)}/{unitText(rm.unit)} · {t(STORAGE_LABELS[rm.storage])}
                          </div>
                          <div className="text-xs text-slate-500">
                            {t('Đang thuê')}: {qtyText(rm.leased, rm.unit)}
                          </div>
                          <div className="mt-1 flex gap-1">
                            <Button size="xs" variant="ghost" onClick={() => setEdit({ kind: 'slot', v: rm, zoneId: fl.id })}>
                              {t('Sửa')}
                            </Button>
                            <Button size="xs" variant="ghost" onClick={() => setEdit({ kind: 'maint', v: rm })}>
                              {rm.maintenance ? t('Hết bảo trì') : t('Bảo trì')}
                            </Button>
                          </div>
                        </div>
                      ))}
                  </div>
                </div>
              ))}
          </div>
        </Card>
      ))}
      {edit?.kind === 'warehouse' && <WarehouseModal v={edit.v} onClose={() => setEdit(null)} onDone={done} />}
      {edit?.kind === 'zone' && <ZoneModal v={edit.v} warehouseId={edit.warehouseId} onClose={() => setEdit(null)} onDone={done} />}
      {edit?.kind === 'slot' && <SlotModal v={edit.v} zoneId={edit.zoneId} zones={f.data} onClose={() => setEdit(null)} onDone={done} />}
      {edit?.kind === 'maint' && <MaintModal v={edit.v} onClose={() => setEdit(null)} onDone={done} />}
    </div>
  );
}

type M<T> = { v: T; onClose: () => void; onDone: () => unknown };

function WarehouseModal({ v, onClose, onDone }: M<WarehouseDto | null>) {
  const [f, setF] = useState({ name: v?.name ?? '', address: v?.address ?? '', sort: v?.sort ?? 0, active: v?.active ?? true });
  return (
    <ActionModal
      title={v ? t('Sửa kho') : t('Thêm kho')}
      onClose={onClose}
      onSubmit={async () => {
        await (v ? api.put(`/warehouses/${v.id}`, f) : api.post('/warehouses', f));
        toast(t('Đã lưu'));
        await onDone();
      }}
    >
      <Field label={t('Tên')}>
        <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus />
      </Field>
      <Field label={t('Địa chỉ')}>
        <Input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} />
      </Field>
      <Field label={t('Thứ tự')}>
        <Input type="number" value={f.sort} onChange={(e) => setF({ ...f, sort: Math.round(Number(e.target.value)) })} />
      </Field>
      <Toggle checked={f.active} onChange={(active) => setF({ ...f, active })} label={t('Đang dùng')} />
    </ActionModal>
  );
}

function ZoneModal({ v, warehouseId, onClose, onDone }: M<ZoneDto | null> & { warehouseId: string }) {
  const [f, setF] = useState({ warehouseId, name: v?.name ?? '', sort: v?.sort ?? 0, active: v?.active ?? true });
  return (
    <ActionModal
      title={v ? t('Sửa khu') : t('Thêm khu')}
      onClose={onClose}
      onSubmit={async () => {
        await (v ? api.put(`/zones/${v.id}`, f) : api.post('/zones', f));
        toast(t('Đã lưu'));
        await onDone();
      }}
    >
      <Field label={t('Tên')}>
        <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus />
      </Field>
      <Field label={t('Thứ tự')}>
        <Input type="number" value={f.sort} onChange={(e) => setF({ ...f, sort: Math.round(Number(e.target.value)) })} />
      </Field>
      <Toggle checked={f.active} onChange={(active) => setF({ ...f, active })} label={t('Đang dùng')} />
    </ActionModal>
  );
}

function SlotModal({ v, zoneId, zones, onClose, onDone }: M<SlotDto | null> & { zoneId: string; zones: ZoneDto[] }) {
  const [f, setF] = useState({
    zoneId,
    name: v?.name ?? '',
    unit: v?.unit ?? ('m2' as SlotUnit),
    capacity: v?.capacity ?? 0,
    price: v?.price ?? 0,
    maxLoad: v?.maxLoad ?? 0,
    storage: v?.storage ?? ('normal' as StorageType),
    note: v?.note ?? '',
    sort: v?.sort ?? 0,
    active: v?.active ?? true,
  });
  return (
    <ActionModal
      title={v ? t('Sửa ô') : t('Thêm ô')}
      onClose={onClose}
      onSubmit={async () => {
        await (v ? api.put(`/slots/${v.id}`, f) : api.post('/slots', f));
        toast(t('Đã lưu'));
        await onDone();
      }}
    >
      <div className="grid grid-cols-2 gap-2">
        <Field label={t('Tên ô')}>
          <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus />
        </Field>
        <Field label={t('Khu / dãy')}>
          <Select value={f.zoneId} onChange={(e) => setF({ ...f, zoneId: e.target.value })}>
            {zones.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('Tính theo')}>
          <Select value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value as SlotUnit })} disabled={!!v && v.leased > 0}>
            {SLOT_UNITS.map((u) => (
              <option key={u} value={u}>
                {t(SLOT_UNIT_LABELS[u])}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('Sức chứa ({u})', { u: unitText(f.unit) })} hint={v && v.leased > 0 ? t('Đang thuê {v}, không giảm dưới mức này', { v: qtyText(v.leased, v.unit) }) : undefined}>
          <Input type="number" min={0} step={f.unit === 'pallet' ? 1 : 0.1} value={f.capacity} onChange={(e) => setF({ ...f, capacity: Math.max(0, Number(e.target.value) || 0) })} />
        </Field>
        <Field label={t('Đơn giá / {u} / tháng', { u: unitText(f.unit) })}>
          <MoneyInput value={f.price} onChange={(price) => setF({ ...f, price })} />
        </Field>
        <Field label={t('Loại bảo quản')}>
          <Select value={f.storage} onChange={(e) => setF({ ...f, storage: e.target.value as StorageType })}>
            {STORAGE_TYPES.map((x) => (
              <option key={x} value={x}>
                {t(STORAGE_LABELS[x])}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('Tải trọng tối đa (kg / {u})', { u: unitText(f.unit) })}>
          <Input type="number" min={0} value={f.maxLoad} onChange={(e) => setF({ ...f, maxLoad: int(e.target.value) })} />
        </Field>
      </div>
      <Field label={t('Ghi chú')}>
        <Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
      </Field>
      <Toggle checked={f.active} onChange={(active) => setF({ ...f, active })} label={t('Đang cho thuê')} />
    </ActionModal>
  );
}

function MaintModal({ v, onClose, onDone }: M<SlotDto>) {
  const [note, setNote] = useState(v.maintenanceNote);
  return (
    <ActionModal
      title={v.maintenance ? t('Kết thúc bảo trì ô {slot}', { slot: v.name }) : t('Đánh dấu bảo trì ô {slot}', { slot: v.name })}
      onClose={onClose}
      onSubmit={async () => {
        await api.post(`/slots/${v.id}/maintenance`, { on: !v.maintenance, note });
        toast(t('Đã lưu'));
        await onDone();
      }}
    >
      {!v.maintenance && <p className="text-sm text-slate-500">{t('Ô bảo trì không lập được hợp đồng mới; hợp đồng đang thuê không bị ảnh hưởng.')}</p>}
      <Field label={t('Ghi chú')}>
        <Input value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </ActionModal>
  );
}

function Services() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['services'], queryFn: () => api.get<ServiceDto[]>('/services') });
  const [edit, setEdit] = useState<ServiceDto | 'new' | null>(null);
  return (
    <div className="space-y-3">
      <div className="flex justify-between gap-2">
        <p className="text-sm text-slate-500">{t('Bảo vệ, bảo hiểm hàng hóa, thuê kệ…: chọn khi lập hợp đồng; giá chốt theo hợp đồng.')}</p>
        <Button onClick={() => setEdit('new')}>
          <Plus size={16} /> {t('Thêm dịch vụ')}
        </Button>
      </div>
      {!q.data ? (
        <Loading />
      ) : q.data.length === 0 ? (
        <Empty title={t('Chưa có dịch vụ')} />
      ) : (
        <Card>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-slate-500">
              <tr>
                <th className="py-1">{t('Dịch vụ')}</th>
                <th>{t('Cách tính')}</th>
                <th className="text-right">{t('Giá')}</th>
                <th>{t('Mặc định')}</th>
                <th />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {q.data.map((s) => (
                <tr key={s.id} className={s.active ? '' : 'text-slate-400'}>
                  <td className="py-1.5 font-medium">
                    {s.name} {!s.active && <Badge>{t('Ngừng dùng')}</Badge>}
                  </td>
                  <td>{t(CHARGE_BY_LABELS[s.chargeBy])}</td>
                  <td className="text-right">
                    {fmtVnd(s.price)}
                    {s.unit && `/${s.unit}`}
                  </td>
                  <td className="pl-3">{s.defaultOn ? '✓' : ''}</td>
                  <td className="text-right">
                    <Button size="xs" variant="ghost" onClick={() => setEdit(s)}>
                      {t('Sửa')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {edit && <ServiceModal v={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={() => qc.invalidateQueries()} />}
    </div>
  );
}

function ServiceModal({ v, onClose, onDone }: M<ServiceDto | null>) {
  const [f, setF] = useState({ name: v?.name ?? '', unit: v?.unit ?? '', price: v?.price ?? 0, chargeBy: v?.chargeBy ?? ('contract' as ChargeBy), defaultOn: v?.defaultOn ?? true, sort: v?.sort ?? 0, active: v?.active ?? true });
  return (
    <ActionModal
      title={v ? t('Sửa dịch vụ') : t('Thêm dịch vụ')}
      onClose={onClose}
      onSubmit={async () => {
        await (v ? api.put(`/services/${v.id}`, f) : api.post('/services', f));
        toast(t('Đã lưu'));
        await onDone();
      }}
    >
      <div className="grid grid-cols-2 gap-2">
        <Field label={t('Tên')}>
          <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus />
        </Field>
        <Field label={t('Đơn vị')}>
          <Input value={f.unit} placeholder={t('hợp đồng, m², kệ…')} onChange={(e) => setF({ ...f, unit: e.target.value })} />
        </Field>
        <Field label={t('Giá / tháng')}>
          <MoneyInput value={f.price} onChange={(price) => setF({ ...f, price })} />
        </Field>
        <Field label={t('Cách tính')}>
          <Select value={f.chargeBy} onChange={(e) => setF({ ...f, chargeBy: e.target.value as ChargeBy })}>
            {CHARGE_BY.map((c) => (
              <option key={c} value={c}>
                {t(CHARGE_BY_LABELS[c])}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Toggle checked={f.defaultOn} onChange={(defaultOn) => setF({ ...f, defaultOn })} label={t('Tự chọn khi lập hợp đồng mới')} />
      <Toggle checked={f.active} onChange={(active) => setF({ ...f, active })} label={t('Đang dùng')} />
    </ActionModal>
  );
}

function Billing() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['billing'], queryFn: () => api.get<BillingSettings>('/billing') });
  const [f, setF] = useState<BillingSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const v = f ?? q.data ?? null;
  if (!v) return <Loading />;
  const set = (p: Partial<BillingSettings>) => setF({ ...v, ...p });
  const save = async () => {
    setBusy(true);
    try {
      await api.put('/billing', v);
      toast(t('Đã lưu'));
      setF(null);
      await qc.invalidateQueries({ queryKey: ['billing'] });
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-500">{t('Biểu giá được chốt vào hợp đồng khi lập; đổi ở đây chỉ áp dụng cho hợp đồng mới, hoặc khi chọn áp biểu giá hiện hành trong hợp đồng.')}</p>
      <div className="grid gap-4 lg:grid-cols-2">
        <TariffCard title={t('Giá điện (hợp đồng có công tơ riêng)')} unit="kWh" v={v.electric} onChange={(electric) => set({ electric })} />
        <Card title={t('Biểu phí bốc xếp / xe nâng (mỗi lượt)')}>
          <div className="space-y-2">
            {v.handling.map((h, i) => (
              <div key={i} className="flex items-end gap-2">
                <Field label={t('Tên')} className="flex-1">
                  <Input value={h.name} onChange={(e) => set({ handling: v.handling.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)) })} />
                </Field>
                <Field label={t('Giá / lượt')}>
                  <MoneyInput value={h.price} onChange={(price) => set({ handling: v.handling.map((x, k) => (k === i ? { ...x, price } : x)) })} />
                </Field>
                <Button size="xs" variant="ghost" aria-label={t('Xóa')} onClick={() => set({ handling: v.handling.filter((_, k) => k !== i) })}>
                  <Trash2 size={14} />
                </Button>
              </div>
            ))}
            <Button size="xs" variant="outline" onClick={() => set({ handling: [...v.handling, { name: '', price: 0 }] })}>
              <Plus size={12} /> {t('Thêm loại phí')}
            </Button>
            <p className="text-xs text-slate-500">{t('Giá được chốt vào phiếu nhập / xuất khi lập phiếu.')}</p>
          </div>
        </Card>
      </div>
      <Card title={t('Hóa đơn & nhắc việc')}>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t('Hạn trả sau ngày lập (ngày)')}>
            <Input type="number" min={0} value={v.dueDays} onChange={(e) => set({ dueDays: int(e.target.value) })} />
          </Field>
          <Field label={t('Nhắc hợp đồng sắp hết hạn trước (ngày)')}>
            <Input type="number" min={1} value={v.expiringDays} onChange={(e) => set({ expiringDays: Math.max(1, int(e.target.value)) })} />
          </Field>
          <Field label={t('Phụ thu lưu quá hạn (% tiền thuê)')} hint={t('Tính cho những ngày hàng còn lưu sau ngày hết hạn hợp đồng')}>
            <Input type="number" min={0} max={300} value={v.overduePct} onChange={(e) => set({ overduePct: Math.min(300, int(e.target.value)) })} />
          </Field>
        </div>
        <div className="mt-3">
          <Toggle checked={v.requirePhoto} onChange={(requirePhoto) => set({ requirePhoto })} label={t('Bắt buộc ảnh đồng hồ điện khi bắt đầu, chuyển, trả mặt bằng')} />
        </div>
      </Card>
      <div className="flex gap-2">
        <Button onClick={() => void save()} loading={busy} disabled={!f}>
          {t('Lưu')}
        </Button>
        <Button variant="ghost" onClick={() => setF({ ...DEFAULT_BILLING })}>
          {t('Về mặc định')}
        </Button>
      </div>
    </div>
  );
}

function TariffCard({ title, unit, v, onChange }: { title: string; unit: string; v: UtilityTariff; onChange: (v: UtilityTariff) => void }) {
  const tiers = v.tiers.length ? v.tiers : [{ upTo: null, price: v.price }];
  return (
    <Card title={title}>
      <div className="space-y-3">
        <Select value={v.mode} onChange={(e) => onChange({ ...v, mode: e.target.value as UtilityTariff['mode'], tiers: e.target.value === 'tiered' ? tiers : v.tiers })}>
          <option value="flat">{t('Giá cố định theo chỉ số')}</option>
          <option value="tiered">{t('Giá bậc thang')}</option>
        </Select>
        {v.mode !== 'tiered' ? (
          <Field label={t('Giá mỗi {u}', { u: unit })}>
            <MoneyInput value={v.price} onChange={(price) => onChange({ ...v, price })} />
          </Field>
        ) : (
          <div className="space-y-2">
            {v.tiers.map((tr, i) => (
              <div key={i} className="flex items-end gap-2">
                <Field label={i === v.tiers.length - 1 ? t('Bậc cuối (còn lại)') : t('Đến {u}', { u: unit })}>
                  <Input
                    type="number"
                    min={1}
                    value={tr.upTo ?? ''}
                    disabled={i === v.tiers.length - 1}
                    onChange={(e) => onChange({ ...v, tiers: v.tiers.map((x, k) => (k === i ? { ...x, upTo: e.target.value ? Math.max(1, int(e.target.value)) : null } : x)) })}
                  />
                </Field>
                <Field label={t('Giá')}>
                  <MoneyInput value={tr.price} onChange={(price) => onChange({ ...v, tiers: v.tiers.map((x, k) => (k === i ? { ...x, price } : x)) })} />
                </Field>
                {v.tiers.length > 1 && (
                  <Button
                    size="xs"
                    variant="ghost"
                    aria-label={t('Xóa')}
                    onClick={() => {
                      const n = v.tiers.filter((_, k) => k !== i);
                      n[n.length - 1] = { ...n[n.length - 1]!, upTo: null };
                      onChange({ ...v, tiers: n });
                    }}
                  >
                    <Trash2 size={14} />
                  </Button>
                )}
              </div>
            ))}
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                const n = v.tiers.map((x, k) => (k === v.tiers.length - 1 ? { ...x, upTo: (v.tiers[k - 1]?.upTo ?? 0) + 50 } : x));
                onChange({ ...v, tiers: [...n, { upTo: null, price: v.tiers.at(-1)?.price ?? 0 }] });
              }}
            >
              <Plus size={12} /> {t('Thêm bậc')}
            </Button>
            <p className="text-xs text-slate-500">{t('Mỗi bậc tính phần số dùng trong khoảng đó; bậc cuối không giới hạn.')}</p>
          </div>
        )}
      </div>
    </Card>
  );
}
