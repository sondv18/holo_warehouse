// SPDX-License-Identifier: GPL-3.0-or-later
// Trang in hóa đơn tháng (khổ A5/A4 hoặc lưu PDF từ trình duyệt): thông tin kho, vị trí, các dòng tiền,
// đã thu, còn phải trả, tài khoản nhận chuyển khoản.
import { useEffect } from 'react';
import { useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { INVOICE_KIND_LABELS, type InvoiceDto, type ShopDto } from '@warehouse/shared';
import { api } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtDate, fmtVnd } from '../lib/format.ts';
import { autoPrint } from '../lib/print.ts';
import { fmtMonth } from '../lib/warehouse.ts';
import { Loading } from '../components/ui.tsx';

export default function InvoicePrint() {
  const { id = '' } = useParams();
  const inv = useQuery({ queryKey: ['invoice', id], queryFn: () => api.get<InvoiceDto>(`/invoices/${id}`) });
  const shop = useQuery({ queryKey: ['shop'], queryFn: () => api.get<ShopDto>('/shop') });
  const i = inv.data;
  const s = shop.data;
  useEffect(() => {
    if (i && s) autoPrint();
  }, [i, s]);
  if (!i || !s) return <Loading />;
  return (
    <div className="mx-auto max-w-2xl bg-white p-8 text-sm text-black">
      <div className="flex justify-between border-b border-black pb-2">
        <div>
          <div className="text-lg font-bold">{s.name}</div>
          {s.address && <div>{s.address}</div>}
          {s.phone && <div>{t('Điện thoại')}: {s.phone}</div>}
        </div>
        <div className="text-right">
          <div className="text-lg font-bold uppercase">{t(INVOICE_KIND_LABELS[i.kind])}</div>
          <div>
            {t('Số')}: {i.code}
          </div>
          <div>
            {t('Kỳ')} {fmtMonth(i.period)}
          </div>
        </div>
      </div>
      <div className="my-3 grid grid-cols-2 gap-1">
        <div>
          {t('Vị trí')}: <b>{i.slotName}</b> · {i.warehouseName}
        </div>
        <div className="text-right">
          {t('Lập ngày')} {fmtDate(i.issuedOn)}
        </div>
        <div>
          {t('Chủ hàng')}: <b>{i.customerName}</b>
        </div>
        <div className="text-right">
          {t('Hạn trả')}: <b>{fmtDate(i.dueDate)}</b>
        </div>
      </div>
      <table className="w-full border-collapse">
        <thead>
          <tr className="border-y border-black text-left">
            <th className="py-1">{t('Khoản')}</th>
            <th>{t('Chi tiết')}</th>
            <th className="text-right">{t('Thành tiền')}</th>
          </tr>
        </thead>
        <tbody>
          {i.lines.map((l, k) => (
            <tr key={k} className="border-b border-slate-300">
              <td className="py-1">{l.name}</td>
              <td className="text-xs">{l.detail}</td>
              <td className="text-right tabular-nums">{fmtVnd(l.amount)}</td>
            </tr>
          ))}
          {i.adjustments.map((a) => (
            <tr key={a.id} className="border-b border-slate-300">
              <td className="py-1">{t('Điều chỉnh')}</td>
              <td className="text-xs">{a.reason}</td>
              <td className="text-right tabular-nums">{fmtVnd(a.amount)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="font-bold">
            <td className="py-1" colSpan={2}>
              {t('Tổng cộng')}
            </td>
            <td className="text-right tabular-nums">{fmtVnd(i.total)}</td>
          </tr>
          {i.paid > 0 && (
            <tr>
              <td colSpan={2}>{t('Đã thu')}</td>
              <td className="text-right tabular-nums">{fmtVnd(i.paid)}</td>
            </tr>
          )}
          <tr className="text-base font-bold">
            <td colSpan={2}>{t('Còn phải trả')}</td>
            <td className="text-right tabular-nums">{fmtVnd(i.balance)}</td>
          </tr>
        </tfoot>
      </table>
      {s.bankAccountNo && i.balance > 0 && (
        <div className="mt-4 rounded border border-black p-2">
          {t('Chuyển khoản')}: {s.bankAccountNo} {s.bankAccountName && `· ${s.bankAccountName}`}
          <div>
            {t('Nội dung')}: {i.code} {i.slotName}
          </div>
        </div>
      )}
      {s.receiptFooter && <div className="mt-6 text-center italic">{s.receiptFooter}</div>}
    </div>
  );
}
