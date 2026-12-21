// review:unreviewed

import type { EntityIdColumnKey, EntityType } from 'shared';
import { defaultOrder, orderGap } from 'shared/utils/display-order';
import type { DbContext } from '#/core/context';
import type { ActorId } from '#/db/utils/ids';
import { dispatchMutation } from '#/lib/mutation-bus';
import { channelIdColumnsOf, type MembershipChannel, organizationMembershipFor } from '#/modules/memberships/helpers/membership-helpers';
import { type MembershipBase, toMembershipBase } from '#/modules/memberships/helpers/select';
import type { InsertMembershipModel, MembershipModel } from '#/modules/memberships/memberships-db';
import {
  findMaxDisplayOrders,
  insertMembershipRows,
  insertMissingMembershipRows,
  lockMembershipsOfUsers,
} from '#/modules/memberships/memberships-queries';
import { log } from '#/utils/logger';

/** Membership columns a caller may set: none that identifies the membership or places it in the hierarchy. */
type MembershipModuleColumns = Partial<
  Omit<InsertMembershipModel, 'id' | 'tenantId' | 'channelType' | 'channelId' | 'userId' | 'role' | EntityIdColumnKey<EntityType>>
>;

interface MembershipToInsert {
  userId: string;
  role: MembershipModel['role'];
  entity: MembershipChannel;
  createdBy: ActorId;
  extraFields?: MembershipModuleColumns;
}

/**
 * Inserts memberships in the enclosing transaction; `items` must be deduped, normalized and valid.
 * Locks the users' memberships first: a delete of the same user's rows waits for the commit.
 * A caller that locks other users' memberships first locks these in the same statement.
 * Dispatches `membership.created` with every row it inserted, an organization membership it gave included.
 * @throws outside a transaction: its locks would end before the insert.
 */
export const insertMemberships = async (ctx: DbContext, { items }: { items: MembershipToInsert[] }): Promise<MembershipBase[]> => {
  if ('$client' in ctx.var.db) throw new Error('insertMemberships: the membership locks need the transaction of the insert');
  if (!items.length) return [];

  for (const [organizationId, inOrganization] of Map.groupBy(items, ({ entity }) => channelIdColumnsOf(entity).organizationId))
    await lockMembershipsOfUsers(ctx, { userIds: inOrganization.map(({ userId }) => userId), organizationId });

  const userIds = Array.from(new Set(items.map((i) => i.userId)));

  const maxOrderRows = await findMaxDisplayOrders(ctx, { userIds });
  const maxOrdersByUser = new Map<string, number>(maxOrderRows.map((r) => [r.userId, r.maxOrder]));

  const assignedCounts = new Map<string, number>();

  const prepared = items.map(({ userId, role, entity, createdBy, extraFields }) => {
    const channelIdColumns = channelIdColumnsOf(entity);

    // Continues after the user's highest order across all memberships; a first membership takes `defaultOrder`.
    const prevMax = maxOrdersByUser.get(userId) ?? 0;
    const alreadyAssigned = assignedCounts.get(userId) ?? 0;
    const base = prevMax === 0 ? defaultOrder - orderGap : prevMax;
    const nextOrder = base + (alreadyAssigned + 1) * orderGap;

    assignedCounts.set(userId, alreadyAssigned + 1);

    const baseMembership = { userId, role, createdBy, displayOrder: nextOrder } as const;

    return { channelIdColumns, baseMembership, entity, extraFields };
  });

  // Inserted only when missing: a membership the user holds in the organization keeps its role.
  const organizationRows = prepared.flatMap(({ baseMembership, channelIdColumns, entity }): InsertMembershipModel[] => {
    const given = organizationMembershipFor(entity);
    if (!given) return [];
    const { organizationId } = channelIdColumns;
    return [{ ...baseMembership, ...given, organizationId, tenantId: entity.tenantId, channelType: 'organization' }];
  });

  const targetRows: InsertMembershipModel[] = prepared.map(({ baseMembership, channelIdColumns, entity, extraFields }) => ({
    ...extraFields,
    ...baseMembership,
    tenantId: entity.tenantId,
    channelType: entity.entityType,
    channelId: entity.id,
    ...channelIdColumns,
  }));

  const [insertedTarget, givenInOrganization] = await Promise.all([
    insertMembershipRows(ctx, { values: targetRows }),
    organizationRows.length ? insertMissingMembershipRows(ctx, { values: organizationRows }) : [],
  ]);
  await dispatchMutation(ctx, 'membership.created', { after: [...insertedTarget, ...givenInOrganization] });

  if (insertedTarget.length) log.info('Memberships created', { count: insertedTarget.length });

  return insertedTarget.map(toMembershipBase);
};
