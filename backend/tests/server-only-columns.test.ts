import { appConfig, type ProductEntityType, visitorViews } from 'shared';
import { buildTestEntityHierarchyPlan, type TestEntityHierarchyPlan, toStrictHomePlan } from 'shared/testing/entity-hierarchy';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { serverOnlyColumns, spreadSecretColumns } from '#/db/secret-columns';
import { hasPublishedAt } from '#/db/utils/published-predicate';
import { env } from '#/env';
import { buildInsertableProduct } from '#/mocks';
import { mockStxFor } from '#/schemas/sync-transaction-mocks';
import { getEntityTable } from '#/tables';
import { overrideConfig, transloaditTestKeys } from './fixtures';
import { adminDb, keysNamed, rawJsonRequest } from './helpers';
import { attachmentBody, seedEntityHierarchy } from './hierarchy-helpers';
import { clearSecurityTestData, createTestTenant, type TestTenant } from './security/helpers';
import { createAppClient } from './test-client';
import { setTestConfig } from './test-utils';

setTestConfig({ enabledAuthStrategies: ['passkey'] });

type SchemaNode = { $ref?: string; anyOf?: SchemaNode[]; items?: SchemaNode; properties?: Record<string, SchemaNode>; enum?: unknown[] };

interface Case {
  route: string;
  send: () => Promise<{ status: number; body: unknown }>;
  status: number;
  /** Ids the body must contain, so an answer that left the rows out cannot pass. */
  shows: () => string[];
}

/** The names no answer carries: the server-only columns and the share code. */
const unservedNames = [...serverOnlyColumns, ...spreadSecretColumns];

/**
 * Response schemas omit `serverOnlyColumns` and the share code, but no answer is held to its schema at runtime. These
 * look for the names at any depth in the raw bodies of every product's list, range read and single read, and of the
 * template's writes, and for the code of each shared row in their text.
 */
describe('Server-only columns in responses', async () => {
  const call = await createAppClient();
  const { baseApp } = await import('#/routes');
  const { paths = {}, components } = baseApp.getOpenAPI31Document({ openapi: '3.1.0', info: { title: 'server-only columns', version: '0' } });
  const schemas: Record<string, SchemaNode> = components?.schemas ?? {};

  // Every product list with a range read, by the entity type its items name.
  const productLists = Object.entries(paths).flatMap(([path, item]) => {
    const operation = item.get;
    if (!operation?.parameters?.some((parameter) => 'name' in parameter && parameter.name === 'afterSeq')) return [];
    const response = operation.responses?.['200'];
    const page: SchemaNode | undefined = response && 'content' in response ? response.content?.['application/json']?.schema : undefined;
    const itemSchema = page?.properties?.results?.items;
    const fullName =
      (itemSchema?.anyOf ?? (itemSchema ? [itemSchema] : []))
        .find((variant) => variant.$ref)
        ?.$ref?.split('/')
        .pop() ?? '';
    const entityType = appConfig.productEntityTypes.find((type) => type === schemas[fullName]?.properties?.entityType?.enum?.[0]);
    if (!entityType) throw new Error(`${String(operation.operationId)}: its items name no product entity type`);
    const detailPath = `${path}/{${appConfig.entityIdColumnKeys[entityType]}}`;
    return [{ entityType, path, hasDetail: !!paths[detailPath]?.get }];
  });

  let tenant: TestTenant;
  let restoreEnv: () => void;
  const seeded = new Map<ProductEntityType, { plan: TestEntityHierarchyPlan; liveId: string; deletedId: string }>();
  // The live row of each type with a visitor view is shared under its code.
  const shareCodes = new Map<ProductEntityType, string>();
  const created = { attachmentId: generateId(), bundleId: generateId() };

  const organizationPath = () => `/tenants/${tenant.tenantId}/organizations/${tenant.organization.id}`;
  const send = (path: string, init?: { method: string; body?: unknown }) => rawJsonRequest(path, tenant.sessionCookie, init);
  const seededRows = (entityType: ProductEntityType) => {
    const rows = seeded.get(entityType);
    if (!rows) throw new Error(`No ${entityType} rows seeded`);
    return rows;
  };

  beforeAll(async () => {
    restoreEnv = overrideConfig(env, transloaditTestKeys);
    tenant = await createTestTenant(call, 'server-only-columns');

    // A live row and a tombstone per product, written by the organization admin: `seq` stands in for the CDC stamp.
    for (const { entityType } of productLists) {
      const plan = toStrictHomePlan(
        buildTestEntityHierarchyPlan({ entityType, organizationId: tenant.organization.id, makeChannelId: () => generateId() }),
      );
      await seedEntityHierarchy(adminDb, plan, { tenantId: tenant.tenantId, createdBy: tenant.user.id, slugPrefix: `server-only-${entityType}` });
      const table = getEntityTable(entityType);
      const now = new Date().toISOString();
      const [liveId, deletedId] = [generateId(), generateId()];
      const shareCode = visitorViews[entityType] ? `9${generateId().replaceAll('-', '').slice(-11)}` : undefined;
      if (shareCode) shareCodes.set(entityType, shareCode);
      const share = (seq: number) => (shareCode && seq === 1 ? { shareCode, shared: true, sharedBy: tenant.user.id } : {});
      const row = (id: string, seq: number, deletedAt: string | null) =>
        buildInsertableProduct(
          entityType,
          {
            id,
            tenantId: tenant.tenantId,
            ...plan.channelIdColumns,
            createdBy: tenant.user.id,
            updatedBy: null,
            deletedBy: deletedAt ? tenant.user.id : null,
            deletedAt,
            seq,
            ...(hasPublishedAt(table) && { publishedAt: now }),
            ...share(seq),
          },
          `server-only-${entityType}-${seq}`,
        );
      // buildInsertableProduct returns a config-derived Record, so the insert type needs a cast.
      await adminDb.insert(table).values([row(liveId, 1, null), row(deletedId, 2, now)] as (typeof table.$inferInsert)[]);
      seeded.set(entityType, { plan, liveId, deletedId });
    }
  });

  afterAll(async () => {
    restoreEnv();
    await clearSecurityTestData();
  });

  const reads: Case[] = productLists.flatMap(({ entityType, path, hasDetail }) => {
    const listPath = () => path.replace('{tenantId}', tenant.tenantId).replace('{organizationId}', tenant.organization.id);
    return [
      { route: `GET ${entityType} list`, send: () => send(listPath()), status: 200, shows: () => [seededRows(entityType).liveId] },
      {
        route: `GET ${entityType} range read with a tombstone`,
        send: () => send(`${listPath()}?afterSeq=0&untilSeq=2&maxPageSize=100`),
        status: 200,
        shows: () => [seededRows(entityType).liveId, seededRows(entityType).deletedId],
      },
      ...(hasDetail
        ? [
            {
              route: `GET ${entityType}`,
              send: () => send(`${listPath()}/${seededRows(entityType).liveId}`),
              status: 200,
              shows: () => [seededRows(entityType).liveId],
            },
          ]
        : []),
    ];
  });

  // In order: the replay, the updates, the share and the link read the attachment the create wrote.
  const attachments = () => `${organizationPath()}/attachments`;
  const writes: Case[] = [
    {
      route: 'POST attachments:batch-create',
      send: () =>
        send(`${attachments()}:batch-create`, { method: 'POST', body: [attachmentBody(created.attachmentId, seededRows('attachment').plan)] }),
      status: 201,
      shows: () => [created.attachmentId],
    },
    {
      route: 'POST attachments:batch-create, sent again',
      send: () =>
        send(`${attachments()}:batch-create`, { method: 'POST', body: [attachmentBody(created.attachmentId, seededRows('attachment').plan)] }),
      status: 200,
      shows: () => [created.attachmentId],
    },
    {
      route: 'PATCH attachments/{attachmentId}',
      send: () => send(`${attachments()}/${created.attachmentId}`, { method: 'PATCH', body: { ops: { name: 'Renamed' }, stx: mockStxFor('name') } }),
      status: 200,
      shows: () => [created.attachmentId],
    },
    {
      route: 'PATCH a shared attachment',
      send: () =>
        send(`${attachments()}/${seededRows('attachment').liveId}`, { method: 'PATCH', body: { ops: { name: 'Shared' }, stx: mockStxFor('name') } }),
      status: 200,
      shows: () => [seededRows('attachment').liveId],
    },
    {
      // Its answer is the link; the writes after it answer a shared row.
      route: 'POST attachments/{attachmentId}:share',
      send: () => send(`${attachments()}/${created.attachmentId}:share`, { method: 'POST', body: {} }),
      status: 200,
      shows: () => [],
    },
    {
      route: 'POST attachments:batch-update',
      send: () =>
        send(`${attachments()}:batch-update`, {
          method: 'POST',
          body: [{ id: created.attachmentId, ops: { name: 'Renamed again' }, stx: mockStxFor('name') }],
        }),
      status: 200,
      shows: () => [created.attachmentId],
    },
    {
      route: 'POST attachments/{attachmentId}:link-keys',
      send: () =>
        send(`${attachments()}/${created.attachmentId}:link-keys`, {
          method: 'POST',
          body: { keys: { original: `${tenant.organization.id}/${tenant.user.id}/linked.pdf` } },
        }),
      status: 200,
      shows: () => [created.attachmentId],
    },
    {
      route: 'POST bundles',
      send: () =>
        send(`${organizationPath()}/bundles`, {
          method: 'POST',
          body: {
            id: created.bundleId,
            name: 'Export',
            scope: { entityType: 'organization', id: tenant.organization.id, name: 'Organization' },
            volumeCount: 1,
            fileCount: 1,
            totalBytes: 1000,
            stx: { mutationId: created.bundleId, sourceId: 'server-only-columns', fieldTimestamps: {} },
          },
        }),
      status: 201,
      shows: () => [created.bundleId],
    },
    {
      route: 'POST bundles/{bundleId}:refresh',
      send: () => send(`${organizationPath()}/bundles/${created.bundleId}:refresh`, { method: 'POST' }),
      status: 200,
      shows: () => [created.bundleId],
    },
  ];

  it.each([...reads, ...writes])('must not send a server-only column via $route', async ({ send: sendCase, status, shows }) => {
    const { status: actual, body } = await sendCase();
    expect(actual, JSON.stringify(body)).toBe(status);

    const text = JSON.stringify(body);
    for (const id of shows()) expect(text).toContain(id);
    expect(keysNamed(body, unservedNames)).toEqual([]);
    for (const code of shareCodes.values()) expect(text).not.toContain(code);
  });
});
