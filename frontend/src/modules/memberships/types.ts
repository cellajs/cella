// review:unreviewed

import type { BatchDeleteMembersData, InviteMembersData, ListInvitationsResponse, ListMembersResponse, UpdateMembershipData } from 'sdk';
import type { ChannelEntityType } from 'shared';
import type { z } from 'zod';
import type { EnrichedChannel } from '~/modules/entities/types';
import type { membersSearchSchema } from '~/modules/memberships/search-params-schemas';
import type { MutationData } from '~/query/types';

export type MembersSearch = z.infer<typeof membersSearchSchema>;

export type Member = ListMembersResponse['results'][number];
export type ChannelInvitation = ListInvitationsResponse['results'][number];

export interface MemberUpdateContext {
  toastMessage: string;
}

export interface MembershipInviteVariables extends Pick<InviteMembersData, 'body'> {
  channel: EnrichedChannel;
  /** Addresses the form showed as left out before the send, which the result does not name again. */
  shownOut: string[];
}

export interface UpdateMembershipVariables extends MutationData<UpdateMembershipData> {
  channelId: string;
  channelType: ChannelEntityType;
}

export interface DeleteMembershipsVariables extends MutationData<BatchDeleteMembersData> {
  members: Member[];
}
