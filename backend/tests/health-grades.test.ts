// review:unreviewed

import { describe, expect, it } from 'vitest';
import type { CdcHealthReport } from '#/lib/cdc-socket';
import { type CdcReport, cdcReportStaleMs, gradeCdc, gradeDatabase, gradeEventLoop, worstStatus } from '#/lib/health-grades';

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

describe('gradeEventLoop', () => {
  it('grades by lag thresholds', () => {
    expect(gradeEventLoop(5)).toBe('healthy');
    expect(gradeEventLoop(100)).toBe('degraded');
    expect(gradeEventLoop(1000)).toBe('unhealthy');
  });
});

describe('gradeDatabase', () => {
  it('is unhealthy when disconnected', () => {
    expect(gradeDatabase(false)).toEqual({ status: 'unhealthy', reason: 'database_unreachable' });
  });
});

describe('gradeCdc', () => {
  it('is unhealthy when the CDC socket is disconnected', () => {
    expect(gradeCdc(false, null)).toEqual({ status: 'unhealthy', reason: 'cdc_disconnected' });
  });

  it('degrades while a connected CDC has not reported yet', () => {
    expect(gradeCdc(true, null)).toEqual({ status: 'degraded', reason: 'cdc_report_stale' });
  });

  it('degrades on a report older than 45 seconds', () => {
    expect(gradeCdc(true, report({}, cdcReportStaleMs))).toEqual({ status: 'healthy' });
    expect(gradeCdc(true, report({}, cdcReportStaleMs + 1))).toEqual({ status: 'degraded', reason: 'cdc_report_stale' });
  });

  it('must not grade a stale report better than CDC did', () => {
    const c = gradeCdc(true, report({ status: 'unhealthy', reasons: ['reading_again'] }, cdcReportStaleMs + 1));

    expect(c).toEqual({ status: 'unhealthy', reason: 'cdc_report_stale,reading_again' });
  });

  it('degrades on a report it cannot read, as CDC of another release sends during a deploy', () => {
    expect(gradeCdc(true, { health: null, ageMs: 1000 })).toEqual({ status: 'degraded', reason: 'cdc_report_unreadable' });
  });

  it("passes a degraded report on with both of CDC's reasons", () => {
    const c = gradeCdc(true, report({ status: 'degraded', reasons: ['reading_again', 'wal_lag_high'] }));

    expect(c).toEqual({ status: 'degraded', reason: 'reading_again,wal_lag_high' });
  });

  it('passes an unhealthy report of a CDC that cannot get past a failure on, without the failure', () => {
    const failure = { position: '0/50', since: '2026-11-03T08:00:00.000Z', error: 'null value in column "organization_id"' };
    const c = gradeCdc(true, report({ status: 'unhealthy', reasons: ['reading_again'], details: { failure } }));

    // CDC turns unhealthy after `stuckUnhealthyMs`, and the backend never softens that grade.
    expect(c).toEqual({ status: 'unhealthy', reason: 'reading_again' });
  });

  it("must not grade CDC's facts a second time: the grade is CDC's alone", () => {
    const details = { replication: 'stopped', slotActive: false, lagBytes: 2 ** 40, setupProblems: ['publication lacks a table'] };

    expect(gradeCdc(true, report({ details }))).toEqual({ status: 'healthy' });
  });
});
