// review status:unreviewed

/** Characters of a row's share code: a digit, then eleven of `[a-z0-9]`, about 60 bits. */
export const shareCodeLength = 12;

/** A share code's characters, at any length. */
export const shareCodePattern = /^[0-9][a-z0-9]*$/;

/** The optional label after a share code, in either case: a letter naming the product type, then the product's number, e.g. `a7`. */
export const shareLabelPattern = '[a-zA-Z][1-9][0-9]*';

/** A share link's path: `/{code}` opens the row holding the code, and the server checks the optional `/a7` label. */
// Caddy (cella-cli) and the Vite dev proxy send it to `/api/links`, and the service worker leaves it to the network.
// No app page matches: a code starts with a digit, a top-level page and an organization slug with a letter,
// and a tenant page is `/{tenantId}/{organizationSlug}/…`.
// Capitals pass, for a link typed by hand: the API lowercases the code and the label.
export const shareLinkPath = `^/[0-9][a-zA-Z0-9]{${shareCodeLength - 1}}(?:/${shareLabelPattern})?(?:\\?|$)`;
