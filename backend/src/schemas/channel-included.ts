// review:unreviewed

import { z } from '@hono/zod-openapi';
import { type ChannelEntityType, hierarchy, recordFromKeys, roles } from 'shared';
import { membershipBaseSchema } from '#/modules/memberships/memberships-schema';
import { userMinimalBaseSchema } from '#/schemas/minimal-base';
import { appChannelCountFields } from '#/schemas/schemas.app';
import { channelToolsConfigSchema } from '#/schemas/tools-config';

/** Counts are included only when the caller has read access to every counted row, including channel members. */
const includedSchema = (entityType: ChannelEntityType) => {
  const descendants = hierarchy.getOrderedDescendants(entityType);
  const entityCountSchema = z.object(recordFromKeys(descendants, () => z.number().optional()));

  // Per product descendant, epoch ms of the latest post and the latest content update; null when never.
  const productDescendants = descendants.filter((descendant) => hierarchy.isProduct(descendant));
  const activitySchema = z.object(
    recordFromKeys(productDescendants, () => z.object({ created: z.number().nullable(), updated: z.number().nullable() }).optional()),
  );

  const countsSchema = z.object({
    // A channel's members per role and in `total`, plus its open invitations as `pending` for a reader who lists them.
    membership: z.object({ ...recordFromKeys(roles.all, () => z.number()), pending: z.number().optional(), total: z.number() }).optional(),
    entities: entityCountSchema,
    // Home-only twin of `entities` (`e:c:h:` keys): rows homed directly at the channel.
    entitiesSelf: entityCountSchema,
    activity: activitySchema,
    ...appChannelCountFields(entityType),
  });

  return z.object({
    membership: membershipBaseSchema.optional(),
    counts: countsSchema.optional(),
    members: z.array(userMinimalBaseSchema).optional(),
  });
};

// Required: the compiler lists every response builder below the organization that leaves out `inheritedToolsConfig`.
const withInheritedLayer = (included: ReturnType<typeof includedSchema>, entityType: ChannelEntityType) =>
  included.extend({
    inheritedToolsConfig: channelToolsConfigSchema(entityType).describe(
      "Merged tool configuration inherited from ancestor channels (organization first), where `hidden` IDs are unioned, the narrowest ancestor's `order` takes precedence, and this channel's own `toolsConfig` applies on top. Always sent regardless of caller read access to ancestor channels, and excluded from the `ETag`.",
    ),
  });

type ChannelIncludedSchema<T extends ChannelEntityType> = T extends 'organization'
  ? ReturnType<typeof includedSchema>
  : ReturnType<typeof withInheritedLayer>;

/** Included data attached to a channel response; channels below the organization also include `inheritedToolsConfig`. */
export const channelIncludedSchema = <T extends ChannelEntityType>(entityType: T): ChannelIncludedSchema<T> => {
  const included = includedSchema(entityType);
  // Cast: comparing `entityType` narrows the value, never `T`.
  return (entityType === 'organization' ? included : withInheritedLayer(included, entityType)) as ChannelIncludedSchema<T>;
};
