// review:unreviewed

import type { GenOperationExtensions } from 'sdk/docs-types';

/** The JSON Schema members tests read from the document; a schema of the document is assignable to it. */
export interface SchemaNode {
  $ref?: string;
  type?: string | string[];
  maxItems?: number;
  maxProperties?: number;
  maxLength?: number;
  format?: string;
  enum?: unknown[];
  const?: unknown;
  items?: SchemaNode;
  properties?: Record<string, SchemaNode>;
  additionalProperties?: boolean | SchemaNode;
  allOf?: SchemaNode[];
  anyOf?: SchemaNode[];
  oneOf?: SchemaNode[];
}

const httpMethods = ['get', 'post', 'put', 'patch', 'delete'] as const;

/** The app's own OpenAPI document, where a custom method reads `/~verb`. The route import is deferred so mocks are set up first. */
export async function readOpenApiDocument() {
  const { apiApp } = await import('#/routes');
  const { paths: served = {}, components } = apiApp.getOpenAPI31Document({ openapi: '3.1.0', info: { title: 'tests', version: '0' } });
  const paths: Record<string, (typeof served)[string] & { [M in (typeof httpMethods)[number]]?: GenOperationExtensions }> = served;
  const schemas: Record<string, SchemaNode> = components?.schemas ?? {};
  return { paths, schemas };
}

/** Every operation of the document with its path and method, a switched-off one included. */
export async function readOperations() {
  const { paths } = await readOpenApiDocument();
  return Object.entries(paths).flatMap(([path, item]) =>
    httpMethods.flatMap((method) => {
      const operation = item[method];
      return operation ? [{ path, method, operation }] : [];
    }),
  );
}
