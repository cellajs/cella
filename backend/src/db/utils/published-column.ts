// review status:unreviewed

import { isoTimestamp } from '#/db/utils/timestamp-columns';

/**
 * Null is a draft, a timestamp the moment of publication.
 * A draft product is its author's alone and stays out of sync; a draft channel holds its invitations.
 */
export const publishedColumn = { publishedAt: isoTimestamp() };

/** The channel form: live at insert unless the create passes null for a draft. */
export const channelPublishedColumn = { publishedAt: isoTimestamp().defaultNow() };
