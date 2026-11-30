import { toSnakeCase } from 'drizzle-orm/casing';
import type { SchemaKind } from '#/core/openapi-tag-registry';

/** Schema-kind, module and owner tags; `openapi-registration` validates the names after all modules register. */
export const schemaTags = (kind: SchemaKind, ...tags: string[]): string[] => [kind, ...tags];

/** `ServiceAccount`, `serviceAccount` and `service_account` as `service-account`, split into words the way drizzle names columns. */
export const toKebabCase = (text: string) => toSnakeCase(text).replaceAll('_', '-');
