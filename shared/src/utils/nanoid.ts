// review:unreviewed

import { customAlphabet } from 'nanoid';

const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** 24 characters by default. */
export const nanoid = customAlphabet(alphabet, 24);

/**
 * Every tenant id: the generator draws from `alphabet`, seed and test ids add hyphens.
 * Never empty: the tenant policy matches no row while `app.tenant_id` is unset ('').
 */
export const tenantIdPattern = /^[a-z0-9-]+$/;

/** Reserved for public, platform-wide content. */
const reservedTenantId = 'public';

const tenantIdCandidate = customAlphabet(alphabet, 6);

/** 6 characters, short enough to read in a URL, and never the reserved id. */
export function nanoidTenant(): string {
  let id = tenantIdCandidate();
  while (id === reservedTenantId) {
    id = tenantIdCandidate();
  }
  return id;
}
