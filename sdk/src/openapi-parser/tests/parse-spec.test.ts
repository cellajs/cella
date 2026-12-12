// review status:unreviewed

import { config } from 'shared/config/config.default';
import { describe, expect, it } from 'vitest';
import { parseOpenApiSpec } from '../parse-spec';
import type { OpenApiSpec, OpenApiTag } from '../types';

// Derive config-dependent expectations so the fixture survives config renames.
const entityType = config.entityTypes[0];
const moduleTag = `${entityType}s`;

// Hand-owned fixtures isolate parser transformations from ordinary API contract churn.
describe('parseOpenApiSpec', () => {
  it('handles minimal spec', () => {
    const minimalSpec: OpenApiSpec = { openapi: '3.1.0', info: { title: 'Minimal API', version: '1.0.0' }, paths: {} };

    const result = parseOpenApiSpec(minimalSpec);

    expect(result.operations).toEqual([]);
    expect(result.tags).toEqual([]);
    expect(result.schemas).toEqual([]);
    expect(result.info).toEqual({
      title: 'Minimal API',
      version: '1.0.0',
      description: '',
      openapiVersion: '3.1.0',
      documentedOperationCount: 0,
      hiddenOperationCount: 0,
      extensions: [],
    });
  });

  it('keeps nested nullable reference aliases compact while expanding their component definition', () => {
    const spec: OpenApiSpec = {
      openapi: '3.1.0',
      info: { title: 'Nullable references', version: '1.0.0' },
      tags: [{ name: 'data', 'x-kind': 'schema', description: 'Data schemas', 'x-default': true }] as OpenApiTag[],
      paths: {},
      components: {
        schemas: {
          UserMinimal: {
            type: 'object',
            properties: { id: { type: 'string' }, name: { type: 'string' } },
            required: ['id', 'name'],
          },
          NullableUserMinimal: {
            oneOf: [{ type: 'null' }, { $ref: '#/components/schemas/UserMinimal' }],
            description: 'Minimal user data or null.',
          },
          StringOrNumber: {
            anyOf: [{ type: 'string' }, { type: 'number' }],
          },
          AuditRecord: {
            type: 'object',
            properties: { createdBy: { $ref: '#/components/schemas/NullableUserMinimal' }, source: { $ref: '#/components/schemas/StringOrNumber' } },
            required: ['createdBy'],
          },
        },
      },
    };

    const schemas = Object.fromEntries(parseOpenApiSpec(spec).schemas.map((schema) => [schema.name, schema]));

    expect(schemas.AuditRecord.schema.properties?.createdBy).toEqual({
      type: ['object', 'null'],
      required: true,
      description: 'Minimal user data or null.',
      ref: '#/components/schemas/NullableUserMinimal',
    });
    expect(schemas.NullableUserMinimal.schema.oneOf).toHaveLength(2);
    expect(schemas.NullableUserMinimal.schema.oneOf?.[1]).toMatchObject({
      type: 'object',
      ref: '#/components/schemas/UserMinimal',
      properties: { id: { type: 'string', required: true }, name: { type: 'string', required: true } },
    });
    expect(schemas.AuditRecord.schema.properties?.source).toMatchObject({
      ref: '#/components/schemas/StringOrNumber',
      anyOf: [{ type: 'string' }, { type: 'number' }],
    });
  });

  it('collapses inline nullable references (anyOf [$ref, null]) to a nullable type with ref metadata', () => {
    const spec: OpenApiSpec = {
      openapi: '3.1.0',
      info: { title: 'Inline nullable references', version: '1.0.0' },
      tags: [{ name: 'data', 'x-kind': 'schema', description: 'Data schemas', 'x-default': true }] as OpenApiTag[],
      paths: {},
      components: {
        schemas: {
          UserMinimal: {
            type: 'object',
            description: 'Minimal user data for references.',
            properties: { id: { type: 'string' }, name: { type: 'string' } },
            required: ['id', 'name'],
          },
          AuditRecord: {
            type: 'object',
            properties: {
              createdBy: {
                anyOf: [{ $ref: '#/components/schemas/UserMinimal' }, { type: 'null' }],
              },
              updatedBy: {
                anyOf: [{ $ref: '#/components/schemas/UserMinimal' }, { type: 'null' }],
                description: 'Editing user, or null when never updated.',
              },
            },
            required: ['createdBy'],
          },
        },
      },
    };

    const schemas = Object.fromEntries(parseOpenApiSpec(spec).schemas.map((schema) => [schema.name, schema]));

    expect(schemas.AuditRecord.schema.properties?.createdBy).toEqual({
      type: ['object', 'null'],
      required: true,
      ref: '#/components/schemas/UserMinimal',
      description: 'Minimal user data for references.',
    });
    expect(schemas.AuditRecord.schema.properties?.updatedBy).toEqual({
      type: ['object', 'null'],
      ref: '#/components/schemas/UserMinimal',
      description: 'Editing user, or null when never updated.',
    });
  });

  it('keeps the own description of an allOf node and the additionalProperties of its parts', () => {
    const spec: OpenApiSpec = {
      openapi: '3.1.0',
      info: { title: 'Extended schemas', version: '1.0.0' },
      tags: [{ name: 'data', 'x-kind': 'schema', 'x-default': true }] as OpenApiTag[],
      paths: {},
      components: {
        schemas: {
          Base: {
            type: 'object',
            description: 'Base description.',
            properties: { id: { type: 'string' } },
            required: ['id'],
            additionalProperties: { type: 'string' },
          },
          Derived: {
            allOf: [{ $ref: '#/components/schemas/Base' }, { type: 'object', properties: { extra: { type: 'number' } } }],
            description: 'Derived description.',
          },
          Holder: { type: 'object', properties: { derived: { $ref: '#/components/schemas/Derived' } } },
        },
      },
    };

    const schemas = Object.fromEntries(parseOpenApiSpec(spec).schemas.map((schema) => [schema.name, schema]));

    expect(schemas.Holder.schema.properties?.derived).toEqual({
      type: 'object',
      ref: '#/components/schemas/Derived',
      extendsRef: '#/components/schemas/Base',
      description: 'Derived description.',
      properties: { id: { type: 'string', required: true }, extra: { type: 'number' } },
      additionalProperties: { type: 'string' },
    });
  });

  it('ends a schema whose property refers back to it', () => {
    const spec: OpenApiSpec = {
      openapi: '3.1.0',
      info: { title: 'Recursive schemas', version: '1.0.0' },
      tags: [{ name: 'data', 'x-kind': 'schema', 'x-default': true }] as OpenApiTag[],
      paths: {},
      components: {
        schemas: {
          Comment: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              parent: { allOf: [{ $ref: '#/components/schemas/Comment' }, { description: 'The comment this one answers.' }] },
              pinned: { allOf: [{ $ref: '#/components/schemas/Comment' }, { type: 'object', properties: { pinnedAt: { type: 'string' } } }] },
            },
          },
        },
      },
    };

    const schemas = Object.fromEntries(parseOpenApiSpec(spec).schemas.map((schema) => [schema.name, schema]));

    const ref = '#/components/schemas/Comment';
    expect(schemas.Comment.schema.properties?.parent).toMatchObject({
      ref,
      description: 'The comment this one answers.',
      properties: { id: { type: 'string' }, parent: { type: 'object', ref, description: 'The comment this one answers.' } },
    });
    expect(schemas.Comment.schema.properties?.pinned).toMatchObject({
      extendsRef: ref,
      properties: { pinnedAt: { type: 'string' }, pinned: { type: 'object', ref, description: '(circular reference)' } },
    });
  });

  it('lifts scalar facets of array items onto the array and leaves items without a required flag', () => {
    const spec: OpenApiSpec = {
      openapi: '3.1.0',
      info: { title: 'Arrays', version: '1.0.0' },
      tags: [{ name: 'data', 'x-kind': 'schema', 'x-default': true }] as OpenApiTag[],
      paths: {},
      components: {
        schemas: {
          Row: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
          Ids: { type: 'array', items: { type: 'string', format: 'uuid', maxLength: 36 }, minItems: 1 },
          Rows: { type: 'array', items: { $ref: '#/components/schemas/Row' } },
        },
      },
    };

    const schemas = Object.fromEntries(parseOpenApiSpec(spec).schemas.map((schema) => [schema.name, schema]));

    expect(schemas.Ids.schema).toEqual({ type: 'array', minItems: 1, itemType: 'string', format: 'uuid', maxLength: 36 });
    expect(schemas.Rows.schema).toEqual({
      type: 'array',
      itemType: 'object',
      ref: '#/components/schemas/Row',
      items: {
        type: 'object',
        ref: '#/components/schemas/Row',
        properties: { id: { type: 'string', required: true } },
      },
    });
  });

  it('drops hidden-tagged operations from the docs while counting the documented/hidden split', () => {
    const spec: OpenApiSpec = {
      openapi: '3.1.0',
      info: { title: 'Test API', version: '1.0.0' },
      tags: [
        { name: 'users', description: 'User operations', 'x-kind': 'module' },
        { name: 'internal', 'x-kind': 'hidden' },
      ] as OpenApiTag[],
      paths: {
        '/users': {
          get: { operationId: 'getUsers', tags: ['users'], responses: { '200': { description: 'OK' } } },
        },
        '/internal/ping': {
          get: {
            operationId: 'internalPing',
            tags: ['users', 'internal'],
            responses: { '200': { description: 'OK' } },
          },
        },
      },
    };

    const result = parseOpenApiSpec(spec);

    expect(result.operations.map((o) => o.id)).toEqual(['getUsers']);
    expect(result.tags).toEqual([{ name: 'users', description: 'User operations', count: 1, kind: 'module' }]);
    expect(result.info.documentedOperationCount).toBe(1);
    expect(result.info.hiddenOperationCount).toBe(1);
  });

  it('extracts operation summaries correctly', () => {
    const spec: OpenApiSpec = {
      openapi: '3.1.0',
      info: { title: 'Test API', version: '1.0.0' },
      tags: [{ name: 'users', description: 'User operations' }],
      paths: {
        '/users': {
          get: {
            operationId: 'getUsers',
            summary: 'Get all users',
            tags: ['users'],
            responses: { '200': { description: 'Success' } },
          },
        },
      },
    };

    const result = parseOpenApiSpec(spec);

    expect(result.operations).toHaveLength(1);
    expect(result.operations[0]).toMatchObject({ id: 'getUsers', method: 'get', path: '/users', tags: ['users'], summary: 'Get all users' });
    expect(result.tags).toHaveLength(1);
    expect(result.tags[0]).toMatchObject({ name: 'users', description: 'User operations', count: 1 });
  });
});

const goldenSpec = {
  openapi: '3.1.0',
  info: {
    title: 'Golden API',
    version: '9.9.9',
    description: 'Hand-owned parser fixture',
    'x-extensions': [{ key: 'x-guard', id: 'xGuard', description: 'Route guards', kind: 'middleware' }],
  },
  tags: [
    { name: moduleTag, description: 'User operations', 'x-kind': 'module' },
    { name: 'admin', 'x-kind': 'owner' },
    { name: 'data', 'x-kind': 'schema', description: 'Default schemas', 'x-default': true },
    { name: 'system', 'x-kind': 'schema', description: 'System schemas' },
  ] as OpenApiTag[],
  paths: {
    '/users': {
      get: {
        operationId: 'getUsers',
        summary: 'List users',
        tags: [moduleTag, 'admin'],
        'x-guard': ['isAuthenticated'],
        parameters: [{ name: 'q', in: 'query', required: false, schema: { type: 'string' } }],
        responses: {
          '200': {
            description: 'OK',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/User' } } },
          },
        },
      },
    },
  },
  components: {
    schemas: {
      Zebra: {
        type: 'object',
        description: 'A zebra',
        properties: { id: { type: 'string' } },
        required: ['id'],
        example: { id: 'z1' },
      },
      Alpha: { type: 'object', 'x-tags': ['system'], properties: { name: { type: 'string' } } },
      User: {
        type: 'object',
        properties: { id: { type: 'string' }, email: { type: 'string', format: 'email' } },
        required: ['id'],
        example: { id: 'u1', email: 'a@b.com' },
      },
    },
  },
} as OpenApiSpec;

describe('parseOpenApiSpec, golden fixture', () => {
  const result = parseOpenApiSpec(goldenSpec);
  const getUsers = result.operations.find((o) => o.id === 'getUsers');

  it('strips excluded (non-module) tags from operations but keeps them grouped by kind', () => {
    expect(getUsers).toBeDefined();
    expect(getUsers?.tags).toEqual([moduleTag]);
    expect(getUsers?.tagsByKind).toEqual({ module: [moduleTag], owner: ['admin'] });
  });

  it('derives entityType from a module tag matching a configured entity type', () => {
    expect(getUsers?.entityType).toBe(entityType);
  });

  it('produces a deterministic operation hash and capability flags', () => {
    expect(getUsers?.hash).toBe(`tag/${moduleTag}/GET/users`);
    expect(getUsers).toMatchObject({ hasParams: true, hasRequestBody: false, hasResponseBody: true, hasExample: true, deprecated: false });
  });

  it('extracts x-extensions declared in info onto operations', () => {
    expect(result.info.extensions).toEqual([{ key: 'x-guard', id: 'xGuard', description: 'Route guards', kind: 'middleware' }]);
    expect(getUsers?.extensions).toEqual({ xGuard: ['isAuthenticated'] });
  });

  it('lists only module-kind tags in the sidebar with per-tag counts', () => {
    expect(result.tags).toEqual([{ name: moduleTag, description: 'User operations', count: 1, kind: 'module' }]);
  });

  it('buckets component schemas by x-tags with an x-default fallback', () => {
    const byName = Object.fromEntries(result.schemas.map((s) => [s.name, s]));
    expect(byName.Alpha.schemaTag).toBe('system');
    expect(byName.Alpha.tagsByKind).toEqual({ schema: ['system'] });
    expect(byName.User.schemaTag).toBe('data');
    expect(byName.Zebra.schemaTag).toBe('data');
  });

  it('reports schema-kind tags with counts in registration order', () => {
    expect(result.schemaTags).toEqual([
      { name: 'data', description: 'Default schemas', count: 2 },
      { name: 'system', description: 'System schemas', count: 1 },
    ]);
  });

  it('sorts component schemas by owner, then module, then name', () => {
    expect(result.schemas.map((s) => s.name)).toEqual(['Alpha', 'User', 'Zebra']);
  });

  it('lifts a schema description to the card and strips it from the nested schema', () => {
    const zebra = result.schemas.find((s) => s.name === 'Zebra');
    expect(zebra?.description).toBe('A zebra');
    expect(zebra?.schema.description).toBeUndefined();
    expect(zebra?.example).toEqual({ id: 'z1' });
  });

  it('resolves a $ref response, lifting the referenced component example and request params', () => {
    const detail = result.tagDetails.get(moduleTag)?.[0];
    const ok = detail?.responses.find((r) => r.status === 200);
    expect(ok?.name).toBe('User');
    expect(ok?.ref).toBe('#/components/schemas/User');
    expect(ok?.contentType).toBe('application/json');
    expect(ok?.schema?.ref).toBe('#/components/schemas/User');
    expect(ok?.example).toEqual({ id: 'u1', email: 'a@b.com' });
    expect(detail?.request?.query?.properties?.q).toEqual({ type: 'string' });
  });

  it('keeps every switched operation and carries its switch, whatever the config the generator runs under', () => {
    const spec = {
      openapi: '3.1.0',
      info: { title: 'Switched API', version: '1.0.0' },
      paths: {
        '/plain': { get: { operationId: 'plainOp', responses: { '200': { description: 'OK' } } } },
        '/service': { get: { operationId: 'serviceOp', 'x-enabled-by': { service: 'yjs' }, responses: { '200': { description: 'OK' } } } },
        '/provider': {
          get: {
            operationId: 'providerOp',
            'x-enabled-by': { authMethod: 'oauth', provider: 'google' },
            responses: { '200': { description: 'OK' } },
          },
        },
      },
    } as OpenApiSpec;

    const byId = new Map(parseOpenApiSpec(spec).operations.map((o) => [o.id, o]));
    expect([...byId.keys()]).toEqual(['plainOp', 'serviceOp', 'providerOp']);
    expect(byId.get('plainOp')).not.toHaveProperty('enabledBy');
    expect(byId.get('serviceOp')?.enabledBy).toEqual({ service: 'yjs' });
    expect(byId.get('providerOp')?.enabledBy).toEqual({ authMethod: 'oauth', provider: 'google' });
  });

  it('carries the MCP tool an operation is exposed as', () => {
    const tool = { description: 'Read one attachment.', approvalRequired: false, entity: 'attachment' };
    const spec = {
      openapi: '3.1.0',
      info: { title: 'Tool API', version: '1.0.0' },
      paths: {
        '/plain': { get: { operationId: 'plainOp', responses: { '200': { description: 'OK' } } } },
        '/tool': { get: { operationId: 'toolOp', 'x-mcp-tool': tool, responses: { '200': { description: 'OK' } } } },
      },
    } as OpenApiSpec;

    const byId = new Map(parseOpenApiSpec(spec).operations.map((o) => [o.id, o]));
    expect(byId.get('plainOp')).not.toHaveProperty('tool');
    expect(byId.get('toolOp')?.tool).toEqual(tool);
  });
});
