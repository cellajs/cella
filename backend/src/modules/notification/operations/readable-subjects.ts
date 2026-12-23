// review:unreviewed

import type { Access } from 'shared';
import { checkAccessPerRow, rowToCheck } from 'shared';
import { tenantReadById } from '#/db/tenant-transaction';
import type { NotificationModel } from '#/modules/notification/notification-db';
import { findSubjectRows, getNotificationSource, groupByOrganizationAndType } from '#/modules/notification/notification-sources';

type NotificationRef = Pick<NotificationModel, 'organizationId' | 'productType' | 'subjectId'>;

/** The subject ids among `refs` that `access` may read now: access can end after a notification went out. */
export async function findReadableSubjectIds(access: Access, refs: NotificationRef[]): Promise<Set<string>> {
  const readable = new Set<string>();
  for (const { organizationId, productType, ids } of groupByOrganizationAndType(refs.map((ref) => ({ ...ref, id: ref.subjectId })))) {
    const source = getNotificationSource(productType);
    if (!source) continue;
    const rows = await tenantReadById(organizationId, (tx) => findSubjectRows(source, tx, ids));
    const results = checkAccessPerRow(
      access,
      'read',
      rows.map((row) => rowToCheck(source.entityType, row)),
    );
    for (const [id, { allowed }] of results) if (allowed) readable.add(id);
  }
  return readable;
}
