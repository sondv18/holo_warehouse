// SPDX-License-Identifier: GPL-3.0-or-later
// Cài đặt: thông tin cơ sở, giao diện & ngôn ngữ, tài khoản & điều khoản. Biểu giá điện, phí bốc xếp ở Kho & vị trí.
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ShopDto } from '@warehouse/shared';
import { Download, FileSpreadsheet } from 'lucide-react';
import { api, download, errMsg } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { toast, useApp } from '../lib/store.ts';
import { Appearance } from '../components/Appearance.tsx';
import { LegalSummary } from '../components/Terms.tsx';
import { Button, Card, Field, Input, Loading, PageHeader, Select, Switch, Tabs } from '../components/ui.tsx';
import { OnboardingSettingsCard } from '../onboarding/index.ts';

type Tab = 'shop' | 'appearance' | 'account';

export default function Settings() {
  const can = useApp((s) => s.can);
  const [sp, setSp] = useSearchParams();
  const items: { id: Tab; label: string }[] = [
    ...(can('settings.manage') ? [{ id: 'shop' as Tab, label: t('Cơ sở') }] : []),
    { id: 'appearance', label: t('Giao diện & ngôn ngữ') },
    { id: 'account', label: t('Tài khoản & điều khoản') },
  ];
  const want = sp.get('tab') ?? '';
  const tab: Tab = items.find((i) => i.id === want)?.id ?? items[0]!.id;
  const setTab = (v: Tab) => setSp({ tab: v }, { replace: true });
  return (
    <div>
      <PageHeader title={t('Cài đặt')} />
      <div data-tour="settings-tabs">
        <Tabs value={tab} onChange={setTab} items={items} />
      </div>
      {tab === 'shop' && <Shop />}
      {tab === 'appearance' && (
        <div className="space-y-4">
          <Appearance />
          <OnboardingSettingsCard />
        </div>
      )}
      {tab === 'account' && (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <Account />
          <Card title={t('Điều khoản sử dụng và miễn trừ trách nhiệm')}>
            <LegalSummary />
          </Card>
        </div>
      )}
    </div>
  );
}

function Shop() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['shop'], queryFn: () => api.get<ShopDto>('/shop') });
  const [f, setF] = useState<ShopDto | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (q.data) setF(q.data);
  }, [q.data]);
  if (!f) return <Loading />;
  const dirty = JSON.stringify(f) !== JSON.stringify(q.data);
  const save = async () => {
    setBusy(true);
    try {
      await api.put('/shop', f);
      await qc.invalidateQueries({ queryKey: ['shop'] });
      toast(t('Đã lưu'));
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-500">{t('Hiện trên giao diện và hóa đơn in.')}</p>
        <Button onClick={save} loading={busy} disabled={!dirty}>
          {dirty ? t('Lưu thay đổi') : t('Đã lưu')}
        </Button>
      </div>
      <div className="grid items-start gap-4 xl:grid-cols-2">
        <div data-tour="settings-shop">
        <Card title={t('Thông tin cơ sở')}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('Tên cơ sở')} className="sm:col-span-2">
              <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
            </Field>
            <Field label={t('Địa chỉ')}>
              <Input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} />
            </Field>
            <Field label={t('Số điện thoại')}>
              <Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
            </Field>
            <Field label={t('Múi giờ')} hint={t('Dùng để tính ngày lập hóa đơn, hạn trả và ngày báo cáo. Để trống: theo giờ của máy chạy phần mềm.')} className="sm:col-span-2">
              <Input value={f.timezone} placeholder="Asia/Ho_Chi_Minh" onChange={(e) => setF({ ...f, timezone: e.target.value })} />
            </Field>
          </div>
        </Card>
        </div>
        <div data-tour="settings-demo">
          <DemoCard />
        </div>
        <div data-tour="settings-orders-excel">
          <OrdersExcel />
        </div>
        <Card title={t('Tài khoản nhận chuyển khoản')}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('Mã BIN ngân hàng')} hint={t('6 chữ số theo chuẩn VietQR.')}>
              <Input value={f.bankBin} onChange={(e) => setF({ ...f, bankBin: e.target.value.replace(/\D/g, '').slice(0, 6) })} />
            </Field>
            <Field label={t('Số tài khoản')}>
              <Input value={f.bankAccountNo} onChange={(e) => setF({ ...f, bankAccountNo: e.target.value.trim() })} />
            </Field>
            <Field label={t('Tên chủ tài khoản')} className="sm:col-span-2">
              <Input value={f.bankAccountName} onChange={(e) => setF({ ...f, bankAccountName: e.target.value.toUpperCase() })} />
            </Field>
          </div>
        </Card>
        <div data-tour="settings-print">
        <Card title={t('In hóa đơn')}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('Khổ giấy máy in nhiệt')}>
              <Select value={f.paperWidth} onChange={(e) => setF({ ...f, paperWidth: e.target.value as '80' | '58' })}>
                <option value="80">80 mm (K80)</option>
                <option value="58">58 mm (K58)</option>
              </Select>
            </Field>
            <label className="flex items-center gap-2 self-end pb-2 text-sm">
              <input type="checkbox" checked={f.autoPrint} onChange={(e) => setF({ ...f, autoPrint: e.target.checked })} /> {t('Tự in hóa đơn sau khi thanh toán')}
            </label>
            <Field label={t('Lời chào cuối hóa đơn')} className="sm:col-span-2">
              <Input value={f.receiptFooter} onChange={(e) => setF({ ...f, receiptFooter: e.target.value })} />
            </Field>
          </div>
        </Card>
        </div>
      </div>
    </div>
  );
}

function Account() {
  const me = useApp((s) => s.me)!;
  const [f, setF] = useState({ current: '', next: '', next2: '' });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (f.next !== f.next2) return toast(t('Hai mật khẩu không khớp'), 'error');
    setBusy(true);
    try {
      await api.post('/auth/password', { current: f.current, next: f.next });
      setF({ current: '', next: '', next2: '' });
      toast(t('Đã đổi mật khẩu'));
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title={t('Đổi mật khẩu · {name}', { name: `${me.fullName} (@${me.username})` })}>
      <div className="space-y-3">
        <Field label={t('Mật khẩu hiện tại')}>
          <Input type="password" value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} autoComplete="current-password" />
        </Field>
        <Field label={t('Mật khẩu mới')}>
          <Input type="password" value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} autoComplete="new-password" />
        </Field>
        <Field label={t('Nhập lại mật khẩu mới')}>
          <Input type="password" value={f.next2} onChange={(e) => setF({ ...f, next2: e.target.value })} autoComplete="new-password" />
        </Field>
        <Button onClick={save} loading={busy} disabled={!f.current || f.next.length < 8}>
          {t('Đổi mật khẩu')}
        </Button>
      </div>
    </Card>
  );
}

/** Tạo dữ liệu mẫu để dùng thử (chỉ khi chưa có ô kho nào). */
function DemoCard() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (!confirm(t('Tạo 2 kho, 12 ô, dịch vụ, hợp đồng, phiếu nhập / xuất, chỉ số điện và hóa đơn mẫu để dùng thử?'))) return;
    setBusy(true);
    try {
      await api.post('/demo/seed');
      await qc.invalidateQueries();
      toast(t('Đã tạo dữ liệu mẫu'));
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title={t('Dữ liệu mẫu')}>
      <p className="mb-3 text-sm text-slate-500">{t('Tạo nhanh kho, khu, ô, dịch vụ, hợp đồng và hóa đơn để làm quen. Chỉ dùng được khi chưa khai báo ô kho nào.')}</p>
      <Button variant="outline" onClick={run} loading={busy}>
        {t('Tạo dữ liệu mẫu')}
      </Button>
    </Card>
  );
}

const fileSize = (b: number) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.ceil(b / 1024)} KB`);

/** Excel phiếu nhập xuất hằng ngày: tùy chọn sao lưu (mặc định bật), giữ vài bản gần nhất, tải về. */
function OrdersExcel() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['orders-excel'], queryFn: () => api.get<{ enabled: boolean; keep: number; items: { name: string; size: number; createdAt: number }[] }>('/backups/orders-excel') });
  const keep = q.data?.keep ?? 5;
  const save = async (on: boolean) => {
    try {
      await api.put('/backups/orders-excel', { enabled: on });
      toast(on ? t('Đã bật xuất Excel phiếu nhập xuất hằng ngày') : t('Đã tắt xuất Excel phiếu nhập xuất hằng ngày'));
      void qc.invalidateQueries({ queryKey: ['orders-excel'] });
    } catch (e) {
      toast(errMsg(e), 'error');
    }
  };
  return (
    <Card title={t('Excel phiếu nhập xuất hằng ngày')}>
      <div className="space-y-3 text-sm">
        <div className="flex items-start gap-3">
          <Switch checked={q.data?.enabled ?? true} disabled={!q.data} onChange={(v) => void save(v)} label={t('Xuất Excel phiếu nhập / xuất mỗi ngày')} />
          <span>
            <span className="block font-medium">{t('Xuất Excel phiếu nhập / xuất mỗi ngày')}</span>
            <span className="block text-slate-500">
              {t('Sau mỗi ngày làm việc, tự lưu file Excel các phiếu nhập / xuất hàng và phí bốc xếp của ngày đó cạnh bản sao lưu. Giữ {n} bản gần nhất. Mở được bằng Excel hoặc Google Sheets mà không cần phần mềm.', { n: keep })}
            </span>
          </span>
        </div>
        {(q.data?.items.length ?? 0) > 0 ? (
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-700 dark:border-slate-700">
            {q.data!.items.map((f) => (
              <li key={f.name} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <span className="flex items-center gap-2 font-mono text-xs">
                  <FileSpreadsheet size={14} className="text-emerald-600" /> {f.name}
                </span>
                <span className="flex items-center gap-3">
                  <span className="text-xs text-slate-500">{fileSize(f.size)}</span>
                  <Button size="sm" variant="outline" onClick={() => void download(`/backups/orders-excel/${encodeURIComponent(f.name)}/download`, f.name).catch((e) => toast(errMsg(e), 'error'))}>
                    <Download size={14} /> {t('Tải về')}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="text-slate-500">{t('Chưa có file nào. File của một ngày được tạo sau khi ngày đó kết thúc (ngày không có phiếu thì không tạo file).')}</div>
        )}
      </div>
    </Card>
  );
}
