import type { EntityIdColumnKey, EntityType } from 'shared';
import { defaultOrder, orderGap } from 'shared/utils/display-order';
import type { DbContext } from '#/core/context';
import { AppError } from '#/core/error';
import type { ActorId } from '#/db/utils/ids';
import type { MembershipChannel } from '#/lib/module';
import { channelIdColumnsOf, menuParentOf, organizationMembershipBroughtAlong } from '#/modules/memberships/helpers/membership-helpers';
import type { MembershipBaseModel } from '#/modules/memberships/helpers/select';
import type { InsertMembershipModel, MembershipModel } from '#/modules/memberships/memberships-db';
import {
  findMaxDisplayOrders,
  insertMembershipRows,
  insertMissingMembershipRows,
  lockMembershipsOfUsers,
} from '#/modules/memberships/memberships-queries';
import { capFederationRole } from '#/permissions/federation-roles';
import { log } from '#/utils/logger';

/** Membership columns a module may set: none that identifies the membership or places it in the hierarchy. */
export type MembershipModuleColumns = Partial<
  Omit<InsertMembershipModel, 'id' | 'tenantId' | 'channelType' | 'channelId' | 'userId' | 'role' | EntityIdColumnKey<EntityType>>
>;

/**
 * A module's columns on a membership, resolved in the caller's transaction before the insert; undefined adds none.
 * Skipped for a membership whose caller gave `extraFields`.
 */
export type MembershipColumnsResolver = (
  ctx: DbContext,
  membership: { userId: string; role: InsertMembershipModel['role']; entity: MembershipChannel },
) => Promise<MembershipModuleColumns | undefined>;

const columnResolvers: MembershipColumnsResolver[] = [];

/**
 * Adds a module's columns to each membership `insertMemberships` writes; of two resolvers that set one column, the later wins.
 * @public
 */
export function registerMembershipColumns(resolve: MembershipColumnsResolver): void {
  columnResolvers.push(resolve);
}

const resolveMembershipModuleColumns = async (
  ctx: DbContext,
  { userId, role, entity }: { userId: string; role: MembershipModel['role']; entity: MembershipChannel },
) => {
  const columns: MembershipModuleColumns = {};
  for (const resolve of columnResolvers) Object.assign(columns, await resolve(ctx, { userId, role, entity }));
  return columns;
};

interface MembershipToInsert<T> {
  userId: string;
  role: MembershipModel['role'];
  entity: T;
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
 */
export const insertMemberships = async <T extends MembershipChannel>(
  ctx: DbContext,
  { items: givenItems }: { items: Array<MembershipToInsert<T>> },
): Promise<Array<MembershipBaseModel>> => {
  if (!givenItems.length) return [];

  for (const [organizationId, inOrganization] of Map.groupBy(givenItems, ({ entity }) => channelIdColumnsOf(entity).organizationId)) {
    const held = await lockMembershipsOfUsers(ctx, { userIds: inOrganization.map(({ userId }) => userId), organizationId });
    requireMenuParentMembership(inOrganization, held);
  }

  // Before the order baseline is read: a resolver may insert memberships, and this run's order continues after them.
  const items: Array<MembershipToInsert<T>> = [];
  for (const item of givenItems) {
    items.push({ ...item, extraFields: item.extraFields ?? (await resolveMembershipModuleColumns(ctx, item)) });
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

  // Inserted marked only when missing: a membership the user holds already keeps its own `broughtAlong` value.
  const broughtAlongRows = prepared.flatMap(({ baseMembership, channelIdColumns, entity, federated }): InsertMembershipModel[] => {
    const along = organizationMembershipBroughtAlong(entity, baseMembership.role);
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
