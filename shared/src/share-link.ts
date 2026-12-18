// review:unreviewed

/** Characters of a row's share code: a digit, then eleven of `[a-z0-9]`, about 60 bits. */
export const shareCodeLength = 12;

/** Characters of a product row's link code: a digit, then nine of `[a-z0-9]`. Its length tells it from a share code. */
export const linkCodeLength = 10;

/** The characters of a share code and of a link code, at any length. */
export const shareCodePattern = /^[0-9][a-z0-9]*$/;

/** The optional label after a share code, in either case: a letter naming the product type, then the product's number, e.g. `a7`. */
export const shareLabelPattern = '[a-zA-Z][1-9][0-9]*';

/**
 * The path of a share link and of a short link: `/{code}` with a share code or a link code, and an optional `/a7` label.
 * A share code opens its row to a visitor. A link code is an address: its reader signs in and must be allowed to read the row.
 */
// Caddy (cella-cli) and the Vite dev proxy send it to `/api/links`. The service worker leaves a share code to the network
// and answers a link code itself.
// No app page matches: a code starts with a digit, a top-level page and an organization slug with a letter,
// and a tenant page is `/{tenantId}/{organizationSlug}/…`.
// Capitals pass, for a link typed by hand: the API lowercases the code and the label.
export const shareLinkPath = `^/[0-9](?:[a-zA-Z0-9]{${linkCodeLength - 1}}|[a-zA-Z0-9]{${shareCodeLength - 1}})(?:/${shareLabelPattern})?(?:\\?|$)`;

/** A short link's pathname, its link code the one group: the service worker opens this path without the network. */
export const linkCodePathname = `^/([0-9][a-zA-Z0-9]{${linkCodeLength - 1}})(?:/${shareLabelPattern})?$`;

/** The app page that opens the row of a link code, behind the sign-in gate. Like `/share`, its first part is no tenant id. */
export const linkPagePath = (code: string): string => `/link/${code.toLowerCase()}`;
