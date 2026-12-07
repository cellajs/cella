/** Characters of a channel code: a digit, then six of `[a-z0-9]`. */
export const channelCodeLength = 7;

/** Characters of a row's share code: a digit, then eleven of `[a-z0-9]`, about 60 bits. */
export const shareCodeLength = 12;

/** The path a link key takes after a channel code: one lowercase letter naming the product type, then its number, e.g. `t42`. */
export const productLinkKeyPattern = '[a-z][1-9][0-9]*';

/**
 * A share link's path: a 7-character `/{code}` names a channel and `/{code}/t42` the product numbered 42 in it; a
 * 12-character `/{code}` opens the one row that holds it, and its `/t42` is a label the server checks.
 */
// The edge sends it on to `/api/links` + path (cella-cli:src/infra/caddy/Caddyfile, the Vite dev proxy), where the preview answers,
// and the service worker leaves it to the network. No app page has this shape: a code starts with a digit, while an
// organization slug and every top-level page start with a letter, and app pages are `/{tenantId}/{organizationSlug}/…`.
export const shareLinkPath = `^/[0-9](?:[a-z0-9]{${channelCodeLength - 1}}|[a-z0-9]{${shareCodeLength - 1}})(?:/${productLinkKeyPattern})?(?:\\?|$)`;
