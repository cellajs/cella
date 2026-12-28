// review:reviewed by:flipvanhaaren (2026-12-12, 9786a46a)

import type { AccessScopedEntityType, ConfigSwitch } from 'shared';

/** Types of the docs JSON that `src/openapi-parser` derives from the spec and Vite serves at `/static/docs.gen/`. */

/** OpenAPI 3.2 tag kind: `module` is a sidebar group, `schema` a schema bucket, `hidden` is dropped from the docs. */
export type OpenApiTagKind = 'module' | 'maintainer' | 'schema' | 'entity' | 'hidden';

/** The `x-` keys of a tag; `x-kind` and `x-parent` carry the OpenAPI 3.2 tag fields in a 3.1 document. */
export interface GenTagExtensions {
  'x-kind'?: OpenApiTagKind;
  'x-parent'?: string;
  /** On a schema-kind tag: marks the fallback bucket for a schema whose `x-tags` list no schema-kind tag. */
  'x-default'?: boolean;
}

/** Tags grouped by kind; `other` holds the tags the spec registers no kind for. */
export type GenTagsByKind = Partial<Record<OpenApiTagKind | 'other', string[]>>;

/** A limiter's budget: `points` per `duration` seconds; `blockDuration` is how long a spent failure budget blocks. */
export interface GenRateLimitPolicy {
  mode: 'limit' | 'success' | 'fail' | 'failseries';
  points: number;
  duration: number;
  blockDuration?: number;
}

/** Metadata for one extension value, such as a specific limiter or guard. */
export interface GenExtensionValueMetadata {
  name?: string;
  description: string;
  policy?: GenRateLimitPolicy;
}

/** Custom OpenAPI extension, provided by the backend via info.x-extensions. */
export interface GenExtensionDefinition {
  key: `x-${string}`;
  /** Frontend property name, e.g. 'xGuard' */
  id: string;
  description: string;
  kind: 'middleware' | 'metadata';
  values?: Record<string, GenExtensionValueMetadata>;
}

/** The MCP tool a route is exposed as (`x-mcp-tool`); the tool's name is the operation id. */
export interface GenOperationTool {
  /** Entity the tool acts on; combined with the HTTP method to derive the required access scope. */
  entity: AccessScopedEntityType;
  /** Optional MCP-specific tool description overriding the route's OpenAPI description when models need different guidance. */
  description?: string;
  /** Whether a write tool is destructive; defaults to `true` on writes so clients prompt first (`false` on reads). */
  destructive?: boolean;
}

/** The `x-` keys of an operation, as `createXRoute` writes them; a middleware list holds function names. */
export interface GenOperationExtensions {
  /** The config switch the operation belongs to. */
  'x-enabled-by'?: ConfigSwitch;
  'x-guard'?: string[];
  'x-anonymous'?: true;
  'x-rate-limiter'?: string[];
  'x-mcp-tool'?: GenOperationTool;
}

/** Minimal operation data for table and sidebar rendering. */
export interface GenOperationSummary {
  id: string;
  hash: string;
  method: string;
  path: string;
  tags: string[];
  summary: string;
  description: string;
  deprecated: boolean;
  hasResponseBody: boolean;
  /** Whether a 2xx response has an example value */
  hasExample: boolean;
  /** Dynamic x-extensions by camelCase name */
  extensions: Record<string, string[]>;
  /** The label each value in `extensions` shows: its declared name, else the value */
  extensionNames: string[];
  tagsByKind: GenTagsByKind;
  /** The config switch the operation belongs to (`x-enabled-by`). */
  enabledBy?: ConfigSwitch;
  tool?: GenOperationTool;
  /** Security requirement alternatives, each with the scopes it needs; empty on a public operation. */
  security?: Record<string, string[]>[];
}

export interface GenTagSummary {
  name: string;
  description?: string;
  count: number;
  kind?: OpenApiTagKind;
}

export interface GenInfoSummary {
  title: string;
  version: string;
  description: string;
  openapiVersion: string;
  documentedOperationCount: number;
  /** Operations dropped from the docs by a hidden-kind tag; still present in openapi.json and the SDK. */
  hiddenOperationCount: number;
  extensions: GenExtensionDefinition[];
}

/** One resolved schema node: a response body, a request section, a component schema, or any nested property. */
export interface GenSchema {
  /** A type name, a list such as ['string', 'null'] when nullable, or 'any' when the spec specifies none; absent on an untyped anyOf/oneOf node. */
  type?: string | readonly string[];
  /** The node's own description; without one, a nullable reference or a list of unexpanded references takes its target's. */
  description?: string;
  /** Set on a property, parameter or request body that must be present. */
  required?: true;
  /** Set on a response or request body only */
  contentType?: string;
  format?: string;
  enum?: readonly (string | number | boolean | null)[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  properties?: Record<string, GenSchema>;
  additionalProperties?: GenSchema;
  itemType?: string | readonly string[];
  /** Set only for items with properties, items or anyOf/oneOf of their own */
  items?: GenSchema;
  /** The `$ref` this node was dereferenced from */
  ref?: string;
  /** Base schema reference when merged from allOf */
  extendsRef?: string;
  anyOf?: GenSchema[];
  oneOf?: GenSchema[];
  // A node carries no example: examples sit on `GenComponentSchema`, `GenResponseSummary` and `GenRequest`.
}

export interface GenResponseSummary {
  status: number;
  /** The first paragraph of the response description: a label of a few words. */
  description: string;
  /** The paragraphs after the label */
  detail?: string;
  name?: string;
  ref?: string;
  contentType?: string;
  /** Absent when the response declares no body schema */
  schema?: GenSchema;
  example?: unknown;
  /** The response headers a client acts on, such as `Retry-After` on a rate limit. */
  headers?: { name: string; description: string }[];
}

export interface GenRequest {
  /** Path parameters, always required */
  path?: GenSchema;
  /** Query parameters, each with its own required flag */
  query?: GenSchema;
  headers?: GenSchema;
  /** Request body, with its content type and required flag */
  body?: GenSchema;
  /** Example request body value */
  example?: unknown;
}

/** Detailed operation info, loaded lazily per tag. */
export interface GenOperationDetail {
  operationId: string;
  responses: GenResponseSummary[];
  request?: GenRequest;
}

/** A backend-registered tag with `kind: 'schema'`. */
export interface GenSchemaTagSummary {
  name: string;
  description: string;
  /** Number of schemas with this tag */
  count: number;
}

/** A schema from components.schemas. */
export interface GenComponentSchema {
  /** Key in components.schemas */
  name: string;
  /** Full $ref path (e.g., '#/components/schemas/UserBase') */
  ref: string;
  description?: string;
  /** The type of `schema`; absent on an untyped anyOf/oneOf schema. */
  type?: string | readonly string[];
  schema: GenSchema;
  /** Base schema reference when this schema extends another via allOf */
  extendsRef?: string;
  /** The `kind: 'schema'` tag that buckets this schema */
  schemaTag: string;
  tagsByKind: GenTagsByKind;
  example?: unknown;
}
