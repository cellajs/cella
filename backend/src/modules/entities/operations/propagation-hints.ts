// review:unreviewed

import { appConfig } from 'shared';
import type { UserContext } from '#/core/context';
import { tenantRead } from '#/db/tenant-transaction';
import { findRangeIds } from '#/modules/entities/entities-queries';
import { listedProductsWhere } from '#/permissions/readable-rows';
import type { CatchupLane, CatchupOrganization, StreamCatchupResponse } from '#/schemas';
import { getEntityTable } from '#/tables';

const embeddedProductTypes = new Set(appConfig.productEmbeddings.map(({ embeddedProductType }) => embeddedProductType));

/** The most rows one hint lists, the size of one range fetch; with more, the client refetches the host lists. */
export const maxHintRows = 1000;

/**
 * Sets each organization's `propagation` hints for embedded products; a hint lists no row the caller cannot read.
 * @param orgCounters - The parsed counter row of each organization in `organizations`.
 */
export async function buildPropagationHints(
  ctx: UserContext,
  organizations: StreamCatchupResponse['organizations'],
  lanes: CatchupLane[],
  orgCounters: Map<string, { frontiers: Record<string, number> }>,
): Promise<void> {
  if (embeddedProductTypes.size === 0 || lanes.length === 0) return;

  const cursorFor = new Map<string, number>();
  for (const { organizationId, productType, cursor } of lanes) {
    const key = `${organizationId}:${productType}`;
    cursorFor.set(key, Math.min(cursorFor.get(key) ?? Number.POSITIVE_INFINITY, cursor));
  }

  for (const [organizationId, organization] of Object.entries(organizations)) {
    const hints: CatchupOrganization['propagation'] = [];
    const frontiers = orgCounters.get(organizationId)?.frontiers ?? {};

    for (const embeddedProductType of embeddedProductTypes) {
      const clientCursor = cursorFor.get(`${organizationId}:${embeddedProductType}`);
      // No declared lane for this embedded product, or no baseline yet.
      if (clientCursor === undefined || clientCursor === 0) continue;

      const frontier = frontiers[embeddedProductType] ?? 0;
      if (frontier <= clientCursor) continue;

      const { updatedIds, deletedIds } = await tenantRead(
        ctx,
        (readCtx) =>
          findRangeIds(readCtx, {
            entityType: embeddedProductType,
            afterSeq: clientCursor,
            readWhere: listedProductsWhere(readCtx, getEntityTable(embeddedProductType), { includeTombstones: true }),
            limit: maxHintRows + 1,
          }),
        { organizationId },
      );
      const changedCount = updatedIds.length + deletedIds.length;
      // No changed row the caller may read.
      if (changedCount === 0) continue;

      if (changedCount > maxHintRows) hints.push({ embeddedProductType, update: [], remove: [], overflow: true });
      else hints.push({ embeddedProductType, update: updatedIds, remove: deletedIds });
    }

    if (hints.length > 0) organization.propagation = hints;
  }
}
