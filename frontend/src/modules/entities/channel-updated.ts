import type { StreamSignal } from 'sdk';
import { invalidateChannelList, invalidateChannelsInside } from '~/modules/entities/channel-caches';
import { spreadSlot } from '~/query/sync/fetch-prioritizer';

/** How long a refresh waits for more signals: an archive sends one for each channel it changed, in one burst. */
const burstMs = 100;

/** The signals one refresh answers, by what they name. */
interface PendingRefresh {
  /** Organizations named by their own update, or by a signal catchup found missed, which may be about anything in them. */
  organizationIds: Set<string>;
  /** Channels below the organization. */
  channelIds: Set<string>;
  timer?: ReturnType<typeof setTimeout>;
}

const pendingRefresh = (): PendingRefresh => ({ organizationIds: new Set(), channelIds: new Set() });
/** The refresh after the burst wait, and the one at this client's slot in an organization's spread window. */
const afterBurst = pendingRefresh();
const atSlot = pendingRefresh();

/** Refreshes once for all it gathered: each channel list once, each channel detail once. */
function refresh(pending: PendingRefresh): void {
  pending.timer = undefined;
  if (pending.organizationIds.size) invalidateChannelList('organization');
  invalidateChannelsInside(...pending.organizationIds, ...pending.channelIds);
  pending.organizationIds.clear();
  pending.channelIds.clear();
}

/**
 * A channel the user reads was updated, by anyone, from any tab: its name, its tools, which the channels inside inherit,
 * or its archive state, which the menu, the channel's page and `useCan` read from the rows. An organization's own update
 * reaches all its readers at once, and each refreshes at its own slot in the window the signal carries. Missed while
 * away, it names no channel: the organization's lists and channels refresh.
 */
export function handleChannelUpdated({ organizationId, subjectId, spreadWindow }: StreamSignal): void {
  if (!organizationId) return;
  const windowMs = subjectId === organizationId ? (spreadWindow ?? 0) : 0;
  const pending = windowMs > 0 ? atSlot : afterBurst;
  if (subjectId && subjectId !== organizationId) pending.channelIds.add(subjectId);
  else pending.organizationIds.add(organizationId);
  pending.timer ??= setTimeout(() => refresh(pending), Math.max(burstMs, spreadSlot(`channel.updated:${organizationId}`, windowMs)));
}
