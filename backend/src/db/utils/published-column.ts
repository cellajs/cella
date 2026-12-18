// review:unreviewed

import { isoTimestamp } from '#/db/utils/timestamp-columns';

/**
 * Null is a draft, a timestamp the moment of publication.
 * A draft product is its author's alone and stays out of sync; a draft channel holds its invitations.
 * It has no default: a create that forgets to map `draft` hides its rows, which readers notice, where a default would publish a draft unnoticed.
 */
export const publishedColumn = { publishedAt: isoTimestamp() };

/** The channel form: published at insert unless the create passes null for a draft. */
export const channelPublishedColumn = { publishedAt: isoTimestamp().defaultNow() };
