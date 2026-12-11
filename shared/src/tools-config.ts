// review status:unreviewed

import type { ChannelEntityType, EntityRole } from '../types.ts';
import type { ChannelSlot } from './placements.ts';

/** A role on a channel type, for a tool's `visibleTo`: a UI visibility condition, never data authorization. */
export type ContextRole = `${ChannelEntityType}.${EntityRole}`;

/** Per-slot arrangement a channel stores: tool ids only, never labels, renderers, or secrets. */
export interface SlotToolsConfig {
  /** Tool ids in display sequence; registered tools not listed append at their default order. */
  order?: string[];
  /** Tool ids hidden on this channel (`locked` tools are immune). */
  hidden?: string[];
}

/**
 * Per-slot tool arrangement a channel row stores; a missing slot key falls back to the channels above and `arrangements`.
 * Unknown tool ids are dropped, never widened, and a slot key the row may not store is refused at the wire.
 */
export type ToolsConfig = Partial<Record<ChannelSlot, SlotToolsConfig>>;

/**
 * Merges one slot's channel layers; a narrower layer cannot show what a broader one hides.
 * `order` lists the narrowest layer's ids first, then each broader layer's that it leaves out.
 * @param layers Broadest first.
 * @returns Undefined when no layer names an id.
 */
export function mergeSlotArrangements(...layers: (SlotToolsConfig | undefined)[]): SlotToolsConfig | undefined {
  const hidden = new Set(layers.flatMap((layer) => layer?.hidden ?? []));
  const order = new Set(layers.toReversed().flatMap((layer) => layer?.order ?? []));
  if (!hidden.size && !order.size) return undefined;
  return { order: [...order], hidden: [...hidden] };
}

/** Tab id and `$tool` route param of an LTI installation: its resource link, not `hidden`, decides if the tab shows. */
export const ltiTabId = (installationId: string) => `lti-${installationId}`;
