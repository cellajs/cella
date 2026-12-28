// review:unreviewed

import { describe, expect, it } from 'vitest';
import { memberListQuerySchema } from '#/modules/memberships/memberships-schema';
import { sendNewsletterBodySchema } from '#/modules/system/system-schema';
import { memberRole } from '../../tests/fixtures';

const firstId = '00000000-0000-4000-8000-000000000001';
const secondId = '00000000-0000-4000-8000-000000000002';

describe('memberListQuerySchema', () => {
  const baseQuery = { channelId: firstId, channelType: 'organization' as const };

  it('parses a bounded comma-separated UUID list once at the request boundary', () => {
    expect(memberListQuerySchema.parse({ ...baseQuery, userIds: `${firstId}, ${secondId}` }).userIds).toEqual([firstId, secondId]);
  });

  it.each([
    ['', []],
    [`${firstId},`, [firstId]],
  ])('reads %j as %j: an empty value filters nothing and an empty entry is skipped', (userIds, expected) => {
    expect(memberListQuerySchema.parse({ ...baseQuery, userIds }).userIds).toEqual(expected);
  });

  it('reads a repeated param as its items', () => {
    expect(memberListQuerySchema.parse({ ...baseQuery, userIds: [firstId, secondId] }).userIds).toEqual([firstId, secondId]);
  });

  it.each(['not-an-id', Array.from({ length: 51 }, () => firstId).join(',')])('rejects invalid member ID list %s', (userIds) => {
    expect(memberListQuerySchema.safeParse({ ...baseQuery, userIds }).success).toBe(false);
  });
});

describe('sendNewsletterBodySchema', () => {
  const baseBody = { organizationIds: [firstId], roles: [memberRole] as const, subject: 'Subject', content: 'Content' };

  it('keeps an empty organization scope available for toSelf previews', () => {
    expect(sendNewsletterBodySchema.safeParse({ ...baseBody, organizationIds: [] }).success).toBe(true);
  });

  it.each([
    { ...baseBody, organizationIds: ['not-an-id'] },
    { ...baseBody, organizationIds: [firstId, firstId] },
    { ...baseBody, roles: [memberRole, memberRole] },
  ])('rejects invalid or duplicate targeting values %#', (body) => {
    expect(sendNewsletterBodySchema.safeParse(body).success).toBe(false);
  });
});
