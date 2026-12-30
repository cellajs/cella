// review:unreviewed

import type { ChannelEntityType, ChannelIdColumns, ChannelTypeBelowOrganization } from 'shared';
import type { ToolsConfig } from 'shared/tools-config';
import { generateMockChannelCounts } from '#/mocks';
import type { ChannelCounts } from '#/modules/entities/helpers/channel-counts';
import type { MembershipBase } from '#/modules/memberships/helpers/select';
import { mockMembershipOf } from '#/modules/memberships/memberships-mocks';

type MockedChannel<T extends ChannelEntityType> = { id: string; entityType: T } & Partial<ChannelIdColumns>;

interface MockedIncluded {
  membership: MembershipBase;
  counts: ChannelCounts;
}

/** The `included` of a channel's response mock: a membership in it, its counts and, below the organization, an empty inherited tools layer. */
export function mockChannelIncluded(key: string, row: MockedChannel<'organization'>): MockedIncluded;
export function mockChannelIncluded(
  key: string,
  row: MockedChannel<ChannelTypeBelowOrganization>,
): MockedIncluded & { inheritedToolsConfig: ToolsConfig };
export function mockChannelIncluded(key: string, row: MockedChannel<ChannelEntityType>): MockedIncluded & { inheritedToolsConfig?: ToolsConfig } {
  return {
    membership: mockMembershipOf(`${key}:membership`, row),
    counts: generateMockChannelCounts(row.entityType, `${key}:counts`),
    ...(row.entityType !== 'organization' && { inheritedToolsConfig: {} }),
  };
}
