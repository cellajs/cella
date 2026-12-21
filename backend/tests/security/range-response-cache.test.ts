// review:unreviewed

import { appConfig, buildPolicyIndex, hierarchy, policyMatrix } from 'shared';
import { buildTestEntityHierarchyPlan, toStrictHomePlan } from 'shared/testing/entity-hierarchy';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, describe, expect, it } from 'vitest';
import { getMaintenanceDb } from '#/db/db';
import { hasPublishedAt } from '#/db/utils/draft-rows';
import { clearRangeResponseCache } from '#/middlewares/range-response-cache';
import { buildInsertableProduct } from '#/mocks';
import { getEntityTable } from '#/tables';
import { adminRole, defaultHeaders, memberRole } from '../fixtures';
import { createTestOrganization, insertOrgMembership } from '../helpers';
import { joinAttachmentHome, seedEntityHierarchy } from '../hierarchy-helpers';
import { createAppClient } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createOrgUser, createTestTenant } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey'] });

interface SchemaNode {
  $ref?: string;
  anyOf?: SchemaNode[];
  items?: SchemaNode;
  properties?: Record<string, SchemaNode>;
  enum?: unknown[];
}

/** Verifies two readers with the same permission cache key receive byte-equal range responses on every `rangeResponseCache` route. */
describe('Range response cache', async () => {
  const call = await createAppClient();
  const { baseApp } = await import('#/routes');
  const { paths = {}, components } = baseApp.getOpenAPI31Document({ openapi: '3.1.0', info: { title: 'range cache', version: '0' } });
  const schemas: Record<string, SchemaNode> = components?.schemas ?? {};

  const cachedRoutes = Object.entries(paths).flatMap(([path, item]) => {
    const operation = item.get;
    const cache: unknown = operation && (operation as Record<string, unknown>)['x-cache'];
    if (!Array.isArray(cache) || !cache.includes('rangeResponseCache')) return [];
    const response = operation?.responses?.['200'];
    const page: SchemaNode | undefined = response && 'content' in response ? response.content?.['application/json']?.schema : undefined;
    const variants = page?.properties?.results?.items?.anyOf ?? [page?.properties?.results?.items ?? {}];
    const fullName =
      variants
        .find((variant) => variant.$ref)
        ?.$ref?.split('/')
        .pop() ?? '';
    const entityType = appConfig.productEntityTypes.find((type) => type === schemas[fullName]?.properties?.entityType?.enum?.[0]);
    return [{ operationId: String(operation?.operationId), entityType, path }];
  });

  afterAll(async () => await clearSecurityTestData());

  it.each(cachedRoutes)('$operationId returns identical range responses for matching permission cache keys', async (route) => {
    const { entityType } = route;
    if (!entityType) throw new Error(`${route.operationId}: items schema missing product entityType`);
    if (buildPolicyIndex(policyMatrix, entityType).get(`organization:${adminRole}`)?.read === 'own') return;
    const maintenanceDb = getMaintenanceDb('test setup');
    const label = `shared-${entityType}-range`;

    const writer = await createTestTenant(call, label);
    const organization = { id: writer.organization.id, tenantId: writer.tenantId };
    const plan = toStrictHomePlan(buildTestEntityHierarchyPlan({ entityType, organizationId: organization.id, makeChannelId: () => generateId() }));
    await seedEntityHierarchy(maintenanceDb, plan, { tenantId: organization.tenantId, createdBy: writer.user.id, slugPrefix: label });

    const table = getEntityTable(entityType);
    const now = new Date().toISOString();
    const row = (seq: number) =>
      buildInsertableProduct(
        entityType,
        {
          id: generateId(),
          tenantId: organization.tenantId,
          ...plan.channelIdColumns,
          createdBy: writer.user.id,
          updatedBy: null,
          deletedBy: null,
          seq,
          ...(hasPublishedAt(table) && { publishedAt: now }),
        },
        `${label}-${seq}`,
      );
    // buildInsertableProduct returns a config-derived Record; cast to Drizzle insert shape.
    await maintenanceDb.insert(table).values([row(1), row(2)] as (typeof table.$inferInsert)[]);

    const reader = await createOrgUser(call, organization.tenantId, organization.id, `${label}-reader`, adminRole);
    await insertOrgMembership(reader.id, await createTestOrganization(), { role: memberRole, displayOrder: 2 });
    for (const userId of [writer.user.id, reader.id]) {
      await joinAttachmentHome(organization, plan, userId, (channelType) => hierarchy.getMostPrivilegedRole(channelType));
    }

    const listPath = route.path.replace('{tenantId}', organization.tenantId).replace('{organizationId}', organization.id);
    const fetchRange = (cookie: string) =>
      baseApp.request(`${listPath}?afterSeq=0&untilSeq=2&maxPageSize=100`, { headers: { ...defaultHeaders, Cookie: cookie } });

    clearRangeResponseCache();
    const written = await fetchRange(writer.sessionCookie);
    expect(written.status).toBe(200);
    const writerBody = await written.text();
    expect((JSON.parse(writerBody) as { results: unknown[] }).results).toHaveLength(2);
    expect((await fetchRange(reader.sessionCookie)).headers.get('x-range-cache')).toBe('hit');

    clearRangeResponseCache();
    const read = await fetchRange(reader.sessionCookie);
    expect(read.headers.get('x-range-cache')).toBeNull();
    expect(await read.text(), `${route.operationId} returned a field that varies per user`).toBe(writerBody);
  });
});
