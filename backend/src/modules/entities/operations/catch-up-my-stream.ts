// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { readGrants } from 'shared';
import type { UserContext } from '#/core/context';
import { findChannelCounters, findSyncGeneration } from '#/modules/entities/entities-queries';
import { parseCounterCounts } from '#/modules/entities/helpers/parse-counter-counts';
import { buildPropagationHints } from '#/modules/entities/operations/propagation-hints';
import { computeJitterWindow } from '#/modules/entities/stream/subscriber-manager';
import { accessFrom } from '#/permissions/access';
import { laneStatus } from '#/permissions/lane-status';
import type { StreamCatchupResponse, streamCatchupBodySchema } from '#/schemas';

/** Returns each declared lane from its organization's counter row; only an `ok` lane carries the frontier. */
export async function catchUpMyStreamOp(ctx: UserContext, { lanes = [] }: z.infer<typeof streamCatchupBodySchema>): Promise<StreamCatchupResponse> {
  const access = accessFrom(ctx);
  // A tenant that rejects the session now gets no organization entry.
  const organizationIds = [...new Set(ctx.var.actor.bindings.map((binding) => binding.organizationId))];

  // One read of the counter rows: a client may declare lanes on organizations the session no longer acts in.
  const channelIds = [...new Set([...organizationIds, ...lanes.map((lane) => lane.organizationId)])];
  const counterRows = channelIds.length > 0 ? await findChannelCounters(ctx, { channelIds }) : [];
  const counters = new Map(counterRows.map((row) => [row.channelId, parseCounterCounts(row.counts)]));

  const laneResults = lanes.map(({ organizationId, productType }) => {
    const status = laneStatus(readGrants(access, productType, organizationId), organizationId);
    if (status !== 'ok') return { organizationId, productType, status };
    return { organizationId, productType, status, frontier: counters.get(organizationId)?.frontiers[productType] };
  });

  const generation = await findSyncGeneration(ctx);

  const organizations: StreamCatchupResponse['organizations'] = {};
  for (const organizationId of organizationIds) {
    organizations[organizationId] = {
      signals: counters.get(organizationId)?.signals ?? {},
      jitterWindow: computeJitterWindow(organizationId),
    };
  }

  await buildPropagationHints(ctx, organizations, lanes, counters);

  return { organizations, lanes: laneResults, generation };
}
