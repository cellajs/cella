// review:unreviewed

/** Characters of a product row's link code: a digit, then thirteen of `[a-z0-9]`, about 70 bits. */
export const linkCodeLength = 14;

/** The characters of a link code. */
export const linkCodePattern = /^[0-9][a-z0-9]*$/;

/** True for a lowercase string with the length and characters of a link code. */
export const isLinkCode = (value: string): boolean => value.length === linkCodeLength && linkCodePattern.test(value);

/** Optional label after a link code (case-insensitive): product type letter plus row number, e.g. `a7`. */
export const linkLabelPattern = '[a-zA-Z][1-9][0-9]*';

/**
 * Short-link path `/+{code}` with optional `/a7` label, routed to `/api/links` by Caddy and Vite.
 * The first character of the first path segment decides what a path is: `@` an organization, `+` a short link, a letter
 * or digit an app page or service path. Uppercase input is accepted and lowercased by the API.
 */
export const shortLinkPath = `^/\\+[0-9][a-zA-Z0-9]{${linkCodeLength - 1}}(?:/${linkLabelPattern})?(?:\\?|$)`;

/** A short link's pathname, its link code (without the `+`) the one group. */
export const linkCodePathname = `^/\\+([0-9][a-zA-Z0-9]{${linkCodeLength - 1}})(?:/${linkLabelPattern})?$`;

/** The app page that opens the row of a link code for a signed-in reader. */
export const linkPagePath = (code: string): string => `/link/${code.toLowerCase()}`;
