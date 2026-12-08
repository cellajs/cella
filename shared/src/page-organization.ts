/**
 * The header a browser sends with each request once its page has loaded: the id of the organization the page shows, or
 * `noPageOrganization` on a page outside any organization. The API marks a read for any other organization as the
 * client's own, such as a prefetch, and counts no person active for it.
 */
export const pageOrganizationHeader = 'X-Page-Organization';

/** The header's value on a page outside any organization. */
export const noPageOrganization = 'none';
