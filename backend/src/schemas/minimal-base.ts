// review status:unreviewed

import { z } from '@hono/zod-openapi';
import { schemaTags } from '#/core/openapi-helpers';
import { channelEntityTypeSchema } from '#/schemas/common-schemas';
import { mockUserMinimalBase } from '#/schemas/entity-base-mocks';
import { pick } from '#/utils/pick';

const minimalBaseFieldsSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  thumbnailUrl: z.string().nullable(),
});

const minimalBaseKeys = minimalBaseFieldsSchema.keyof().options;

type MinimalBaseKey = (typeof minimalBaseKeys)[number];

/** The fields that render an entity cell (avatar, name, link), discriminated by a literal `entityType`. */
export const minimalBaseSchema = <T extends string>(entityType: T) => minimalBaseFieldsSchema.extend({ entityType: z.literal(entityType) });

/** A minimal reference to a channel of any type. */
export const channelMinimalBaseSchema = minimalBaseFieldsSchema.extend({ entityType: channelEntityTypeSchema });

export type ChannelMinimalBase = z.infer<typeof channelMinimalBaseSchema>;

/** The minimal columns of a table or subquery; `entityType` is no column: `toMinimalBase` adds it. */
export const minimalBaseColumns = <T extends Record<MinimalBaseKey, unknown>>(columns: T) => pick(columns, minimalBaseKeys);

/** A minimal reference to an entity of `entityType`; a whole row passed in comes out with the minimal fields only. */
export const toMinimalBase = <T extends string>(entityType: T, row: z.infer<typeof minimalBaseFieldsSchema>) => ({
  ...pick(row, minimalBaseKeys),
  entityType,
});

/** Minimal user schema for references. */
export const userMinimalBaseSchema = minimalBaseSchema('user').openapi('UserMinimalBase', {
  description:
    'The smallest user shape: id, name, slug and avatar. Embedded wherever a response names a user: a member list, the actor of a notification. A row names its writers as `ActorRef`.',
  example: mockUserMinimalBase(),
  'x-tags': schemaTags('embedded', 'users', 'cella'),
});

export type UserMinimalBase = z.infer<typeof userMinimalBaseSchema>;

/** A union because zod-to-openapi emits a contradictory `allOf` for `.nullable()` refs. */
export const nullableUserMinimalBaseSchema = z.union([userMinimalBaseSchema, z.null()]);
