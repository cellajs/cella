// review:unreviewed

/** Default replication slot CDC reads unless `CDC_SLOT_NAME` specifies another. */
export const defaultCdcSlotName = 'cdc_slot';

/** Prefix of the transactional message that opens an API write; CDC records it with each change of the write. */
export const provenancePrefix = 'activity-context';

/** Prefix of the non-transactional message of a security event, which CDC records as an activity of its own. */
export const securityEventPrefix = 'activity-event';
