// review:unreviewed

import { appConfig, buildPolicyIndex, hierarchy, policyMatrix } from 'shared';
import { buildTestEntityHierarchyPlan, toStrictHomePlan } from 'shared/testing/entity-hierarchy';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, describe, expect, it } from 'vitest';
import { getMaintenanceDb } from '#/db/db';
import { hasPublishedAt } from '#/db/utils/draft-rows';
import { clearRangeAnswers } from '#/middlewares/range-answers';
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

/** Two readers of one reader class get byte-equal answers to a range fetch from each `keptRangeAnswers` route. */
describe('Kept range answers', async () => {
  const call = await createAppClient();
  const { baseApp } = await import('#/routes');
  const { paths = {}, components } = baseApp.getOpenAPI31Document({ openapi: '3.1.0', info: { title: 'kept answers', version: '0' } });
  const schemas: Record<string, SchemaNode> = components?.schemas ?? {};

  const keptRoutes = Object.entries(paths).flatMap(([path, item]) => {
    const operation = item.get;
    const cache: unknown = operation && (operation as Record<string, unknown>)['x-cache'];
    if (!Array.isArray(cache) || !cache.includes('keptRangeAnswers')) return [];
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

  it.each(keptRoutes)('$operationId answers two readers of one reader class alike', async (route) => {
    const { entityType } = route;
    if (!entityType) throw new Error(`${route.operationId}: its items name no product entity type`);
    // A product whose organization admin reads only own rows has no reader class to share.
    if (buildPolicyIndex(policyMatrix, entityType).get(`organization:${adminRole}`)?.read === 'own') return;
    const maintenanceDb = getMaintenanceDb('test setup');
    const label = `shared-${entityType}-range`;

    const writer = await createTestTenant(call, label);
    const organization = { id: writer.organization.id, tenantId: writer.tenantId };
    const plan = toStrictHomePlan(buildTestEntityHierarchyPlan({ entityType, organizationId: organization.id, makeChannelId: () => generateId() }));
    await seedEntityHierarchy(maintenanceDb, plan, { tenantId: organization.tenantId, createdBy: writer.user.id, slugPrefix: label });

    const table = getEntityTable(entityType);
    const now = new Date().toISOString();
    // `seq` stands in for the stamp CDC writes; this test runs without CDC.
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
    // buildInsertableProduct returns a config-derived Record, so the insert type needs a cast.
    await maintenanceDb.insert(table).values([row(1), row(2)] as (typeof table.$inferInsert)[]);

    // The same roles in the organization as the writer; a member role elsewhere is outside the class.
    const reader = await createOrgUser(call, organization.tenantId, organization.id, `${label}-reader`, adminRole);
    await insertOrgMembership(reader.id, await createTestOrganization(), { role: memberRole, displayOrder: 2 });
    for (const userId of [writer.user.id, reader.id]) {
      await joinAttachmentHome(organization, plan, userId, (channelType) => hierarchy.getMostPrivilegedRole(channelType));
    }

    const listPath = route.path.replace('{tenantId}', organization.tenantId).replace('{organizationId}', organization.id);
    const fetchRange = (cookie: string) =>
      baseApp.request(`${listPath}?afterSeq=0&untilSeq=2&maxPageSize=100`, { headers: { ...defaultHeaders, Cookie: cookie } });

    clearRangeAnswers();
    const written = await fetchRange(writer.sessionCookie);
    expect(written.status).toBe(200);
    const writerBody = await written.text();
    expect((JSON.parse(writerBody) as { results: unknown[] }).results).toHaveLength(2);
    // The reader shares the writer's class: the reader's fetch right after takes the kept answer.
    expect((await fetchRange(reader.sessionCookie)).headers.get('x-range-answer')).toBe('kept');

    clearRangeAnswers();
    const read = await fetchRange(reader.sessionCookie);
    expect(read.headers.get('x-range-answer')).toBeNull();
    expect(await read.text(), `${route.operationId} answers a field that differs per user`).toBe(writerBody);
  });
});
