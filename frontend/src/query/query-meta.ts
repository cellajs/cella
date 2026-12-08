import type { ApiError, NetworkError } from '~/lib/api';

/** A type alias: `Register` needs a meta that extends `Record<string, unknown>`, and an interface does not. */
export type QueryMeta = {
  /** `false` keeps the query out of the persisted cache. Default: true. */
  persist?: boolean;
  /** A function skips the global toast only for the errors it matches; it is never persisted. */
  suppressGlobalErrorToast?: boolean | ((error: ApiError) => boolean);
  /** Version of a persisted mutation's variables shape; set by the persister. */
  variablesVersion?: number;
};

// Makes ApiError or NetworkError the default error type of every TanStack Query hook, and QueryMeta the type of every `meta`.
declare module '@tanstack/react-query' {
  interface Register {
    defaultError: ApiError | NetworkError;
    queryMeta: QueryMeta;
    mutationMeta: QueryMeta;
  }
}
