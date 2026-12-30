// review:unreviewed

import { z } from '@hono/zod-openapi';
import { recordFromKeys, roles } from 'shared';
import { inviteBatchMax } from 'shared/api-constants';
import { schemaTags } from '#/core/schema-tags';
import { createSelectSchema } from '#/db/utils/drizzle-schema';
import { invitationsTable } from '#/modules/memberships/invitations-db';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { mockInviteeInvitationResponse, mockInviteOutcome, mockMembershipBase } from '#/modules/memberships/memberships-mocks';
import {
  channelRefSchema,
  csvQuerySchema,
  includeQuerySchema,
  listQuerySchema,
  orderByQuerySchema,
  organizationParamSchema,
  pageQuerySchema,
  refineWithType,
  validEmailSchema,
  validIdSchema,
  validUuidSchema,
} from '#/schemas';
import { actorRefSchema } from '#/schemas/actor-ref';
import { auditShape } from '#/schemas/entity-base';

const entityRoleSchema = z.enum(roles.all);

export const inviteeInvitationSchema = z.object({ ...createSelectSchema(invitationsTable).shape, ...auditShape, createdBy: actorRefSchema }).openapi({
  description: 'Pending invitation to join a channel, including the invited email, role, and inviter. Converts to a membership once accepted.',
  example: mockInviteeInvitationResponse(),
});

export const membershipBaseSchema = createSelectSchema(membershipsTable)
  .omit({ createdAt: true, createdBy: true, updatedAt: true, updatedBy: true })
  .openapi('MembershipBase', {
    description:
      'User channel membership without audit fields, containing the granted role and personal UI settings (`hidden`, `muted`, `displayOrder`). Returned for the signed-in user and as `included.membership` on channels.',
    example: mockMembershipBase(),
    'x-tags': schemaTags('embedded', 'memberships', 'cella'),
  });

/** Hide, mute and menu order: each member's own settings for a channel, never set or shown for anyone else. */
export const memberSettingKeys = ['hidden', 'muted', 'displayOrder'] as const;
export type MemberSettingKey = (typeof memberSettingKeys)[number];
const memberSettingMask = recordFromKeys(memberSettingKeys, () => true as const);
const optionalMemberSettings = membershipBaseSchema.pick(memberSettingMask).partial().shape;

/** A membership that may be another member's: hide, mute and menu order come with the caller's own row only. */
export const memberMembershipSchema = membershipBaseSchema
  .omit(memberSettingMask)
  .extend(optionalMemberSettings)
  .openapi('Membership', {
    description:
      'User channel membership with role and `channelType`/`channelId` target. Personal UI settings (`hidden`, `muted`, `displayOrder`) are included only on the caller row.',
    example: mockMembershipBase('membership:default'),
    'x-tags': schemaTags('data', 'memberships', 'cella'),
  });

export const membershipCreateBodySchema = z.object({ emails: validEmailSchema.array().min(1).max(inviteBatchMax), role: entityRoleSchema });

export const membershipCheckBodySchema = membershipCreateBodySchema.pick({ emails: true });

export const inviteOutcomeSchema = z
  .discriminatedUnion('outcome', [
    z.object({
      email: validEmailSchema,
      outcome: z.enum(['invite', 'add']).describe('`invite`: new invitation. `add`: existing organization member added immediately.'),
    }),
    z.object({
      email: validEmailSchema,
      outcome: z.literal('resend').describe('Existing invitation, resent unless rate-limited within the day.'),
      invitedAt: z.string().describe('When the channel first invited the address.'),
    }),
    z.object({
      email: validEmailSchema,
      outcome: z.literal('declined').describe('Previously declined, and blocked until cleanup after `retention.declinedInvitationHoldDays`.'),
      declinedAt: z.string().describe('When the invitee declined.'),
    }),
    z.object({
      email: validEmailSchema,
      outcome: z.literal('member').describe('Already a member, skipped.'),
      role: entityRoleSchema.describe('The role the member holds, which an invite never changes.'),
    }),
  ])
  .openapi('InviteOutcome', {
    description:
      'Actual or predicted invite result for an email address, derived solely from channel invitations and visible members without revealing whether an account exists.',
    example: mockInviteOutcome(),
    'x-tags': schemaTags('data', 'memberships', 'cella'),
  });

export const membershipCheckResponseSchema = z.object({ outcomes: inviteOutcomeSchema.array() });

export const membershipInviteResponseSchema = z.object({
  /** Memberships of organization members added at once. */
  results: memberMembershipSchema.array(),
  outcomes: inviteOutcomeSchema.array(),
  /** Addresses left out without an outcome: each one's invitation holds a role the caller may not hand out. */
  rejectedEmails: validEmailSchema.array(),
  /** The channel is a draft and the role waits for its publish: the invitations are saved as drafts, their emails unsent. */
  draft: z.boolean(),
});

/** The path of one membership in its organization. */
export const membershipParamSchema = organizationParamSchema.extend({ membershipId: validIdSchema });

/** The path of one pending invitation in its organization. */
export const invitationParamSchema = organizationParamSchema.extend({ invitationId: validIdSchema });

export const membershipUpdateBodySchema = z
  .object({ role: entityRoleSchema.optional(), ...optionalMemberSettings })
  // With no field to change, the write would only stamp the caller on the row.
  .superRefine(refineWithType((body) => Object.values(body).some((value) => value !== undefined), 'invalid_request'));

export const memberListQuerySchema = listQuerySchema.extend({
  ...channelRefSchema.shape,
  /** `lastPostedAt` orders by the member's latest product row in the viewed channel. */
  orderBy: orderByQuerySchema(['id', 'name', 'email', 'role', 'createdAt', 'lastSeenAt', 'lastPostedAt'], 'lastSeenAt desc'),
  role: entityRoleSchema.optional(),
  /** `counts` adds per-member counts; `mfa` adds `mfaRequired`. */
  include: includeQuerySchema,
  userIds: csvQuerySchema(validUuidSchema),
});

export const invitationListQuerySchema = pageQuerySchema.extend({
  ...channelRefSchema.shape,
  orderBy: orderByQuerySchema(['createdAt'], 'createdAt desc'),
});

/** An invitation as the channel sees it, never a declined one: nothing here tells whether an account holds the invited address. */
export const invitationSchema = inviteeInvitationSchema
  .pick({ id: true, email: true, role: true, status: true, createdAt: true, emailedAt: true, createdBy: true })
  .extend({
    /** When a link in the last email stops working, derived for every row alike; null while no email went out. */
    linkExpiresAt: z.string().nullable(),
  });
