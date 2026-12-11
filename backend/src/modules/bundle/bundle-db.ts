// review status:unreviewed

import { bigint, index, integer, jsonb, snakeCase, varchar } from 'drizzle-orm/pg-core';
import { tenantPolicy } from '#/db/rls-helpers';
import { channelRelationColumns, channelRelationConstraints } from '#/db/utils/channel-relation-columns';
import { maxLength } from '#/db/utils/constraints';
import { organizationForeignKey } from '#/db/utils/organization-foreign-key';
import { productColumns, productIndexes } from '#/db/utils/product-columns';
import { isoTimestamp } from '#/db/utils/timestamp-columns';
import type { BundleChannel, BundleVolumeState } from '#/modules/bundle/bundle-schema';

const bundleStatuses = ['pending', 'building', 'ready', 'failed'] as const;

/** `starting` while a start holds the claim and creates the Assembly; a second start meanwhile is refused. */
export const bundleVolumeStatuses = ['pending', 'starting', 'uploading', 'stored', 'failed'] as const;

/** Why a volume failed; the bundle keeps the failure of its first volume that failed. */
export const bundleFailures = ['packing_failed', 'upload_aborted', 'canceled', 'timeout', 'zip_missing'] as const;

/** A volume before its start, and again after a start that created no Assembly releases its claim. */
export const pendingVolume: BundleVolumeState = {
  status: 'pending',
  fileCount: 0,
  textCount: 0,
  filesMissing: 0,
  bytes: 0,
  failure: null,
  startedAt: null,
};

/** One volume's Assembly, never served: whoever holds its status URL reads every signed file URL. */
export interface BundleAssembly {
  /** `hashToken` of the token in the volume's callback URL. */
  tokenHash: string;
  startedAt: string;
  assemblyId?: string;
  statusUrl?: string;
  tusUrl?: string;
}

/** An export, packed by one Transloadit Assembly per volume into the private bucket; only its creator reads it. */
export const bundlesTable = snakeCase.table(
  'bundles',
  {
    ...productColumns('bundle'),
    status: varchar({ enum: bundleStatuses }).notNull().default('pending'),
    channel: jsonb().$type<BundleChannel>().notNull(),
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
    // The list's default order, read backward: `.desc()` emits NULLS LAST, which `ORDER BY ... DESC` cannot use.
    index('bundles_organization_id_created_at_index').on(table.organizationId, table.createdAt, table.id),
    ...channelRelationConstraints('bundles', table, 'bundle'),
    organizationForeignKey(table),
    tenantPolicy('bundles', table),
  ],
);

export type BundleModel = typeof bundlesTable.$inferSelect;
export type InsertBundleModel = typeof bundlesTable.$inferInsert;
