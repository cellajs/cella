import type { ApiError, NetworkError } from '~/lib/api';

/** The `meta` of every query and mutation. A type alias: `Register` takes a meta only when it extends `Record<string, unknown>`, and an interface does not. */
export type QueryMeta = {
  /** `false` keeps the query out of the persisted cache. Default: true. */
  persist?: boolean;
  /** Skips the global error toast; a function suppresses only the errors it matches, and stays out of the persisted cache. */
  suppressGlobalErrorToast?: boolean | ((error: ApiError) => boolean);
  /** On a queued mutation in the persisted cache: the version of its variables' shape. The persister sets it. */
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
