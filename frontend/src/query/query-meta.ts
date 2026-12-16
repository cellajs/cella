// review:reviewed by:flipvanhaaren (2026-12-16, 8856b499)

import type { ApiError, NetworkError } from '~/lib/api';

/** A type alias: `Register` needs a meta that extends `Record<string, unknown>`, and an interface does not. */
// biome-ignore lint/style/useConsistentTypeDefinitions: an interface has no index signature, which TanStack's Register meta asks for
export type QueryMeta = {
  /** `false` keeps the query out of the persisted cache. Default: true. */
  persist?: boolean;
  /** A function skips the global toast only for the errors it matches; it is never persisted. */
  suppressGlobalErrorToast?: boolean | ((error: ApiError) => boolean);
  /** Version of a persisted mutation's variables shape; set by the persister. */
  variablesVersion?: number;
  /** The form a create was sent from, whose draft takes the values back on a refusal (`refused-drafts.ts`). */
  draftFormId?: string;
};

declare module '@tanstack/react-query' {
  interface Register {
    defaultError: ApiError | NetworkError;
    queryMeta: QueryMeta;
    mutationMeta: QueryMeta;
  }
}
