// SPDX-License-Identifier: GPL-3.0-or-later
// Nhật ký thao tác: ai, lúc nào, lý do, giá trị cũ / mới.
import type { AuditDto } from '@warehouse/shared';
import type { Actor, AppContext } from '../core/context.ts';
import type { Row } from '../db/database.ts';
import { requirePerm } from './perm.ts';

export function listAudit(ctx: AppContext, actor: Actor, q: { entityId?: string; limit: number }): AuditDto[] {
  requirePerm(actor, 'audit.view');
  const rows = q.entityId
    ? ctx.db.all<Row>('SELECT a.*, u.full_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id WHERE a.entity_id = ? ORDER BY a.created_at DESC LIMIT ?', q.entityId, q.limit)
    : ctx.db.all<Row>('SELECT a.*, u.full_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.created_at DESC LIMIT ?', q.limit);
  return rows.map((a) => ({
    id: a.id,
    action: a.action,
    entityType: a.entity_type,
    entityId: a.entity_id,
    meta: a.meta_json ? JSON.parse(a.meta_json) : null,
    userName: a.full_name ?? '',
    createdAt: a.created_at,
  }));
}
