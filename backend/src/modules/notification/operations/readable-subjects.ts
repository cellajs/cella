// review:unreviewed

import type { Access } from 'shared';
import { checkAccessPerRow, rowToCheck } from 'shared';
import { tenantReadById } from '#/db/tenant-transaction';
import type { NotificationModel } from '#/modules/notification/notification-db';
import { findSubjectRows, getNotificationSource, groupByTenantAndType } from '#/modules/notification/notification-sources';

type NotificationRef = Pick<NotificationModel, 'tenantId' | 'productType' | 'subjectId'>;

/** The subject ids among `refs` that `access` may read now: access can end after a notification went out. */
export async function findReadableSubjectIds(access: Access, refs: NotificationRef[]): Promise<Set<string>> {
  const readable = new Set<string>();
  for (const { tenantId, productType, ids } of groupByTenantAndType(refs.map((ref) => ({ ...ref, id: ref.subjectId })))) {
    const source = getNotificationSource(productType);
    if (!source) continue;
    const rows = await tenantReadById(tenantId, (tx) => findSubjectRows(source, tx, ids));
    const results = checkAccessPerRow(
      access,
      'read',
      rows.map((row) => rowToCheck(source.entityType, row)),
    );
    for (const [id, { allowed }] of results) if (allowed) readable.add(id);
  }
  return readable;
}
