// SPDX-License-Identifier: GPL-3.0-or-later
// Sự cố kho: bảo trì ô, hàng hư hỏng, hàng thất lạc (BR-28). Gắn ô và hợp đồng của chủ hàng liên quan;
// chi phí có thể tính cho chủ hàng (khoản phát sinh) hoặc bồi thường cho chủ hàng (khoản giảm trừ hóa đơn kế tiếp).
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { TICKET_STATUSES, TICKET_STATUS_LABELS, TICKET_TYPES, TICKET_TYPE_LABELS, type SlotMapDto, type TicketDto, type TicketStatus, type TicketType } from '@warehouse/shared';
import { api } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtDateTime, fmtVnd } from '../lib/format.ts';
import { toast, useApp } from '../lib/store.ts';
import { Badge, Button, Card, Empty, Field, Input, Loading, PageHeader, Select, Textarea } from '../components/ui.tsx';
import { ActionModal, MoneyInput, Toggle } from '../components/Kit.tsx';

const COLOR: Record<TicketStatus, string> = { open: 'amber', doing: 'blue', done: 'emerald', cancelled: 'slate' };
const TYPE_COLOR: Record<TicketType, string> = { maintenance: 'slate', damage: 'red', loss: 'violet' };

export default function Maintenance() {
  const can = useApp((s) => s.can);
  const qc = useQueryClient();
  const [status, setStatus] = useState('active');
  const [edit, setEdit] = useState<TicketDto | 'new' | null>(null);
  const list = useQuery({ queryKey: ['tickets', status], queryFn: () => api.get<TicketDto[]>(`/tickets${status ? `?status=${status}` : ''}`) });
  return (
    <div className="space-y-4">
      <PageHeader
        title={t('Sự cố')}
        subtitle={t('Bảo trì ô kho, hàng hư hỏng, hàng thất lạc')}
        actions={
          can('maintenance.update') && (
            <Button data-tour="maint-new" onClick={() => setEdit('new')}>
              <Plus size={16} /> {t('Báo sự cố')}
            </Button>
          )
        }
      />
      <Select data-tour="maint-filter" className="max-w-60" value={status} onChange={(e) => setStatus(e.target.value)}>
        <option value="active">{t('Chưa xong')}</option>
        <option value="">{t('Tất cả')}</option>
        {TICKET_STATUSES.map((s) => (
          <option key={s} value={s}>
            {t(TICKET_STATUS_LABELS[s])}
          </option>
        ))}
      </Select>
      {list.isLoading ? (
        <Loading />
      ) : !list.data?.length ? (
        <Empty title={t('Không có sự cố')} />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {list.data.map((x) => (
            <Card key={x.id}>
              <button type="button" className="w-full text-left" onClick={() => can('maintenance.update') && setEdit(x)}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold">{x.title}</div>
                    <div className="text-xs text-slate-500">
                      {t('Ô')} {x.slotName} · {x.warehouseName}
                      {x.contractCode && ` · ${x.contractCode} · ${x.customerName}`}
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <Badge color={COLOR[x.status]}>{t(TICKET_STATUS_LABELS[x.status])}</Badge>
                    <Badge color={TYPE_COLOR[x.type]}>{t(TICKET_TYPE_LABELS[x.type])}</Badge>
                  </div>
                </div>
                {x.note && <p className="mt-1 text-sm text-slate-600">{x.note}</p>}
                <div className="mt-2 text-xs text-slate-500">
                  {fmtDateTime(x.createdAt)} · {x.userName}
                  {x.cost > 0 && ` · ${t('chi phí')} ${fmtVnd(x.cost)}`}
                  {x.chargedContractId && ` · ${t('đã tính cho chủ hàng')}`}
                  {x.compensation > 0 && ` · ${t('bồi thường')} ${fmtVnd(x.compensation)}`}
                </div>
              </button>
            </Card>
          ))}
        </div>
      )}
      {edit && <TicketModal x={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={() => qc.invalidateQueries()} />}
    </div>
  );
}

function TicketModal({ x, onClose, onDone }: { x: TicketDto | null; onClose: () => void; onDone: () => unknown }) {
  const can = useApp((s) => s.can);
  const map = useQuery({ queryKey: ['map'], queryFn: () => api.get<SlotMapDto>('/map') });
  const slots = (map.data?.warehouses ?? []).flatMap((b) => b.zones.flatMap((f) => f.slots.map((r) => ({ id: r.id, label: `${b.name} · ${f.name} · ${r.name}`, contracts: r.contracts }))));
  const [slotId, setSlot] = useState(x?.slotId ?? '');
  const [contractId, setContract] = useState(x?.contractId ?? '');
  const [type, setType] = useState<TicketType>(x?.type ?? 'maintenance');
  const [title, setTitle] = useState(x?.title ?? '');
  const [note, setNote] = useState(x?.note ?? '');
  const [status, setStatus] = useState<TicketStatus>(x?.status ?? 'open');
  const [cost, setCost] = useState(x?.cost ?? 0);
  const [chargeCustomer, setCharge] = useState(false);
  const [compensation, setComp] = useState(x?.compensation ?? 0);
  const slot = slots.find((r) => r.id === slotId);
  const contracts = slot?.contracts ?? [];
  return (
    <ActionModal
      title={x ? t('Phiếu sự cố') : t('Báo sự cố')}
      onClose={onClose}
      disabled={!slotId}
      onSubmit={async () => {
        const body = { slotId, contractId: contractId || null, type, title, note, status, cost, chargeCustomer, compensation };
        if (x) await api.put(`/tickets/${x.id}`, body);
        else await api.post('/tickets', body);
        toast(t('Đã lưu'));
        await onDone();
      }}
    >
      <div className="grid grid-cols-2 gap-2">
        <Field label={t('Loại sự cố')}>
          <Select value={type} onChange={(e) => setType(e.target.value as TicketType)} disabled={!!x}>
            {TICKET_TYPES.map((k) => (
              <option key={k} value={k}>
                {t(TICKET_TYPE_LABELS[k])}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('Ô kho')}>
          <Select value={slotId} onChange={(e) => (setSlot(e.target.value), setContract(''))} disabled={!!x}>
            <option value="">{t('Chọn ô')}</option>
            {slots.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {(contracts.length > 0 || x?.contractId) && (
        <Field label={t('Hàng của chủ hàng')} hint={type !== 'maintenance' ? t('Bắt buộc với hàng hư hỏng / thất lạc') : undefined}>
          <Select value={contractId} onChange={(e) => setContract(e.target.value)} disabled={!!x}>
            <option value="">{t('Không gắn hợp đồng')}</option>
            {x?.contractId && !contracts.some((c) => c.id === x.contractId) && <option value={x.contractId}>{`${x.contractCode} · ${x.customerName}`}</option>}
            {contracts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} · {c.customerName}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Field label={t('Nội dung')}>
        <Input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
      </Field>
      <Field label={t('Ghi chú / biên bản')}>
        <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label={t('Trạng thái')}>
          <Select value={status} onChange={(e) => setStatus(e.target.value as TicketStatus)}>
            {TICKET_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(TICKET_STATUS_LABELS[s])}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('Chi phí xử lý')}>
          <MoneyInput value={cost} onChange={setCost} />
        </Field>
      </div>
      {contractId && !x?.chargedContractId && cost > 0 && (
        <Toggle checked={chargeCustomer} onChange={setCharge} label={t('Tính chi phí này cho chủ hàng (vào hóa đơn kỳ tới)')} />
      )}
      {contractId && type !== 'maintenance' && can('price.override') && (
        <Field label={t('Bồi thường cho chủ hàng')} hint={x?.compensation ? t('Đã ghi bồi thường, không sửa lại được') : t('Trừ vào hóa đơn kế tiếp của hợp đồng')}>
          <MoneyInput value={compensation} onChange={(v) => !x?.compensation && setComp(v)} />
        </Field>
      )}
    </ActionModal>
  );
}
