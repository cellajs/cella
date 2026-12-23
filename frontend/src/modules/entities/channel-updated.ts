// review:unreviewed

import type { StreamSignal } from 'sdk';
import { invalidateChannelList, invalidateChannelsInside } from '~/modules/entities/channel-caches';
import { spreadMoment } from '~/query/sync/fetch-prioritizer';

/** How long a refresh waits for more signals: an archive sends a signal per changed channel, in one burst. */
const burstMs = 100;

interface PendingRefresh {
  /** Identified by their own update, or by a missed signal that may be about anything in them. */
  organizationIds: Set<string>;
  /** Channels below the organization. */
  channelIds: Set<string>;
  timer?: ReturnType<typeof setTimeout>;
}

const pendingRefresh = (): PendingRefresh => ({ organizationIds: new Set(), channelIds: new Set() });
const afterBurst = pendingRefresh();
const atSlot = pendingRefresh();

function refresh(pending: PendingRefresh): void {
  pending.timer = undefined;
  if (pending.organizationIds.size) invalidateChannelList('organization');
  invalidateChannelsInside(...pending.organizationIds, ...pending.channelIds);
  pending.organizationIds.clear();
  pending.channelIds.clear();
}

/** An organization's own update reaches all its readers at once: each refreshes at its slot in `jitterWindow`. */
export function handleChannelUpdated({ organizationId, subjectId, jitterWindow }: StreamSignal): void {
  if (!organizationId) return;
  const windowMs = subjectId === organizationId ? (jitterWindow ?? 0) : 0;
  const pending = windowMs > 0 ? atSlot : afterBurst;
  if (subjectId && subjectId !== organizationId) pending.channelIds.add(subjectId);
  else pending.organizationIds.add(organizationId);
  pending.timer ??= setTimeout(() => refresh(pending), Math.max(burstMs, spreadMoment(`channel.updated:${organizationId}`, windowMs)));
}
