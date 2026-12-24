// review:unreviewed

import type { z } from '@hono/zod-openapi';
import type { OrgContext, UserContext } from '#/core/context';
import type { membershipCheckBodySchema } from '#/modules/memberships/memberships-schema';
import { planInvites, toInviteOutcome } from '#/modules/memberships/operations/plan-invites';
import { getValidChannel } from '#/permissions/get-valid-channel';
import { requirePeopleRead } from '#/permissions/readable-people';
import type { channelRefSchema } from '#/schemas';

type CheckMemberInviteInput = z.infer<typeof membershipCheckBodySchema> & z.infer<typeof channelRefSchema>;

/** What an invite would do with each address; nothing is written or sent. */
export async function checkMemberInviteOp(ctx: UserContext & OrgContext, { emails, channelId, channelType }: CheckMemberInviteInput) {
  const { entity } = await getValidChannel(ctx, channelId, channelType, 'update');
  requirePeopleRead(ctx, channelType, entity);

  const plan = await planInvites(ctx, { emails, entity, channelType, draft: true });
  return { outcomes: plan.map((item) => toInviteOutcome(item.outcome === 'add' ? { ...item, outcome: 'invite' } : item)) };
}
