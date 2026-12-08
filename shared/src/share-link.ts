/** Characters of a row's share code: a digit, then eleven of `[a-z0-9]`, about 60 bits. */
export const shareCodeLength = 12;

/** The characters of a share code, whatever its length: a digit, then lowercase letters and digits. */
export const shareCodePattern = /^[0-9][a-z0-9]*$/;

/** The label a share link may take after its code: one lowercase letter naming the product type, then its number, e.g. `a7`. */
export const productLinkKeyPattern = '[a-z][1-9][0-9]*';

/** A share link's path: `/{code}` opens the one row that holds the code, and its `/a7` is a label the server checks. */
// The edge sends it on to `/api/links` + path (cella-cli:src/infra/caddy/Caddyfile, the Vite dev proxy), where the preview answers,
// and the service worker leaves it to the network. No app page has this shape: a code starts with a digit, while an
// organization slug and every top-level page start with a letter, and app pages are `/{tenantId}/{organizationSlug}/…`.
export const shareLinkPath = `^/[0-9][a-z0-9]{${shareCodeLength - 1}}(?:/${productLinkKeyPattern})?(?:\\?|$)`;
