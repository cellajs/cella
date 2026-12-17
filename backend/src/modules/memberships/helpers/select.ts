// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { getColumns } from 'drizzle-orm';
import type { ActorBinding } from '#/core/context';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { type MemberSettingKey, memberSettingKeys, membershipBaseSchema } from '#/modules/memberships/memberships-schema';
import { pick } from '#/utils/pick';

export type MembershipBase = z.infer<typeof membershipBaseSchema>;

type TableColumns = (typeof membershipsTable)['_']['columns'];
type MembershipBaseKeys = keyof typeof membershipBaseSchema.shape;
type MembershipBaseSelect = Pick<TableColumns, MembershipBaseKeys>;

const membershipBaseKeys = membershipBaseSchema.keyof().options;

/** The memberships table's `MembershipBase` columns, for a select or a returning. */
export const membershipBaseSelect: MembershipBaseSelect = pick(getColumns(membershipsTable), membershipBaseKeys);

/** A membership row's `MembershipBase` fields, by the schema's keys: an app's extra channel id columns come along. */
export const toMembershipBase = (membership: MembershipBase): MembershipBase => pick(membership, membershipBaseKeys);

/** A membership as `readerId` may see it; hide, mute and menu order are left out unless it is the reader's own. */
export const membershipShownTo = <M extends Pick<MembershipBase, 'userId' | MemberSettingKey>>(
  membership: M,
  readerId: string,
): M | Omit<M, MemberSettingKey> => {
  if (membership.userId === readerId) return membership;
  const shown = { ...membership };
  for (const key of memberSettingKeys) Reflect.deleteProperty(shown, key);
  return shown;
};

/** Whether an `actor.bindings` element is a user's membership row; a service account's binding is not. */
export const isMembershipRow = (grant: ActorBinding): grant is MembershipBase => 'userId' in grant;
