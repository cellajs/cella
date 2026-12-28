// review:reviewed by:flipvanhaaren (2026-12-13, e1bf0da7)

import { type BenchPool, type BenchSeed, insertSeedRows } from '@cellajs/cli/bench';
import { getTableName } from 'drizzle-orm';
import { buildTestEntityHierarchyPlan, type TestEntityHierarchyPlan, toStrictHomePlan } from 'shared/testing/test-entity-hierarchy';
import { buildInsertableProduct } from '#/mocks';
import { getEntityTable } from '#/tables';
import { attachmentId, benchIdsWhere, benchOrgId, benchUuid, totalAttachments, totalUsers, userId } from './ids';

/** The channels the hierarchy requires above a bench attachment, row `n` of each type; the `home:` name keeps them apart from an app's own seeded channels. */
export const attachmentHome = (organizationId: string, n: number) =>
  toStrictHomePlan(buildTestEntityHierarchyPlan({ entityType: 'attachment', organizationId, makeChannelId: (type) => benchUuid(`home:${type}`, n) }));

/** Where the attachments of the first bench organization live. */
export const benchHome = attachmentHome(benchOrgId, 0);

/** Inserts the channel rows of `home`, organization-first, with the columns every channel table has. */
export async function insertHomeChannels(pool: BenchPool, home: TestEntityHierarchyPlan, now: string): Promise<void> {
  for (const row of home.seedChannelRows) {
    const ancestorIds = Object.fromEntries(row.ancestorColumns.map((column) => [column.idKey, column.id]));
    await insertSeedRows(pool, getTableName(getEntityTable(row.channelType)), [
      {
        id: row.id,
        entityType: row.channelType,
        name: `Load Test ${row.channelType}`,
        slug: `xbench-${row.channelType}-${row.id.slice(-12)}`,
        createdBy: userId(0),
        createdAt: now,
        ...ancestorIds,
      },
    ]);
  }
}

/** The seeded row of bench attachment `index` in `home`; the pattern an app's own product seed copies. */
export const loadtestAttachment = (index: number, home = benchHome) =>
  buildInsertableProduct(
    'attachment',
    {
      id: attachmentId(index),
      name: `Load Test Attachment ${index}`,
      filename: `xbench-file-${index}.pdf`,
      contentType: 'application/pdf',
      size: 1024,
      keys: { original: `uploads/xbench/${attachmentId(index)}/xbench-file-${index}.pdf` },
      ...home.channelIdColumns,
      createdBy: userId(index % totalUsers),
      updatedBy: userId(index % totalUsers),
    },
    `attachment:loadtest:${index}`,
  );

export default [
  ...(benchHome.seedChannelRows.length > 0
    ? [
        {
          kind: 'custom',
          name: 'attachment home',
          order: 65,
          cleanup: async ({ client }) => {
            for (const { channelType } of benchHome.seedChannelRows)
              await client.query(`DELETE FROM "${getTableName(getEntityTable(channelType))}" WHERE ${benchIdsWhere}`);
          },
          seed: ({ pool, now }) => insertHomeChannels(pool, benchHome, now),
        } satisfies BenchSeed,
      ]
    : []),
  {
    table: 'attachments',
    order: 70,
    cleanupWhere: benchIdsWhere,
    rows: ({ now }) => Array.from({ length: totalAttachments }, (_, i) => ({ ...loadtestAttachment(i), createdAt: now, seq: 0 })),
  },
] satisfies BenchSeed[];
