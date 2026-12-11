// review status:unreviewed

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import { type ActivityEvent, activityBus } from '#/lib/activity-bus';
import { type CdcHealthReport, cdcSocket } from '#/lib/cdc-socket';
import { mockActivity } from '#/modules/activities/activities-mocks';
import { log } from '#/utils/logger';

// A generation move ends every stream: the case counts the calls.
const { resyncStreams } = vi.hoisted(() => ({ resyncStreams: vi.fn(() => Promise.resolve()) }));
vi.mock('#/modules/entities/helpers/session-streams', () => ({ resyncStreams }));

const fakeSocket = () => {
  const handlers: Record<string, (...args: unknown[]) => void> = {};
  const close = vi.fn();
  const on = (event: string, handler: (...args: unknown[]) => void) => {
    handlers[event] = handler;
  };
  return {
    socket: { on, close },
    close,
    send: (message: unknown) => handlers.message(Buffer.from(JSON.stringify(message))),
    fireClose: () => handlers.close(1006, Buffer.from('')),
    fireError: () => handlers.error(new Error('socket hang up')),
  };
};

const connect = () => {
  const cdc = fakeSocket();
  // A test double and a private entry: `accept` needs a real HTTP upgrade to get here.
  (cdcSocket as unknown as { handleConnection: (ws: WebSocket) => void }).handleConnection(cdc.socket as unknown as WebSocket);
  return cdc;
};

const healthReport = (overrides: Partial<CdcHealthReport> = {}) => ({
  _control: 'health',
  payload: { status: 'healthy', reasons: [], details: { replication: 'active' }, generation: 1, ...overrides } satisfies CdcHealthReport,
});

const attachmentActivity = (id: string, action: 'update' | 'delete' = 'delete') =>
  mockActivity(`cdc-socket:${id}`, {
    entityType: 'attachment',
    resourceType: null,
    action,
    type: `attachment.${action}d`,
    tableName: 'attachments',
    subjectId: id,
  });

const messageRow = (id: string, extra: { seq?: number; rowData?: Record<string, unknown>; movedFrom?: Record<string, unknown> } = {}) => ({
  activityId: `act-${id}`,
  actorId: null,
  changedFields: null,
  stx: null,
  rowData: { id, organizationId: 'org-1' },
  ...extra,
});

const deleteMessage = (...ids: string[]) => ({ activity: attachmentActivity(ids[0]), rows: ids.map((id) => messageRow(id)) });

const onBus = (type: Parameters<typeof activityBus.on>[0], act: () => void): ActivityEvent[] => {
  const seen: ActivityEvent[] = [];
  const listener = (event: ActivityEvent) => void seen.push(event);
  activityBus.on(type, listener);
  act();
  activityBus.off(type, listener);
  return seen;
};

const deletesOnBus = (act: () => void) => onBus('attachment.deleted', act);

afterEach(() => {
  cdcSocket.close();
  vi.useRealTimers();
});

describe('CDC socket: a connection that was replaced', () => {
  it('must not disconnect its replacement when the replaced connection closes', () => {
    const first = connect();
    const second = connect();
    expect(first.close).toHaveBeenCalledWith(1000, 'Replaced by new connection');
    second.send(healthReport());

    first.fireClose();

    expect(cdcSocket.getSnapshot().cdcConnected).toBe(true);
    expect(cdcSocket.getHealthReport()?.health).toMatchObject({ status: 'healthy' });
    expect(deletesOnBus(() => second.send(deleteMessage('att-live'))).flatMap((event) => event.rows?.map(({ rowData }) => rowData.id))).toEqual([
      'att-live',
    ]);
  });

  it('ignores an error and a message of the replaced connection', () => {
    const first = connect();
    const second = connect();
    second.send(healthReport());

    first.fireError();
    const fromReplaced = deletesOnBus(() => first.send(deleteMessage('att-late')));

    expect(fromReplaced).toEqual([]);
    expect(cdcSocket.getSnapshot().cdcConnected).toBe(true);
    expect(cdcSocket.getHealthReport()?.health).not.toBeNull();
  });

  it('starts the replacement without the report of the replaced connection', () => {
    const first = connect();
    first.send(healthReport({ status: 'unhealthy', reasons: ['reading_again'] }));

    connect();

    expect(cdcSocket.getHealthReport()).toBeNull();
  });

  it('disconnects when the live connection closes (positive control)', () => {
    const cdc = connect();
    cdc.send(healthReport());

    cdc.fireClose();

    expect(cdcSocket.getSnapshot().cdcConnected).toBe(false);
    expect(cdcSocket.getHealthReport()).toBeNull();
  });
});

describe('CDC socket: a message as the bus receives it', () => {
  const permissionFields = (id: string, organizationId = 'org-1') => ({
    id,
    organizationId,
    createdBy: 'user-1',
    publishedAt: '2026-07-01T00:00:00.000Z',
  });
  const updatesOnBus = (act: () => void) => onBus('attachment.updated', act);

  it('hands the rows of a product message to the bus as its list, each with its own activity, with no whole row', () => {
    const cdc = connect();
    const rows = [
      messageRow('att-1', { seq: 12, rowData: permissionFields('att-1') }),
      messageRow('att-2', { seq: 14, rowData: permissionFields('att-2'), movedFrom: permissionFields('att-2', 'org-0') }),
    ];

    const [event] = updatesOnBus(() => cdc.send({ activity: attachmentActivity('att-1', 'update'), rows }));

    expect(event.rows).toEqual(rows);
    expect(event.rowData).toBeNull();
    // The first row's activity must not speak for the message.
    expect(event).not.toHaveProperty('subjectId');
    expect(event).not.toHaveProperty('actorId');
  });

  it('hands a row that is no product to the bus whole, without a list of rows', () => {
    const cdc = connect();
    const membership = { id: 'mem-1', userId: 'user-1', channelType: 'organization', channelId: 'org-1', organizationId: 'org-1', role: 'member' };
    const activity = mockActivity('cdc-socket:mem-1', {
      entityType: null,
      resourceType: 'membership',
      action: 'create',
      type: 'membership.created',
      tableName: 'memberships',
      subjectId: 'mem-1',
    });

    const [event] = onBus('membership.created', () => cdc.send({ activity, rowData: membership }));
    const [versioned] = onBus('membership.created', () => cdc.send({ activity, rowData: membership, signalVersions: { 'membership.changed': 4 } }));

    expect(event.rowData).toEqual(membership);
    expect(event.rows).toBeNull();
    // A CDC process of an earlier release sends no versions, and its message still reaches the bus.
    expect(event).toMatchObject({ signalVersions: undefined });
    expect(versioned).toMatchObject({ rowData: membership, signalVersions: { 'membership.changed': 4 } });
  });

  it('must not hand a product message without a row to the bus', () => {
    const cdc = connect();
    const before = cdcSocket.getSnapshot().parseErrors;

    const events = updatesOnBus(() => cdc.send({ activity: attachmentActivity('att-1', 'update'), rows: [] }));

    expect(events).toEqual([]);
    expect(cdcSocket.getSnapshot().parseErrors).toBe(before + 1);
  });
});

describe('CDC socket: control messages', () => {
  it('holds the report of a CDC process of another release as unreadable, and still follows its generation: a move ends every stream once', () => {
    const cdc = connect();
    const olderReport = (generation: number) => ({ _control: 'health', payload: { replicationStatus: 'active', lastLsn: null, generation } });

    cdc.send(olderReport(41));
    expect(cdcSocket.getHealthReport()).toMatchObject({ health: null });
    resyncStreams.mockClear();
    cdc.send(olderReport(42));
    cdc.send({ _control: 'health' });
    cdc.send({ _control: 'health', payload: { status: 'fine', reasons: [], details: {}, generation: 42 } });

    expect(cdcSocket.getHealthReport()).toMatchObject({ health: null });
    expect(resyncStreams).toHaveBeenCalledOnce();
  });

  it('ignores a control message it does not know, without a warning or an error in the log', () => {
    const cdc = connect();
    cdc.send(healthReport({ status: 'degraded', reasons: ['wal_lag_high'] }));
    const before = cdcSocket.getSnapshot();
    const warn = vi.spyOn(log, 'warn');
    const error = vi.spyOn(log, 'error');

    cdc.send({ _control: 'wal_lag_alert', severity: 'wal_lag_warn', lagBytes: 2 ** 30 });

    expect(cdcSocket.getSnapshot()).toEqual(before);
    expect(cdcSocket.getHealthReport()?.health).toMatchObject({ status: 'degraded', reasons: ['wal_lag_high'] });
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    warn.mockRestore();
    error.mockRestore();
  });
});

describe('CDC socket: whether CDC reads, for the stream to tell its clients', () => {
  const MINUTE = 60_000;

  beforeEach(() => {
    vi.useFakeTimers();
    // Each case starts with a CDC process that reads.
    connect().send(healthReport());
  });

  it('must not call CDC away for a restart, a deploy or a second read: a minute passes first', () => {
    const cdc = connect();
    cdc.send(healthReport());
    expect(cdcSocket.isCdcAway()).toBe(false);

    cdc.fireClose();
    vi.advanceTimersByTime(MINUTE - 1000);
    expect(cdcSocket.isCdcAway()).toBe(false);

    vi.advanceTimersByTime(1000);
    expect(cdcSocket.isCdcAway()).toBe(true);
  });

  it('is back the moment CDC reports that it reads', () => {
    connect().fireClose();
    vi.advanceTimersByTime(5 * MINUTE);
    expect(cdcSocket.isCdcAway()).toBe(true);

    // Connected is not reading: the first report says whether it does.
    const cdc = connect();
    expect(cdcSocket.isCdcAway()).toBe(true);

    cdc.send(healthReport());
    expect(cdcSocket.isCdcAway()).toBe(false);
  });

  it.each([
    ['is connected and does not read', healthReport({ status: 'degraded', reasons: ['replication_stopped'], details: { replication: 'stopped' } })],
    ['reads and is unhealthy, as with a slot two gigabytes behind', healthReport({ status: 'unhealthy', reasons: ['wal_lag_critical'] })],
    [
      'cannot get past a failure, while it reads and is degraded',
      healthReport({
        status: 'degraded',
        reasons: ['reading_again'],
        details: {
          replication: 'active',
          failure: { position: '0/AB', since: '2026-11-03T08:00:00.000Z', error: 'null value in column "organization_id"' },
        },
      }),
    ],
    ['sends a report of another release', { _control: 'health', payload: { replicationStatus: 'active' } }],
  ])('calls a CDC process away that %s for a minute', (_case, report) => {
    const cdc = connect();
    cdc.send(report);
    vi.advanceTimersByTime(MINUTE - 1000);
    // The same report again, sent every 15 seconds: the minute counts from the first report.
    cdc.send(report);
    expect(cdcSocket.isCdcAway()).toBe(false);

    vi.advanceTimersByTime(1000);
    expect(cdcSocket.isCdcAway()).toBe(true);
  });

  it('must not call a slow CDC process away: degraded and reading delivers, late', () => {
    const cdc = connect();
    cdc.send(healthReport({ status: 'degraded', reasons: ['wal_lag_high'] }));
    vi.advanceTimersByTime(10 * MINUTE);
    cdc.send(healthReport({ status: 'degraded', reasons: ['wal_lag_high'] }));

    expect(cdcSocket.isCdcAway()).toBe(false);
  });
});

describe('CDC socket: liveness', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it('closes a connection that sent no message for 90 seconds', () => {
    const cdc = connect();

    vi.advanceTimersByTime(89_999);
    expect(cdc.close).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);

    expect(cdc.close).toHaveBeenCalledWith(1000, 'Idle timeout');
  });

  it("keeps a connection open on CDC's health report alone, one every 15 seconds", () => {
    const cdc = connect();

    for (let elapsed = 0; elapsed < 5 * 60_000; elapsed += 15_000) {
      vi.advanceTimersByTime(15_000);
      cdc.send(healthReport());
    }

    expect(cdc.close).not.toHaveBeenCalled();
  });
});
