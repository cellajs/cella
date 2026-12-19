// review:unreviewed

/** The most one tenant holds of something all tenants use together: three quarters, and never less than one. */
export const tenantPartOf = (whole: number): number => Math.max(1, Math.floor((whole * 3) / 4));
