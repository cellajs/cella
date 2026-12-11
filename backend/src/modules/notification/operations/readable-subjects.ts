// review status:unreviewed

import type { Access } from 'shared';
import { checkAccessPerRow, rowToCheck } from 'shared';
import { tenantReadById } from '#/db/tenant-transaction';
import type { NotificationModel } from '#/modules/notification/notification-db';
import { findSubjectRows, getNotificationSource, groupByTenantAndType } from '#/modules/notification/notification-sources';
import { findBoundHosts } from '#/permissions/bound-hosts';

type NotificationRef = Pick<NotificationModel, 'tenantId' | 'productType' | 'subjectId'>;

/** The subject ids among `refs` that `access` may read now: access can end after a notification went out. */
export async function findReadableSubjectIds(access: Access, refs: NotificationRef[]): Promise<Set<string>> {
  const readable = new Set<string>();
  for (const { tenantId, productType, ids } of groupByTenantAndType(refs.map((ref) => ({ ...ref, id: ref.subjectId })))) {
    const source = getNotificationSource(productType);
    if (!source) continue;
    const { subjects: rows, hosts } = await tenantReadById(tenantId, async (tx) => {
      const rows = await findSubjectRows(source, tx, ids);
      const toCheck = rows.map((row) => rowToCheck(source.entityType, row));
      return { subjects: toCheck, hosts: await findBoundHosts({ var: { db: tx, tenantId } }, toCheck) };
    });
    const results = checkAccessPerRow(access, 'read', rows, hosts);
    for (const [id, { allowed }] of results) if (allowed) readable.add(id);
  }
  return readable;
}
