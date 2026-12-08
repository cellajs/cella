import type { GenComponentSchema, GenOperationSummary } from 'sdk/docs-types';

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
