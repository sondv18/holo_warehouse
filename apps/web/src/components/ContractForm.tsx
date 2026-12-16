// SPDX-License-Identifier: GPL-3.0-or-later
// Lập hợp đồng thuê kho: ô + lượng thuê (m² / pallet, không vượt phần còn trống), chủ hàng, người được ủy quyền
// giao / nhận hàng, ngày, đơn giá, cọc, kỳ thanh toán, dịch vụ, công tơ điện riêng (chỉ số đầu).
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { CHARGE_BY_LABELS, CYCLES, leaseRent, roundQty, type BillingSettings, type ContractDto, type CustomerDto, type PayMethod, type SlotDto, type ServiceDto } from '@warehouse/shared';
import { api } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtVnd } from '../lib/format.ts';
import { toast } from '../lib/store.ts';
import { newKey } from '../lib/live.ts';
import { dayIso, endAfterMonths, qtyText, unitText } from '../lib/warehouse.ts';
import { Button, Field, Input, Select, Textarea } from './ui.tsx';
import { ActionModal, MethodSelect, MoneyInput, PersonFields, PhotoPicker, Toggle, emptyPerson, type Person } from './Kit.tsx';

type Contact = { fullName: string; phone: string; idNo: string };

export function ContractForm({ slotId, onClose }: { slotId?: string; onClose: () => void }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const slots = useQuery({ queryKey: ['slots'], queryFn: () => api.get<SlotDto[]>('/slots') });
  const services = useQuery({ queryKey: ['services'], queryFn: () => api.get<ServiceDto[]>('/services') });
  const billing = useQuery({ queryKey: ['billing'], queryFn: () => api.get<BillingSettings>('/billing') });
  const customers = useQuery({ queryKey: ['customers', ''], queryFn: () => api.get<CustomerDto[]>('/customers') });
  const [key] = useState(newKey);
  const [slot, setSlot] = useState(slotId ?? '');
  const [existing, setExisting] = useState('');
  const [person, setPerson] = useState<Person>(emptyPerson());
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [qty, setQty] = useState('');
  const [goods, setGoods] = useState('');
  const [start, setStart] = useState(dayIso());
  const [months, setMonths] = useState(12);
  const [end, setEnd] = useState(endAfterMonths(dayIso(), 12));
  const [price, setPrice] = useState<number | null>(null);
  const [deposit, setDeposit] = useState<number | null>(null);
  const [cycle, setCycle] = useState(1);
  const [svc, setSvc] = useState<Record<string, number> | null>(null);
  const [metered, setMetered] = useState(false);
  const [openE, setOpenE] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [paid, setPaid] = useState<{ method: PayMethod; amount: number } | null>({ method: 'cash', amount: 0 });
  const [note, setNote] = useState('');

  const r = slots.data?.find((x) => x.id === slot);
  const free = r ? Math.max(0, Math.round((r.capacity - r.leased) * 10) / 10) : 0;
  const active = useMemo(() => (services.data ?? []).filter((s) => s.active), [services.data]);
  const chosen = svc ?? Object.fromEntries(active.filter((s) => s.defaultOn).map((s) => [s.id, 1]));
  const qtyV = r ? roundQty(r.unit, Number(qty) || 0) : 0;
  const priceV = price ?? r?.price ?? 0;
  const rentV = leaseRent(qtyV, priceV);
  const depV = deposit ?? rentV;

  const submit = async () => {
    if (!slot) throw new Error(t('Chọn ô kho'));
    if (qtyV <= 0) throw new Error(t('Nhập diện tích / số pallet thuê'));
    if (metered && openE === '') throw new Error(t('Nhập chỉ số điện đầu'));
    const cu = existing ? customers.data?.find((c) => c.id === existing) : null;
    const c = await api.post<ContractDto>('/contracts', {
      clientKey: key,
      slotId: slot,
      customer: cu ? { id: cu.id, fullName: cu.fullName, phone: cu.phone, idType: cu.idType, idNo: cu.idNo, address: cu.address, note: cu.note } : person,
      contacts: contacts.filter((x) => x.fullName.trim()),
      qty: qtyV,
      unitPrice: priceV,
      goods,
      startDate: start,
      endDate: end,
      deposit: depV,
      cycleMonths: cycle,
      services: Object.entries(chosen).map(([serviceId, q]) => ({ serviceId, qty: q })),
      metered,
      openElectric: metered ? Number(openE) : null,
      openPhotoIds: photos,
      depositPaid: paid && paid.amount > 0 ? paid : null,
      note,
    });
    await qc.invalidateQueries();
    toast(t('Đã lập hợp đồng {code}', { code: c.code }));
    nav(`/contracts/${c.id}`);
  };

  return (
    <ActionModal title={t('Lập hợp đồng thuê kho')} onClose={onClose} onSubmit={submit} submitLabel={t('Lập hợp đồng')} wide>
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label={t('Ô kho')} className="sm:col-span-2">
          <Select
            value={slot}
            onChange={(e) => {
              setSlot(e.target.value);
              setPrice(null);
              setDeposit(null);
            }}
          >
            <option value="">{t('Chọn ô kho')}</option>
            {(slots.data ?? [])
              .filter((x) => x.active)
              .map((x) => {
                const f = Math.max(0, Math.round((x.capacity - x.leased) * 10) / 10);
                return (
                  <option key={x.id} value={x.id} disabled={x.maintenance || f <= 0}>
                    {x.name} · {t('còn trống')} {qtyText(f, x.unit)} · {fmtVnd(x.price)}/{unitText(x.unit)} {x.maintenance ? `(${t('Bảo trì')})` : ''}
                  </option>
                );
              })}
          </Select>
        </Field>
        <Field label={r ? `${t('Lượng thuê')} (${unitText(r.unit)})` : t('Lượng thuê')} hint={r ? t('Còn trống {n}', { n: qtyText(free, r.unit) }) : undefined}>
          <Input type="number" min={0} step={r?.unit === 'pallet' ? 1 : 0.1} value={qty} onChange={(e) => setQty(e.target.value)} />
        </Field>
        <Field label={r ? `${t('Đơn giá / tháng')} / ${unitText(r.unit)}` : t('Đơn giá / tháng')}>
          <MoneyInput value={priceV} onChange={setPrice} />
        </Field>
        <Field label={t('Ngày bắt đầu')}>
          <Input
            type="date"
            value={start}
            onChange={(e) => {
              setStart(e.target.value);
              setEnd(endAfterMonths(e.target.value, months));
            }}
          />
        </Field>
        <Field label={t('Thời hạn')}>
          <Select
            value={months}
            onChange={(e) => {
              const n = Number(e.target.value);
              setMonths(n);
              setEnd(endAfterMonths(start, n));
            }}
          >
            {[1, 3, 6, 12, 24, 36].map((n) => (
              <option key={n} value={n}>
                {t('{n} tháng', { n })}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('Ngày hết hạn')}>
          <Input type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
        </Field>
        <Field label={t('Kỳ thanh toán')}>
          <Select value={cycle} onChange={(e) => setCycle(Number(e.target.value))}>
            {CYCLES.map((n) => (
              <option key={n} value={n}>
                {n === 1 ? t('Hằng tháng') : t('{n} tháng một lần', { n })}
              </option>
            ))}
          </Select>
        </Field>
        <div className="rounded-lg bg-slate-50 p-2 text-sm sm:col-span-2">
          {t('Tiền thuê / tháng')}: <b className="tabular-nums">{fmtVnd(rentV)}</b>
        </div>
        <Field label={t('Tiền cọc')}>
          <MoneyInput value={depV} onChange={setDeposit} />
        </Field>
        <Field label={t('Hàng gửi')}>
          <Input value={goods} onChange={(e) => setGoods(e.target.value)} placeholder={t('Loại hàng, điều kiện bảo quản')} />
        </Field>
      </div>

      <div className="space-y-2">
        <Field label={t('Chủ hàng đã có')}>
          <Select value={existing} onChange={(e) => setExisting(e.target.value)}>
            <option value="">{t('Chủ hàng mới')}</option>
            {(customers.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.fullName} {c.phone ? `· ${c.phone}` : ''}
              </option>
            ))}
          </Select>
        </Field>
        {!existing && <PersonFields value={person} title={t('Chủ hàng')} onChange={setPerson} />}
        <div className="rounded-lg border border-slate-200 p-3">
          <div className="mb-2 text-sm font-semibold text-slate-700">{t('Người được ủy quyền giao / nhận hàng')}</div>
          {contacts.map((c, k) => (
            <div key={k} className="mb-2 grid gap-2 sm:grid-cols-4">
              <Input placeholder={t('Họ tên')} className="sm:col-span-2" value={c.fullName} onChange={(e) => setContacts(contacts.map((x, j) => (j === k ? { ...x, fullName: e.target.value } : x)))} />
              <Input placeholder={t('Điện thoại')} value={c.phone} onChange={(e) => setContacts(contacts.map((x, j) => (j === k ? { ...x, phone: e.target.value } : x)))} />
              <div className="flex gap-1">
                <Input placeholder={t('Số giấy tờ')} value={c.idNo} onChange={(e) => setContacts(contacts.map((x, j) => (j === k ? { ...x, idNo: e.target.value } : x)))} />
                <Button size="xs" variant="ghost" onClick={() => setContacts(contacts.filter((_, j) => j !== k))}>
                  {t('Bỏ')}
                </Button>
              </div>
            </div>
          ))}
          <Button size="sm" variant="outline" onClick={() => setContacts([...contacts, { fullName: '', phone: '', idNo: '' }])}>
            <Plus size={14} /> {t('Thêm người được ủy quyền')}
          </Button>
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 p-3">
        <div className="mb-2 text-sm font-semibold text-slate-700">{t('Dịch vụ hằng tháng')}</div>
        {active.length === 0 ? (
          <div className="text-sm text-slate-500">{t('Chưa khai báo dịch vụ (Kho & vị trí → Dịch vụ).')}</div>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {active.map((s) => (
              <label key={s.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={s.id in chosen}
                  onChange={(e) => {
                    const n = { ...chosen };
                    if (e.target.checked) n[s.id] = 1;
                    else delete n[s.id];
                    setSvc(n);
                  }}
                />
                <span className="flex-1">
                  {s.name} · {fmtVnd(s.price)} <span className="text-xs text-slate-500">({t(CHARGE_BY_LABELS[s.chargeBy])})</span>
                </span>
                {s.chargeBy === 'qty' && s.id in chosen && (
                  <Input type="number" min={1} className="h-8 w-16" value={chosen[s.id]} onChange={(e) => setSvc({ ...chosen, [s.id]: Math.max(1, Number(e.target.value)) })} />
                )}
              </label>
            ))}
          </div>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        <div className="flex items-end sm:col-span-1">
          <Toggle checked={metered} onChange={setMetered} label={t('Có công tơ điện riêng')} />
        </div>
        {metered && (
          <>
            <Field label={t('Chỉ số điện đầu')}>
              <Input type="number" min={0} value={openE} onChange={(e) => setOpenE(e.target.value)} />
            </Field>
            <Field label={t('Ảnh đồng hồ')} className="sm:col-span-2" hint={billing.data?.requirePhoto ? t('Bắt buộc theo thiết lập') : undefined}>
              <PhotoPicker value={photos} onChange={setPhotos} max={1} />
            </Field>
          </>
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label={t('Thu cọc ngay')}>
          <MoneyInput value={paid?.amount ?? 0} onChange={(amount) => setPaid({ method: paid?.method ?? 'cash', amount: Math.min(amount, depV) })} />
        </Field>
        <Field label={t('Hình thức')}>
          <MethodSelect value={paid?.method ?? 'cash'} onChange={(method) => setPaid({ amount: paid?.amount ?? 0, method })} />
        </Field>
        <Field label={t('Ghi chú')} className="sm:col-span-2">
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </ActionModal>
  );
}
