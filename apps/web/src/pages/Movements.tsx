// SPDX-License-Identifier: GPL-3.0-or-later
// Phiếu nhập / xuất hàng của chủ hàng (BR-23, BR-25): lọc theo loại, trạng thái, khoảng ngày, tìm không dấu;
// lập phiếu, xác nhận giao phiếu xuất chờ, hủy phiếu; xuất Excel. Chỉ ghi nhận kiện / pallet, không theo dõi tồn kho chi tiết.
import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Download, PackageMinus, PackagePlus } from 'lucide-react';
import { MOVEMENT_KIND_LABELS, MOVEMENT_STATUS_LABELS, type MovementDto, type MovementKind } from '@warehouse/shared';
import { api, download, errMsg } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtDate, fmtDateTime, fmtVnd } from '../lib/format.ts';
import { toast, useApp } from '../lib/store.ts';
import { dayIso, photoUrl } from '../lib/warehouse.ts';
import { Badge, Button, Empty, Input, Loading, PageHeader, Select } from '../components/ui.tsx';
import { ConfirmMovementModal, MovementForm, VoidMovementModal } from '../components/MovementForm.tsx';

const STATUS_COLOR = { pending: 'amber', done: 'emerald', void: 'slate' } as const;

export default function Movements() {
  const can = useApp((s) => s.can);
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('');
  const [from, setFrom] = useState(dayIso(-30));
  const [to, setTo] = useState(dayIso());
  const [form, setForm] = useState<MovementKind | null>(null);
  const [act, setAct] = useState<{ m: MovementDto; mode: 'confirm' | 'void' } | null>(null);
  const qs = new URLSearchParams({ ...(q && { q }), ...(kind && { kind }), ...(status && { status }), ...(from && { from }), ...(to && { to }) }).toString();
  const list = useQuery({ queryKey: ['movements', qs], queryFn: () => api.get<MovementDto[]>(`/movements?${qs}`) });
  const exportCsv = () => download(`/movements/export?${qs}`, 'phieu-nhap-xuat.csv').catch((e) => toast(errMsg(e), 'error'));
  return (
    <div className="space-y-4">
      <PageHeader
        title={t('Phiếu nhập / xuất')}
        subtitle={t('Ghi nhận hàng của chủ hàng ra vào ô thuê; không phải sổ tồn kho chi tiết')}
        actions={
          <>
            {can('report.view') && (
              <Button data-tour="movements-export" variant="outline" onClick={() => void exportCsv()}>
                <Download size={16} /> {t('Xuất Excel')}
              </Button>
            )}
            {can('goods.manage') && (
              <>
                <Button data-tour="movements-in" variant="outline" onClick={() => setForm('in')}>
                  <PackagePlus size={16} /> {t('Nhập hàng')}
                </Button>
                <Button data-tour="movements-out" onClick={() => setForm('out')}>
                  <PackageMinus size={16} /> {t('Xuất hàng')}
                </Button>
              </>
            )}
          </>
        }
      />
      <div data-tour="movements-filter" className="flex flex-wrap gap-2">
        <Input className="max-w-xs" placeholder={t('Tìm mã phiếu, chủ hàng, lô, biển số…')} value={q} onChange={(e) => setQ(e.target.value)} />
        <Select className="max-w-40" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">{t('Nhập và xuất')}</option>
          <option value="in">{t(MOVEMENT_KIND_LABELS.in)}</option>
          <option value="out">{t(MOVEMENT_KIND_LABELS.out)}</option>
        </Select>
        <Select className="max-w-40" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{t('Mọi trạng thái')}</option>
          {(['pending', 'done', 'void'] as const).map((s) => (
            <option key={s} value={s}>
              {t(MOVEMENT_STATUS_LABELS[s])}
            </option>
          ))}
        </Select>
        <Input type="date" className="max-w-44" value={from} onChange={(e) => setFrom(e.target.value)} aria-label={t('Từ ngày')} />
        <Input type="date" className="max-w-44" value={to} onChange={(e) => setTo(e.target.value)} aria-label={t('Đến ngày')} />
      </div>
      <div data-tour="movements-list">
        {list.isLoading ? (
          <Loading />
        ) : !list.data?.length ? (
          <Empty title={t('Không có phiếu nhập / xuất')} />
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs text-slate-500">
                <tr>
                  <th className="px-3 py-2">{t('Phiếu')}</th>
                  <th className="px-3 py-2">{t('Chủ hàng / vị trí')}</th>
                  <th className="px-3 py-2 text-right">{t('Kiện')}</th>
                  <th className="px-3 py-2 text-right">Pallet</th>
                  <th className="px-3 py-2">{t('Người giao / nhận')}</th>
                  <th className="px-3 py-2 text-right">{t('Bốc xếp')}</th>
                  <th className="px-3 py-2">{t('Trạng thái')}</th>
                  <th />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {list.data.map((m) => (
                  <tr key={m.id} className={m.status === 'void' ? 'text-slate-400' : ''}>
                    <td className="px-3 py-2">
                      <div className="font-semibold">
                        {m.code} <span className="font-normal text-slate-500">· {t(MOVEMENT_KIND_LABELS[m.kind])}</span>
                      </div>
                      <div className="text-xs text-slate-500">
                        {fmtDate(m.date)}
                        {m.lot && ` · ${m.lot}`}
                        {m.vehicle && ` · ${m.vehicle}`}
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <Link to={`/contracts/${m.contractId}`} className="text-brand-700 hover:underline">
                        {m.customerName}
                      </Link>
                      <div className="text-xs text-slate-500">
                        {m.warehouseName} · {m.slotName} · {m.contractCode}
                      </div>
                      {m.description && <div className="text-xs text-slate-500">{m.description}</div>}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{m.packages}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{m.pallets}</td>
                    <td className="px-3 py-2">
                      {m.requestedBy || '—'}
                      {m.handedTo && m.handedTo !== m.requestedBy && <div className="text-xs text-slate-500">{t('Nhận')}: {m.handedTo}</div>}
                      {m.photoIds.length > 0 && (
                        <div className="mt-1 flex gap-1">
                          {m.photoIds.map((p) => (
                            <a key={p} href={photoUrl(p)} target="_blank" rel="noreferrer">
                              <img src={photoUrl(p)} alt="" className="h-7 w-7 rounded object-cover" />
                            </a>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{m.handlingTotal ? fmtVnd(m.handlingTotal) : '—'}</td>
                    <td className="px-3 py-2">
                      <Badge color={STATUS_COLOR[m.status]}>{t(MOVEMENT_STATUS_LABELS[m.status])}</Badge>
                      {m.voidReason && <div className="text-xs text-slate-500">{m.voidReason}</div>}
                      {m.confirmedAt && <div className="text-xs text-slate-500">{fmtDateTime(m.confirmedAt)}</div>}
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      {can('goods.manage') && m.status === 'pending' && (
                        <Button size="xs" variant="ghost" onClick={() => setAct({ m, mode: 'confirm' })}>
                          {t('Giao hàng')}
                        </Button>
                      )}
                      {can('goods.manage') && m.status !== 'void' && (
                        <Button size="xs" variant="ghost" onClick={() => setAct({ m, mode: 'void' })}>
                          {t('Hủy')}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {form && <MovementForm kind={form} onClose={() => setForm(null)} />}
      {act?.mode === 'confirm' && <ConfirmMovementModal m={act.m} onClose={() => setAct(null)} />}
      {act?.mode === 'void' && <VoidMovementModal m={act.m} onClose={() => setAct(null)} />}
    </div>
  );
}
