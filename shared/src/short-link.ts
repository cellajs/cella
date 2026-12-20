// review:unreviewed

/** Characters of a product row's link code: a digit, then thirteen of `[a-z0-9]`, about 70 bits. */
export const linkCodeLength = 14;

/** The characters of a link code. */
export const linkCodePattern = /^[0-9][a-z0-9]*$/;

/** The optional label after a link code, in either case: a letter naming the product type, then the product's number, e.g. `a7`. */
export const linkLabelPattern = '[a-zA-Z][1-9][0-9]*';

/**
 * The path of a short link: `/{code}` with a link code, and an optional `/a7` label.
 * The code is the row's address: a reader of the row opens it signed in, and a visitor while the row is shared.
 */
// Caddy (cella-cli) and the Vite dev proxy send it to `/api/links`. The service worker asks the network for it,
// and opens its app page from the cached shell when the network fails.
// No app page matches: a code starts with a digit, a top-level page and an organization slug with a letter,
// and a tenant page is `/{tenantId}/{organizationSlug}/…`.
// Capitals pass, for a link typed by hand: the API lowercases the code and the label.
export const shortLinkPath = `^/[0-9][a-zA-Z0-9]{${linkCodeLength - 1}}(?:/${linkLabelPattern})?(?:\\?|$)`;

/** A short link's pathname, its link code the one group. */
export const linkCodePathname = `^/([0-9][a-zA-Z0-9]{${linkCodeLength - 1}})(?:/${linkLabelPattern})?$`;

/** The app page that opens the row of a link code for a signed-in reader. Like `/share`, its first part is no tenant id. */
export const linkPagePath = (code: string): string => `/link/${code.toLowerCase()}`;
