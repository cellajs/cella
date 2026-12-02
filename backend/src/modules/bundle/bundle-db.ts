import { bigint, index, integer, jsonb, snakeCase, varchar } from 'drizzle-orm/pg-core';
import type { ChannelEntityType } from 'shared';
import { tenantPolicy } from '#/db/rls-helpers';
import { channelRelationColumns, channelRelationConstraints } from '#/db/utils/channel-relation-columns';
import { maxLength } from '#/db/utils/constraints';
import { organizationForeignKey } from '#/db/utils/organization-foreign-key';
import { productColumns, productIndexes } from '#/db/utils/product-columns';
import { isoTimestamp } from '#/db/utils/timestamp-columns';

const bundleStatuses = ['draft', 'building', 'ready', 'failed'] as const;
export type BundleStatus = (typeof bundleStatuses)[number];

/** `starting` while its start holds the claim and creates the packing job; a second start meanwhile is refused. */
export const bundleVolumeStates = ['pending', 'starting', 'uploading', 'stored', 'failed'] as const;

/** Why a volume, and with it its bundle, failed: the first volume that failed names the bundle's. */
export const bundleFailures = ['packing_failed', 'upload_aborted', 'canceled', 'timeout', 'zip_missing'] as const;
export type BundleFailure = (typeof bundleFailures)[number];

/** What was exported: the organization or one of its channels, which the caller read when the bundle was made. */
export interface BundleScope {
  entityType: ChannelEntityType;
  id: string;
  name: string;
}

/** One zip of a bundle as its creator sees it. */
export interface BundleVolumeState {
  state: (typeof bundleVolumeStates)[number];
  fileCount: number;
  textCount: number;
  filesMissing: number;
  /** The files and text planned while not stored; the stored zip's size, from the bucket, once stored. */
  bytes: number;
  failure: BundleFailure | null;
  /** When its start claimed it; null while pending. */
  startedAt: string | null;
}

/**
 * The packing job of one volume, known to the server alone: whoever holds its status URL reads every signed file link.
 * A start writes the token's hash as its claim before it creates the job, and the job's fields once it holds it.
 */
export interface BundleAssembly {
  /** `hashToken` of the token in the volume's notification URL. */
  tokenHash: string;
  startedAt: string;
  assemblyId?: string;
  statusUrl?: string;
  tusUrl?: string;
}

/** A bundle's archive: its zips in the private bucket, packed by one Transloadit Assembly per volume. Read by its creator alone. */
export const bundlesTable = snakeCase.table(
  'bundles',
  {
    ...productColumns('bundle'),
    status: varchar({ enum: bundleStatuses }).notNull().default('draft'),
    scope: jsonb().$type<BundleScope>().notNull(),
    /** Index `n - 1` is volume `n`. */
    volumes: jsonb().$type<BundleVolumeState[]>().notNull(),
    /** By volume number; a secret column. */
    assemblies: jsonb().$type<Record<string, BundleAssembly>>().notNull().default({}),
    bucketName: varchar({ length: maxLength.field }).notNull(),
    /** Object key of each volume's zip by volume number, set when the volume starts: the stored-file cleanup reads it. */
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
