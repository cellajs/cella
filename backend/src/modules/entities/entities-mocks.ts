// review:unreviewed

/** OpenAPI example for a stream catchup response. */
export const mockCatchupResponse = () => ({
  organizations: { 'org-example-id': { signals: { 'membership.changed': 1 }, jitterWindow: 4000 } },
  lanes: [],
  generation: 1,
});
