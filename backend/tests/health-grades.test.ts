// review:unreviewed

import { describe, expect, it } from 'vitest';
import type { CdcHealthReport } from '#/lib/cdc-socket';
import {
  type CdcReport,
  type CdcSocketSnapshot,
  cdcReportStaleMs,
  gradeApi,
  gradeCdc,
  gradeDatabase,
  gradeEventLoop,
  gradeProbe,
  type ProbeResult,
  rollupStatus,
  worstStatus,
} from '#/lib/health-grades';

const connectedSocket: CdcSocketSnapshot = { cdcConnected: true, lastMessageAt: null, messagesReceived: 10, parseErrors: 0 };

function report(health: Partial<CdcHealthReport> = {}, ageMs = 1000): CdcReport {
  return { health: { status: 'healthy', reasons: [], details: {}, generation: 1, ...health }, ageMs };
}

describe('worstStatus', () => {
  it('returns the higher-severity status', () => {
    expect(worstStatus('healthy', 'degraded')).toBe('degraded');
    expect(worstStatus('unhealthy', 'degraded')).toBe('unhealthy');
    expect(worstStatus('healthy', 'healthy')).toBe('healthy');
  });
});

describe('rollupStatus', () => {
  it('lets an unhealthy service make the rollup unhealthy, as the smoke step grades it', () => {
    expect(
      rollupStatus({
        api: { status: 'healthy', checkedVia: 'local' },
        cdc: { status: 'unhealthy', checkedVia: 'local' },
        jobs: { status: 'degraded', checkedVia: 'local' },
      }),
    ).toBe('unhealthy');
    expect(rollupStatus({ api: { status: 'healthy', checkedVia: 'local' }, jobs: { status: 'degraded', checkedVia: 'local' } })).toBe('degraded');
  });
});

describe('gradeEventLoop', () => {
  it('grades by lag thresholds', () => {
    expect(gradeEventLoop(5)).toBe('healthy');
    expect(gradeEventLoop(100)).toBe('degraded');
    expect(gradeEventLoop(1000)).toBe('unhealthy');
  });
});

describe('gradeApi', () => {
  it('reports memory in MB and grades the event loop', () => {
    const memory = { rss: 400 * 1024 * 1024, heapUsed: 180 * 1024 * 1024, heapTotal: 256 * 1024 * 1024 } as NodeJS.MemoryUsage;
    const component = gradeApi(8, memory);
    expect(component.status).toBe('healthy');
    expect(component.checkedVia).toBe('local');
    expect(component.details).toMatchObject({ eventLoopDelayMs: 8, rssMb: 400, heapUsedMb: 180, heapTotalMb: 256 });
  });
});

describe('gradeDatabase', () => {
  it('is healthy with a latency when connected', () => {
    expect(gradeDatabase(true, 3)).toMatchObject({ status: 'healthy', latencyMs: 3 });
  });

  it('is unhealthy when disconnected', () => {
    expect(gradeDatabase(false, null)).toMatchObject({ status: 'unhealthy', reason: 'database_unreachable' });
  });
});

describe('gradeCdc', () => {
  it('is unhealthy when the CDC socket is disconnected', () => {
    const c = gradeCdc({ ...connectedSocket, cdcConnected: false, lastMessageAt: '2026-10-09T10:00:00.000Z' }, null);

    expect(c).toEqual({
      status: 'unhealthy',
      checkedVia: 'push',
      ageMs: null,
      reason: 'cdc_disconnected',
      details: { wsConnected: false, lastMessageAt: '2026-10-09T10:00:00.000Z', messages: 10, parseErrors: 0 },
    });
  });

  it('degrades while a connected CDC has not reported yet', () => {
    const c = gradeCdc(connectedSocket, null);

    expect(c).toMatchObject({ status: 'degraded', ageMs: null, reason: 'cdc_report_stale' });
    expect(c.details).toEqual({ wsConnected: true, messages: 10, parseErrors: 0 });
  });

  it('degrades on a report older than 45 seconds, and still shows what it said', () => {
    const fresh = gradeCdc(connectedSocket, report({ details: { lagBytes: 12 } }, cdcReportStaleMs));
    const stale = gradeCdc(connectedSocket, report({ details: { lagBytes: 12 } }, cdcReportStaleMs + 1));

    expect(fresh.status).toBe('healthy');
    expect(fresh.reason).toBeUndefined();
    expect(stale).toMatchObject({ status: 'degraded', reason: 'cdc_report_stale', ageMs: cdcReportStaleMs + 1 });
    expect(stale.details).toMatchObject({ lagBytes: 12 });
  });

  it('must not grade a stale report better than CDC did', () => {
    const c = gradeCdc(connectedSocket, report({ status: 'unhealthy', reasons: ['reading_again'] }, cdcReportStaleMs + 1));

    expect(c).toMatchObject({ status: 'unhealthy', reason: 'cdc_report_stale,reading_again' });
  });

  it('degrades on a report it cannot read, as CDC of another release sends during a deploy', () => {
    const c = gradeCdc(connectedSocket, { health: null, ageMs: 1000 });

    expect(c).toMatchObject({ status: 'degraded', ageMs: 1000, reason: 'cdc_report_unreadable' });
    expect(c.details).toEqual({ wsConnected: true, messages: 10, parseErrors: 0 });
  });

  it("passes a healthy report on with CDC's details beside the API's own counts", () => {
    const details = { replication: 'active', lastLsn: '0/1', lagBytes: 0, messages: 999 };
    const c = gradeCdc(connectedSocket, report({ details }));

    expect(c).toEqual({
      status: 'healthy',
      checkedVia: 'push',
      ageMs: 1000,
      reason: undefined,
      // The API's own counts win over CDC's.
      details: { wsConnected: true, replication: 'active', lastLsn: '0/1', lagBytes: 0, messages: 10, parseErrors: 0 },
    });
  });

  it("passes a degraded report on with both of CDC's reasons", () => {
    const c = gradeCdc(connectedSocket, report({ status: 'degraded', reasons: ['reading_again', 'wal_lag_high'] }));

    expect(c).toMatchObject({ status: 'degraded', reason: 'reading_again,wal_lag_high' });
  });

  it('passes an unhealthy report of a CDC that cannot get past a failure on, with the failure but not its message', () => {
    const failure = { position: '0/50', since: '2026-11-03T08:00:00.000Z', error: 'null value in column "organization_id"' };
    const c = gradeCdc(connectedSocket, report({ status: 'unhealthy', reasons: ['reading_again'], details: { failure } }));

    // CDC turns unhealthy after `stuckUnhealthyMs`, and the backend never softens that grade.
    expect(c).toMatchObject({ status: 'unhealthy', reason: 'reading_again' });
    expect(c.details?.failure).toEqual({ position: '0/50', since: '2026-11-03T08:00:00.000Z' });
  });

  it("must not grade CDC's facts a second time: the grade is CDC's alone", () => {
    const details = { replication: 'stopped', slotActive: false, lagBytes: 2 ** 40, setupProblems: ['publication lacks a table'] };
    const c = gradeCdc(connectedSocket, report({ details }));

    expect(c.status).toBe('healthy');
    expect(c.reason).toBeUndefined();
  });
});

describe('gradeProbe', () => {
  const extract = (body: Record<string, unknown>) => ({ connections: body.connections ?? null });

  it('maps a healthy probe', () => {
    const result: ProbeResult = { ok: true, latencyMs: 12, body: { status: 'healthy', connections: 3 } };
    const c = gradeProbe(result, extract);
    expect(c.status).toBe('healthy');
    expect(c.checkedVia).toBe('probe');
    expect(c.details).toMatchObject({ connections: 3 });
  });

  it('reflects a degraded body', () => {
    const result: ProbeResult = { ok: true, latencyMs: 12, body: { status: 'degraded', checkedVia: 'local' } };
    expect(gradeProbe(result, extract).status).toBe('degraded');
  });

  it('is unhealthy when unreachable', () => {
    const result: ProbeResult = { ok: false, latencyMs: 2000, reason: 'timeout' };
    const c = gradeProbe(result, extract);
    expect(c.status).toBe('unhealthy');
    expect(c.reason).toBe('timeout');
  });
});
