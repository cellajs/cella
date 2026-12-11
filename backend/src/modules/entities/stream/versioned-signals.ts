// review status:unreviewed

import { type ActivityAction, type EntityHierarchy, type EntityType, hierarchy, type ResourceType } from 'shared';
import type { StreamSignalType } from 'shared/sync/stream-signal-types';

/** A signal whose version moves with the changes of a tracked table. */
export interface VersionedSignal {
  type: StreamSignalType;
  /** Actions that move the version; every action when absent. */
  actions?: ActivityAction[];
  /** The live signal names the changed channel row and goes to that channel's readers; else to the organization's. */
  namesRow?: boolean;
}

const tableSignals: Partial<Record<EntityType | ResourceType, VersionedSignal[]>> = {
  membership: [{ type: 'membership.changed' }],
  // Member lists show invitations, which are memberships not yet accepted.
  invitation: [{ type: 'membership.changed' }],
};

/**
 * CDC sends no change for rows a channel delete cascades to: this signal tells readers to drop the subtree.
 * An organization's delete sends none, and neither does a channel deleted with an ancestor (`flushSignals`).
 */
const channelDeleted: VersionedSignal = { type: 'channel.deleted', actions: ['delete'], namesRow: true };

/** Tells a channel's readers that its row changed: its name, archive state or tools, which inner channels inherit. */
const channelUpdated: VersionedSignal = { type: 'channel.updated', actions: ['update'], namesRow: true };

/**
 * The versioned signals a change moves; via catchup, a client that missed the live signal still runs its handler once.
 * CDC imports this file: nothing of the API may be imported here.
 * @returns An empty list for a table without versioned signals.
 */
export function versionedSignalsOf(table: EntityType | ResourceType, action: ActivityAction, h: EntityHierarchy = hierarchy): VersionedSignal[] {
  const channelSignals = h.isChannel(table) ? (table === 'organization' ? [channelUpdated] : [channelDeleted, channelUpdated]) : [];
  const declared = [...(tableSignals[table] ?? []), ...channelSignals];
  return declared.filter(({ actions }) => !actions || actions.includes(action));
}
