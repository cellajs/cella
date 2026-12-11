// review status:unreviewed

import { appConfig } from 'shared';
import type { UserContext } from '#/core/context';
import { tenantRead } from '#/db/tenant-transaction';
import { findRangeIds } from '#/modules/entities/entities-queries';
import { listedProductsWhere } from '#/permissions/readable-rows';
import type { CatchupOrganizationSummary, CatchupView, StreamCatchupResponse } from '#/schemas';
import { getEntityTable } from '#/tables';

const embeddedProductTypes = new Set(appConfig.productEmbeddings.map(({ embeddedProductType }) => embeddedProductType));

/** The most rows one hint names, the size of one range read; with more, the client refetches the host lists. */
export const maxHintRows = 1000;

/**
 * Sets each organization's `propagation` hints for embedded products; a hint names no row the caller cannot read.
 * @param orgCounters - The parsed counter row of each organization in `organizations`.
 */
export async function buildPropagationHints(
  ctx: UserContext,
  organizations: StreamCatchupResponse['organizations'],
  views: CatchupView[],
  orgCounters: Map<string, { frontiers: Record<string, number> }>,
): Promise<void> {
  if (embeddedProductTypes.size === 0 || views.length === 0) return;

  const cursorFor = new Map<string, number>();
  for (const { organizationId, productType, cursor } of views) {
    const key = `${organizationId}:${productType}`;
    cursorFor.set(key, Math.min(cursorFor.get(key) ?? Number.POSITIVE_INFINITY, cursor));
  }

  for (const [organizationId, summary] of Object.entries(organizations)) {
    const hints: CatchupOrganizationSummary['propagation'] = [];
    const frontiers = orgCounters.get(organizationId)?.frontiers ?? {};

    for (const embeddedProductType of embeddedProductTypes) {
      const clientCursor = cursorFor.get(`${organizationId}:${embeddedProductType}`);
      // No declared view for this embedded product, or no baseline yet.
      if (clientCursor === undefined || clientCursor === 0) continue;

      const frontier = frontiers[embeddedProductType] ?? 0;
      if (frontier <= clientCursor) continue;

      const { updatedIds, deletedIds, untilSeq } = await tenantRead(
        ctx,
        (readCtx) =>
          findRangeIds(readCtx, {
            entityType: embeddedProductType,
            afterSeq: clientCursor,
            readWhere: listedProductsWhere(readCtx, getEntityTable(embeddedProductType)),
            limit: maxHintRows + 1,
          }),
        { organizationId, includeDeleted: true },
      );
      // No changed row the caller may read.
      if (untilSeq === null) continue;

      if (updatedIds.length + deletedIds.length > maxHintRows) hints.push({ embeddedProductType, update: [], remove: [], overflow: true, untilSeq });
      else hints.push({ embeddedProductType, update: updatedIds, remove: deletedIds, untilSeq });
    }

    if (hints.length > 0) summary.propagation = hints;
  }
}
