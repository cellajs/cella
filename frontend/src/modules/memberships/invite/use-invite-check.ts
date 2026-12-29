// review:unreviewed

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type { InviteOutcome } from 'sdk';
import { hierarchy } from 'shared';
import { lowercaseLabel } from 'shared/i18n-text';
import { useDebounce } from '~/hooks/use-debounce';
import type { StatusDotVariant } from '~/modules/common/status-dot';
import type { EnrichedChannel } from '~/modules/entities/types';
import { declineHoldEnd } from '~/modules/memberships/invite/decline-hold';
import type { InvitePerson } from '~/modules/memberships/invite/use-invite-list';
import { inviteCheckQueryOptions } from '~/modules/memberships/query';
import { dateShort } from '~/utils/format-date';

/** What an invite does with an address: `new` sends a first invitation, `again` sends the email again. */
export type InviteGroupKey = 'fix' | 'unchecked' | 'new' | 'again' | 'out';

interface InviteView {
  group: InviteGroupKey;
  variant: StatusDotVariant;
  word: string;
  note: string;
  /** A date or reason beside the address on its chip; absent where the tile says enough. */
  fact?: string;
  checking?: boolean;
}

const day = (date?: string | number) => dateShort(date, 'day') ?? '';

interface OutcomeViewOptions {
  /** Only addresses not emailed yet get an email, on publish. */
  draft?: boolean;
}

/** What an invite would do with each address. */
export function useInviteCheck(
  channel: EnrichedChannel,
  emails: string[],
  unparsed: string[],
  draft: boolean,
  people: Map<string, InvitePerson>,
  role: string,
) {
  const { t } = useTranslation();
  const settled = useDebounce(emails, 300);
  const sorted = [...new Set(settled.map((email) => email.toLowerCase()))].sort();
  const { data, isFetching } = useQuery({ ...inviteCheckQueryOptions(channel, sorted), placeholderData: keepPreviousData });

  const byEmail = new Map((data ?? []).map((outcome) => [outcome.email, outcome]));

  const views = new Map<string, InviteView>();
  const groups: Record<InviteGroupKey, string[]> = { fix: [], unchecked: [], new: [], again: [], out: [] };
  const add = (address: string, view: InviteView) => {
    views.set(address, view);
    groups[view.group].push(address);
  };

  for (const text of unparsed) add(text, unparsedView(text, t));
  for (const email of emails) {
    const outcome = byEmail.get(email.toLowerCase()) ?? people.get(email.toLowerCase())?.outcome;
    if (outcome) {
      const view = outcomeView(outcome, t, { draft });
      // An invite never changes a member's role: the chip states the role they keep
      if (outcome.outcome === 'member' && outcome.role && hierarchy.outranks(channel.entityType, role, outcome.role)) {
        view.fact = lowercaseLabel(t('c:invite.state_keeps_role', { role: t(`c:${outcome.role}`) }));
      }
      add(email, view);
    } else if (isFetching || settled !== emails) {
      add(email, { group: 'new', variant: 'muted', word: t('c:invite.state_checking'), note: '', checking: true });
    } else {
      // The check failed: the send still goes and its response covers this address. Nothing here claims it is new.
      add(email, { group: 'unchecked', variant: 'warning', word: t('c:invite.state_unchecked'), note: '' });
    }
  }

  return { groups, viewOf: (address: string) => views.get(address) ?? unparsedView(address, t) };
}

function unparsedView(text: string, t: TFunction): InviteView {
  if (!text.includes('@')) {
    const word = t('c:invite.state_no_address');
    return { group: 'out', variant: 'muted', word, note: lowercaseLabel(t('c:invite.group_out')), fact: lowercaseLabel(word) };
  }
  return { group: 'fix', variant: 'destructive', word: t('c:invite.state_not_address'), note: lowercaseLabel(t('c:invite.state_edit_or_remove')) };
}

/** View of a checked address. */
export function outcomeView(outcome: InviteOutcome | undefined, t: TFunction, { draft }: OutcomeViewOptions = {}): InviteView {
  if (outcome?.outcome === 'member') {
    // A role's own wording is the key's `context` entry in the locale
    const word = outcome.role
      ? t('c:invite.state_already_role', { role: t(`c:${outcome.role}`), context: outcome.role })
      : t('c:invite.state_already_role_member');
    return { group: 'out', variant: 'muted', word, note: lowercaseLabel(t('c:invite.group_out')), fact: lowercaseLabel(word) };
  }
  if (outcome?.outcome === 'declined') {
    const { declinedAt } = outcome;
    const word = t('c:invite.state_declined', { date: day(declinedAt) });
    const note = lowercaseLabel(t('c:invite.state_no_email_until', { date: day(declinedAt && declineHoldEnd(declinedAt)) }));
    return { group: 'out', variant: 'warning', word, note, fact: note };
  }
  if (outcome?.outcome !== 'resend') {
    const note = lowercaseLabel(t(draft ? 'c:invite.state_on_publish' : 'c:invite.state_gets_invitation'));
    return { group: 'new', variant: 'success', word: t('c:new'), note };
  }

  const word = t('c:invite.state_invited', { date: day(outcome.invitedAt) }).trim();
  const note = lowercaseLabel(t(draft ? 'c:invite.state_no_email_before_publish' : 'c:invite.state_gets_email_again'));
  return { group: draft ? 'out' : 'again', variant: 'info', word, note, fact: draft ? note : lowercaseLabel(word) };
}

export type InviteCheck = ReturnType<typeof useInviteCheck>;
