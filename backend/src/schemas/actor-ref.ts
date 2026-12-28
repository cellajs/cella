// review:unreviewed

import { z } from '@hono/zod-openapi';
import { schemaTags } from '#/core/schema-tags';
import { actorKinds } from '#/modules/actors/actors-db';
import { mockActorRef } from '#/schemas/entity-base-mocks';

/** Actor reference used by `createdBy`, `updatedBy`, and `deletedBy` for both user and service account actors. */
export const actorRefSchema = z
  .object({
    id: z.string(),
    kind: z.enum(actorKinds),
    name: z.string(),
    /** A user's profile slug; a service account has no profile. */
    slug: z.string().nullable(),
    thumbnailUrl: z.string().nullable(),
  })
  .openapi('ActorRef', {
    description:
      'Reference to the user or service account that created, updated, or deleted a row, containing the ID, kind, name, and avatar fields needed to render an actor cell. Embedded in `createdBy`, `updatedBy`, and `deletedBy`, or `null` if the actor no longer exists.',
    example: mockActorRef(),
    'x-tags': schemaTags('embedded', 'actors', 'cella'),
  });

/** A union because zod-to-openapi emits a contradictory `allOf` for `.nullable()` refs. */
export const nullableActorRefSchema = z.union([actorRefSchema, z.null()]);

export type ActorRef = z.infer<typeof actorRefSchema>;
