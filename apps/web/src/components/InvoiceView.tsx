// SPDX-License-Identifier: GPL-3.0-or-later
// Xem hóa đơn: các dòng, điều chỉnh, các lần thu; thu tiền (từng phần), hoàn, điều chỉnh có lý do,
// hủy hóa đơn chưa thu, in, chép tin nhắc nợ.
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Printer } from 'lucide-react';
import { INVOICE_KIND_LABELS, INVOICE_STATUS_LABELS, LINE_KIND_LABELS, type InvoiceDto, type PayMethod } from '@warehouse/shared';
import { api } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtDate, fmtDateTime, fmtVnd } from '../lib/format.ts';
import { toast, useApp } from '../lib/store.ts';
import { newKey } from '../lib/live.ts';
import { printUrl } from '../lib/print.ts';
import { INVOICE_COLOR, LEDGER_KIND_LABELS, METHOD_LABELS, fmtMonth } from '../lib/warehouse.ts';
import { Badge, Button, Field, Input, Loading, Modal } from './ui.tsx';
import { ActionModal, Amount, MethodSelect, MoneyInput } from './Kit.tsx';

/** Câu nhắc nợ để gửi qua tin nhắn / Zalo. */
export function reminderText(i: InvoiceDto): string {
  return [
    `Vị trí ${i.slotName} - ${i.customerName}`,
    `Hóa đơn ${i.code} kỳ ${fmtMonth(i.period)}:`,
    ...i.lines.map((l) => `- ${l.name}: ${l.amount.toLocaleString('vi-VN')}đ`),
    ...(i.total !== i.subtotal ? [`- Điều chỉnh: ${(i.total - i.subtotal).toLocaleString('vi-VN')}đ`] : []),
    `Tổng: ${i.total.toLocaleString('vi-VN')}đ. Đã thu: ${i.paid.toLocaleString('vi-VN')}đ.`,
    `Còn phải trả: ${i.balance.toLocaleString('vi-VN')}đ, hạn ${fmtDate(i.dueDate)}.`,
  ].join('\n');
}

export function InvoiceView({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const can = useApp((s) => s.can);
  const q = useQuery({ queryKey: ['invoice', id], queryFn: () => api.get<InvoiceDto>(`/invoices/${id}`) });
  const [act, setAct] = useState<'pay' | 'refund' | 'adjust' | 'void' | null>(null);
  const i = q.data;
  const refresh = () => qc.invalidateQueries();
  const copy = async () => {
    if (!i) return;
    try {
      await navigator.clipboard.writeText(reminderText(i));
      toast(t('Đã chép tin nhắc'));
    } catch {
      toast(t('Không chép được, hãy chọn và sao chép thủ công'), 'error');
    }
  };
  return (
    <Modal open onClose={onClose} wide title={i ? `${t(INVOICE_KIND_LABELS[i.kind])} ${i.code}` : t('Hóa đơn')}>
      {!i ? (
        <Loading />
      ) : (
        <div className="space-y-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-semibold">
                {t('Vị trí')} {i.slotName} · {i.customerName} {i.customerPhone && `· ${i.customerPhone}`}
              </div>
              <div className="text-slate-500">
                {t('Kỳ')} {fmtMonth(i.period)} · {t('Lập ngày')} {fmtDate(i.issuedOn)} · {t('Hạn trả')} {fmtDate(i.dueDate)}
              </div>
            </div>
            <div className="flex items-center gap-2">
              {i.overdue && <Badge color="red">{t('Quá hạn')}</Badge>}
              <Badge color={INVOICE_COLOR[i.status]}>{t(INVOICE_STATUS_LABELS[i.status])}</Badge>
            </div>
          </div>
          {i.voidReason && <div className="rounded bg-slate-100 p-2">{t('Lý do hủy')}: {i.voidReason}</div>}
          <table className="w-full">
            <tbody className="divide-y divide-slate-100">
              {i.lines.map((l, k) => (
                <tr key={k}>
                  <td className="py-1.5 pr-2">
                    <div className="font-medium">{l.name}</div>
                    <div className="text-xs text-slate-500">
                      {t(LINE_KIND_LABELS[l.kind])}
                      {l.detail && ` · ${l.detail}`}
                    </div>
                  </td>
                  <td className="py-1.5 text-right">
                    <Amount v={l.amount} />
                  </td>
                </tr>
              ))}
              {i.adjustments.map((a) => (
                <tr key={a.id} className="text-slate-600">
                  <td className="py-1.5 pr-2">
                    {t('Điều chỉnh')}: {a.reason}
                    <div className="text-xs text-slate-500">
                      {a.userName} · {fmtDateTime(a.createdAt)}
                    </div>
                  </td>
                  <td className="py-1.5 text-right">
                    <Amount v={a.amount} />
                  </td>
                </tr>
              ))}
              <tr className="font-semibold">
                <td className="py-2">{t('Tổng cộng')}</td>
                <td className="py-2 text-right">
                  <Amount v={i.total} strong />
                </td>
              </tr>
              <tr>
                <td className="py-1">{t('Đã thu')}</td>
                <td className="py-1 text-right">
                  <Amount v={i.paid} />
                </td>
              </tr>
              <tr className="text-base font-semibold">
                <td className="py-1">{t('Còn phải thu')}</td>
                <td className={`py-1 text-right ${i.balance > 0 ? 'text-red-600' : ''}`}>{fmtVnd(i.balance)}</td>
              </tr>
            </tbody>
          </table>
          {i.payments.length > 0 && (
            <div>
              <div className="mb-1 font-semibold text-slate-700">{t('Các lần thu / hoàn')}</div>
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {i.payments.map((p) => (
                  <li key={p.id} className="flex items-center justify-between px-3 py-1.5">
                    <span>
                      {p.code} · {t(LEDGER_KIND_LABELS[p.kind] ?? p.kind)} · {t(METHOD_LABELS[p.method])}
                      <span className="ml-1 text-xs text-slate-500">
                        {fmtDateTime(p.createdAt)} · {p.userName} {p.note && `· ${p.note}`}
                      </span>
                    </span>
                    <Amount v={p.kind === 'refund' ? -p.amount : p.amount} />
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
            {can('payment.collect') && i.balance > 0 && <Button onClick={() => setAct('pay')}>{t('Thu tiền')}</Button>}
            <Button variant="outline" onClick={() => void printUrl(`/print/invoice/${i.id}`)}>
              <Printer size={16} /> {t('In')}
            </Button>
            {i.balance > 0 && (
              <Button variant="outline" onClick={() => void copy()}>
                <Copy size={16} /> {t('Chép tin nhắc nợ')}
              </Button>
            )}
            {can('price.override') && i.status !== 'void' && (
              <Button variant="outline" onClick={() => setAct('adjust')}>
                {t('Điều chỉnh')}
              </Button>
            )}
            {can('payment.refund') && i.paid > 0 && (
              <Button variant="outline" onClick={() => setAct('refund')}>
                {t('Hoàn tiền')}
              </Button>
            )}
            {can('invoice.void') && i.kind === 'monthly' && i.status === 'unpaid' && (
              <Button variant="ghost" className="text-red-600" onClick={() => setAct('void')}>
                {t('Hủy hóa đơn')}
              </Button>
            )}
          </div>
        </div>
      )}
      {i && act === 'pay' && <PayModal inv={i} onClose={() => setAct(null)} onDone={refresh} />}
      {i && act === 'refund' && <RefundModal inv={i} onClose={() => setAct(null)} onDone={refresh} />}
      {i && act === 'adjust' && <AdjustModal inv={i} onClose={() => setAct(null)} onDone={refresh} />}
      {i && act === 'void' && <VoidModal inv={i} onClose={() => setAct(null)} onDone={refresh} />}
    </Modal>
  );
}

type Sub = { inv: InvoiceDto; onClose: () => void; onDone: () => unknown };

function PayModal({ inv, onClose, onDone }: Sub) {
  const [key] = useState(newKey);
  const [amount, setAmount] = useState(inv.balance);
  const [method, setMethod] = useState<PayMethod>('cash');
  const [note, setNote] = useState('');
  return (
    <ActionModal
      title={t('Thu tiền hóa đơn {code}', { code: inv.code })}
      onClose={onClose}
      submitLabel={t('Thu')}
      onSubmit={async () => {
        await api.post(`/invoices/${inv.id}/payments`, { clientKey: key, method, amount, note });
        toast(t('Đã thu tiền'));
        await onDone();
      }}
    >
      <div className="text-sm text-slate-500">
        {t('Còn phải thu')}: <b>{fmtVnd(inv.balance)}</b> · {t('có thể thu một phần')}
      </div>
      <Field label={t('Số tiền')}>
        <MoneyInput value={amount} onChange={(v) => setAmount(Math.min(v, inv.balance))} autoFocus />
      </Field>
      <Field label={t('Hình thức')}>
        <MethodSelect value={method} onChange={setMethod} />
      </Field>
      <Field label={t('Ghi chú')}>
        <Input value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </ActionModal>
  );
}

function RefundModal({ inv, onClose, onDone }: Sub) {
  const [key] = useState(newKey);
  const [amount, setAmount] = useState(0);
  const [method, setMethod] = useState<PayMethod>('cash');
  const [reason, setReason] = useState('');
  return (
    <ActionModal
      title={t('Hoàn tiền hóa đơn {code}', { code: inv.code })}
      onClose={onClose}
      submitLabel={t('Hoàn tiền')}
      danger
      onSubmit={async () => {
        await api.post(`/invoices/${inv.id}/refunds`, { clientKey: key, method, amount, reason });
        toast(t('Đã hoàn tiền'));
        await onDone();
      }}
    >
      <Field label={t('Số tiền')}>
        <MoneyInput value={amount} onChange={(v) => setAmount(Math.min(v, inv.paid))} autoFocus />
      </Field>
      <Field label={t('Hình thức')}>
        <MethodSelect value={method} onChange={setMethod} />
      </Field>
      <Field label={t('Lý do')}>
        <Input value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </ActionModal>
  );
}

function AdjustModal({ inv, onClose, onDone }: Sub) {
  const [amount, setAmount] = useState(0);
  const [reason, setReason] = useState('');
  return (
    <ActionModal
      title={t('Điều chỉnh hóa đơn {code}', { code: inv.code })}
      onClose={onClose}
      onSubmit={async () => {
        await api.post(`/invoices/${inv.id}/adjust`, { amount, reason });
        toast(t('Đã điều chỉnh'));
        await onDone();
      }}
    >
      <p className="text-sm text-slate-500">{t('Hóa đơn đã lập không sửa dòng. Nhập số âm để giảm (giảm giá, ghi nhầm), số dương để tăng; lưu lịch sử người, lúc, lý do.')}</p>
      <Field label={t('Số tiền điều chỉnh')}>
        <MoneyInput value={amount} onChange={setAmount} allowNegative autoFocus />
      </Field>
      <Field label={t('Lý do')}>
        <Input value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </ActionModal>
  );
}

function VoidModal({ inv, onClose, onDone }: Sub) {
  const [reason, setReason] = useState('');
  return (
    <ActionModal
      title={t('Hủy hóa đơn {code}', { code: inv.code })}
      onClose={onClose}
      submitLabel={t('Hủy hóa đơn')}
      danger
      onSubmit={async () => {
        await api.post(`/invoices/${inv.id}/void`, { reason });
        toast(t('Đã hủy hóa đơn'));
        await onDone();
      }}
    >
      <p className="text-sm text-slate-500">{t('Chỉ số điện, khoản phát sinh, phí bốc xếp và kỳ tiền thuê của hóa đơn được trả lại để lập lại hóa đơn kỳ này.')}</p>
      <Field label={t('Lý do')}>
        <Input value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
      </Field>
    </ActionModal>
  );
}
