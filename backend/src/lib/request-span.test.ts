import { describe, expect, it } from 'vitest';
import { requestSpanAttributes } from '#/lib/request-span';

// The attribute names a monitor reads from a request span to count usage per organization and day and the users an error reached.
describe('requestSpanAttributes', () => {
  it('names the tenant, the organization, the user, the proof, the browser and the days', () => {
    const attributes = requestSpanAttributes({
      tenant: { id: 'tenant-1', name: 'Tenant one', kind: 'live' },
      organization: { id: 'org-1', name: 'Org', timeZone: 'Europe/Amsterdam' },
      user: { id: 'user-1' },
      proof: { type: 'session' },
      userAgent: 'Mozilla/5.0',
      usage: { day: '2026-12-01', before: { previousDay: '2026-11-28', previousProjectDay: '2026-11-30' } },
    });
    expect(attributes).toEqual({
      'tenant.id': 'tenant-1',
      'tenant.name': 'Tenant one',
      'tenant.kind': 'live',
      'organization.id': 'org-1',
      'organization.name': 'Org',
      'organization.timezone': 'Europe/Amsterdam',
      'user.id': 'user-1',
      'proof.type': 'session',
      'user_agent.original': 'Mozilla/5.0',
      'usage.day': '2026-12-01',
      'usage.previous_day': '2026-11-28',
      'usage.previous_project_day': '2026-11-30',
    });
  });

  it('names a first day in an organization as none', () => {
    const attributes = requestSpanAttributes({
      organization: { id: 'org-1', name: 'Org', timeZone: null },
      usage: { day: '2026-12-01', before: { previousDay: 'none', previousProjectDay: '2026-11-30' } },
    });
    expect(attributes).toMatchObject({ 'usage.previous_day': 'none', 'usage.previous_project_day': '2026-11-30' });
  });

  // A failed stamp or a stored day after the request's: "first seen" would be a guess.
  it('names no zone it lacks, and neither day before that it does not know', () => {
    const attributes = requestSpanAttributes({
      organization: { id: 'org-1', name: 'Org', timeZone: null },
      user: { id: 'user-1' },
      proof: { type: 'access_token' },
      usage: { day: '2026-12-01' },
    });
    expect(attributes).toEqual({
      'organization.id': 'org-1',
      'organization.name': 'Org',
      'user.id': 'user-1',
      'proof.type': 'access_token',
      'usage.day': '2026-12-01',
    });
  });

  it('names nothing for a request no guard scoped', () => {
    expect(requestSpanAttributes({})).toEqual({});
  });
});
