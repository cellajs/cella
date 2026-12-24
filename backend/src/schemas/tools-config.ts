// review:unreviewed

import { z } from '@hono/zod-openapi';
import type { EntityHierarchy } from 'shared';
import { storableSlots } from 'shared/placements';
import { ltiTabId, type ToolsConfig } from 'shared/tools-config';
import { maxLength } from '#/db/utils/constraints';

// More than any slot holds: its tools plus the LTI tabs placed in the channel.
const toolIdsSchema = z.array(z.string().max(maxLength.field)).max(100);

const slotToolsConfigSchema = z.object({
  order: toolIdsSchema
    .describe(`Tool and tab IDs in display order. In a tabs slot, \`${ltiTabId('{installationId}')}\` identifies a placed LTI tool tab.`)
    .optional(),
  hidden: toolIdsSchema
    .describe('Tool and tab IDs hidden in this channel. LTI tool tabs are disabled on their resource link instead, and their IDs here are ignored.')
    .optional(),
  dialogs: toolIdsSchema
    .describe(
      'Tab IDs that open in a dialog over the tab on screen; only a tabs slot reads them. The narrowest channel that stores a list replaces the lists above it and the app default.',
    )
    .optional(),
});

/** Per-slot tool configuration for a channel of `entityType`; slots belonging to ancestor or sibling types are rejected. */
export const channelToolsConfigSchema = (entityType: string, entityHierarchy?: EntityHierarchy): z.ZodType<ToolsConfig> =>
  z.partialRecord(z.enum(storableSlots(entityType, entityHierarchy)), slotToolsConfigSchema);
