// review:reviewed

import { hierarchy } from '../../config/config.default.ts';
import type { ChannelEntityType, EntityIdColumnKey, EntityType } from '../../types.ts';
import { entityIdColumnKey, entityIdColumnName } from '../config-builder/entity-id-column.ts';

export interface TestChannelColumn {
  channelType: ChannelEntityType;
  id: string;
  idKey: EntityIdColumnKey<ChannelEntityType>;
  columnName: string;
}

export interface TestChannelRow {
  channelType: ChannelEntityType;
  id: string;
  /** Every ancestor id column this row must carry (deep hierarchies keep them all NOT NULL). */
  ancestorColumns: TestChannelColumn[];
}

export interface TestEntityHierarchyPlan {
  entityType: EntityType;
  channelIdsByType: Partial<Record<ChannelEntityType, string>>;
  channelIdColumns: Record<string, string>;
  sqlChannelColumns: TestChannelColumn[];
  seedChannelRows: TestChannelRow[];
}

export interface BuildTestEntityHierarchyPlanOptions {
  entityType: EntityType;
  organizationId: string;
  makeChannelId?: (channelType: ChannelEntityType, index: number) => string;
}

/**
 * The channels a test row of `entityType` needs, seeded organization-first, and the id columns the row carries.
 * @throws Error when a channel below the organization is needed and `makeChannelId` is absent.
 */
export const buildTestEntityHierarchyPlan = ({
  entityType,
  organizationId,
  makeChannelId,
}: BuildTestEntityHierarchyPlanOptions): TestEntityHierarchyPlan => {
  const ancestors = hierarchy.getOrderedAncestors(entityType);
  const channelIdsByType: Partial<Record<ChannelEntityType, string>> = {};
  // A parameter keeps the type wide: in an organization-only app, `channelType` narrows to `never` past its branch.
  const setChannelId = (channelType: ChannelEntityType, id: string) => {
    channelIdsByType[channelType] = id;
  };
  const channelColumn = (channelType: ChannelEntityType, id: string): TestChannelColumn => {
    return { channelType, id, idKey: entityIdColumnKey(channelType), columnName: entityIdColumnName(channelType) };
  };
  const seedChannelRows: TestChannelRow[] = [];
  let generatedIndex = 0;

  for (const channelType of [...ancestors].reverse()) {
    if (channelType === 'organization') {
      setChannelId(channelType, organizationId);
      continue;
    }

    if (!makeChannelId) {
      throw new Error(`Cannot seed ${channelType}: makeChannelId is required for sub-organization ancestors`);
    }

    const id = makeChannelId(channelType, generatedIndex++);
    setChannelId(channelType, id);

    // Rows are seeded organization-first; every ancestor id is already populated.
    const ancestorColumns: TestChannelColumn[] = [];
    for (let cursor: ChannelEntityType | null = hierarchy.getParent(channelType); cursor; ) {
      const ancestorId = channelIdsByType[cursor];
      if (!ancestorId) throw new Error(`Cannot seed ${channelType}: missing ancestor channel id for ${cursor}`);
      ancestorColumns.push(channelColumn(cursor, ancestorId));
      cursor = hierarchy.getParent(cursor);
    }
    seedChannelRows.push({ channelType, id, ancestorColumns });
  }

  const sqlChannelColumns = ancestors.map((channelType) => {
    const id = channelIdsByType[channelType];
    if (!id) throw new Error(`Missing channel id for ${channelType}`);
    return channelColumn(channelType, id);
  });

  return {
    entityType,
    channelIdsByType,
    channelIdColumns: Object.fromEntries(sqlChannelColumns.map(({ idKey, id }) => [idKey, id])),
    sqlChannelColumns,
    seedChannelRows,
  };
};

/**
 * The channels a row needs when it homes at its deepest strict ancestor: that ancestor and every channel above it.
 * @param ancestors - The row's ancestor types, deepest first.
 */
export const channelsDownToStrictHome = <T extends string>(ancestors: readonly T[], nullable: readonly T[]): T[] => {
  const deepestStrict = ancestors.findIndex((type) => !nullable.includes(type));
  return deepestStrict === -1 ? [] : ancestors.slice(deepestStrict);
};

/** `plan` with the row homed at its deepest strict ancestor, which every app's hierarchy allows as a home. */
export const toStrictHomePlan = (plan: TestEntityHierarchyPlan): TestEntityHierarchyPlan => {
  const needed = channelsDownToStrictHome<ChannelEntityType>(
    hierarchy.getOrderedAncestors(plan.entityType),
    hierarchy.getNullableAncestors(plan.entityType),
  );
  const sqlChannelColumns = plan.sqlChannelColumns.filter((column) => needed.includes(column.channelType));
  return {
    ...plan,
    channelIdsByType: Object.fromEntries(sqlChannelColumns.map(({ channelType, id }) => [channelType, id])),
    channelIdColumns: Object.fromEntries(sqlChannelColumns.map(({ idKey, id }) => [idKey, id])),
    sqlChannelColumns,
    seedChannelRows: plan.seedChannelRows.filter((row) => needed.includes(row.channelType)),
  };
};
