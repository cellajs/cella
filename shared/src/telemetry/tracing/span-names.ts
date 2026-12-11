// review status:unreviewed

/** Span names follow `layer.domain.action`; add a name here when code starts a span with it. */
export const cdcSpanNames = { sendMessage: 'cdc.message.send', createActivity: 'cdc.activity.create' } as const;

export const apiSpanNames = { activityBusReceive: 'sync.activitybus.receive' } as const;

export const frontendSpanNames = { messageProcess: 'sync.message.process' } as const;

export const dbSpanNames = { transaction: 'db.transaction' } as const;

/**
 * What a `db.transaction` span times in ms beside its own duration: the wait for a pooled connection, the opening
 * round trip, and the COMMIT or ROLLBACK that ended it. None of them is a span of its own.
 */
export const transactionAttributes = {
  connectMs: 'transaction.connect_ms',
  beginMs: 'transaction.begin_ms',
  commitMs: 'transaction.commit_ms',
  rollbackMs: 'transaction.rollback_ms',
} as const;
