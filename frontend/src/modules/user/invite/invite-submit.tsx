// review:unreviewed

import { zInviteMembersBody } from 'sdk/zod.gen';
import { type ChannelEntityType, hierarchy } from 'shared';
import { z } from 'zod';
import { useFormWithUnsaved } from '~/modules/common/form/use-form-with-unsaved';
import { channelOrganizationId } from '~/modules/entities/channel-organization-id';
import type { EnrichedChannel } from '~/modules/entities/types';
import { useInviteMemberMutation } from '~/modules/memberships/query-mutations';
import { inviteFormId } from '~/modules/user/invite/invite-result';
import type { InvitePerson } from '~/modules/user/invite/use-invite-list';
import { formResolver } from '~/utils/form-resolver';

export const inviteDialogId = 'invite-users';

/** Drops the body's limit on addresses, which go out in batches, and adds the list's fields for restored unsaved values. */
const inviteFormSchema = zInviteMembersBody.extend({
  emails: z.array(zInviteMembersBody.shape.emails.element).min(1),
  unparsed: z.array(z.string()),
  typed: z.string().optional(),
  pasted: z.string().optional(),
  people: z.array(z.custom<InvitePerson>()).optional(),
});

type InviteFormValues = z.infer<typeof inviteFormSchema>;

export type InviteRole = InviteFormValues['role'];

/** One form for every invite mode of a channel: switching mode keeps the addresses. */
export const useInviteForm = (entityId: string, entityType: ChannelEntityType) =>
  useFormWithUnsaved<InviteFormValues>(inviteFormId(entityId), {
    formOptions: {
      resolver: formResolver(inviteFormSchema),
      defaultValues: { emails: [], unparsed: [], typed: '', pasted: '', people: [], role: hierarchy.getLeastInviteRole(entityType) },
    },
  });

export type InviteForm = ReturnType<typeof useInviteForm>;

interface UseInviteSubmitOptions {
  channel: EnrichedChannel;
  /** Addresses the list shows as left out; the report does not name them again. */
  shownOut: string[];
  /** Runs only while the form is mounted: the mutation reports the result itself. */
  onSent: (unsent: string[]) => void;
}

/** Sends a membership invite to `channel`. */
export function useInviteSubmit({ channel, shownOut, onSent }: UseInviteSubmitOptions) {
  const { mutate: membershipInvite, isPending } = useInviteMemberMutation();

  const onSubmit = ({ unparsed: _unparsed, typed: _typed, pasted: _pasted, people: _people, ...body }: InviteFormValues) => {
    const path = { tenantId: channel.tenantId, organizationId: channelOrganizationId(channel) };
    const query = { channelId: channel.id, channelType: channel.entityType };

    membershipInvite({ body, path, query, channel, shownOut }, { onSuccess: ({ unsent }) => onSent(unsent) });
  };

  return { onSubmit, isPending };
}
