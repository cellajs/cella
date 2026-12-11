// review status:unreviewed

import { z } from '@hono/zod-openapi';
import type { EntityHierarchy } from 'shared';
import { storableSlots } from 'shared/placements';
import { ltiTabId, type ToolsConfig } from 'shared/tools-config';
import { maxLength } from '#/db/utils/constraints';

// More than any slot holds: its tools plus the LTI tabs placed in the channel.
const toolIdsSchema = z.array(z.string().max(maxLength.field)).max(100);

const slotToolsConfigSchema = z.object({
  order: toolIdsSchema
    .describe(`Tool and tab ids in display order; in a tabs slot, \`${ltiTabId('{installationId}')}\` names an LTI tool's placed tab`)
    .optional(),
  hidden: toolIdsSchema
    .describe("Tool and tab ids the channel hides; an LTI tool's tab is switched off on its resource link, and its id here is ignored")
    .optional(),
});

/** Per-slot tool arrangement of a channel row of `entityType`; a slot of a type above or beside the row is refused. */
export const channelToolsConfigSchema = (entityType: string, entityHierarchy?: EntityHierarchy): z.ZodType<ToolsConfig> =>
  z.partialRecord(z.enum(storableSlots(entityType, entityHierarchy)), slotToolsConfigSchema);
