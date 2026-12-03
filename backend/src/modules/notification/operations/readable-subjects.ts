import type { Access } from 'shared';
import { buildSubjectFromEntity, checkAccessBatchWithHosts } from 'shared';
import { tenantReadById } from '#/db/tenant-context';
import type { NotificationModel } from '#/modules/notification/notification-db';
import { getNotificationSource, groupByTenantAndType, loadSubjectRows } from '#/modules/notification/notification-sources';
import { findBoundHosts } from '#/permissions/bound-hosts';

/** The subject a notification row names. */
type NotificationRef = Pick<NotificationModel, 'tenantId' | 'productType' | 'subjectId'>;

/**
 * The subjects among `refs` that `access` may read now: the row is live and the permission engine allows read. A
 * notification went only to readers, but access can end afterwards, so the inbox and the digest ask again before they
 * name a subject or its channel.
 */
export async function findReadableSubjectIds(access: Access, refs: NotificationRef[]): Promise<Set<string>> {
  const readable = new Set<string>();
  for (const { tenantId, productType, ids } of groupByTenantAndType(refs.map((ref) => ({ ...ref, id: ref.subjectId })))) {
    const source = getNotificationSource(productType);
    if (!source) continue;
    const { subjects, hosts } = await tenantReadById(tenantId, async (tx) => {
      const rows = await loadSubjectRows(source, tx, ids);
      const subjects = rows.map((row) => buildSubjectFromEntity(source.entityType, row));
      return { subjects, hosts: await findBoundHosts({ var: { db: tx } }, subjects) };
    });
    const results = checkAccessBatchWithHosts(access, 'read', subjects, hosts);
    for (const [id, { allowed }] of results) if (allowed) readable.add(id);
  }
  return readable;
}
