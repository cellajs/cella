import { appConfig, buildPolicyIndex, hierarchy, policyMatrix } from 'shared';
import { buildTestEntityHierarchyPlan, toStrictHomePlan } from 'shared/testing/entity-hierarchy';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, describe, expect, it } from 'vitest';
import { getAdminDb } from '#/db/db';
import { hasPublishedAt } from '#/db/utils/published-predicate';
import { clearRangeAnswers } from '#/middlewares/range-answers';
import { buildInsertableProduct } from '#/mocks';
import { getEntityTable } from '#/tables';
import { adminRole, defaultHeaders, memberRole } from '../fixtures';
import { createTestOrganization, insertOrgMembership } from '../helpers';
import { joinAttachmentHome, seedEntityHierarchy } from '../hierarchy-helpers';
import { createAppClient } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createOrgUser, createTestTenant } from './helpers';

setTestConfig({ enabledAuthStrategies: ['passkey'] });

type SchemaNode = { $ref?: string; anyOf?: SchemaNode[]; items?: SchemaNode; properties?: Record<string, SchemaNode>; enum?: unknown[] };

/**
 * A route with `sharedRangeAnswers` hands one reader's answer to every reader of its read class, which holds roles but
 * not who the reader is: two readers of one class, the rows' writer and one with another role elsewhere, get byte-equal
 * answers to the same range read. The table is every route the app's OpenAPI document lists the cache on.
 */
describe('Shared range answers', async () => {
  const call = await createAppClient();
  const { baseApp } = await import('#/routes');
  const { paths = {}, components } = baseApp.getOpenAPI31Document({ openapi: '3.1.0', info: { title: 'shared answers', version: '0' } });
  const schemas: Record<string, SchemaNode> = components?.schemas ?? {};

  const sharedRoutes = Object.entries(paths).flatMap(([path, item]) => {
    const operation = item.get;
    const cache: unknown = operation && (operation as Record<string, unknown>)['x-cache'];
    if (!Array.isArray(cache) || !cache.includes('sharedRangeAnswers')) return [];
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

  it.each(sharedRoutes)('$operationId answers two readers of one read class alike', async (route) => {
    const { entityType } = route;
    if (!entityType) throw new Error(`${route.operationId}: its items name no product entity type`);
    // A product its most privileged role reads only where it wrote has no class to share.
    if (buildPolicyIndex(policyMatrix, entityType).get(`organization:${adminRole}`)?.read === 'own') return;
    const adminDb = getAdminDb('test setup');
    const label = `shared-${entityType}-range`;

    const writer = await createTestTenant(call, label);
    const organization = { id: writer.organization.id, tenantId: writer.tenantId };
    const plan = toStrictHomePlan(buildTestEntityHierarchyPlan({ entityType, organizationId: organization.id, makeChannelId: () => generateId() }));
    await seedEntityHierarchy(adminDb, plan, { tenantId: organization.tenantId, createdBy: writer.user.id, slugPrefix: label });

    const table = getEntityTable(entityType);
    const now = new Date().toISOString();
    // `seq` stands in for the CDC worker's stamp, which a test without the worker never gets.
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
    await adminDb.insert(table).values([row(1), row(2)] as (typeof table.$inferInsert)[]);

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
    expect(JSON.parse(writerBody).results).toHaveLength(2);
    // The reader shares the writer's class: its fetch right after takes the kept answer.
    expect((await fetchRange(reader.sessionCookie)).headers.get('x-range-answer')).toBe('kept');

    clearRangeAnswers();
    const read = await fetchRange(reader.sessionCookie);
    expect(read.headers.get('x-range-answer')).toBeNull();
    expect(await read.text(), `${route.operationId} answers a field that differs per user`).toBe(writerBody);
  });
});
