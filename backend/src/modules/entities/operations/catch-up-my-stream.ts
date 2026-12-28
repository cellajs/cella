// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { readGrants, readsWholeChannel } from 'shared';
import type { UserContext } from '#/core/context';
import { findChannelCounters, findSyncGeneration } from '#/modules/entities/entities-queries';
import { parseCounterCounts } from '#/modules/entities/helpers/parse-counter-counts';
import { jitterWindowFor, organizationTopic, streamSubscriberManager } from '#/modules/entities/stream/subscriber-manager';
import { accessFrom } from '#/permissions/access';
import type { StreamCatchupResponse, streamCatchupBodySchema } from '#/schemas';

/** Returns each declared lane the caller holds a read grant on, from its organization's counter row. */
export async function catchUpMyStreamOp(ctx: UserContext, { lanes = [] }: z.infer<typeof streamCatchupBodySchema>): Promise<StreamCatchupResponse> {
  const access = accessFrom(ctx);
  // A tenant that rejects the session now gets no organization entry.
  const organizationIds = [...new Set(ctx.var.actor.bindings.map((binding) => binding.organizationId))];

  // One read of the counter rows: a client may declare lanes on organizations the session no longer acts in.
  const channelIds = [...new Set([...organizationIds, ...lanes.map((lane) => lane.organizationId)])];
  const counterRows = channelIds.length > 0 ? await findChannelCounters(ctx, { channelIds }) : [];
  const counters = new Map(counterRows.map((row) => [row.channelId, parseCounterCounts(row.counts)]));

  const laneResults = lanes.flatMap(({ organizationId, productType }): StreamCatchupResponse['lanes'] => {
    const grants = readGrants(access, productType, organizationId);
    if (grants.length === 0) return [];

    const counts = counters.get(organizationId);
    // A move inside the organization never takes a row from a caller who reads the whole organization.
    const lastMoveSeq = readsWholeChannel(grants, { organization: organizationId }) ? undefined : counts?.lastMoves[productType];
    return [{ organizationId, productType, frontier: counts?.frontiers[productType], lastMoveSeq }];
  });

  const generation = await findSyncGeneration(ctx);

  const organizations: StreamCatchupResponse['organizations'] = {};
  for (const organizationId of organizationIds) {
    organizations[organizationId] = {
      signals: counters.get(organizationId)?.signals ?? {},
      // A reader back online refetches with the organization's other open streams.
      jitterWindow: jitterWindowFor(streamSubscriberManager.topicSize(organizationTopic(organizationId))),
    };
  }

  return { organizations, lanes: laneResults, generation };
}
