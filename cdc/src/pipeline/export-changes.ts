// review:unreviewed

import { type LogRecord, ROOT_CONTEXT, TraceFlags } from '@opentelemetry/api';
import { namedEventRecord } from 'shared/telemetry/named-event-record';
import { remoteParentContext } from 'shared/telemetry/tracing';
import { isAnonymousAddress } from '#/modules/auth/core/anonymous/anonymous-address';
import type { CdcRowData, SecurityActivity } from '../types';
import type { CdcActivity } from './parse-message';

/** What a recorded change or security event sends a monitor. */
interface ExportedEvent {
  /** The detail its count splits by; a null value counts under no split. */
  split: { key: string; value: string | null };
  /** The user it is about; the record holds it only when it is a user, never a service account. */
  userId: string | null;
}

/** What a change of one activity type sends, or null for nothing. */
type ExportRule = (activity: CdcActivity, row: CdcRowData) => ExportedEvent | null;

/** What a security event of one type sends, or null for nothing: it changes no row. */
type SecurityEventRule = (activity: SecurityActivity) => ExportedEvent | null;

/** The rule of each activity type a monitor counts, a row change's and a security event's; a type without one sends nothing. */
interface ExportedChanges {
  changes: Partial<Record<CdcActivity['type'], ExportRule>>;
  securityEvents: Partial<Record<SecurityActivity['type'], SecurityEventRule>>;
}

const textOf = (value: unknown) => (typeof value === 'string' ? value : null);

/** The operation of the route that wrote, else the name of the job. */
const operationOf = ({ sourceDetails }: CdcActivity) => sourceDetails?.operationId ?? sourceDetails?.job ?? null;

/** The actor, where a person's session or access token proves it. */
const personActorOf = ({ actorId, proofType }: CdcActivity) => (proofType === 'session' || proofType === 'access_token' ? actorId : null);

/** A move of the audited `column`, split by its new value; null for a change that left it alone. */
const movedColumn = (activity: CdcActivity, column: string, userId: string | null): ExportedEvent | null => {
  const moved = activity.changes?.[column];
  return moved ? { split: { key: column, value: textOf(moved[1]) }, userId } : null;
};

/** A seat in an organization given or ended, split by the operation that did it. */
const organizationSeat: ExportRule = (activity, row) =>
  row.channelType === 'organization' ? { split: { key: 'operation', value: operationOf(activity) }, userId: textOf(row.userId) } : null;

/** A security event split by its outcome, with the user who acted or signed in; its subject and details stay in the activity. */
const byOutcome: SecurityEventRule = ({ outcome, actorId }) => ({ split: { key: 'outcome', value: outcome }, userId: actorId });

/** A security event split by one of its details, with the user who acted; its subject and other details stay in the activity. */
const byDetail =
  (key: string): SecurityEventRule =>
  ({ details, actorId }) => ({ split: { key, value: textOf(details?.[key]) }, userId: actorId });

/** Every activity type a monitor counts, with the rule of what it sends. */
const exportedChanges: ExportedChanges = {
  changes: {
    // A demo's account and an LTI launch's are anonymous: they are no sign-up.
    'user.created': (activity, row) =>
      typeof row.email === 'string' && isAnonymousAddress(row.email)
        ? null
        : { split: { key: 'operation', value: operationOf(activity) }, userId: row.id },
    'membership.created': organizationSeat,
    'membership.deleted': organizationSeat,
    'membership.updated': (activity, row) => (row.channelType === 'organization' ? movedColumn(activity, 'role', textOf(row.userId)) : null),
    'invitation.created': (activity, row) => ({ split: { key: 'status', value: textOf(row.status) }, userId: personActorOf(activity) }),
    'invitation.updated': (activity) => movedColumn(activity, 'status', personActorOf(activity)),
    'tenant.updated': (activity) => movedColumn(activity, 'status', personActorOf(activity)),
  },
  // A monitor counts rejected requests from request spans, and a bundle's security events stay in its activities.
  securityEvents: {
    'auth.sign_in': byOutcome,
    'auth.sign_out': byOutcome,
    'auth.sessions_revoked': byDetail('reason'),
    'auth.mfa_enabled': byDetail('factor'),
    'auth.mfa_disabled': byDetail('factor'),
    'auth.factor_added': byDetail('factor'),
    'auth.factor_removed': byDetail('factor'),
    'auth.step_up': byOutcome,
  },
};

/** A recorded change or security event on the list, with what it sends. */
export interface ListedEvent {
  activity: CdcActivity | SecurityActivity;
  event: ExportedEvent;
}

/** The changes on the list and what each sends, in commit order. */
export const changeEventsOf = (changes: { activity: CdcActivity; rowData: CdcRowData }[]): ListedEvent[] =>
  changes.flatMap(({ activity, rowData }) => {
    const event = exportedChanges.changes[activity.type]?.(activity, rowData);
    return event ? [{ activity, event }] : [];
  });

/** The security events on the list and what each sends, in the order they were recorded. */
export const securityEventsOf = (securityEvents: SecurityActivity[]): ListedEvent[] =>
  securityEvents.flatMap((activity) => {
    const event = exportedChanges.securityEvents[activity.type]?.(activity);
    return event ? [{ activity, event }] : [];
  });

/** What CDC reads for the events of one flush. */
export interface ExportFacts {
  tenantKinds: ReadonlyMap<string, string>;
  /** The ids of the events that belong to a user, not a service account. */
  userIds: ReadonlySet<string>;
}

/** The record of a listed event, at its activity's moment and linked to the span it ran in. */
export function eventRecordOf({ activity, event }: ListedEvent, facts: ExportFacts): LogRecord {
  const { type, tenantId, organizationId, requestId, traceId, sourceDetails, createdAt } = activity;
  const spanId = sourceDetails?.spanId;
  return namedEventRecord({
    type,
    split: event.split,
    ids: {
      tenantId,
      tenantKind: tenantId ? (facts.tenantKinds.get(tenantId) ?? null) : null,
      organizationId,
      userId: event.userId && facts.userIds.has(event.userId) ? event.userId : null,
      requestId,
    },
    at: Date.parse(createdAt),
    // The write's sampling decision is not recorded: the link claims none.
    context: traceId && spanId ? remoteParentContext({ traceId, spanId, traceFlags: TraceFlags.NONE }) : ROOT_CONTEXT,
  });
}
