import type { GuardedFetchInit } from '#/lib/guarded-fetch';

/** Tests point `resolve` and `transport` at a fake platform; production leaves both to the guarded fetch. */
export type PlatformFetchOptions = Pick<GuardedFetchInit, 'resolve' | 'transport'>;
