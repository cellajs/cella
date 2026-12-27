// review:unreviewed

import { sql } from 'drizzle-orm';
import { appConfig, buildPolicyIndex, type ConfigSwitch, hierarchy, isSwitchOn, policyMatrix } from 'shared';
import { buildTestEntityHierarchyPlan, type TestEntityHierarchyPlan, toStrictHomePlan } from 'shared/testing/test-entity-hierarchy';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getMaintenanceDb } from '#/db/db';
import { hasPublishedAt } from '#/db/utils/draft-rows';
import { buildInsertableProduct } from '#/mocks';
import { mockStxFor } from '#/schemas/sync-transaction-mocks';
import { entityTables, getEntityTable } from '#/tables';
import { adminRole, defaultHeaders, memberRole } from '../fixtures';
import { type ErrorResponse, insertOrgMembership, rejectionOf } from '../helpers';
import { joinAttachmentHome, seedEntityHierarchy } from '../hierarchy-helpers';
import { bearerHeaders, serviceAccountWithKey } from '../oauth-helpers';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createFactorOrgUser, createOrgUser, createTestTenant } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey'] });

interface Parameter {
  name: string;
  in: string;
  required?: boolean;
  example?: unknown;
  schema?: { enum?: unknown[]; pattern?: string; minLength?: number; example?: unknown };
}

/** The documented example of a parameter its fallback value fails: one with a pattern, or a query one with a minimum length. */
const exampleOf = ({ in: location, example, schema }: Parameter): unknown => {
  const fallbackFails = schema?.pattern !== undefined || (location === 'query' && (schema?.minLength ?? 0) > 0);
  return fallbackFails ? (example ?? schema?.example) : undefined;
};
interface BodySchema {
  properties?: { ops?: { properties?: Record<string, { type?: string | string[]; enum?: unknown[] }> } };
}

interface Operation {
  operationId: string;
  method: 'get' | 'patch' | 'delete';
  path: string;
  pathParameters: Parameter[];
  isPublic: boolean;
  /** True for a route that specifies a channel in its query, on the caller's own organization path. */
  channelInQuery: boolean;
  /** A product update's ops: the probe writes one string field, which the last test expects unwritten. */
  ops?: Record<string, { type?: string | string[]; enum?: unknown[] }>;
  /** The required query parameters, each with its first enum value or empty; empty without any. */
  query: string;
}

/** One of Acme's rows; `ids` holds its id and its ancestors' by id column, and `home` a product's channel type. */
interface Target {
  entityType: string;
  id: string;
  ids: Record<string, string>;
  home?: string;
}

/** Who tries Acme's rows; a holder has one role at the row's home and the least role on each channel above it. */
const callerKinds = [
  "another organization's admin",
  "another organization's member who is Acme's admin, on the other organization's path",
  'a holder of a role whose read cell is not 1',
  'an API key that may read the organization alone',
  'a visitor',
] as const;

interface Caller {
  kind: (typeof callerKinds)[number];
  name: string;
  headers: Record<string, string>;
  /** The organization the caller's own paths name. */
  organizationId: string;
  unreadable: Target[];
}

/** Operations that may return an id the caller cannot read, each with the reason it reads no row. */
const routesWithForeignIds: Record<string, string> = {
  getApiProtectedResourceMetadata: 'RFC 9728 metadata: it holds the resource URL the caller sent and reads no row',
  getMcpProtectedResourceMetadata: 'RFC 9728 metadata: it holds the resource URL the caller sent and reads no row',
};

const idKeys: Record<string, string> = appConfig.entityIdColumnKeys;
const tableOf = new Map(Object.entries(entityTables));

/** A row the caller may not read gets the response of a missing row on every route that identifies it, and appears in no response. */
describe('Read sweep of every route that identifies a row', async () => {
  const { apiApp } = await import('#/routes');
  const maintenanceDb = getMaintenanceDb('test setup');
  const { paths = {} } = apiApp.getOpenAPI31Document({ openapi: '3.1.0', info: { title: 'read sweep', version: '0' } });

  const operations: Operation[] = Object.entries(paths).flatMap(([path, item]) =>
    (['get', 'patch', 'delete'] as const).flatMap((method) => {
      const operation = item[method];
      // A switched-off route is rejected before any guard, and an event stream stays open.
      const enabledBy = operation?.['x-enabled-by'] as ConfigSwitch | undefined;
      if (!operation || (enabledBy && !isSwitchOn(enabledBy))) return [];
      const streams = Object.values(operation.responses ?? {}).some((response) => 'content' in response && !!response.content?.['text/event-stream']);
      if (streams) return [];
      const body =
        operation.requestBody && 'content' in operation.requestBody ? operation.requestBody.content?.['application/json']?.schema : undefined;
      const parameters = (operation.parameters ?? []).flatMap((parameter) => ('name' in parameter ? [parameter as Parameter] : []));
      const queryNames = parameters.filter((parameter) => parameter.in === 'query').map(({ name }) => name);
      const pathParameters = parameters.filter((parameter) => parameter.in === 'path');
      return [
        {
          operationId: String(operation.operationId),
          method,
          path,
          pathParameters,
          isPublic: !!(operation['x-guard'] as string[] | undefined)?.includes('publicGuard'),
          channelInQuery:
            queryNames.includes('channelType') &&
            queryNames.includes('channelId') &&
            pathParameters.every(({ name }) => name === 'tenantId' || name === 'organizationId'),
          ops: (body as BodySchema | undefined)?.properties?.ops?.properties,
          query: new URLSearchParams(
            parameters
              .filter((parameter) => parameter.in === 'query' && parameter.required)
              .map((parameter) => [parameter.name, String(exampleOf(parameter) ?? parameter.schema?.enum?.[0] ?? '')]),
          ).toString(),
        },
      ];
    }),
  );
  const swept = operations.filter(({ operationId }) => !routesWithForeignIds[operationId]);

  const targets: Target[] = [];
  const callers: Caller[] = [];
  let ada: Omit<Caller, 'kind'>;
  let before: string;

  const request = (caller: Pick<Caller, 'headers'>, method: string, url: string, body?: unknown) =>
    apiApp.request(url, { method: method.toUpperCase(), headers: caller.headers, body: body === undefined ? undefined : JSON.stringify(body) });

  /** Fills a path with the caller's organization, the target's ancestor ids and `id` for the target. */
  const urlOf = ({ path, pathParameters, query }: Operation, caller: Omit<Caller, 'kind'>, target: Target, id: string) => {
    const filled = pathParameters.reduce((url, parameter) => {
      const { name, schema } = parameter;
      const own = name === 'tenantId' || name === 'organizationId' ? caller.organizationId : undefined;
      const sample = String(exampleOf(parameter) ?? schema?.enum?.[0] ?? generateId());
      const value = name === idKeys[target.entityType] ? id : (own ?? target.ids[name] ?? sample);
      return url.replace(`{${name}}`, value);
    }, path);
    return query ? `${filled}?${query}` : filled;
  };

  const ownUrlOf = ({ path }: Operation, caller: Omit<Caller, 'kind'>) => path.replace(/\{(tenantId|organizationId)\}/g, caller.organizationId);

  const queryUrlOf = (operation: Operation, caller: Omit<Caller, 'kind'>, target: Target, id: string) =>
    `${ownUrlOf(operation, caller)}?${new URLSearchParams({ channelType: target.entityType, channelId: id })}`;
  const identifiesInQuery =
    (target: Target) =>
    ({ channelInQuery }: Operation) =>
      channelInQuery && hierarchy.isChannel(target.entityType);

  /** Routes that name the target, in the path or, for a channel, in the query of the caller's own path. */
  const probesOf = (target: Target, reachable: Operation[]) => [
    ...reachable
      .filter(({ pathParameters }) => pathParameters.some(({ name }) => name === idKeys[target.entityType]))
      .map((operation) => ({ operation, urlFor: (caller: Omit<Caller, 'kind'>, id: string) => urlOf(operation, caller, target, id) })),
    ...reachable
      .filter(identifiesInQuery(target))
      .map((operation) => ({ operation, urlFor: (caller: Omit<Caller, 'kind'>, id: string) => queryUrlOf(operation, caller, target, id) })),
  ];

  /** A channel update of no field returns the stored row: a read. A product update specifies one field. */
  const updateBody = ({ ops }: Operation) => {
    if (!ops) return {};
    const field = Object.keys(ops).find((name) => [ops[name]?.type].flat().includes('string'));
    // A field of named values takes one of them, which validation passes.
    return field ? { ops: { [field]: ops[field]?.enum?.at(-1) ?? 'read sweep' }, stx: mockStxFor(field) } : { ops: {}, stx: mockStxFor() };
  };

  const snapshot = async () =>
    JSON.stringify(
      await Promise.all(targets.map(({ entityType, id }) => maintenanceDb.execute(sql`SELECT * FROM ${tableOf.get(entityType)} WHERE id = ${id}`))),
    );

  beforeAll(async () => {
    const acme = await createTestTenant('sweep-acme');
    const organization = { id: acme.organization.id };
    const acmeOwn = { organizationId: organization.id };
    ada = { name: "Acme's admin", headers: { ...defaultHeaders, Cookie: acme.sessionCookie }, ...acmeOwn, unreadable: [] };
    targets.push({ entityType: 'organization', id: organization.id, ids: { organizationId: organization.id } });

    // One row per product type in its deepest strict home; types with the same home share that home's channels.
    const plans = new Map<string, TestEntityHierarchyPlan>();
    for (const entityType of appConfig.productEntityTypes) {
      const shape = toStrictHomePlan(
        buildTestEntityHierarchyPlan({ entityType, organizationId: organization.id, makeChannelId: () => generateId() }),
      );
      const home = hierarchy.getOrderedAncestors(entityType).find((type) => shape.channelIdColumns[idKeys[type]]) ?? 'organization';
      let plan = plans.get(home);
      if (!plan) {
        plan = shape;
        plans.set(home, plan);
        await seedEntityHierarchy(maintenanceDb, plan, { createdBy: acme.user.id, slugPrefix: `sweep-${home}` });
        await joinAttachmentHome(organization, plan, acme.user.id, (type) => hierarchy.getMostPrivilegedRole(type));
        for (const row of plan.seedChannelRows) {
          const ids = Object.fromEntries(row.ancestorColumns.map((column) => [column.idKey, column.id]));
          targets.push({ entityType: row.channelType, id: row.id, ids: { ...ids, [idKeys[row.channelType]]: row.id } });
        }
      }
      const table = getEntityTable(entityType);
      const id = generateId();
      const columns = { id, ...plan.channelIdColumns, createdBy: acme.user.id, updatedBy: null, deletedBy: null };
      const row = buildInsertableProduct(
        entityType,
        { ...columns, ...(hasPublishedAt(table) && { publishedAt: new Date().toISOString() }) },
        `sweep-${entityType}`,
      );
      // Cast: `buildInsertableProduct` returns a config-derived Record.
      await maintenanceDb.insert(table).values(row as typeof table.$inferInsert);
      targets.push({ entityType, id, ids: { ...plan.channelIdColumns, [idKeys[entityType]]: id }, home });
    }
    const belowOrganization = targets.filter(({ entityType }) => entityType !== 'organization');

    const globex = await createTestTenant('sweep-globex');
    const globexOwn = { organizationId: globex.organization.id };
    callers.push({
      kind: callerKinds[0],
      name: 'Mallory',
      headers: { ...defaultHeaders, Cookie: globex.sessionCookie },
      ...globexOwn,
      unreadable: targets,
    });

    const insider = await createOrgUser(globex.organization.id, 'sweep-insider', memberRole);
    await insertOrgMembership(insider.id, organization, { role: adminRole, displayOrder: 2 });
    for (const plan of plans.values()) await joinAttachmentHome(organization, plan, insider.id, (type) => hierarchy.getMostPrivilegedRole(type));
    // A path identifying Acme's organization is Acme's own path, which Ian reads as its admin.
    callers.push({
      kind: callerKinds[1],
      name: 'Ian',
      headers: { ...defaultHeaders, Cookie: insider.sessionCookie },
      ...globexOwn,
      unreadable: belowOrganization,
    });

    // Above the home a holder takes each least role, which must not be elevated: an elevated role reaches the row.
    for (const [home, plan] of plans) {
      if (hierarchy.getOrderedAncestors(home).some((type) => hierarchy.elevatedRoles.has(`${type}:${hierarchy.getLeastPrivilegedRole(type)}`)))
        continue;
      for (const role of hierarchy.getRoles(home)) {
        const unreadable = targets.filter(
          ({ entityType, home: homeOfRow }) =>
            homeOfRow === home && hierarchy.isProduct(entityType) && buildPolicyIndex(policyMatrix, entityType).get(`${home}:${role}`)?.read !== 1,
        );
        if (unreadable.length === 0) continue;
        const organizationRole = home === 'organization' ? role : hierarchy.getLeastPrivilegedRole('organization');
        const holder = await createOrgUser(organization.id, `sweep-${home}-${role}`, organizationRole);
        await joinAttachmentHome(organization, plan, holder.id, (type) => (type === home ? role : hierarchy.getLeastPrivilegedRole(type)));
        callers.push({
          kind: callerKinds[2],
          name: `${home} ${role}`,
          headers: { ...defaultHeaders, Cookie: holder.sessionCookie },
          ...acmeOwn,
          unreadable,
        });
      }
    }

    const keyAdmin = await createFactorOrgUser(organization.id, 'sweep-key-admin', adminRole);
    const { clientSecret } = await serviceAccountWithKey(organization, keyAdmin.sessionCookie, { scopes: ['organization:read'] });
    callers.push({ kind: callerKinds[3], name: 'the key', headers: bearerHeaders(clientSecret), ...acmeOwn, unreadable: belowOrganization });

    callers.push({ kind: callerKinds[4], name: 'Eve', headers: defaultHeaders, ...acmeOwn, unreadable: targets });

    before = await snapshot();
  });

  afterAll(async () => await clearSecurityTestData());

  it('lists only operations of the document in its exceptions', () => {
    const operationIds = new Set(operations.map(({ operationId }) => operationId));
    expect(Object.keys(routesWithForeignIds).filter((operationId) => !operationIds.has(operationId))).toEqual([]);
  });

  it("reads each of Acme's rows for Acme's admin on the route that identifies it and in its list (positive control)", async () => {
    for (const target of targets) {
      const suffix = `/{${idKeys[target.entityType]}}`;
      for (const operation of swept.filter(({ method, path }) => method === 'get' && path.endsWith(suffix))) {
        expect((await request(ada, 'get', urlOf(operation, ada, target, target.id))).status, operation.operationId).toBe(200);
        const list = swept.find(({ method, path }) => method === 'get' && path === operation.path.slice(0, -suffix.length));
        if (list) expect(await (await request(ada, 'get', urlOf(list, ada, target, target.id))).text(), list.operationId).toContain(target.id);
      }
      for (const operation of swept.filter(identifiesInQuery(target)).filter(({ method }) => method === 'get')) {
        expect((await request(ada, 'get', queryUrlOf(operation, ada, target, target.id))).status, operation.operationId).toBe(200);
      }
    }
  });

  it.each(callerKinds)('responds to %s as if each row it may not read did not exist', async (kind) => {
    const failures: string[] = [];
    for (const caller of callers.filter((caller) => caller.kind === kind)) {
      const reachable = swept.filter(({ isPublic }) => kind !== 'a visitor' || isPublic);
      // An id the request itself carries is an echo, never a leak.
      const leaks = (text: string, url: string) =>
        caller.unreadable.filter(({ id }) => !url.includes(id) && text.includes(id)).map(({ entityType }) => entityType);

      for (const target of caller.unreadable) {
        for (const { operation, urlFor } of probesOf(target, reachable)) {
          const label = `${caller.name}: ${operation.method.toUpperCase()} ${operation.operationId} on ${target.entityType}`;
          const resultFor = async (id: string) => {
            const url = urlFor(caller, id);
            const response = await request(caller, operation.method, url, operation.method === 'patch' ? updateBody(operation) : undefined);
            const text = await response.text();
            const body = JSON.parse(text || '{}') as ErrorResponse;
            return {
              status: response.status,
              // A 401, a `scopeGuard` 403 and the tenant guard's 403 (alike for a missing organization) reject before any row is read.
              beforeAnyRow:
                response.status === 401 || (response.status === 403 && (body.reason === 'insufficient_scope' || body.resource === 'tenant')),
              rejection: JSON.stringify(rejectionOf(body)),
              leaked: leaks(text, url),
            };
          };
          const [probe, missing] = [await resultFor(target.id), await resultFor(generateId())];
          if (probe.status !== 404 && !probe.beforeAnyRow) failures.push(`${label} returns ${probe.status}`);
          else if (probe.rejection !== missing.rejection) failures.push(`${label} responds otherwise than for a missing id`);
          if (probe.leaked.length) failures.push(`${label} returns ${probe.leaked.join(', ')}`);
        }
      }

      const ownReads = reachable.filter(
        ({ method, path, pathParameters }) =>
          method === 'get' &&
          (path.startsWith('/organizations/{organizationId}') || path.startsWith('/tenants/{tenantId}')) &&
          pathParameters.every(({ name }) => name === 'tenantId' || name === 'organizationId'),
      );
      for (const operation of ownReads) {
        const url = ownUrlOf(operation, caller);
        const response = await request(caller, 'get', url);
        const leaked = leaks(await response.text(), url);
        if (response.status >= 500) failures.push(`${caller.name}: GET ${operation.operationId} returns ${response.status}`);
        if (leaked.length) failures.push(`${caller.name}: GET ${operation.operationId} returns ${leaked.join(', ')}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it("leaves Acme's rows as they were", async () => {
    expect(await snapshot()).toBe(before);
  });
});
