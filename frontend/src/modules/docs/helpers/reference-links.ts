// review status:unreviewed

import type { GenComponentSchema, GenOperationSummary } from 'sdk/docs-types';

/** A half of the API reference: a page of tags. */
export type DocsReference = 'operations' | 'schemas';

/** Each reference's page, and the search param that opens a tag there. */
export const docsReferences = {
  operations: { route: '/docs/operations', tagParam: 'operationTag' },
  schemas: { route: '/docs/schemas', tagParam: 'schemaTag' },
} as const satisfies Record<DocsReference, { route: string; tagParam: string }>;

export const schemaAnchor = (schema: GenComponentSchema) => schema.ref.replace(/^#/, '');

// A link opens the section's tag too: a reference page renders a section's details only while its tag is open.

export const schemaLinkOptions = (schema: GenComponentSchema) => ({
  to: '/docs/schemas' as const,
  search: { schemaTag: schema.schemaTag },
  hash: schemaAnchor(schema),
});

export const operationLinkOptions = (operation: GenOperationSummary) => ({
  to: '/docs/operations' as const,
  search: { operationTag: operation.tags[0] },
  hash: operation.hash,
});
