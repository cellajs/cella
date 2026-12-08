import { checkAccessPerRow, rowToCheckFrom } from 'shared';
import { type AccessContext, accessFrom } from '#/permissions/access';

/** Of `organizationIds`, the ones the caller may update, which is what makes them an admin there (`permissions-config`). */
export const administeredOrganizationIds = (ctx: AccessContext, organizationIds: string[]) => {
  const rows = organizationIds.map((id) => rowToCheckFrom('organization', {}, { id }));
  const results = checkAccessPerRow(accessFrom(ctx), 'update', rows);
  return organizationIds.filter((id) => results.get(id)?.allowed);
};
