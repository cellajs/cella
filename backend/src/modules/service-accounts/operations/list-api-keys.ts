// review:unreviewed

import type { OrgContext, UserContext } from '#/core/context';
import { withActorRefs } from '#/modules/actors/actor-refs';
import { getManagedServiceAccount } from '#/modules/service-accounts/operations/get-managed-service-account';
import { findApiKeysByActor } from '#/modules/service-accounts/service-accounts-queries';
import { type PageSlice, sliceOf } from '#/utils/list-page';

/** A page of the keys of a service account the caller may manage, newest first, without their hashes. */
export async function listApiKeysOp(ctx: UserContext & OrgContext, serviceAccountId: string, page: PageSlice) {
  const { account } = await getManagedServiceAccount(ctx, serviceAccountId);
  const { items, total } = sliceOf(await findApiKeysByActor(ctx, { actorId: account.id }), page);
  return { items: await withActorRefs(ctx, items), total };
}
