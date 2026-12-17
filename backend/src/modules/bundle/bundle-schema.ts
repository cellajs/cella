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
  productListQuerySchema,
  stxBaseSchema,
  tenantOrgParamSchema,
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
  status: '`building` until its volumes settle, `ready` once every volume is stored, `failed` once one is not.',
  channel: 'What was exported: the organization or one of its channels, which its creator could read when the bundle was made.',
  volumes:
    'One zip each, in order: volume `n` is index `n - 1`. `bytes` is the planned size until the zip is stored, then its stored size; `failure` names why that volume failed, and `startedAt` when its start began.',
  keys: 'Object key of each started volume, by volume number.',
  filesMissing:
    'Files left out of the zips: one the server could not sign, such as a file not uploaded yet, or the packer could not fetch, such as one deleted meanwhile.',
  totalBytes: 'The planned size until the bundle is ready, then the stored size of its zips.',
  expiresAt: 'When the bundle and its zips are deleted.',
} as const;

const refinements = { channel: bundleChannelSchema, volumes: z.array(bundleVolumeSchema), keys: z.record(z.string(), z.string()) };
const bundleSelectSchema = describeFields(createSelectSchema(bundlesTable, refinements), bundleFieldDescriptions);

export const bundleSchema = z.object({ ...bundleSelectSchema.shape, ...auditShape, ...tombstoneShape, stx: stxBaseSchema }).openapi('Bundle', {
  description:
    "The record of an export: zips its creator downloads for a few days. Only its creator reads it. The browser composes the entries, the server packs each volume's files without passing them through the API, and the row tells how far that got.",
  example: mockBundleResponse(),
  'x-tags': schemaTags('data', 'bundles', 'cella'),
});

/** A bundle row less the columns no response carries. */
export type ServedBundle = Omit<BundleModel, UnservedColumnsOf<typeof bundlesTable>>;

/** A bundle as a write or a single read answers it: its writers as references. */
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

export const bundleContract = evolutionContract.product('bundle', { createItem: bundleCreateBodySchema, updateOps: {} });

export const bundleCreateBodyStxSchema = bundleContract.createItemSchema;

/** The path of one bundle in its organization. */
export const bundleParamSchema = tenantOrgParamSchema.extend({ bundleId: validIdSchema });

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
  tusUrl: z.string().describe("Where the browser uploads the volume's text entries with tus, one upload each."),
  assemblyUrl: z.string().describe('The Assembly that takes them: each upload names it in its `assembly_url` metadata.'),
  bundle: bundleSchema.describe('The bundle as the start left it, its volume uploading.'),
});

export const bundleDownloadBodySchema = z.object({ volume: bundleVolumeNumberSchema });

export const bundleDownloadSchema = z.object({
  url: z.string().describe('A URL to the zip, valid for five minutes, that saves it under a name made from the bundle name and the volume.'),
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
