// review status:unreviewed

/** The replication slot CDC reads unless `CDC_SLOT_NAME` names another. */
export const defaultCdcSlotName = 'cdc_slot';

/** Prefix of the transactional message that opens an API write; CDC records it with each change of the write. */
export const activityContextPrefix = 'activity-context';

/** Prefix of the non-transactional message of a security event, which CDC records as an activity of its own. */
export const securityEventPrefix = 'activity-event';
