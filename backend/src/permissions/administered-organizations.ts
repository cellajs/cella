// review status:unreviewed

import { checkAccessPerRow, rowToCheckFrom } from 'shared';
import { type AccessContext, accessFrom } from '#/permissions/access';

/** The `organizationIds` the caller administers: those the caller may update, by `permissions-config`. */
export const administeredOrganizationIds = (ctx: AccessContext, organizationIds: string[]) => {
  const rows = organizationIds.map((id) => rowToCheckFrom('organization', {}, { id }));
  const results = checkAccessPerRow(accessFrom(ctx), 'update', rows);
  return organizationIds.filter((id) => results.get(id)?.allowed);
};
