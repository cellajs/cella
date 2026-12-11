// review status:unreviewed

import type { QueryKey } from '@tanstack/react-query';
import type { BatchDeleteMembersData, InviteMembersData, ListInvitationsResponse, ListMembersResponse, UpdateMembershipData } from 'sdk';
import type { ChannelEntityType } from 'shared';
import type { z } from 'zod';
import type { EnrichedChannel } from '~/modules/entities/types';
import type { membersRouteSearchParamsSchema } from '~/modules/memberships/search-params-schemas';
import type { ListData, MutationData } from '~/query/types';

export type MembersRouteSearchParams = z.infer<typeof membersRouteSearchParamsSchema>;

export type Member = ListMembersResponse['results'][number];
export type ChannelInvitation = ListInvitationsResponse['results'][number];

export type MemberListSnapshot = [QueryKey, ListData<Member> | undefined];

export type MemberUpdateContext = { previousLists: MemberListSnapshot[]; toastMessage: string };

export type MembershipInviteVariables = MutationData<InviteMembersData> & { channel: EnrichedChannel };

export type UpdateMembershipVariables = MutationData<UpdateMembershipData> & { channelId: string; channelType: ChannelEntityType };

export type DeleteMembershipsVariables = MutationData<BatchDeleteMembersData> & { members: Member[] };
