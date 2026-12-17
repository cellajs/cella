// review:unreviewed

import { type TFunction, t } from 'i18next';
import type { InviteOutcome } from 'sdk';
import { unsavedStore } from '~/modules/common/form/unsaved-store';
import { toaster } from '~/modules/common/toaster/toaster';
import type { EnrichedChannel } from '~/modules/entities/types';
import { outcomeView } from '~/modules/user/invite/use-invite-check';
import { formatList } from '~/utils/format-list';

export interface InviteResultData {
  outcomes: InviteOutcome[];
  /** System invite: an account or unexpired invitation holds it; channel invite: invited above the inviter's role. */
  rejected: string[];
  /** Left over when a later batch failed. */
  unsent: string[];
  /** Saved until its draft channel is published. */
  draft: boolean;
}

// Up to this many left-out addresses are named; more are counted
const namedLeftOut = 3;

/** A send's result as a title and notes; an address the list showed as left out (`shownOut`) is not named again. */
export const describeInviteResult = ({ outcomes, rejected, draft }: InviteResultData, shownOut: string[], t: TFunction, channelName?: string) => {
  let invited = 0;
  let resent = 0;
  let added = 0;
  const leftOut = [...rejected];

  for (const outcome of outcomes) {
    if (outcome.outcome === 'invite') invited++;
    else if (outcome.outcome === 'add') added++;
    else if (outcomeView(outcome, t, { draft }).group === 'again') resent++;
    else if (!shownOut.includes(outcome.email.toLowerCase())) leftOut.push(outcome.email);
  }

  const parts = [
    invited && t('c:invite_result_invited', { count: invited }),
    resent && t('c:invite_result_resent', { count: resent }),
    added && t('c:invite_result_added', { count: added }),
  ].filter(Boolean);
  const saved = invited + resent;
  const title = draft && saved ? t('c:invite_result_saved', { count: saved }) : parts.join(', ') || t('c:invite_result_none');

  const notes: string[] = [];
  if (leftOut.length > namedLeftOut) notes.push(t('c:invite_result_left_out', { count: leftOut.length }));
  else if (leftOut.length) notes.push(t('c:invite_result_left_out_named', { addresses: formatList(leftOut) }));
  if (draft && channelName) notes.push(t('c:invite_result_draft', { name: channelName }));

  return { title, notes, anySent: invited + resent + added > 0 };
};

/** The unsaved-values id of the invite form, one per channel and one for a system invite. */
export const inviteFormId = (channelId?: string) => `invite-users${channelId ? `-${channelId}` : ''}`;

/** Toasts a send's result and leaves in the form's unsaved values only what it could not send, whether or not the form is still open. */
export const reportInviteSend = (result: InviteResultData, shownOut: string[], channel?: EnrichedChannel) => {
  const { title, notes, anySent } = describeInviteResult(result, shownOut, t, channel?.name);
  const { unsent } = result;

  const unsaved = unsavedStore.getState();
  const formId = inviteFormId(channel?.id);
  // A copy: the store freezes what it keeps, and the open form edits `unsent` next.
  if (unsent.length) unsaved.setForm(formId, { ...unsaved.getForm(formId), emails: [...unsent], unparsed: [] });
  else unsaved.resetForm(formId);

  const description = [...notes, ...(unsent.length ? [t('c:invite_result_unsent')] : [])].join(' ');
  (unsent.length || !anySent ? toaster.warning : toaster.success)(title, description ? { description } : undefined);
};
