// review:unreviewed

import type { ModuleConfig } from 'shared/module-registry';

/** OpenAPI 3.2 tag kind: `module` is a sidebar group, `schema` a schema bucket, `hidden` is dropped from the docs. */
export type OpenApiTagKind = 'module' | 'maintainer' | 'schema' | 'entity' | 'hidden';

interface OpenApiTag {
  tag: string;
  description: string;
  /** Parent tag name for hierarchical grouping (OpenAPI 3.2.0). */
  parent?: string;
  kind: OpenApiTagKind;
  /** For schema-kind tags: marks the fallback bucket when a component schema has no `x-tags`. */
  default?: boolean;
}

/** Insertion order is the display order. */
const tagRegistry = new Map<string, OpenApiTag>();

const registerTag = (tag: OpenApiTag): void => {
  if (!tagRegistry.has(tag.tag)) tagRegistry.set(tag.tag, tag);
};

/** Every registered tag, in display order. */
export const getRegisteredTags = (): OpenApiTag[] => [...tagRegistry.values()];

// Registered eagerly so module tags can reference them as parents.
registerTag({ tag: 'cella', kind: 'maintainer', description: 'Core modules provided by the template.' });

registerTag({ tag: 'app', kind: 'maintainer', description: 'Application-specific modules.' });

/** Buckets of the docs schemas page, which a component joins through its `x-tags`. */
const schemaKinds = ['data', 'embedded', 'stream', 'errors'] as const;

export type SchemaKind = (typeof schemaKinds)[number];

const schemaKindDescriptions: Record<SchemaKind, string> = {
  data: 'Top-level response schemas, including complete entity representations and schemas shared across multiple operations. Single-operation response schemas are documented inline unless they represent a standalone domain concept such as the signed-in user.',
  embedded:
    'Nested schemas used only within other request or response objects, such as actor references, compact user or channel summaries, memberships, and the edit times of a product row. Each embedded schema contains the subset of fields shared across embeddings; full entity schemas are listed under data.',
  stream: 'Event frame schemas emitted by the real-time stream: product row changes, non-row change signals, and terminal stream errors.',
  errors: 'Standard error response payloads returned by API operations, including status-specific error formats.',
};
for (const kind of schemaKinds) registerTag({ tag: kind, kind: 'schema', default: kind === 'data', description: schemaKindDescriptions[kind] });

// Entity-kind tags: a module adds `'channel'` or `'product'` to the tags it passes `createXRoutes`.
registerTag({ tag: 'channel', kind: 'entity', description: 'Operations on channel entities, which support memberships.' });

registerTag({ tag: 'product', kind: 'entity', description: 'Operations on product entities, which are content entities without memberships.' });

/** Registers a backend module tag under its maintainer, collapsing multiline descriptions to one line. */
export const registerModuleTag = ({ name, maintainer, description, packages, hidden }: ModuleConfig): void => {
  if (packages.includes('backend')) {
    registerTag({ tag: name, kind: hidden ? 'hidden' : 'module', parent: maintainer, description: description.replace(/\s+/g, ' ') });
  }
};
