import { bigint, index, integer, jsonb, snakeCase, varchar } from 'drizzle-orm/pg-core';
import { tenantPolicy } from '#/db/rls-helpers';
import { channelRelationColumns, channelRelationConstraints } from '#/db/utils/channel-relation-columns';
import { maxLength } from '#/db/utils/constraints';
import { organizationForeignKey } from '#/db/utils/organization-foreign-key';
import { productColumns, productIndexes } from '#/db/utils/product-columns';
import { isoTimestamp } from '#/db/utils/timestamp-columns';
import type { BundleScope, BundleVolumeState } from '#/modules/bundle/bundle-schema';

const bundleStatuses = ['draft', 'building', 'ready', 'failed'] as const;

/** `starting` while its start holds the claim and creates the packing job; a second start meanwhile is refused. */
export const bundleVolumeStates = ['pending', 'starting', 'uploading', 'stored', 'failed'] as const;

/** Why a volume, and with it its bundle, failed: the first volume that failed names the bundle's. */
export const bundleFailures = ['packing_failed', 'upload_aborted', 'canceled', 'timeout', 'zip_missing'] as const;

/** A volume before its start, and again once a start that created no Assembly gives it back. */
export const pendingVolume: BundleVolumeState = {
  state: 'pending',
  fileCount: 0,
  textCount: 0,
  filesMissing: 0,
  bytes: 0,
  failure: null,
  startedAt: null,
};

/**
 * The packing job of one volume, known to the server alone: whoever holds its status URL reads every signed file link.
 * A start writes the token's hash as its claim before it creates the job, and the job's fields once it holds it.
 */
export interface BundleAssembly {
  /** `hashToken` of the token in the volume's callback URL. */
  tokenHash: string;
  startedAt: string;
  assemblyId?: string;
  statusUrl?: string;
  tusUrl?: string;
}

/** An export as stored: its zips in the private bucket, packed by one Transloadit Assembly per volume. Read by its creator alone. */
export const bundlesTable = snakeCase.table(
  'bundles',
  {
    ...productColumns('bundle'),
    status: varchar({ enum: bundleStatuses }).notNull().default('draft'),
    scope: jsonb().$type<BundleScope>().notNull(),
    volumes: jsonb().$type<BundleVolumeState[]>().notNull(),
    /** By volume number. */
    assemblies: jsonb().$type<Record<string, BundleAssembly>>().notNull().default({}),
    bucketName: varchar({ length: maxLength.field }).notNull(),
    /** The stored-file cleanup reads it. */
    keys: jsonb().$type<Record<string, string>>().notNull().default({}),
    fileCount: integer().notNull().default(0),
    filesMissing: integer().notNull().default(0),
    totalBytes: bigint({ mode: 'number' }).notNull().default(0),
    readyAt: isoTimestamp(),
    expiresAt: isoTimestamp(),
    failure: varchar({ enum: bundleFailures }),
    ...channelRelationColumns('bundle'),
  },
  (table) => [
    ...productIndexes('bundles', table),
    // The list's default order, read backward: `.desc()` would emit NULLS LAST, which an `ORDER BY ... DESC` cannot use.
    index('bundles_organization_id_created_at_index').on(table.organizationId, table.createdAt, table.id),
    ...channelRelationConstraints('bundles', table, 'bundle'),
    organizationForeignKey(table),
    tenantPolicy('bundles', table),
  ],
);

export type BundleModel = typeof bundlesTable.$inferSelect;
export type InsertBundleModel = typeof bundlesTable.$inferInsert;
