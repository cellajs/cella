// review:unreviewed

import { ROOT_CONTEXT, trace } from '@opentelemetry/api';
import { hierarchy } from 'shared';
import { describe, expect, it, vi } from 'vitest';
import type { CdcActivity } from '../pipeline/parse-message';
import type { SecurityActivity } from '../types';
import { dmlMessage, pendingChange } from './factories';

const { recordedIds, sendNamedEvents } = vi.hoisted(() => ({ recordedIds: new Set<string>(), sendNamedEvents: vi.fn() }));

// The activity insert as ON CONFLICT DO NOTHING returns it: the ids it had not recorded before.
vi.mock('../lib/db', () => {
  const insert = () => ({
    values: (rows: { id: string }[]) => ({
      onConflictDoNothing: () => ({
        returning: async () => rows.filter(({ id }) => !recordedIds.has(id) && recordedIds.add(id)).map(({ id }) => ({ id })),
      }),
    }),
  });
  return { cdcDb: { transaction: async (write: (tx: unknown) => Promise<void>) => write({ insert }) } };
});
vi.mock('../utils/apply-flush-deltas', () => ({ applyFlushDeltas: async () => new Map() }));
vi.mock('../network/websocket-client', () => ({ wsClient: { whenConnected: async () => {}, send: () => {} } }));
vi.mock('../pipeline/send-named-events', () => ({ sendNamedEvents }));

const { changeEventsOf, eventRecordOf, securityEventsOf } = await import('../pipeline/export-changes');
const { parseSecurityEvent } = await import('../pipeline/parse-activity-message');
const { parseMessage } = await import('../pipeline/parse-message');
const { recordAndHandOver } = await import('../pipeline/record-flush');

const tenantId = 'tenant01';
const organizationId = '0193aa20-0000-7000-8000-000000000001';
const userId = '0193aa20-0000-7000-8000-000000000002';
const adminId = '0193aa20-0000-7000-8000-000000000003';
const serviceAccountId = '0193aa20-0000-7000-8000-000000000004';
const requestId = '019a8f2c-7d41-7a3b-9c12-5e6f7a8b9c0d';
const traceId = '4bf92f3577b34da6a3ce929d0e0e4736';
const spanId = '00f067aa0ba902b7';
const committedAt = '2026-12-14T09:30:00.000Z';
const channelBelow = hierarchy.channelTypes.find((type) => type !== 'organization');

const facts = { tenantKinds: new Map([[tenantId, 'live']]), userIds: new Set([userId, adminId]) };

type Write = Pick<CdcActivity, 'actorId' | 'proofType' | 'sourceDetails'>;
const signUp: Write = { actorId: null, proofType: null, sourceDetails: { operationId: 'signUpWithToken', spanId } };
const byAdmin: Write = { actorId: adminId, proofType: 'session', sourceDetails: { operationId: 'updateMembership', spanId } };
const byJob: Write = { actorId: null, proofType: null, sourceDetails: { job: 'lti-roster-sync' } };
const byKey: Write = { actorId: serviceAccountId, proofType: 'api_key', sourceDetails: { operationId: 'createInvitations' } };
const byToken: Write = { actorId: serviceAccountId, proofType: 'access_token', sourceDetails: { operationId: 'createInvitations' } };

const membership = {
  id: 'm1',
  tenant_id: tenantId,
  channel_type: 'organization',
  channel_id: organizationId,
  organization_id: organizationId,
  user_id: userId,
  role: 'member',
};
const invitation = {
  id: 'i1',
  tenant_id: tenantId,
  channel_type: 'organization',
  channel_id: organizationId,
  organization_id: organizationId,
  role: 'member',
  status: 'pending',
};
const tenant = { id: tenantId, name: 'Tenant', status: 'active', kind: 'live' };

/** A change as the pipeline records it: parsed from its row, with its transaction's provenance and commit time. */
function changeOf(tag: 'insert' | 'update' | 'delete', table: string, row: Record<string, unknown>, write: Write, old?: Record<string, unknown>) {
  const result = parseMessage(dmlMessage(tag, table, row, old));
  if (!result) throw new Error(`The parser dropped the ${tag} of ${table}`);
  Object.assign(result.activity, { ...write, requestId, traceId, createdAt: committedAt });
  return result;
}

/** The ids of a change in an organization, of one in a tenant alone, and of a sign-up, which has no tenant. */
const inOrganization = { 'tenant.id': tenantId, 'tenant.kind': 'live', 'organization.id': organizationId, 'request.id': requestId };
const inTenant = { 'tenant.id': tenantId, 'tenant.kind': 'live', 'request.id': requestId };
const noTenant = { 'request.id': requestId };

const user = { id: userId, email: 'ada@example.com' };

/** A security event as CDC parses it from its message: sent in a request, about the user, with a span and no tenant. */
async function securityEventOf(type: string, outcome: string, actorId: string | null, details: Record<string, unknown> | null) {
  const body = {
    source: 'request',
    actorId,
    proofType: null,
    proofId: null,
    requestId,
    traceId,
    sourceDetails: { operationId: 'signIn', spanId },
    type,
    kind: 'auth',
    outcome,
    at: committedAt,
    entityType: 'user',
    subjectId: userId,
    details,
  };
  const activity = await parseSecurityEvent(new TextEncoder().encode(JSON.stringify(body)));
  if (!activity) throw new Error(`The parser dropped ${type}`);
  return activity;
}

const signIn = await securityEventOf('auth.sign_in', 'success', userId, { authMethod: 'passkey', kind: 'regular', embedded: false });

/** Security events on the list: the case, the event, its split and the user it holds. */
const securityEventCases: [string, SecurityActivity, [string, string | null], string | null][] = [
  ['a sign-in, with its user', signIn, ['outcome', 'success'], userId],
  [
    'a failed proof a limiter counted, with no user',
    await securityEventOf('auth.sign_in', 'failed', null, { limiter: 'signIn_failseries', status: 401, lockedOut: false }),
    ['outcome', 'failed'],
    null,
  ],
  ['a sign-out', await securityEventOf('auth.sign_out', 'success', userId, null), ['outcome', 'success'], userId],
  [
    "a user's sessions ended by an admin, with the admin and no count",
    await securityEventOf('auth.sessions_revoked', 'success', adminId, { reason: 'admin_revoke', count: 3 }),
    ['reason', 'admin_revoke'],
    adminId,
  ],
  [
    'MFA turned on, by its factor',
    await securityEventOf('auth.mfa_enabled', 'success', userId, { factor: 'passkey' }),
    ['factor', 'passkey'],
    userId,
  ],
  [
    'MFA turned on in a session no factor proved, under no split',
    await securityEventOf('auth.mfa_enabled', 'success', userId, { factor: null }),
    ['factor', null],
    userId,
  ],
  ['a factor removed', await securityEventOf('auth.factor_removed', 'success', userId, { factor: 'totp' }), ['factor', 'totp'], userId],
  ['a step-up', await securityEventOf('auth.step_up', 'success', userId, { via: 'passkey' }), ['outcome', 'success'], userId],
];

/** Security events off the list. */
const unlistedSecurityEvents: [string, SecurityActivity][] = [
  [
    'a rejected request: a monitor counts it from its span',
    await securityEventOf('authz.denied', 'denied', userId, { operationId: 'getTask', type: 'forbidden' }),
  ],
  ["a bundle's", await securityEventOf('bundle.requested', 'success', userId, { volumeCount: 1 })],
];

describe('what a recorded change or security event sends a monitor', () => {
  it.each([
    ['a sign-up, by its operation', changeOf('insert', 'users', user, signUp), ['operation', 'signUpWithToken'], noTenant, userId],
    ['a sign-up by a job, by its name', changeOf('insert', 'users', user, byJob), ['operation', 'lti-roster-sync'], noTenant, userId],
    [
      'a seat taken, with the member',
      changeOf('insert', 'memberships', membership, byAdmin),
      ['operation', 'updateMembership'],
      inOrganization,
      userId,
    ],
    ['a seat ended', changeOf('delete', 'memberships', membership, byJob), ['operation', 'lti-roster-sync'], inOrganization, userId],
    [
      'a role moved, by the new role',
      changeOf('update', 'memberships', { ...membership, role: 'admin' }, byAdmin, membership),
      ['role', 'admin'],
      inOrganization,
      userId,
    ],
    ['an invitation, with the inviter', changeOf('insert', 'invitations', invitation, byAdmin), ['status', 'pending'], inOrganization, adminId],
    ['an invitation by an API key, with no user', changeOf('insert', 'invitations', invitation, byKey), ['status', 'pending'], inOrganization, null],
    [
      'an invitation by a service account token, with no user',
      changeOf('insert', 'invitations', invitation, byToken),
      ['status', 'pending'],
      inOrganization,
      null,
    ],
    [
      'a declined invitation',
      changeOf('update', 'invitations', { ...invitation, status: 'declined' }, byAdmin, invitation),
      ['status', 'declined'],
      inOrganization,
      adminId,
    ],
    [
      'a suspended tenant',
      changeOf('update', 'tenants', { ...tenant, status: 'suspended' }, byAdmin, tenant),
      ['status', 'suspended'],
      inTenant,
      adminId,
    ],
  ])('sends %s', (_case, change, [splitBy, value], place, named) => {
    const [event] = changeEventsOf([change]);
    const record = eventRecordOf(event, facts);
    expect(record).toMatchObject({ eventName: change.activity.type, body: change.activity.type, timestamp: Date.parse(committedAt) });
    expect(record.attributes).toEqual({ 'event.split_by': splitBy, [splitBy]: value, ...place, ...(named && { 'user.id': named }) });
  });

  it.each([
    ['an anonymous account, a demo or an LTI launch', changeOf('insert', 'users', { id: userId, email: `${userId}@anonymous.invalid` }, signUp)],
    ['an update of a membership that leaves its role', changeOf('update', 'memberships', { ...membership, muted: true }, byAdmin, membership)],
    ['an update of a tenant that leaves its status', changeOf('update', 'tenants', { ...tenant, kind: 'test' }, byAdmin, tenant)],
    ['an update of an invitation that leaves its status', changeOf('update', 'invitations', { ...invitation, role: 'admin' }, byAdmin, invitation)],
  ])('sends nothing for %s', (_case, change) => {
    expect(changeEventsOf([change])).toEqual([]);
  });

  it.each(securityEventCases)('sends %s', (_case, activity, [splitBy, value], named) => {
    const [event] = securityEventsOf([activity]);
    const record = eventRecordOf(event, facts);
    expect(record).toMatchObject({ eventName: activity.type, body: activity.type, timestamp: Date.parse(committedAt) });
    expect(record.attributes).toEqual({
      'event.split_by': splitBy,
      ...(value && { [splitBy]: value }),
      ...noTenant,
      ...(named && { 'user.id': named }),
    });
  });

  it.each(unlistedSecurityEvents)('sends nothing for %s', (_case, activity) => {
    expect(securityEventsOf([activity])).toEqual([]);
  });

  it.skipIf(!channelBelow)('sends nothing for a seat in a channel below the organization', () => {
    const seat = changeOf('insert', 'memberships', { ...membership, channel_type: channelBelow, channel_id: userId }, byAdmin);
    expect(changeEventsOf([seat])).toEqual([]);
  });

  it('links the record to the span its write ran in, and a write without one to no trace', () => {
    const [linked, unlinked] = changeEventsOf([
      changeOf('insert', 'memberships', membership, byAdmin),
      changeOf('delete', 'memberships', membership, byJob),
    ]);
    const spanOf = (event: typeof linked) => trace.getSpanContext(eventRecordOf(event, facts).context ?? ROOT_CONTEXT);
    expect(spanOf(linked)).toMatchObject({ traceId, spanId });
    expect(spanOf(unlinked)).toBeUndefined();
  });

  it('sends a change or a security event that is delivered twice once: the activity insert decides', async () => {
    const delivery = () => [
      [pendingChange('0/A1', changeOf('insert', 'memberships', membership, byAdmin)), { lsn: '0/A2', commitEndLsn: '0/A2', activity: signIn }],
    ];
    await recordAndHandOver(delivery());
    await recordAndHandOver(delivery());
    expect(sendNamedEvents.mock.calls.map(([changes, securityEvents]) => [changes.length, securityEvents.length])).toEqual([
      [1, 1],
      [0, 0],
    ]);
  });
});
