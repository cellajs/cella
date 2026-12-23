// review:unreviewed

import { z } from '@hono/zod-openapi';
import { bundleLimits } from 'shared/bundle/limits';
import { schemaTags } from '#/core/openapi-helpers';
import { evolutionContract } from '#/core/schema-evolution/evolution-contract';
import { createSelectSchema, describeFields } from '#/db/utils/drizzle-schema';
import type { UnservedColumnsOf } from '#/db/utils/served-columns';
import type { WithActorRefs } from '#/modules/actors/actor-refs';
import { type BundleModel, bundleFailures, bundlesTable, bundleVolumeStatuses } from '#/modules/bundle/bundle-db';
import { mockBundleResponse } from '#/modules/bundle/bundle-mocks';
import {
  channelEntityTypeSchema,
  maxLength,
  orderByQuerySchema,
  organizationParamSchema,
  productListQuerySchema,
  stxBaseSchema,
  validIdSchema,
  validNameSchema,
  validUuidSchema,
} from '#/schemas';
import { auditShape, tombstoneShape } from '#/schemas/entity-base';

/** The longest path of an entry inside a bundle's zip. */
const bundlePathMaxLength = 1024;

const bundleChannelSchema = z.object({ entityType: channelEntityTypeSchema, id: validUuidSchema, name: z.string().max(maxLength.field) });
export type BundleChannel = z.infer<typeof bundleChannelSchema>;

const bundleVolumeSchema = z.object({
  status: z.enum(bundleVolumeStatuses),
  fileCount: z.number().int(),
  textCount: z.number().int(),
  filesMissing: z.number().int(),
  bytes: z.number().int(),
  failure: z.enum(bundleFailures).nullable(),
  startedAt: z.string().nullable(),
});
export type BundleVolumeState = z.infer<typeof bundleVolumeSchema>;

const bundleFieldDescriptions = {
  status: '`building` while volumes are in progress, `ready` when all volumes are stored, `failed` if any volume fails.',
  channel: 'Exported organization or channel, readable by the creator when the bundle was created.',
  volumes:
    'Ordered zip volumes where volume `n` is at index `n - 1`. `bytes` is the planned size until stored, `failure` identifies any volume error, and `startedAt` records when packing began.',
  keys: 'Object storage key for each started volume, keyed by volume number.',
  filesMissing:
    'Count of files omitted from the zips because they could not be presigned (such as unfinished uploads) or fetched during packing (such as deleted files).',
  totalBytes: 'Planned total size until the bundle is ready, then the stored size of all zips.',
  expiresAt: 'Timestamp when the bundle and its zips are deleted.',
} as const;

const refinements = { channel: bundleChannelSchema, volumes: z.array(bundleVolumeSchema), keys: z.record(z.string(), z.string()) };
const bundleSelectSchema = describeFields(createSelectSchema(bundlesTable, refinements), bundleFieldDescriptions);

export const bundleSchema = z.object({ ...bundleSelectSchema.shape, ...auditShape, ...tombstoneShape, stx: stxBaseSchema }).openapi('Bundle', {
  description:
    'Export record for downloadable zip volumes, readable only by its creator until expiration. Tracks client-composed entries and server-side packing progress.',
  example: mockBundleResponse(),
  'x-tags': schemaTags('data', 'bundles', 'cella'),
});

/** A bundle row less the columns no response carries. */
export type ServedBundle = Omit<BundleModel, UnservedColumnsOf<typeof bundlesTable>>;

/** A bundle as a write or a single read returns it: its writers as references. */
export type BundleResponse = WithActorRefs<ServedBundle>;

const bundleCreateBodySchema = z.object({
  id: validUuidSchema,
  name: validNameSchema,
  channel: bundleChannelSchema.omit({ name: true }),
  volumeCount: z.number().int().min(1).max(bundleLimits.volumesPerBundle),
  fileCount: z
    .number()
    .int()
    .min(0)
    .max(bundleLimits.filesPerVolume * bundleLimits.volumesPerBundle),
  totalBytes: z
    .number()
    .int()
    .min(0)
    .max(bundleLimits.bytesPerVolume * bundleLimits.volumesPerBundle),
});

export const bundleContract = evolutionContract.product('bundle', { createItem: bundleCreateBodySchema, fieldOps: {} });

export const bundleCreateBodyStxSchema = bundleContract.createItemSchema;

/** The path of one bundle in its organization. */
export const bundleParamSchema = organizationParamSchema.extend({ bundleId: validIdSchema });

const bundleSortKeys = bundleSelectSchema.keyof().extract(['name', 'createdAt']);

export const bundleListQuerySchema = productListQuerySchema({ orderBy: orderByQuerySchema(bundleSortKeys.options, 'createdAt desc') });

const bundleVolumeNumberSchema = z.number().int().min(1).max(bundleLimits.volumesPerBundle);

export const bundleStartVolumeBodySchema = z.object({
  volume: bundleVolumeNumberSchema,
  files: z
    .array(
      z.object({
        attachmentId: validUuidSchema,
        path: z.string().max(bundlePathMaxLength),
      }),
    )
    .max(bundleLimits.filesPerVolume),
  textCount: z.number().int().min(0).max(bundleLimits.textEntriesPerVolume),
  textBytes: z.number().int().min(0).max(bundleLimits.textBytesPerVolume),
});

export const bundleUploadTargetSchema = z.object({
  tusUrl: z.string().describe('Tus upload endpoint where the browser uploads each volume text entry.'),
  assemblyUrl: z.string().describe('Assembly URL to include in each upload `assembly_url` metadata field.'),
  bundle: bundleSchema.describe('Updated bundle state with the started volume now uploading.'),
});

export const bundleDownloadBodySchema = z.object({ volume: bundleVolumeNumberSchema });

export const bundleDownloadSchema = z.object({
  url: z.string().describe('Presigned zip download URL valid for five minutes, using a filename derived from the bundle name and volume.'),
});

/** The packer's callback form: the Assembly status as JSON text and its signature. */
export const bundleNotifyFormSchema = z.object({
  /** As sent: the signature covers these exact characters. */
  transloadit: z.string().max(1_000_000),
  signature: z.string().max(maxLength.field),
});

export const bundleNotifyQuerySchema = z.object({
  bundleId: validUuidSchema,
  volume: z.coerce.number().int().min(1).max(bundleLimits.volumesPerBundle),
  token: z.string().max(maxLength.field),
});
