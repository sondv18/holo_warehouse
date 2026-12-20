// SPDX-License-Identifier: GPL-3.0-or-later
// Danh bạ chủ hàng: tìm không dấu theo tên, SĐT, mã số thuế / số giấy tờ; sửa thông tin; xem hợp đồng.
import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CONTRACT_PHASE_LABELS, ID_TYPE_LABELS, type CustomerDto } from '@warehouse/shared';
import { api } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { toast, useApp } from '../lib/store.ts';
import { Badge, Button, Card, Empty, Input, Loading, PageHeader } from '../components/ui.tsx';
import { ActionModal, PersonFields, type Person } from '../components/Kit.tsx';

const STATUS_LABEL = { active: CONTRACT_PHASE_LABELS.active, ended: CONTRACT_PHASE_LABELS.ended, cancelled: CONTRACT_PHASE_LABELS.cancelled } as const;

export default function Customers() {
  const can = useApp((s) => s.can);
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<CustomerDto | null>(null);
  const list = useQuery({ queryKey: ['customers', q], queryFn: () => api.get<CustomerDto[]>(`/customers${q ? `?q=${encodeURIComponent(q)}` : ''}`) });
  return (
    <div className="space-y-4">
      <PageHeader title={t('Chủ hàng')} subtitle={t('Doanh nghiệp, hộ kinh doanh hoặc cá nhân thuê kho')} />
      <Input data-tour="customers-search" className="max-w-sm" placeholder={t('Tìm tên, SĐT, mã số thuế…')} value={q} onChange={(e) => setQ(e.target.value)} />
      <div data-tour="customers-list">
        {list.isLoading ? (
          <Loading />
        ) : !list.data?.length ? (
          <Empty title={t('Không có chủ hàng')} />
        ) : (
          <Card>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-slate-500">
                  <tr>
                    <th className="py-1">{t('Tên chủ hàng')}</th>
                    <th>{t('Điện thoại')}</th>
                    <th>{t('Giấy tờ')}</th>
                    <th>{t('Địa chỉ')}</th>
                    <th>{t('Hợp đồng')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {list.data.map((p) => (
                    <tr key={p.id}>
                      <td className="py-1.5">
                        <div className="font-medium">{p.fullName}</div>
                        {p.note && <div className="text-xs text-slate-500">{p.note}</div>}
                      </td>
                      <td>{p.phone}</td>
                      <td>{p.idNo && `${t(ID_TYPE_LABELS[p.idType])}: ${p.idNo}`}</td>
                      <td className="max-w-56 truncate">{p.address}</td>
                      <td>
                        <div className="flex flex-wrap gap-1">
                          {p.contracts.map((c) => (
                            <Link key={c.id} to={`/contracts/${c.id}`}>
                              <Badge color={c.status === 'active' ? 'brand' : 'slate'}>
                                {c.slotName} · {t(STATUS_LABEL[c.status])}
                              </Badge>
                            </Link>
                          ))}
                        </div>
                      </td>
                      <td className="text-right">
                        {can('customer.manage') && (
                          <Button size="xs" variant="ghost" onClick={() => setEdit(p)}>
                            {t('Sửa')}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}
      </div>
      {edit && <EditCustomer p={edit} onClose={() => setEdit(null)} onDone={() => qc.invalidateQueries()} />}
    </div>
  );
}

function EditCustomer({ p, onClose, onDone }: { p: CustomerDto; onClose: () => void; onDone: () => unknown }) {
  const [v, setV] = useState<Person>({ fullName: p.fullName, phone: p.phone, idType: p.idType, idNo: p.idNo, address: p.address, note: p.note });
  return (
    <ActionModal
      title={t('Sửa thông tin chủ hàng')}

      wide
      onClose={onClose}
      onSubmit={async () => {
        await api.put(`/customers/${p.id}`, v);
        toast(t('Đã lưu'));
        await onDone();
      }}
    >
      <PersonFields value={v} onChange={setV} title={p.fullName} />
    </ActionModal>
  );
}
