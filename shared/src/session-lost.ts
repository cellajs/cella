// review status:unreviewed

const types = ['unauthorized', 'no_session', 'session_expired', 'session_revoked'] as const;

/** A 401 type meaning the session is gone and the client signs out; any other 401 only refuses a proof. */
export type SessionLostType = (typeof types)[number];

/** `SessionLostType` as a set, for a type read off the wire. */
export const sessionLostTypes: ReadonlySet<string> = new Set(types);

/** Whether a refusal ended the session: a 401 of a `SessionLostType`, or an untyped 401 such as a proxy's. */
export const isSessionLost = ({ status, type }: { status?: number; type?: string }): boolean =>
  status === 401 && (!type || sessionLostTypes.has(type));
