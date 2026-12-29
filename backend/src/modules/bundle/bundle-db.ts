// review:unreviewed

import { bigint, integer, jsonb, varchar } from 'drizzle-orm/pg-core';
import { tenantPolicy } from '#/db/rls-helpers';
import { channelRelationColumns, channelRelationConstraints } from '#/db/utils/channel-relation-columns';
import { maxLength } from '#/db/utils/constraints';
import { defineTable } from '#/db/utils/define-table';
import { productColumns, productIndexes } from '#/db/utils/product-columns';
import { isoTimestamp } from '#/db/utils/timestamp-columns';
import type { BundleChannel, BundleVolumeState } from '#/modules/bundle/bundle-schema';
import type { CreatedAssembly } from '#/modules/bundle/helpers/bundle-assembly';

const bundleStatuses = ['building', 'ready', 'failed'] as const;

/** `starting` while a start holds the claim and creates the Assembly; a second start meanwhile is rejected. */
export const bundleVolumeStatuses = ['pending', 'starting', 'uploading', 'stored', 'failed'] as const;

/** Why a volume failed. */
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
export interface BundleAssembly extends CreatedAssembly {
  /** `hashToken` of the token in the volume's callback URL. */
  tokenHash: string;
}

/** An export, packed by one Transloadit Assembly per volume into the private bucket; only its creator reads it. */
export const bundlesTable = defineTable(
  'bundles',
  {
    ...productColumns('bundle'),
    status: varchar({ enum: bundleStatuses }).notNull().default('building'),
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
    expiresAt: isoTimestamp(),
    ...channelRelationColumns('bundle'),
  },
  (table) => [...productIndexes('bundles', table), ...channelRelationConstraints('bundles', table, 'bundle'), tenantPolicy('bundles', table)],
);

export type BundleModel = typeof bundlesTable.$inferSelect;
export type InsertBundleModel = typeof bundlesTable.$inferInsert;
