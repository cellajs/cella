// review:reviewed by:flipvanhaaren (2026-12-16, 8856b499)

import type { ApiError, NetworkError } from '~/lib/api';

/** A type alias: `Register` needs a meta that extends `Record<string, unknown>`, and an interface does not. */
// biome-ignore lint/style/useConsistentTypeDefinitions: an interface has no index signature, which TanStack's Register meta asks for
export type QueryMeta = {
  /** `false` keeps the query out of the persisted cache. Default: true. */
  persist?: boolean;
  /** A function skips the global toast only for the errors it matches; it is never persisted. */
  suppressGlobalErrorToast?: boolean | ((error: ApiError) => boolean);
  /** Form id for restoring unsaved values if a create mutation is rejected (`rejected-values.ts`). */
  unsavedFormId?: string;
};

/** For a query whose view shows a failure in place of its content: only a 429 still toasts, for its retry countdown. */
export const inPlaceErrorMeta = (meta?: QueryMeta): QueryMeta => ({ ...meta, suppressGlobalErrorToast: ({ status }) => status !== 429 });

/** For a mutation whose form shows a taken slug on its field, with `showTakenSlug`: `slug_exists` toasts nowhere else. */
export const takenSlugMeta: QueryMeta = { suppressGlobalErrorToast: (error) => error.type === 'slug_exists' };

declare module '@tanstack/react-query' {
  interface Register {
    defaultError: ApiError | NetworkError;
    queryMeta: QueryMeta;
    mutationMeta: QueryMeta;
  }
}
