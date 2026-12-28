// review:unreviewed

import { describe, expect, it } from 'vitest';
import { isBackgroundRead, requestSpanAttributes } from '#/lib/request-span';
import { adminRole, memberRole } from '../../tests/fixtures';

// Retention ends an organization nobody was active in: a read whose page is unknown must count as the person's.
describe('isBackgroundRead', () => {
  const organization = { id: '019a8f2c-7d41-7a3b-9c12-5e6f7a8b9c0d', slug: 'acme' };

  it.each([
    ["a read from the organization's page", 'GET', 'https://app.example/@acme/organization/members?q=jane', false],
    ['a read from its page by id', 'GET', `https://app.example/@${organization.id}`, false],
    ['a read from its page in capitals', 'GET', 'https://app.example/@Acme', false],
    ["a read from another organization's page", 'GET', 'https://app.example/@acme-two/organization', true],
    ['a read from a page outside any organization', 'GET', 'https://app.example/home', true],
    ["a write from another organization's page", 'POST', 'https://app.example/@other', false],
    ['a read without a Referer', 'GET', undefined, false],
    ['a read whose Referer is cut to its origin', 'GET', 'https://app.example/', false],
    ['a read whose Referer is no URL', 'GET', 'not a url', false],
  ])('%s', (_name, method, referer, background) => {
    expect(isBackgroundRead(method, referer, organization)).toBe(background);
  });
});

// A monitor reads these names to count usage per organization and day, and the users an error reached.
describe('requestSpanAttributes', () => {
  const requestId = '019a8f2c-7d41-7a3b-9c12-5e6f7a8b9c0d';

  it('records the request, the tenant, the organization, the user with their role, the proof, the browser and the days before', () => {
    const attributes = requestSpanAttributes({
      requestId,
      organizationId: 'org-1',
      tenant: { kind: 'live' },
      organization: { id: 'org-1', name: 'Org', timeZone: 'Europe/Amsterdam', membership: { role: memberRole } },
      user: { id: 'user-1' },
      proof: { type: 'session' },
      userAgent: 'Mozilla/5.0',
      usage: { previousDay: '2026-11-28', previousProjectDay: '2026-11-30' },
    });
    expect(attributes).toEqual({
      'request.id': requestId,
      'organization.id': 'org-1',
      'tenant.kind': 'live',
      'organization.name': 'Org',
      'organization.timezone': 'Europe/Amsterdam',
      'user.id': 'user-1',
      'user.roles': [memberRole],
      'proof.type': 'session',
      'user_agent.original': 'Mozilla/5.0',
      'usage.previous_day': '2026-11-28',
      'usage.previous_project_day': '2026-11-30',
    });
  });

  // An unknown previous day is left out: "first seen" would be a guess. `none` means there is no previous day.
  it.each([
    [
      'a first day in the organization as none',
      { previousDay: 'none', previousProjectDay: '2026-11-30' },
      { 'usage.previous_day': 'none', 'usage.previous_project_day': '2026-11-30' },
    ],
    [
      "the organization's day before alone, where the user's last day lies after this one",
      { previousDay: '2026-11-28' },
      { 'usage.previous_day': '2026-11-28' },
    ],
    ['no day before after a failed stamp, and no zone it lacks', {}, {}],
  ])('holds %s', (_name, before, named) => {
    const attributes = requestSpanAttributes({
      requestId,
      organizationId: 'org-1',
      organization: { id: 'org-1', name: 'Org', timeZone: null, membership: null },
      user: { id: 'user-1' },
      proof: { type: 'access_token' },
      usage: before,
    });
    expect(attributes).toEqual({
      'request.id': requestId,
      'organization.id': 'org-1',
      'organization.name': 'Org',
      'user.id': 'user-1',
      'proof.type': 'access_token',
      ...named,
    });
  });

  it('holds the proof a request presented and a known browser, for a request no proof verified', () => {
    const attributes = requestSpanAttributes({
      requestId,
      presented: 'api_key',
      fromKnownBrowser: true,
      rejection: { type: 'unauthorized', status: 401, reason: 'revoked_api_key' },
    });
    expect(attributes).toEqual({
      'request.id': requestId,
      'proof.presented': 'api_key',
      'request.known_browser': true,
      'rejection.type': 'unauthorized',
      'rejection.status': 401,
      'rejection.reason': 'revoked_api_key',
    });
  });

  it("records a system admin's request in an organization they joined", () => {
    expect(
      requestSpanAttributes({
        requestId,
        organizationId: 'org-1',
        organization: { id: 'org-1', name: 'Org', timeZone: null, membership: { role: adminRole } },
        user: { id: 'user-1' },
        systemAdmin: true,
        proof: { type: 'session' },
      }),
    ).toEqual({
      'request.id': requestId,
      'organization.id': 'org-1',
      'organization.name': 'Org',
      'user.id': 'user-1',
      'user.roles': [adminRole],
      'user.system_admin': true,
      'proof.type': 'session',
    });
  });

  it('marks a read the browser made on its own', () => {
    expect(
      requestSpanAttributes({
        requestId,
        organizationId: 'org-1',
        organization: { id: 'org-1', name: 'Org', timeZone: null, membership: null },
        background: true,
      }),
    ).toEqual({
      'request.id': requestId,
      'organization.id': 'org-1',
      'organization.name': 'Org',
      'request.background': true,
    });
  });

  it('records only its id for a request no guard scoped', () => {
    expect(requestSpanAttributes({ requestId })).toEqual({ 'request.id': requestId });
  });
});
