// review status:unreviewed

import type { RestrictionCap } from 'shared';
import type { DbContext } from '#/core/context';
import { countInvitationSeats } from '#/modules/memberships/invitations-queries';
import { countMembershipsByChannel } from '#/modules/memberships/memberships-queries';
import { lockTenantQuota } from '#/modules/tenants/quota-lock';

interface CountTakenSeatsOpts {
  organizationId: string;
  /** Addresses the caller charges a seat for itself; their invitations are not counted again. */
  exceptEmails?: string[];
}

/** Seats an organization takes from the tenant's member limit: its members plus its invitations' seats. */
export const countTakenSeats = async (ctx: DbContext, { organizationId, exceptEmails }: CountTakenSeatsOpts) => {
  const members = await countMembershipsByChannel(ctx, { channelType: 'organization', channelId: organizationId });
  return members + (await countInvitationSeats(ctx, { organizationId, exceptEmails }));
};

interface HasFreeSeatsOpts extends CountTakenSeatsOpts {
  tenantId: string;
  /** The tenant's member limit (`restrictions.quotas.user`). */
  quota: RestrictionCap;
  /** The seats the caller takes. */
  seats?: number;
}

/** Whether `seats` seats are free; locks the member limit until the transaction ends: one writer gets the last seat. */
export const hasFreeSeats = async (txCtx: DbContext, { tenantId, quota, seats = 1, ...taken }: HasFreeSeatsOpts) => {
  if (quota === 'unlimited' || seats === 0) return true;
  await lockTenantQuota(txCtx, { tenantId, key: 'user' });
  return (await countTakenSeats(txCtx, taken)) + seats <= quota;
};
