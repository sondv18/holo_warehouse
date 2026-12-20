// SPDX-License-Identifier: GPL-3.0-or-later
// Sơ đồ lấp đầy theo kho / khu: mỗi ô hiện sức chứa, phần đã thuê (thanh lấp đầy), phần còn trống, các chủ hàng
// đang thuê chung ô, nợ; lập hợp đồng cho phần còn trống, mở hợp đồng.
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { CONTRACT_PHASE_LABELS, STORAGE_LABELS, type MapSlotDto, type SlotMapDto, type SlotStatus } from '@warehouse/shared';
import { api } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtDate, fmtVnd } from '../lib/format.ts';
import { useApp } from '../lib/store.ts';
import { PHASE_COLOR, SLOT_STATUS, qtyText, unitText } from '../lib/warehouse.ts';
import { Badge, Button, Empty, Loading, Modal, PageHeader, Tabs, cx } from '../components/ui.tsx';
import { ContractForm } from '../components/ContractForm.tsx';

export default function SlotMap() {
  const nav = useNavigate();
  const can = useApp((s) => s.can);
  const q = useQuery({ queryKey: ['map'], queryFn: () => api.get<SlotMapDto>('/map'), refetchInterval: 60_000 });
  const [warehouse, setWarehouse] = useState('all');
  const [filter, setFilter] = useState<SlotStatus | ''>('');
  const [picked, setPicked] = useState<MapSlotDto | null>(null);
  const [form, setForm] = useState<{ slotId?: string } | null>(null);

  const d = q.data;
  return (
    <div className="space-y-5">
      <PageHeader
        title={t('Sơ đồ lấp đầy')}
        subtitle={<div data-tour="map-legend">{d ? <Legend counts={d.counts} value={filter} onChange={setFilter} /> : <span className="inline-block h-7" />}</div>}
        actions={
          can('contract.create') && (
            <Button data-tour="map-new-contract" onClick={() => setForm({})}>
              <Plus size={16} /> {t('Lập hợp đồng')}
            </Button>
          )
        }
      />
      <div data-tour="map-slots">
        {!d ? (
          <Loading />
        ) : d.warehouses.length === 0 ? (
          <Empty title={t('Chưa có ô kho')}>{t('Vào Kho & vị trí để khai báo kho, khu và ô, hoặc tạo dữ liệu mẫu ở Cài đặt.')}</Empty>
        ) : (
          <>
            {d.warehouses.length > 1 && (
              <Tabs
                value={d.warehouses.some((b) => b.id === warehouse) ? warehouse : 'all'}
                onChange={setWarehouse}
                items={[{ id: 'all', label: t('Tất cả') }, ...d.warehouses.map((b) => ({ id: b.id, label: b.name }))]}
              />
            )}
            {d.warehouses
              .filter((b) => warehouse === 'all' || b.id === warehouse)
              .map((b) => (
                <div key={b.id} className="space-y-3">
                  <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                    <h2 className="text-lg font-semibold text-slate-800">{b.name}</h2>
                    {b.capacity.m2 > 0 && <Usage label="m²" used={b.leased.m2} cap={b.capacity.m2} />}
                    {b.capacity.pallet > 0 && <Usage label="pallet" used={b.leased.pallet} cap={b.capacity.pallet} />}
                  </div>
                  {b.zones.map((f) => {
                    const slots = f.slots.filter((r) => !filter || r.status === filter);
                    if (!slots.length) return null;
                    return (
                      <div key={f.id}>
                        <div className="mb-2 text-sm font-semibold text-slate-500">{f.name}</div>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
                          {slots.map((r) => (
                            <SlotCard key={r.id} r={r} onClick={() => setPicked(r)} />
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
          </>
        )}
      </div>
      {picked && (
        <Modal open onClose={() => setPicked(null)} title={t('Ô {name}', { name: picked.name })}>
          <div className="space-y-3 text-sm">
            <div>
              {t(SLOT_STATUS[picked.status].label)} · {t('sức chứa')} {qtyText(picked.capacity, picked.unit)} · {fmtVnd(picked.price)}/{unitText(picked.unit)}/{t('tháng')} · {t(STORAGE_LABELS[picked.storage])}
            </div>
            <FillBar r={picked} />
            <div className="text-slate-600">
              {t('Đang thuê')} {qtyText(picked.leased, picked.unit)}
              {picked.reserved > 0 && <> · {t('đã ký chưa bắt đầu')} {qtyText(picked.reserved, picked.unit)}</>} · {t('còn trống')} <b>{qtyText(picked.free, picked.unit)}</b>
            </div>
            {picked.maintenance && <div className="rounded bg-slate-100 p-2">{t('Bảo trì')}: {picked.maintenanceNote}</div>}
            {picked.contracts.map((c) => (
              <button key={c.id} className="block w-full rounded-lg border border-slate-200 p-3 text-left hover:border-brand-400" onClick={() => nav(`/contracts/${c.id}`)}>
                <div className="flex items-center justify-between gap-2">
                  <b className="truncate">{c.customerName}</b>
                  <Badge color={PHASE_COLOR[c.phase]}>{t(CONTRACT_PHASE_LABELS[c.phase])}</Badge>
                </div>
                <div className="text-xs text-slate-500">
                  {c.code} · {qtyText(c.qty, picked.unit)} · {fmtDate(c.startDate)} – {fmtDate(c.endDate)}
                  {c.plannedMoveOut && <> · {t('Trả mặt bằng')} {fmtDate(c.plannedMoveOut)}</>}
                  {c.debt > 0 && <span className={c.overdue > 0 ? 'text-red-600' : 'text-amber-700'}> · {t('Nợ')} {fmtVnd(c.debt)}</span>}
                </div>
              </button>
            ))}
            {can('contract.create') && !picked.maintenance && picked.free > 0 && (
              <Button
                onClick={() => {
                  setForm({ slotId: picked.id });
                  setPicked(null);
                }}
              >
                <Plus size={16} /> {t('Lập hợp đồng cho ô này')}
              </Button>
            )}
          </div>
        </Modal>
      )}
      {form && <ContractForm slotId={form.slotId} onClose={() => setForm(null)} />}
    </div>
  );
}

function Usage({ label, used, cap }: { label: string; used: number; cap: number }) {
  return (
    <span className="text-sm text-slate-500 tabular-nums">
      {used.toLocaleString('vi-VN')} / {cap.toLocaleString('vi-VN')} {label} ({cap ? Math.round((used / cap) * 100) : 0}%)
    </span>
  );
}

function FillBar({ r }: { r: MapSlotDto }) {
  const pct = (n: number) => (r.capacity > 0 ? Math.min(100, (n / r.capacity) * 100) : 0);
  return (
    <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-200" title={`${r.fill}%`}>
      <div className={SLOT_STATUS[r.status].bar} style={{ width: `${pct(r.leased)}%` }} />
      <div className="bg-cyan-300" style={{ width: `${pct(r.reserved)}%` }} />
    </div>
  );
}

function SlotCard({ r, onClick }: { r: MapSlotDto; onClick: () => void }) {
  const s = SLOT_STATUS[r.status];
  const debt = r.contracts.reduce((n, c) => n + c.debt, 0);
  const overdue = r.contracts.some((c) => c.overdue > 0);
  return (
    <button onClick={onClick} className={cx('flex min-h-32 flex-col gap-1.5 rounded-xl border-2 p-3 text-left transition-colors', s.box)}>
      <div className="flex items-center justify-between">
        <span className="text-lg font-bold text-slate-900">{r.name}</span>
        <span className="flex items-center gap-1 text-[11px] font-semibold text-slate-600">
          <span className={cx('h-2 w-2 rounded-full', s.dot)} />
          {t(s.label)}
        </span>
      </div>
      <FillBar r={r} />
      <div className="flex justify-between text-xs text-slate-600 tabular-nums">
        <span>
          {r.leased.toLocaleString('vi-VN')} / {qtyText(r.capacity, r.unit)}
        </span>
        <span className="font-semibold">{r.fill}%</span>
      </div>
      <div className="space-y-0.5 text-xs text-slate-700">
        {r.contracts.slice(0, 3).map((c) => (
          <div key={c.id} className="truncate">
            {c.customerName} · {qtyText(c.qty, r.unit)}
          </div>
        ))}
        {r.contracts.length > 3 && <div className="text-slate-500">+{r.contracts.length - 3}</div>}
        {!r.contracts.length && (
          <div className="text-slate-500">
            {fmtVnd(r.price)}/{unitText(r.unit)} · {t(STORAGE_LABELS[r.storage])}
          </div>
        )}
        {r.maintenance && <div className="truncate">{r.maintenanceNote}</div>}
        {debt > 0 && <div className={cx('font-semibold tabular-nums', overdue ? 'text-red-600' : 'text-amber-700')}>{t('Nợ')} {fmtVnd(debt)}</div>}
      </div>
    </button>
  );
}

function Legend({ counts, value, onChange }: { counts: Record<SlotStatus, number>; value: SlotStatus | ''; onChange: (v: SlotStatus | '') => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {(Object.keys(SLOT_STATUS) as SlotStatus[]).map((k) => (
        <button
          key={k}
          onClick={() => onChange(value === k ? '' : k)}
          className={cx('flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs', value === k ? 'border-brand-500 bg-brand-50 text-brand-800' : 'border-slate-200 bg-white text-slate-600')}
        >
          <span className={cx('h-2 w-2 rounded-full', SLOT_STATUS[k].dot)} />
          {t(SLOT_STATUS[k].label)} <b className="tabular-nums">{counts[k]}</b>
        </button>
      ))}
    </div>
  );
}
