// review status:unreviewed

import { useMutation, useQueryClient } from '@tanstack/react-query';
// biome-ignore lint/style/noRestrictedImports: colocated mutation for system-level invite called from stepper flow.
import { inviteUsers as baseSystemInvite } from 'sdk';
import { zInviteMembersBody } from 'sdk/zod.gen';
import { type ChannelEntityType, hierarchy } from 'shared';
import { z } from 'zod';
import { withStepUp } from '~/modules/auth/step-up';
import { useFormWithDraft } from '~/modules/common/form-draft/use-form-with-draft';
import { channelOrganizationId } from '~/modules/entities/channel-organization-id';
import type { EnrichedChannel } from '~/modules/entities/types';
import { sendInBatches } from '~/modules/memberships/query';
import { useInviteMemberMutation } from '~/modules/memberships/query-mutations';
import { inviteFormId, reportInviteSend } from '~/modules/user/invite/invite-result';
import type { InvitePerson } from '~/modules/user/invite/use-invite-list';
import { pendingSystemInvitesQueryOptions } from '~/modules/user/query';
import { formResolver } from '~/utils/form-resolver';

export const inviteDialogId = 'invite-users';

/** Drops the body's limit on addresses, which go out in batches, and adds the list's fields for a restored draft. */
const inviteFormSchema = zInviteMembersBody.extend({
  emails: z.array(zInviteMembersBody.shape.emails.element).min(1),
  unparsed: z.array(z.string()),
  typed: z.string().optional(),
  pasted: z.string().optional(),
  people: z.array(z.custom<InvitePerson>()).optional(),
});

type InviteFormValues = z.infer<typeof inviteFormSchema>;

export type InviteRole = InviteFormValues['role'];

const defaultInviteRole = (entityType?: ChannelEntityType): InviteFormValues['role'] =>
  hierarchy.getDefaultRole(entityType ?? 'organization') as InviteFormValues['role'];

/** One form for every invite mode of a channel: switching mode keeps the addresses. */
export const useInviteFormDraft = (entityId?: string, entityType?: ChannelEntityType) =>
  useFormWithDraft<InviteFormValues>(inviteFormId(entityId), {
    formContainerId: inviteDialogId,
    formOptions: {
      resolver: formResolver(inviteFormSchema),
      defaultValues: { emails: [], unparsed: [], typed: '', pasted: '', people: [], role: defaultInviteRole(entityType) },
    },
  });

export type InviteForm = ReturnType<typeof useInviteFormDraft>;

interface UseInviteSubmitOptions {
  /** Without a channel, the form sends a system invite. */
  channel?: EnrichedChannel;
  /** Addresses the list shows as left out; the report does not name them again. */
  shownOut: string[];
  /** Runs only while the form is mounted: the mutation reports the result itself. */
  onSent: (unsent: string[]) => void;
}

/** Sends a membership invite to `channel`, or a system invite when `channel` is absent. */
export function useInviteSubmit({ channel, shownOut, onSent }: UseInviteSubmitOptions) {
  const queryClient = useQueryClient();

  const { mutate: membershipInvite, isPending } = useInviteMemberMutation();
  const { mutate: inviteUsers, isPending: isSystemInvitePending } = useMutation({
    mutationFn: ({ emails }: { emails: string[]; shownOut: string[] }) =>
      sendInBatches(emails, (batch) => withStepUp(() => baseSystemInvite({ body: { emails: batch } }))),
    onSuccess: ({ results, unsent }, { emails, shownOut }) => {
      const rejected = results.flatMap(({ refusedIds }) => refusedIds);
      const outcomes = emails
        .filter((email) => !rejected.includes(email) && !unsent.includes(email))
        .map((email) => ({ email, outcome: 'invite' as const }));
      reportInviteSend({ outcomes, rejected, unsent, held: false }, shownOut);
      return queryClient.invalidateQueries({ queryKey: pendingSystemInvitesQueryOptions().queryKey });
    },
  });

  const onSubmit = ({ unparsed: _unparsed, typed: _typed, pasted: _pasted, people: _people, ...body }: InviteFormValues) => {
    const onSuccess = ({ unsent }: { unsent: string[] }) => onSent(unsent);
    if (!channel) return inviteUsers({ emails: body.emails, shownOut }, { onSuccess });

    const path = { tenantId: channel.tenantId, organizationId: channelOrganizationId(channel) };
    const query = { channelId: channel.id, channelType: channel.entityType };

    membershipInvite({ body, path, query, channel, shownOut }, { onSuccess });
  };

  return { onSubmit, isPending: isPending || isSystemInvitePending };
}
