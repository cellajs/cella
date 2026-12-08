import type { z } from '@hono/zod-openapi';
import { readGrants } from 'shared';
import type { UserContext } from '#/core/context';
import { findChannelCountersByKeys, findSyncGeneration } from '#/modules/entities/entities-queries';
import { parseCounterCounts } from '#/modules/entities/helpers/parse-counter-counts';
import { buildPropagationHints } from '#/modules/entities/operations/propagation-hints';
import { computeSpreadWindow } from '#/modules/entities/stream/subscriber-manager';
import { accessFrom } from '#/permissions/access';
import { viewReadStatus } from '#/permissions/view-read-status';
import type { StreamCatchupResponse, streamCatchupBodySchema } from '#/schemas';

/**
 * Answers each declared view from its organization's counter row: authorization runs first, `ok` carries the
 * organization's frontier of the type, `opaque` and `forbidden` no number. The per-org `organizations` block carries
 * the versions of the versioned signals and embedding propagation hints.
 */
export async function streamCatchupOp(ctx: UserContext, { views = [] }: z.infer<typeof streamCatchupBodySchema>): Promise<StreamCatchupResponse> {
  const access = accessFrom(ctx);
  // A tenant that refuses the session now gets no organization entry.
  const organizationIds = [...new Set(ctx.var.actor.bindings.map((binding) => binding.organizationId))];

  // One read of the counter rows: a system admin may declare views on organizations it holds no membership in.
  const keys = [...new Set([...organizationIds, ...views.map((view) => view.organizationId)])];
  const counterRows = keys.length > 0 ? await findChannelCountersByKeys(ctx, { keys }) : [];
  const counters = new Map(counterRows.map((row) => [row.channelKey, parseCounterCounts(row.counts)]));

  const viewAnswers = views.map(({ organizationId, productType }) => {
    const status = viewReadStatus(readGrants(access, productType, organizationId), organizationId);
    if (status !== 'ok') return { organizationId, productType, status };
    return { organizationId, productType, status, frontier: counters.get(organizationId)?.frontiers[productType] };
  });

  const generation = await findSyncGeneration(ctx);

  const organizations: StreamCatchupResponse['organizations'] = {};
  for (const organizationId of organizationIds) {
    organizations[organizationId] = {
      signals: counters.get(organizationId)?.signals ?? {},
      spreadWindow: computeSpreadWindow(organizationId),
    };
  }

  await buildPropagationHints(ctx, organizations, views, counters);

  return { organizations, views: viewAnswers, generation };
}
