import { z } from '@hono/zod-openapi';
import { appConfig } from 'shared';
import { isRecord } from 'shared/utils/as-record';
import type { ErrorKey } from '#/core/error';
import { getRegisteredTags } from '#/core/openapi-tag-registry';
import { errorResponseComponents, problemJsonType } from '#/schemas/error-response-schemas';

/**
 * Whether a request's answer is checked against the rules for whoever writes routes (a documented status, an entity
 * tag): where routes are written and tested. A rule a route module breaks at load is refused in every mode.
 */
export const checksAuthoringRules = appConfig.mode === 'development' || appConfig.mode === 'test';

/** The parts of a generated OpenAPI document these checks read. */
export type OpenApiDocument = { components?: { schemas?: Record<string, unknown> }; paths?: Record<string, unknown> };

/**
 * Normalize generated OpenAPI fields that need source-library compatibility fixes, fold the shared error responses into
 * their `$ref`s, and give custom methods and updates their AEP form.
 */
export const normalizeOpenApiDocument = (doc: OpenApiDocument) => {
  stripRegexFlagsFromPatterns(doc);
  foldErrorResponses(doc);
  documentCustomMethods(doc);
  documentMergePatch(doc);
};

/**
 * Verbs routes declare as custom methods. A router matches no literal after a path param, so a route declares the
 * custom method `:verb` at the routable path `/~verb`, and the server rewrites a request for `<resource>:<verb>` to it.
 */
const customVerbs = new Set<string>();

export const recordCustomVerb = (verb: string) => {
  customVerbs.add(verb);
};

/** A last segment `<resource>:<verb>`, the colon sent as is or percent-encoded. */
const customMethodSuffix = /(?::|%3[aA])([a-z][a-z0-9-]*)$/;

/**
 * The routable path of a request path that ends in a custom method a route declares: `<x>:<verb>` as `<x>/~<verb>`.
 * @returns Undefined for any other path, so a param value holding a colon reaches its route as sent.
 */
export const routablePath = (path: string): string | undefined => {
  const match = customMethodSuffix.exec(path);
  return match && customVerbs.has(match[1]) ? `${path.slice(0, match.index)}/~${match[1]}` : undefined;
};

/** A path as clients send it: a custom method's routable `/~verb` as `:verb`. */
export const clientPath = (path: string) => path.replace(/\/~([a-z][a-z0-9-]*)$/, ':$1');

/** The paths of the document as clients send them. */
const documentCustomMethods = (doc: OpenApiDocument) => {
  if (!doc.paths) return;
  doc.paths = Object.fromEntries(Object.entries(doc.paths).map(([path, item]) => [clientPath(path), item]));
};

type RequestBodyNode = { content?: Record<string, unknown> };

/** Update bodies of field operations with their timestamps (`{ ops, stx }`), which the sync engine merges field by field. */
const fieldOperationBodies = new WeakSet<object>();

/** Marks a product update body as field operations, so its route is not documented as taking a merge patch. */
export const markFieldOperations = <S extends object>(schema: S): S => {
  fieldOperationBodies.add(schema);
  return schema;
};

/** The `operationId`s of patch routes whose body is field operations. */
const fieldOperationUpdates = new Set<string>();

export const recordPatchBody = (operationId: string, body: unknown) => {
  if (typeof body === 'object' && body !== null && fieldOperationBodies.has(body)) fieldOperationUpdates.add(operationId);
};

/**
 * An update takes a JSON Merge Patch (RFC 7396): the JSON body validator accepts every `+json` media type, so a patch
 * route's `application/json` body is documented as `application/merge-patch+json` too. A product update takes field
 * operations (`markFieldOperations`) and is left as it is.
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

export const recordDocumentedErrors = (operationId: string, statuses: number[]) => {
  documentedErrorStatuses.set(operationId, new Set(statuses));
};

/**
 * The authoring mistake behind an error status a route answers without documenting it, as a message naming the fix.
 * @returns Undefined for a documented status, a request no `createXRoute` route matched, or an answer no route documents
 * on its own: a server error, and the 409 `write_conflict` the database gives any transaction a concurrent one beat.
 */
export const undocumentedErrorStatus = (operationId: string | undefined, status: number, type: ErrorKey): string | undefined => {
  if (!operationId || status >= 500 || type === 'write_conflict') return undefined;
  const documented = documentedErrorStatuses.get(operationId);
  if (!documented || documented.has(status)) return undefined;
  return `${operationId} answered ${status}, which its route does not document: spread errors(${status}) into its responses, or let the guard, limiter or lock that refuses with it declare it in errors.`;
};

/** Per `operationId`, the schema of each 2xx JSON answer its route declares, kept where routes are written and tested. */
const responseSchemas = new Map<string, Map<number, z.core.$ZodType>>();

type ResponseDocs = Record<string, { content?: Record<string, { schema?: unknown } | undefined> } | object>;

export const recordResponseSchemas = (operationId: string, responses: ResponseDocs) => {
  if (!checksAuthoringRules) return;
  const schemas = new Map<number, z.core.$ZodType>();
  for (const [status, response] of Object.entries(responses)) {
    const schema = 'content' in response ? response.content?.['application/json']?.schema : undefined;
    if (Number(status) < 300 && schema instanceof z.ZodType) schemas.set(Number(status), schema);
  }
  responseSchemas.set(operationId, schemas);
};

/**
 * The members of `value` that `schema` does not name, as paths from `at`. Strict where the schema names its keys: a
 * record, a catchall and an unknown name none, and a union holds a value when one option it parses as names them all.
 */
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
 * The authoring mistake behind a 2xx JSON answer with members its route's response schema does not declare, as a
 * message naming them and the fix: a whole-row select that sends a column the schema leaves out, a secret among them.
 * @returns Undefined for an answer of declared members alone, or of a status its route declares no JSON schema for.
 */
export const undeclaredResponseMembers = (operationId: string, status: number, body: unknown): string | undefined => {
  const schema = responseSchemas.get(operationId)?.get(status);
  const members = [...new Set(schema ? undeclaredMembers(schema, body, 'body') : [])];
  if (!members.length) return undefined;
  return `${operationId} answered ${status} with ${members.slice(0, 5).join(', ')}, which its response schema does not declare: select the served columns (servedColumns, servedRow), or declare the field.`;
};

/** The parts of a component schema the boot check reads. */
type SchemaNode = {
  $ref?: string;
  allOf?: SchemaNode[];
  properties?: Record<string, unknown>;
  additionalProperties?: unknown;
  example?: unknown;
  'x-tags'?: unknown;
};

/**
 * The fields a schema node declares, through its `allOf` parts and `$ref`s.
 * @returns Undefined for a node that takes members beyond the declared ones (`additionalProperties`), which no example exceeds.
 */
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

/**
 * A response mock is built from the row. A field in it that the schema leaves out is a column the answer most likely
 * sends too, while the document and the SDK say it does not exist. A union declares no fields of its own and is skipped.
 */
const undeclaredExampleFields = (schema: SchemaNode, schemas: Record<string, SchemaNode>): string[] => {
  const { example } = schema;
  if (example === null || typeof example !== 'object' || Array.isArray(example)) return [];
  const declared = declaredFields(schema, schemas);
  return declared?.size ? Object.keys(example).filter((field) => !declared.has(field)) : [];
};

/**
 * The boot check of the generated document: every `x-tags` entry must name a registered tag, and the example of a
 * named schema holds only fields the schema declares. Throws on the first violation.
 */
export const validateOpenApiDocument = (doc: OpenApiDocument) => {
  const known = new Set(getRegisteredTags().map((t) => t.tag));
  const schemas = (doc.components?.schemas ?? {}) as Record<string, SchemaNode>;

  for (const [name, schema] of Object.entries(schemas)) {
    const undeclared = undeclaredExampleFields(schema, schemas);
    if (undeclared.length) {
      throw new Error(
        `Schema "${name}" has an example with ${undeclared.join(', ')}, which the schema does not declare. Keep the field off the answer and the mock, or declare it; a writer id is declared as a reference (auditShape), never as a raw id.`,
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

type ResponseNode = { $ref?: string; description?: string; content?: Record<string, { schema?: { $ref?: string } }> };

/**
 * A route carries a shared error response as a Zod-backed response, which the generator inlines per operation. Written
 * here as the `$ref` to its component (`registerAllErrorResponses`), so the document holds each error body once.
 */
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
  if (node === null || typeof node !== 'object') return;
  const obj = node as Record<string, unknown>;
  if (typeof obj.pattern === 'string') obj.pattern = obj.pattern.replace(flagSuffix, '');
  for (const v of Object.values(obj)) stripRegexFlagsFromPatterns(v);
};
