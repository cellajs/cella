// review:unreviewed

import { type ActivityAction, type EntityHierarchy, type EntityType, hierarchy, type ResourceType } from 'shared';
import type { StreamSignalType } from 'shared/sync/stream-signal-types';

/** A signal whose counter moves with the changes of a captured table. */
export interface DurableSignal {
  type: StreamSignalType;
  /** Actions that move the counter; every action when absent. */
  actions?: ActivityAction[];
  /** The live signal identifies the changed channel row and goes to that channel's readers; else to the organization's. */
  identifiesRow?: boolean;
  /** The live signal identifies the channel of the changed membership or invitation and goes to those who may read its people. */
  identifiesChannel?: boolean;
}

const tableSignals: Partial<Record<EntityType | ResourceType, DurableSignal[]>> = {
  membership: [{ type: 'membership.changed', identifiesChannel: true }],
  // Member lists show invitations, which are memberships not yet accepted.
  invitation: [{ type: 'membership.changed', identifiesChannel: true }],
};

/**
 * CDC sends no change for rows a channel delete cascades to: this signal tells readers to drop the subtree.
 * An organization's delete sends none. A channel deleted with an ancestor sends its own and moves no counter.
 */
const channelDeleted: DurableSignal = { type: 'channel.deleted', actions: ['delete'], identifiesRow: true };

/** Tells a channel's readers that its row changed: its name, archive state or tools, which inner channels inherit. */
const channelUpdated: DurableSignal = { type: 'channel.updated', actions: ['update'], identifiesRow: true };

/**
 * The durable signals a change moves; catchup runs a client's handler once more, also after a live signal it handled.
 * CDC imports this file: nothing of the API may be imported here.
 * @returns An empty list for a table without durable signals.
 */
export function durableSignalsOf(table: EntityType | ResourceType, action: ActivityAction, h: EntityHierarchy = hierarchy): DurableSignal[] {
  const channelSignals = h.isChannel(table) ? (table === 'organization' ? [channelUpdated] : [channelDeleted, channelUpdated]) : [];
  const declared = [...(tableSignals[table] ?? []), ...channelSignals];
  return declared.filter(({ actions }) => !actions || actions.includes(action));
}
