import { onModuleRegister } from 'shared/module-registry';

/** OpenAPI 3.2 tag kind: `module` is a sidebar group, `schema` a schema bucket, `hidden` is dropped from the docs. */
export type OpenApiTagKind = 'module' | 'maintainer' | 'schema' | 'entity' | 'hidden';

interface OpenApiTag {
  tag: string;
  description: string;
  /** Short display name (OpenAPI 3.2.0 `summary` field). */
  summary?: string;
  /** Parent tag name for hierarchical grouping (OpenAPI 3.2.0). */
  parent?: string;
  kind?: OpenApiTagKind;
  externalDocs?: { url: string; description?: string };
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

/** Default maintainer tags, registered eagerly so module tags can reference them as parents. */
registerTag({ tag: 'cella', kind: 'maintainer', description: 'Core modules provided by the template.' });

registerTag({ tag: 'app', kind: 'maintainer', description: 'Application-specific modules.' });

/** Buckets of the docs schemas page, which a component joins through its `x-tags`. */
const schemaKinds = ['data', 'embedded', 'stream', 'errors'] as const;

export type SchemaKind = (typeof schemaKinds)[number];

const schemaKindDescriptions: Record<SchemaKind, string> = {
  data: 'Shapes an operation returns whole: each entity as the API returns it, and the shapes several operations share. A shape one operation alone returns is documented on that operation, unless it is a concept of its own, such as the signed-in user.',
  embedded:
    'Shapes that appear only inside other shapes, in a response or a request: a writer reference, a user or a channel as another entity carries it, a membership, and the sync envelope of a write. An embedded schema holds the fields every embedding shows; the entity in full is under data.',
  stream:
    'The frames of the stream: a change of product rows, a signal that something else changed, and the error that ends the stream. The stream operation sends one of them per event.',
  errors: 'The error body every operation answers with, and the form it takes per status.',
};
for (const kind of schemaKinds) registerTag({ tag: kind, kind: 'schema', default: kind === 'data', description: schemaKindDescriptions[kind] });

// Entity-kind tags: a route adds `'channel'` or `'product'` to its `tags`.
registerTag({ tag: 'channel', kind: 'entity', description: 'Operations on channel entities: the entities that have memberships.' });

registerTag({ tag: 'product', kind: 'entity', description: 'Operations on product entities: the content entities, which have no memberships.' });

// A route adds `'internal'` to its `tags` to drop from the docs and stay in the SDK.
registerTag({ tag: 'internal', kind: 'hidden', description: 'Operations hidden from the public API reference.' });

// Last in the file: `onModuleRegister` replays modules registered earlier, whose tags need `registerTag` initialized.
// A module description wraps across source lines; the spec gets it as one line.
onModuleRegister(({ name, maintainer, description, packages, hidden }) => {
  if (packages.includes('backend')) {
    registerTag({ tag: name, kind: hidden ? 'hidden' : 'module', parent: maintainer, description: description.replace(/\s+/g, ' ') });
  }
});
