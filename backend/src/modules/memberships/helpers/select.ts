import type { z } from '@hono/zod-openapi';
import { getColumns } from 'drizzle-orm';
import type { Actor, ActorBinding } from '#/core/context';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { membershipBaseSchema, type PersonalViewKey, personalViewKeys } from '#/modules/memberships/memberships-schema';
import { pick } from '#/utils/pick';

export type MembershipBaseModel = z.infer<typeof membershipBaseSchema>;

type TableColumns = (typeof membershipsTable)['_']['columns'];
type MembershipBaseKeys = keyof typeof membershipBaseSchema.shape;
type MembershipBaseSelect = Pick<TableColumns, MembershipBaseKeys>;

const membershipBaseKeys = membershipBaseSchema.keyof().options;

/** The memberships table's `MembershipBase` columns, for a select or a returning. */
export const membershipBaseSelect: MembershipBaseSelect = pick(getColumns(membershipsTable), membershipBaseKeys);

/** The `MembershipBase` fields of a membership row, by the schema's keys, so an app's extra channel id columns come along. */
export const toMembershipBase = (membership: MembershipBaseModel): MembershipBaseModel => pick(membership, membershipBaseKeys);

/**
 * A membership as the user `viewerId` may see it. Hide, mute and menu order are each member's own view of a channel,
 * so a response keeps them on the viewer's own membership and leaves them out of anyone else's.
 */
export const membershipAsSeenBy = <M extends Pick<MembershipBaseModel, 'userId' | PersonalViewKey>>(
  membership: M,
  viewerId: string,
): M | Omit<M, PersonalViewKey> => {
  if (membership.userId === viewerId) return membership;
  const seen = { ...membership };
  for (const key of personalViewKeys) Reflect.deleteProperty(seen, key);
  return seen;
};

/** A user's binding is its membership row; a service account's binding is not. Narrows `actor.bindings` elements. */
export const isMembershipRow = (grant: ActorBinding): grant is MembershipBaseModel => 'userId' in grant;

/** A user's bindings: the membership rows of the tenants that serve the request now (`setAdmittedUserActor`). A service account has none. */
export const membershipBindings = (actor: Actor): MembershipBaseModel[] => (actor.kind === 'user' ? actor.bindings : []);
