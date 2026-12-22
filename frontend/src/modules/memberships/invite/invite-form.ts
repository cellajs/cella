// review:unreviewed

import { zInviteMembersBody } from 'sdk/zod.gen';
import { hierarchy } from 'shared';
import { z } from 'zod';
import { useFormWithUnsaved } from '~/modules/common/form/use-form-with-unsaved';
import type { EnrichedChannel } from '~/modules/entities/types';
import { inviteFormId } from '~/modules/memberships/invite/invite-result';
import type { InvitePerson } from '~/modules/memberships/invite/use-invite-list';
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

export type InviteFormValues = z.infer<typeof inviteFormSchema>;

export type InviteRole = InviteFormValues['role'];

/** One form for every invite mode of a channel: switching mode keeps the addresses. */
export const useInviteForm = ({ id, entityType }: EnrichedChannel) =>
  useFormWithUnsaved<InviteFormValues>(inviteFormId(id), {
    formOptions: {
      resolver: formResolver(inviteFormSchema),
      defaultValues: { emails: [], unparsed: [], typed: '', pasted: '', people: [], role: hierarchy.getLeastInviteRole(entityType) },
    },
  });

export type InviteForm = ReturnType<typeof useInviteForm>;
