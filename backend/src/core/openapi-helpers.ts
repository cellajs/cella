// review status:unreviewed

import { toSnakeCase } from 'drizzle-orm/casing';
import type { SchemaKind } from '#/core/openapi-tag-registry';

/** Schema-kind, module and maintainer tags; `openapi-registration` validates the names after all modules register. */
export const schemaTags = (kind: SchemaKind, ...tags: string[]): string[] => [kind, ...tags];

/** Kebab case split into words the way drizzle names columns: `serviceAccount` becomes `service-account`. */
export const toKebabCase = (text: string) => toSnakeCase(text).replaceAll('_', '-');
