// review status:unreviewed

import type { z } from '@hono/zod-openapi';
import { getColumns } from 'drizzle-orm';
import type { ActorBinding } from '#/core/context';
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

/** A membership row's `MembershipBase` fields, by the schema's keys: an app's extra channel id columns come along. */
export const toMembershipBase = (membership: MembershipBaseModel): MembershipBaseModel => pick(membership, membershipBaseKeys);

/** A membership as `viewerId` may see it; hide, mute and menu order are left out unless it is the viewer's own. */
export const membershipShownTo = <M extends Pick<MembershipBaseModel, 'userId' | PersonalViewKey>>(
  membership: M,
  viewerId: string,
): M | Omit<M, PersonalViewKey> => {
  if (membership.userId === viewerId) return membership;
  const shown = { ...membership };
  for (const key of personalViewKeys) Reflect.deleteProperty(shown, key);
  return shown;
};

/** Whether an `actor.bindings` element is a user's membership row; a service account's binding is not. */
export const isMembershipRow = (grant: ActorBinding): grant is MembershipBaseModel => 'userId' in grant;
