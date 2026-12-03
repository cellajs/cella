/** The replication slot the CDC worker reads unless `CDC_SLOT_NAME` names another. */
export const defaultCdcSlotName = 'cdc_slot';

/**
 * Prefix of the transactional logical message a writer emits as the first statement of a bulk transaction. The CDC
 * worker records none of that transaction's changes and rebuilds its books at the commit, whatever the size.
 */
export const syncBulkMarkerPrefix = 'sync-bulk';

/**
 * Prefix of the transactional logical message the API emits as it opens a write: the source, actor, proof and request
 * of the transaction, which the CDC worker records with each of its changes at the commit.
 */
export const activityContextPrefix = 'activity-context';

/** Prefix of the non-transactional logical message of a security event, which the CDC worker records as an activity of its own. */
export const securityEventPrefix = 'activity-event';
