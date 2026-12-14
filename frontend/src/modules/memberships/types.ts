// review:unreviewed

import type { QueryKey } from '@tanstack/react-query';
import type { BatchDeleteMembersData, InviteMembersData, ListInvitationsResponse, ListMembersResponse, UpdateMembershipData } from 'sdk';
import type { ChannelEntityType } from 'shared';
import type { z } from 'zod';
import type { EnrichedChannel } from '~/modules/entities/types';
import type { membersSearchSchema } from '~/modules/memberships/search-params-schemas';
import type { ListData, MutationData } from '~/query/types';

export type MembersSearch = z.infer<typeof membersSearchSchema>;

export type Member = ListMembersResponse['results'][number];
export type ChannelInvitation = ListInvitationsResponse['results'][number];

export type MemberListSnapshot = [QueryKey, ListData<Member> | undefined];

export interface MemberUpdateContext {
  previousLists: MemberListSnapshot[];
  toastMessage: string;
}

export type MembershipInviteVariables = MutationData<InviteMembersData> & {
  channel: EnrichedChannel;
  /** Addresses the form showed as left out before the send, which the result does not name again. */
  shownOut: string[];
};

export type UpdateMembershipVariables = MutationData<UpdateMembershipData> & { channelId: string; channelType: ChannelEntityType };

export type DeleteMembershipsVariables = MutationData<BatchDeleteMembersData> & { members: Member[] };
