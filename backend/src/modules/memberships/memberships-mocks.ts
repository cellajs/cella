// review:unreviewed

import { faker } from '@faker-js/faker';
import { appConfig, type ChannelEntityType, type ChannelIdColumns, type EntityRole, hierarchy } from 'shared';
import { mockListPage, mockPastIsoDate, mockTenantId, mockUuid, withFakerSeed } from '#/mocks';
import type { InvitationModel } from '#/modules/memberships/invitations-db';
import type { InsertMembershipModel, MembershipModel } from '#/modules/memberships/memberships-db';
import { mockActorRef, mockUserBase } from '#/schemas/entity-base-mocks';

/** Declared here: an import from memberships-schema would be circular. */
type MembershipRowBase = Omit<MembershipModel, 'createdAt' | 'createdBy' | 'updatedAt' | 'updatedBy'>;

const membershipOrderMap: Map<string, number> = new Map();

/** The channel's ordinal (from 1) among the channels asked about in this process; stable across calls. */
export const getMembershipOrderOffset = (channelId: string): number => {
  const offset = membershipOrderMap.get(channelId) ?? membershipOrderMap.size + 1;
  membershipOrderMap.set(channelId, offset);
  return offset;
};

interface ChannelRef extends Partial<ChannelIdColumns> {
  id: string;
  tenantId: string;
}
type ChannelIdOverrides = Partial<ChannelIdColumns>;

/** An `ancestorId` that invents ids suits a wire mock only: in a database row those ids violate foreign keys. */
const membershipChannelIdColumns = (
  channelType: ChannelEntityType,
  channelId: string,
  ancestorId: (columnKey: keyof ChannelIdColumns) => string | null,
  overrides: ChannelIdOverrides = {},
): ChannelIdColumns => {
  const columns = Object.fromEntries(appConfig.channelEntityTypes.map((type) => [appConfig.entityIdColumnKeys[type], null])) as ChannelIdColumns;

  for (const ancestor of hierarchy.getOrderedAncestors(channelType)) {
    const columnKey = appConfig.entityIdColumnKeys[ancestor];
    columns[columnKey] = ancestorId(columnKey);
  }
  Object.assign(columns, overrides);
  columns[appConfig.entityIdColumnKeys[channelType]] = channelId;
  return columns;
};

interface MockMembershipBaseOptions {
  channelType?: ChannelEntityType;
  channelId?: string;
  channelIds?: ChannelIdOverrides;
  userId?: string;
  tenantId?: string;
  role?: EntityRole;
}

/** For an organization with a channel below, skips its least role, which a membership below gives, unless no other role is left. */
const randomRole = (channelType: ChannelEntityType) => {
  const roles = hierarchy.getRoles(channelType);
  const drawn = channelType === 'organization' && hierarchy.channelTypes.length > 1 ? roles.slice(0, -1) : roles;
  return faker.helpers.arrayElement(drawn.length ? drawn : roles);
};

const generateMembershipBase = (options: MockMembershipBaseOptions = {}): MembershipRowBase => {
  const channelType = options.channelType ?? 'organization';
  const channelId = options.channelId ?? mockUuid();
  return {
    id: mockUuid(),
    tenantId: options.tenantId ?? mockTenantId(),
    channelType,
    channelId,
    userId: options.userId ?? mockUuid(),
    ...membershipChannelIdColumns(channelType, channelId, () => mockUuid(), options.channelIds),
    role: options.role ?? randomRole(channelType),
    displayOrder: faker.number.int({ min: 1, max: 100 }),
    muted: false,
    hidden: false,
  } as MembershipRowBase;
};

/** A membership row whose ancestor ids come from the channel row, never invented: foreign keys hold. */
export const mockChannelMembership = (
  channelType: ChannelEntityType,
  channel: ChannelRef,
  user: { id: string },
  overrideIds?: ChannelIdOverrides,
): InsertMembershipModel =>
  ({
    id: mockUuid(),
    userId: user.id,
    tenantId: channel.tenantId,
    channelType,
    channelId: channel.id,
    ...membershipChannelIdColumns(channelType, channel.id, (columnKey) => channel[columnKey] ?? null, overrideIds),
    role: randomRole(channelType),
    displayOrder: getMembershipOrderOffset(channel.id) * 10,
    createdAt: mockPastIsoDate(),
    createdBy: user.id,
  }) as InsertMembershipModel;

/** Deterministic membership-base fragment. */
export const mockMembershipBase = (key = 'membership-base:default', options: MockMembershipBaseOptions = {}): MembershipRowBase =>
  withFakerSeed(key, () => generateMembershipBase(options));

/** The membership a channel's response mock includes: its type, tenant and ancestor ids are the mocked row's own. */
export const mockMembershipOf = (key: string, channel: ChannelRef & { entityType: ChannelEntityType }): MembershipRowBase => {
  const { entityType: channelType, id: channelId, tenantId } = channel;
  const channelIds: ChannelIdOverrides = {};
  for (const ancestor of hierarchy.getOrderedAncestors(channelType)) {
    const columnKey = appConfig.entityIdColumnKeys[ancestor];
    const ancestorId = channel[columnKey];
    if (ancestorId) channelIds[columnKey] = ancestorId;
  }
  return mockMembershipBase(key, { channelType, channelId, tenantId, channelIds });
};

const mockMembership = (key = 'membership:default', options: MockMembershipBaseOptions = {}): MembershipModel =>
  withFakerSeed(key, () => {
    const createdAt = mockPastIsoDate();
    const base = generateMembershipBase(options);

    return { ...base, createdAt, createdBy: base.userId, updatedAt: createdAt, updatedBy: null };
  });

/** Membership response example: the stored row with its writers resolved to references. */
export const mockMembershipResponse = (key = 'membership:default', options: MockMembershipBaseOptions = {}) => {
  const membership = mockMembership(key, options);
  return { ...membership, createdBy: mockActorRef(`${key}:created-by`, membership.createdBy ?? undefined), updatedBy: null };
};

const mockInvitation = (key = 'invitation:default', options: MockMembershipBaseOptions = {}): InvitationModel =>
  withFakerSeed(key, () => {
    const createdAt = mockPastIsoDate();
    const base = generateMembershipBase(options);

    return {
      id: base.id,
      channelType: base.channelType,
      channelId: base.channelId,
      email: faker.internet.email().toLowerCase(),
      userId: base.userId,
      role: base.role,
      status: 'pending',
      statusChangedAt: createdAt,
      declinedAt: null,
      emailedAt: createdAt,
      createdAt,
      createdBy: mockUuid(),
      updatedAt: null,
      updatedBy: null,
      ...membershipChannelIdColumns(base.channelType, base.channelId, () => mockUuid(), options.channelIds),
      tenantId: base.tenantId,
    } as InvitationModel;
  });

/** An invitation as its invitee lists it, with its writers as references. */
export const mockInviteeInvitationResponse = (key = 'invitation:default', options: MockMembershipBaseOptions = {}) => {
  const membership = mockInvitation(key, options);
  return { ...membership, createdBy: mockActorRef(`${key}:created-by`, membership.createdBy), updatedBy: null };
};

const mockChannelInvitationResponse = (key = 'channel-invitation:default') => {
  const { id, email, role, status, createdAt, emailedAt, createdBy } = mockInviteeInvitationResponse(key);
  return { id, email, role, status, createdAt, emailedAt, linkExpiresAt: createdAt, createdBy };
};

export const mockChannelInvitationsPageResponse = (count = 2) => mockListPage(mockChannelInvitationResponse, count);

const mockMemberResponse = (key = 'member:default') => {
  const user = mockUserBase(`${key}:user`);
  return { ...user, lastSeenAt: user.updatedAt, membership: mockMembershipBase(`${key}:membership`, { userId: user.id }) };
};

export const mockMembersPageResponse = (count = 2) => mockListPage(mockMemberResponse, count);

/** An address the channel invited before, which the invite emails again. */
export const mockInviteOutcome = () => ({ email: 'p.okafor@example.net', outcome: 'resend' as const, invitedAt: '2026-10-20T09:12:00.000Z' });

const mockInviteOutcomes = () => [
  { email: 'sara.devries@example.com', outcome: 'invite' as const },
  mockInviteOutcome(),
  { email: 'lena@example.com', outcome: 'member' as const, role: hierarchy.getLeastPrivilegedRole('organization') },
];

export const mockMembershipCheckResponse = () => ({ outcomes: mockInviteOutcomes() });

export const mockMembershipInviteResponse = () => ({ results: [], outcomes: mockInviteOutcomes(), refusedEmails: [], draft: false });
