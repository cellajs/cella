// review status:unreviewed

import type { TFunction } from 'i18next';
import type { InviteOutcome } from 'sdk';
import { outcomeView } from '~/modules/user/use-invite-check';
import { formatList } from '~/utils/format-list';

export interface InviteResultData {
  outcomes: InviteOutcome[];
  /** System invite: an account or unexpired invitation holds it; channel invite: invited above the inviter's role. */
  rejected: string[];
  /** Left over when a later batch failed. */
  unsent: string[];
  /** Saved until its draft channel is published. */
  held: boolean;
}

// Up to this many left-out addresses are named; more are counted
const namedLeftOut = 3;

/** A send's result as a title and notes; an address the list showed as left out (`shownOut`) is not named again. */
export const describeInviteResult = ({ outcomes, rejected, held }: InviteResultData, shownOut: string[], t: TFunction, channelName?: string) => {
  let invited = 0;
  let resent = 0;
  let added = 0;
  const leftOut = [...rejected];

  for (const outcome of outcomes) {
    if (outcome.outcome === 'invite') invited++;
    else if (outcome.outcome === 'add') added++;
    else if (outcomeView(outcome, t, { held }).group === 'again') resent++;
    else if (!shownOut.includes(outcome.email.toLowerCase())) leftOut.push(outcome.email);
  }

  const parts = [
    invited && t('c:invite_result_invited', { count: invited }),
    resent && t('c:invite_result_resent', { count: resent }),
    added && t('c:invite_result_added', { count: added }),
  ].filter(Boolean);
  const saved = invited + resent;
  const title = held && saved ? t('c:invite_result_saved', { count: saved }) : parts.join(', ') || t('c:invite_result_none');

  const notes: string[] = [];
  if (leftOut.length > namedLeftOut) notes.push(t('c:invite_result_left_out', { count: leftOut.length }));
  else if (leftOut.length) notes.push(t('c:invite_result_left_out_named', { addresses: formatList(leftOut) }));
  if (held && channelName) notes.push(t('c:invite_result_held', { name: channelName }));

  return { title, notes, anySent: invited + resent + added > 0 };
};
