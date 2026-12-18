// review:unreviewed

import type { EntityIdColumnKey, EntityType } from 'shared';
import { defaultOrder, orderGap } from 'shared/utils/display-order';
import type { DbContext } from '#/core/context';
import { AppError } from '#/core/error';
import type { ActorId } from '#/db/utils/ids';
import {
  channelIdColumnsOf,
  type MembershipChannel,
  menuParentOf,
  organizationMembershipBroughtAlong,
} from '#/modules/memberships/helpers/membership-helpers';
import type { MembershipBase } from '#/modules/memberships/helpers/select';
import type { InsertMembershipModel, MembershipModel } from '#/modules/memberships/memberships-db';
import {
  findMaxDisplayOrders,
  insertMembershipRows,
  insertMissingMembershipRows,
  lockMembershipsOfUsers,
} from '#/modules/memberships/memberships-queries';
import { capFederationRole } from '#/permissions/federation-roles';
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
  /** A federation's membership, which no inviter's rank checks: the organization role it brings along is capped. */
  federated?: true;
}

/**
 * Refuses a membership in a channel nested in `menuStructure` for a user who holds none in the menu parent its row names.
 * @param held - The users' memberships in the organization, as their lock read them.
 * @throws AppError 403 `parent_membership_required`, named by the menu parent's type.
 */
const requireMenuParentMembership = (
  items: Array<{ userId: string; entity: MembershipChannel }>,
  held: Array<{ userId: string; channelId: string }>,
) => {
  for (const { userId, entity } of items) {
    const parent = menuParentOf(entity);
    if (parent && !held.some((membership) => membership.userId === userId && membership.channelId === parent.channelId))
      throw new AppError(403, 'parent_membership_required', 'warn', { entityType: parent.channelType });
  }
};

/**
 * Inserts memberships in the enclosing transaction; `items` must be deduped, normalized and valid.
 * Locks the users' memberships first, like `endBroughtAlongMemberships`: none commits without the rows it brings along,
 * and a menu parent's membership it requires stays until the commit.
 * A caller that locks other users' memberships first locks these in the same statement.
 * @throws AppError 403 `parent_membership_required` from `requireMenuParentMembership`.
 * @throws outside a transaction: its locks would end before the insert.
 */
export const insertMemberships = async (ctx: DbContext, { items }: { items: MembershipToInsert[] }): Promise<MembershipBase[]> => {
  if ('$client' in ctx.var.db) throw new Error('insertMemberships: the membership locks need the transaction of the insert');
  if (!items.length) return [];

  for (const [organizationId, inOrganization] of Map.groupBy(items, ({ entity }) => channelIdColumnsOf(entity).organizationId)) {
    const held = await lockMembershipsOfUsers(ctx, { userIds: inOrganization.map(({ userId }) => userId), organizationId });
    requireMenuParentMembership(inOrganization, held);
  }

  const userIds = Array.from(new Set(items.map((i) => i.userId)));

  const maxOrderRows = await findMaxDisplayOrders(ctx, { userIds });
  const maxOrdersByUser = new Map<string, number>(maxOrderRows.map((r) => [r.userId, r.maxOrder]));

  const assignedCounts = new Map<string, number>();

  const prepared = items.map(({ userId, role, entity, createdBy, extraFields, federated }) => {
    const channelIdColumns = channelIdColumnsOf(entity);

    // Continues after the user's highest order across all memberships; a first membership takes `defaultOrder`.
    const prevMax = maxOrdersByUser.get(userId) ?? 0;
    const alreadyAssigned = assignedCounts.get(userId) ?? 0;
    const base = prevMax === 0 ? defaultOrder - orderGap : prevMax;
    const nextOrder = base + (alreadyAssigned + 1) * orderGap;

    assignedCounts.set(userId, alreadyAssigned + 1);

    const baseMembership = { userId, role, createdBy, displayOrder: nextOrder } as const;

    return { channelIdColumns, baseMembership, entity, extraFields, federated };
  });

  // Inserted as brought along only when missing: a membership the user holds already keeps its own `broughtAlong` value.
  const broughtAlongRows = prepared.flatMap(({ baseMembership, channelIdColumns, entity, federated }): InsertMembershipModel[] => {
    const along = organizationMembershipBroughtAlong(entity);
    if (!along) return [];
    const role = federated ? capFederationRole('organization', along.role) : along.role;
    const { organizationId } = channelIdColumns;
    return [
      {
        ...baseMembership,
        organizationId,
        tenantId: entity.tenantId,
        role,
        channelType: 'organization',
        channelId: along.channelId,
        broughtAlong: true,
      },
    ];
  });

  const targetRows: InsertMembershipModel[] = prepared.map(({ baseMembership, channelIdColumns, entity, extraFields }) => ({
    ...extraFields,
    ...baseMembership,
    tenantId: entity.tenantId,
    channelType: entity.entityType,
    channelId: entity.id,
    ...channelIdColumns,
  }));

  const [insertedTarget] = await Promise.all([
    insertMembershipRows(ctx, { values: targetRows }),
    broughtAlongRows.length ? insertMissingMembershipRows(ctx, { values: broughtAlongRows }) : Promise.resolve(),
  ]);

  if (insertedTarget.length) log.info('Memberships created', { count: insertedTarget.length });

  return insertedTarget;
};
