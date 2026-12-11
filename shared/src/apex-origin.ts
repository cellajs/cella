// review status:unreviewed

/** The apex origin the load balancer redirects to `www.<zone>`; undefined when the app host is not `www.<zone>`. */
// A copy of the function in cella-cli `src/infra/lib/naming.ts`; `cella/tests/apex-origin.test.ts` keeps both equal.
export function redirectedApexOrigin(appHost: string, zone: string): string | undefined {
  return appHost === `www.${zone}` ? `https://${zone}` : undefined;
}
