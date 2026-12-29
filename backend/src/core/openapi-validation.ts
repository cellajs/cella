// review:unreviewed

import { type OpenAPIHono, z } from '@hono/zod-openapi';
import { appConfig, entityIdColumnKey, hierarchy } from 'shared';
import { isRecord } from 'shared/utils/as-record';
import type { ErrorKey } from '#/core/app-error';
import { getRegisteredTags } from '#/core/openapi-tag-registry';
import { env } from '#/env';
import { errorResponseComponents, problemJsonType } from '#/schemas/error-response-schemas';

/** Enables runtime response authoring checks (always on in test, on in dev unless `SKIP_AUTHORING_CHECKS` is set); load-time checks always run. */
export const checksAuthoringRules = appConfig.mode === 'test' || (appConfig.mode === 'development' && !env.SKIP_AUTHORING_CHECKS);

/** Rejects at boot any body specifying an ancestor channel id column; only `~move` writes those after destination checks. */
export const requireNoAncestorColumns = (entityType: string, body: string, fields: string[]) => {
  const ancestorColumns: string[] = hierarchy.getOrderedAncestors(entityType).map((ancestor) => entityIdColumnKey(ancestor));
  const named = fields.filter((field) => ancestorColumns.includes(field));
  if (named.length) {
    throw new Error(`[bodies] The ${entityType} ${body} specifies ${named.join(', ')}, which only a ~move custom method writes. Leave it out.`);
  }
};

/** The parts of a generated OpenAPI document these checks read. */
export interface OpenApiDocument {
  components?: { schemas?: Record<string, unknown> };
  paths?: Record<string, unknown>;
}

/** Rewrites the generated document into its published form. */
export const normalizeOpenApiDocument = (doc: OpenApiDocument) => {
  stripRegexFlagsFromPatterns(doc);
  foldErrorResponses(doc);
  documentCustomMethods(doc);
  documentMergePatch(doc);
};

/** The router matches no literal after a path param: a custom method `:verb` routes at `/~verb`. */
const customVerbs = new Set<string>();

export const noteCustomVerb = (verb: string) => {
  customVerbs.add(verb);
};

/** A last segment `<resource>:<verb>`, the colon sent as is or percent-encoded. */
const customMethodSuffix = /(?::|%3[aA])([a-z][a-z0-9-]*)$/;

/**
 * The routable path `<x>/~<verb>` of a request path `<x>:<verb>` whose verb a route declares.
 * @returns Undefined for any other path: a param value holding a colon reaches its route as sent.
 */
export const routablePath = (path: string): string | undefined => {
  const match = customMethodSuffix.exec(path);
  return match && customVerbs.has(match[1]) ? `${path.slice(0, match.index)}/~${match[1]}` : undefined;
};

/** A path as clients send it: a custom method's routable `/~verb` as `:verb`. */
export const clientPath = (path: string) => path.replace(/\/~([a-z][a-z0-9-]*)$/, ':$1');

const documentCustomMethods = (doc: OpenApiDocument) => {
  if (!doc.paths) return;
  doc.paths = Object.fromEntries(Object.entries(doc.paths).map(([path, item]) => [clientPath(path), item]));
};

interface RequestBodyNode {
  content?: Record<string, unknown>;
}

const fieldOperationBodies = new WeakSet<object>();

/** Registers a product update body (`{ ops, stx }`) as field operations: its route is not documented as a merge patch. */
export const registerFieldOperations = <S extends object>(schema: S): S => {
  fieldOperationBodies.add(schema);
  return schema;
};

/** The `operationId`s of patch routes whose body is field operations. */
const fieldOperationUpdates = new Set<string>();

export const notePatchBody = (operationId: string, body: unknown) => {
  if (typeof body === 'object' && body !== null && fieldOperationBodies.has(body)) fieldOperationUpdates.add(operationId);
};

/**
 * Documents each patch body as a merge patch too (RFC 7396): the JSON validator accepts every `+json` media type.
 * A body of field operations (`registerFieldOperations`) is left as it is.
 */
const documentMergePatch = (doc: OpenApiDocument) => {
  const paths = (doc.paths ?? {}) as Record<string, { patch?: { operationId?: string; requestBody?: RequestBodyNode } }>;
  for (const { patch } of Object.values(paths)) {
    const content = patch?.requestBody?.content;
    if (patch?.operationId && fieldOperationUpdates.has(patch.operationId)) continue;
    if (content?.['application/json']) content['application/merge-patch+json'] = content['application/json'];
  }
};

/** Per `operationId`, the error statuses its route documents. */
const documentedErrorStatuses = new Map<string, ReadonlySet<number>>();

export const noteDocumentedErrors = (operationId: string, statuses: number[]) => {
  documentedErrorStatuses.set(operationId, new Set(statuses));
};

/**
 * Returns a fix hint for an undocumented error status returned by a `createXRoute` route.
 * @returns Undefined when documented, or for undeclared 5xx and `write_conflict` statuses.
 */
export const undocumentedErrorStatus = (operationId: string | undefined, status: number, type: ErrorKey): string | undefined => {
  if (!operationId || status >= 500 || type === 'write_conflict') return undefined;
  const documented = documentedErrorStatuses.get(operationId);
  if (!documented || documented.has(status)) return undefined;
  return `${operationId} returned ${status}, which its route does not document: spread errors(${status}) into its responses, or let the guard, limiter or lock that rejects with it declare it in errors.`;
};

/** Per `operationId`, declared schemas for 2xx JSON responses. */
const responseSchemas = new Map<string, Map<number, z.core.$ZodType>>();

type ResponseDocs = Record<string, { content?: Record<string, { schema?: unknown } | undefined> } | object>;

export const noteResponseSchemas = (operationId: string, responses: ResponseDocs) => {
  if (!checksAuthoringRules) return;
  const schemas = new Map<number, z.core.$ZodType>();
  for (const [status, response] of Object.entries(responses)) {
    const schema = 'content' in response ? response.content?.['application/json']?.schema : undefined;
    if (Number(status) < 300 && schema instanceof z.ZodType) schemas.set(Number(status), schema);
  }
  responseSchemas.set(operationId, schemas);
};

/** Paths from `at` for members of `value` not declared in `schema`. */
const undeclaredMembers = (schema: z.core.$ZodType, value: unknown, at: string): string[] => {
  if (schema instanceof z.ZodObject) {
    if (!isRecord(value)) return [];
    const { shape } = schema;
    const { catchall } = schema._zod.def;
    const open = catchall instanceof z.ZodNever ? undefined : catchall;
    return Object.entries(value).flatMap(([key, member]) => {
      const declared = Object.hasOwn(shape, key) ? shape[key] : open;
      return declared ? undeclaredMembers(declared, member, `${at}.${key}`) : [`${at}.${key}`];
    });
  }
  if (schema instanceof z.ZodArray) return Array.isArray(value) ? value.flatMap((item) => undeclaredMembers(schema.element, item, `${at}[]`)) : [];
  if (schema instanceof z.ZodRecord) {
    return isRecord(value) ? Object.entries(value).flatMap(([key, member]) => undeclaredMembers(schema.valueType, member, `${at}.${key}`)) : [];
  }
  if (schema instanceof z.ZodUnion) {
    const parsing = schema.options.filter((option) => z.safeParse(option, value).success);
    const judged = (parsing.length ? parsing : schema.options).map((option) => undeclaredMembers(option, value, at));
    return judged.reduce((fewest, members) => (members.length < fewest.length ? members : fewest));
  }
  if (schema instanceof z.ZodLazy) return undeclaredMembers(schema._zod.def.getter(), value, at);
  if (schema instanceof z.ZodPipe) return undeclaredMembers(schema._zod.def.in, value, at);
  // Optional, nullable, default, readonly and the other wrappers hold one schema.
  const { innerType } = schema._zod.def as { innerType?: z.core.$ZodType };
  return innerType ? undeclaredMembers(innerType, value, at) : [];
};

/**
 * Returns an error message listing members in a 2xx JSON response missing from its schema (e.g. leaked secret columns).
 * @returns Undefined when all members are declared or the status has no JSON schema.
 */
export const undeclaredResponseMembers = (operationId: string, status: number, body: unknown): string | undefined => {
  const schema = responseSchemas.get(operationId)?.get(status);
  const members = [...new Set(schema ? undeclaredMembers(schema, body, 'body') : [])];
  if (!members.length) return undefined;
  return `${operationId} returned ${status} with ${members.slice(0, 5).join(', ')}, which its response schema does not declare: select the served columns (servedColumns, servedRow), or declare the field.`;
};

interface SchemaNode {
  $ref?: string;
  allOf?: SchemaNode[];
  properties?: Record<string, unknown>;
  additionalProperties?: unknown;
  example?: unknown;
  'x-tags'?: unknown;
}

/** The fields a schema node declares; undefined when it takes `additionalProperties`, which no example exceeds. */
const declaredFields = (node: SchemaNode | undefined, schemas: Record<string, SchemaNode>): Set<string> | undefined => {
  if (!node) return new Set();
  if (node.$ref) return declaredFields(schemas[node.$ref.split('/').pop() ?? ''], schemas);
  if (node.additionalProperties) return undefined;
  const fields = new Set(Object.keys(node.properties ?? {}));
  for (const part of node.allOf ?? []) {
    const partFields = declaredFields(part, schemas);
    if (!partFields) return undefined;
    for (const field of partFields) fields.add(field);
  }
  return fields;
};

/** Flags mock fields omitted from the schema, as mocks derive from table rows. */
const undeclaredExampleFields = (schema: SchemaNode, schemas: Record<string, SchemaNode>): string[] => {
  const { example } = schema;
  if (example === null || typeof example !== 'object' || Array.isArray(example)) return [];
  const declared = declaredFields(schema, schemas);
  return declared?.size ? Object.keys(example).filter((field) => !declared.has(field)) : [];
};

/** Boot check of the generated document; throws on the first unknown `x-tags` entry or undeclared example field. */
export const validateOpenApiDocument = (doc: OpenApiDocument) => {
  const known = new Set(getRegisteredTags().map((t) => t.tag));
  const schemas = (doc.components?.schemas ?? {}) as Record<string, SchemaNode>;

  for (const [name, schema] of Object.entries(schemas)) {
    const undeclared = undeclaredExampleFields(schema, schemas);
    if (undeclared.length) {
      throw new Error(
        `Schema "${name}" has an example with ${undeclared.join(', ')}, which the schema does not declare. Keep the field off the response and the mock, or declare it; a writer id is declared as a reference (auditShape), never as a raw id.`,
      );
    }

    const tags = schema['x-tags'];
    if (tags === undefined) continue;
    if (!Array.isArray(tags)) throw new Error(`Schema "${name}" has non-array x-tags`);
    for (const t of tags) {
      if (typeof t !== 'string' || !known.has(t)) {
        throw new Error(`Schema "${name}" references unknown x-tag "${String(t)}". Register it in openapi-tag-registry.ts.`);
      }
    }
  }
};

/**
 * Boot check of every registered route. For a repeated method and path, the router runs the first and the document describes the last.
 * @throws Error listing each repeated `operationId`, and each repeated method and path that differ at most in param names.
 */
export const validateRoutes = (definitions: OpenAPIHono['openAPIRegistry']['definitions']) => {
  const routesByClaim = new Map<string, string[]>();
  for (const definition of definitions) {
    if (definition.type !== 'route') continue;
    const { method, path, operationId } = definition.route;
    const verb = method.toUpperCase();
    for (const claim of [`operationId ${operationId}`, `${verb} ${path.replace(/\{[^}]+\}/g, '{}')}`]) {
      routesByClaim.set(claim, [...(routesByClaim.get(claim) ?? []), `${operationId} (${verb} ${path})`]);
    }
  }
  const repeated = [...routesByClaim].filter(([, routes]) => routes.length > 1).map(([claim, routes]) => `${claim}: ${routes.join(', ')}`);
  if (repeated.length) throw new Error(`[routes] Declared more than once:\n${repeated.join('\n')}`);
};

interface ResponseNode {
  $ref?: string;
  description?: string;
  content?: Record<string, { schema?: { $ref?: string } }>;
}

/** Replaces each shared error response the generator inlines with a `$ref` to its component. */
const foldErrorResponses = (doc: OpenApiDocument) => {
  const paths = (doc.paths ?? {}) as Record<string, Record<string, { responses?: Record<string, ResponseNode> }>>;
  for (const pathItem of Object.values(paths)) {
    for (const { responses } of Object.values(pathItem)) {
      for (const [status, response] of Object.entries(responses ?? {})) {
        if (response.$ref || !responses) continue;
        const name = response.content?.[problemJsonType]?.schema?.$ref?.split('/').pop();
        if (name && errorResponseComponents.get(name) === response.description) responses[status] = { $ref: `#/components/responses/${name}` };
      }
    }
  }
};

/** zod-openapi serializes RegExp via `String(re)`, yielding `^foo$/u`; JSON Schema patterns are source-only. */
const flagSuffix = /\/[gimsuy]+$/;
const stripRegexFlagsFromPatterns = (node: unknown): void => {
  if (Array.isArray(node)) {
    for (const item of node) stripRegexFlagsFromPatterns(item);
    return;
  }
  if (!isRecord(node)) return;
  if (typeof node.pattern === 'string') node.pattern = node.pattern.replace(flagSuffix, '');
  for (const v of Object.values(node)) stripRegexFlagsFromPatterns(v);
};
