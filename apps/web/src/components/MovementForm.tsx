// SPDX-License-Identifier: GPL-3.0-or-later
// Lập phiếu nhập / xuất hàng của chủ hàng (chỉ ghi nhận kiện / pallet / lô, ảnh, tình trạng, người giao / nhận)
// kèm lượt bốc xếp / xe nâng theo biểu phí; xác nhận giao phiếu xuất chờ; hủy phiếu có lý do.
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { BillingSettings, ContractListItemDto, MovementDto, MovementKind } from '@warehouse/shared';
import { api } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtVnd } from '../lib/format.ts';
import { toast } from '../lib/store.ts';
import { newKey } from '../lib/live.ts';
import { dayIso } from '../lib/warehouse.ts';
import { Field, Input, Select, Textarea } from './ui.tsx';
import { ActionModal, PhotoPicker, Toggle } from './Kit.tsx';

export function MovementForm({ kind, contractId, onClose }: { kind: MovementKind; contractId?: string; onClose: () => void }) {
  const qc = useQueryClient();
  const contracts = useQuery({ queryKey: ['contracts', 'active-list'], queryFn: () => api.get<ContractListItemDto[]>('/contracts?status=active') });
  const billing = useQuery({ queryKey: ['billing'], queryFn: () => api.get<BillingSettings>('/billing') });
  const [key] = useState(newKey);
  const [cid, setCid] = useState(contractId ?? '');
  const [date, setDate] = useState(dayIso());
  const [packages, setPackages] = useState(0);
  const [pallets, setPallets] = useState(0);
  const [weightKg, setWeight] = useState(0);
  const [lot, setLot] = useState('');
  const [description, setDescription] = useState('');
  const [requestedBy, setRequestedBy] = useState('');
  const [vehicle, setVehicle] = useState('');
  const [conditionNote, setCondition] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [trips, setTrips] = useState<Record<number, number>>({});
  const [confirmNow, setConfirmNow] = useState(true);
  const fees = billing.data?.handling ?? [];
  const fee = fees.reduce((n, f, i) => n + f.price * (trips[i] ?? 0), 0);
  const num = (v: string) => Math.max(0, Math.round(Number(v) || 0));
  return (
    <ActionModal
      title={kind === 'in' ? t('Lập phiếu nhập hàng') : t('Lập phiếu xuất hàng')}
      onClose={onClose}
      wide
      submitLabel={t('Lưu phiếu')}
      onSubmit={async () => {
        if (!cid) throw new Error(t('Chọn hợp đồng'));
        const m = await api.post<MovementDto>('/movements', {
          clientKey: key,
          contractId: cid,
          kind,
          date,
          packages,
          pallets,
          weightKg,
          lot,
          description,
          requestedBy,
          vehicle,
          conditionNote,
          photoIds: photos,
          handling: Object.entries(trips)
            .filter(([, n]) => n > 0)
            .map(([i, n]) => ({ index: Number(i), trips: n })),
          confirmNow,
        });
        await qc.invalidateQueries();
        toast(t('Đã lưu phiếu {code}', { code: m.code }));
      }}
    >
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label={t('Hợp đồng / chủ hàng')} className="sm:col-span-2">
          <Select value={cid} onChange={(e) => setCid(e.target.value)} disabled={!!contractId}>
            <option value="">{t('Chọn hợp đồng')}</option>
            {(contracts.data ?? [])
              .filter((c) => c.phase !== 'upcoming' || c.id === contractId)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} · {c.customerName} · {c.slotName}
                </option>
              ))}
          </Select>
        </Field>
        <Field label={t('Ngày')}>
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label={t('Lô / số tham chiếu')}>
          <Input value={lot} onChange={(e) => setLot(e.target.value)} />
        </Field>
        <Field label={t('Số kiện')}>
          <Input type="number" min={0} value={packages} onChange={(e) => setPackages(num(e.target.value))} />
        </Field>
        <Field label={t('Số pallet')}>
          <Input type="number" min={0} value={pallets} onChange={(e) => setPallets(num(e.target.value))} />
        </Field>
        <Field label={t('Khối lượng (kg)')}>
          <Input type="number" min={0} value={weightKg} onChange={(e) => setWeight(num(e.target.value))} />
        </Field>
        <Field label={t('Biển số xe')}>
          <Input value={vehicle} onChange={(e) => setVehicle(e.target.value)} />
        </Field>
        <Field label={t('Mô tả hàng')} className="sm:col-span-2">
          <Input value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <Field label={kind === 'in' ? t('Người giao hàng') : t('Người yêu cầu xuất')} className="sm:col-span-2" hint={kind === 'out' ? t('Phải là chủ hàng hoặc người được ủy quyền') : undefined}>
          <Input value={requestedBy} onChange={(e) => setRequestedBy(e.target.value)} />
        </Field>
        <Field label={t('Tình trạng hàng / biên bản')} className="sm:col-span-4">
          <Textarea rows={2} value={conditionNote} onChange={(e) => setCondition(e.target.value)} />
        </Field>
      </div>
      <PhotoPicker value={photos} onChange={setPhotos} max={6} label={t('Ảnh hàng hóa')} />
      {fees.length > 0 && (
        <div className="rounded-lg border border-slate-200 p-3">
          <div className="mb-2 text-sm font-semibold text-slate-700">{t('Bốc xếp / xe nâng (số lượt)')}</div>
          <div className="grid gap-2 sm:grid-cols-3">
            {fees.map((f, i) => (
              <Field key={i} label={`${f.name} · ${fmtVnd(f.price)}/${t('lượt')}`}>
                <Input type="number" min={0} value={trips[i] ?? 0} onChange={(e) => setTrips({ ...trips, [i]: num(e.target.value) })} />
              </Field>
            ))}
          </div>
          {fee > 0 && (
            <div className="mt-1 text-sm">
              {t('Phí bốc xếp vào hóa đơn kỳ tới')}: <b className="tabular-nums">{fmtVnd(fee)}</b>
            </div>
          )}
        </div>
      )}
      {kind === 'out' && <Toggle checked={confirmNow} onChange={setConfirmNow} label={t('Giao hàng ngay (người yêu cầu đã nhận)')} />}
    </ActionModal>
  );
}

export function ConfirmMovementModal({ m, onClose }: { m: MovementDto; onClose: () => void }) {
  const qc = useQueryClient();
  const [handedTo, setHandedTo] = useState(m.requestedBy);
  const [conditionNote, setCondition] = useState(m.conditionNote);
  return (
    <ActionModal
      title={t('Xác nhận giao hàng {code}', { code: m.code })}
      onClose={onClose}
      submitLabel={t('Xác nhận đã giao')}
      onSubmit={async () => {
        await api.post(`/movements/${m.id}/confirm`, { handedTo, conditionNote });
        await qc.invalidateQueries();
        toast(t('Đã xác nhận giao hàng'));
      }}
    >
      <Field label={t('Người nhận hàng')}>
        <Input value={handedTo} onChange={(e) => setHandedTo(e.target.value)} autoFocus />
      </Field>
      <Field label={t('Tình trạng hàng / biên bản')}>
        <Textarea rows={2} value={conditionNote} onChange={(e) => setCondition(e.target.value)} />
      </Field>
    </ActionModal>
  );
}

export function VoidMovementModal({ m, onClose }: { m: MovementDto; onClose: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  return (
    <ActionModal
      title={t('Hủy phiếu {code}', { code: m.code })}
      onClose={onClose}
      danger
      submitLabel={t('Hủy phiếu')}
      onSubmit={async () => {
        await api.post(`/movements/${m.id}/void`, { reason });
        await qc.invalidateQueries();
        toast(t('Đã hủy phiếu'));
      }}
    >
      <p className="text-sm text-slate-500">{t('Phí bốc xếp chưa vào hóa đơn sẽ được bỏ theo phiếu.')}</p>
      <Field label={t('Lý do')}>
        <Input value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
      </Field>
    </ActionModal>
  );
}
