// review:unreviewed

import type { SchemaKind } from '#/core/openapi-tag-registry';

/** Schema-kind, module and maintainer tags; `openapi-registration` validates the names after all modules register. */
export const schemaTags = (kind: SchemaKind, ...tags: string[]): string[] => [kind, ...tags];
