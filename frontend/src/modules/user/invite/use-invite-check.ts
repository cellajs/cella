// review:unreviewed

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type { InviteOutcome } from 'sdk';
import { hierarchy, menuParentType } from 'shared';
import { lowercaseLabel } from 'shared/i18n-text';
import { useDebounce } from '~/hooks/use-debounce';
import type { StatusDotVariant } from '~/modules/common/status-dot';
import type { EnrichedChannel } from '~/modules/entities/types';
import { inviteCheckQueryOptions } from '~/modules/memberships/query';
import { declineHoldEnd } from '~/modules/user/invite/decline-hold';
import type { InvitePerson } from '~/modules/user/invite/use-invite-list';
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
  /** The channel invited to, whose menu parent `outside_parent` names. */
  channelType?: string;
}

/** View of a checked address. */
export const outcomeView = (outcome: InviteOutcome | undefined, t: TFunction, { draft, channelType }: OutcomeViewOptions = {}): InviteView => {
  if (outcome?.outcome === 'member') {
    // A role's own wording is the key's `context` entry in the locale
    const word = outcome.role ? t('c:invite_state_already_role', { role: t(`c:${outcome.role}`), context: outcome.role }) : t('c:already_member');
    return { group: 'out', variant: 'muted', word, note: lowercaseLabel(t('c:invite_group_out')), fact: lowercaseLabel(word) };
  }
  if (outcome?.outcome === 'declined') {
    const { declinedAt } = outcome;
    const word = t('c:invite_state_declined', { date: day(declinedAt) });
    const note = lowercaseLabel(t('c:invite_state_no_email_until', { date: day(declinedAt && declineHoldEnd(declinedAt)) }));
    return { group: 'out', variant: 'warning', word, note, fact: note };
  }
  if (outcome?.outcome === 'outside_parent') {
    const parentType = channelType ? menuParentType(channelType) : null;
    const word = parentType ? t('c:invite_state_outside_parent', { resource: t(`c:${parentType}`) }) : t('c:invite_group_out');
    return { group: 'out', variant: 'warning', word, note: lowercaseLabel(t('c:invite_group_out')), fact: lowercaseLabel(word) };
  }
  if (outcome?.outcome !== 'resend') {
    const note = lowercaseLabel(t(draft ? 'c:invite_state_on_publish' : 'c:invite_state_gets_invitation'));
    return { group: 'new', variant: 'success', word: t('c:invite_state_new'), note };
  }

  const word = t('c:invite_state_invited', { date: day(outcome.invitedAt) }).trim();
  const note = lowercaseLabel(t(draft ? 'c:invite_state_no_email_before_publish' : 'c:invite_state_gets_email_again'));
  return { group: draft ? 'out' : 'again', variant: 'info', word, note, fact: draft ? note : lowercaseLabel(word) };
};

const unparsedView = (text: string, t: TFunction): InviteView => {
  if (!text.includes('@')) {
    const word = t('c:invite_state_no_address');
    return { group: 'out', variant: 'muted', word, note: lowercaseLabel(t('c:invite_group_out')), fact: lowercaseLabel(word) };
  }
  return { group: 'fix', variant: 'destructive', word: t('c:invite_state_not_address'), note: lowercaseLabel(t('c:invite_state_edit_or_remove')) };
};

/** What an invite would do with each address; without a channel (a system invite) every address is new. */
export function useInviteCheck(
  channel: EnrichedChannel | undefined,
  emails: string[],
  unparsed: string[],
  draft: boolean,
  people: Map<string, InvitePerson>,
  role?: string,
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
    if (outcome || !channel) {
      const view = outcomeView(outcome, t, { draft, channelType: channel?.entityType });
      // An invite never changes a member's role: the chip names the role they keep
      if (outcome?.outcome === 'member' && outcome.role && channel && role && hierarchy.outranks(channel.entityType, role, outcome.role)) {
        view.fact = lowercaseLabel(t('c:invite_state_keeps_role', { role: t(`c:${outcome.role}`) }));
      }
      add(email, view);
    } else if (isFetching || settled !== emails) {
      add(email, { group: 'new', variant: 'muted', word: t('c:invite_state_checking'), note: '', checking: true });
    } else {
      // The check failed: the send still goes and answers for this address. Nothing here claims it is new.
      add(email, { group: 'unchecked', variant: 'warning', word: t('c:invite_state_unchecked'), note: '' });
    }
  }

  return { groups, viewOf: (address: string) => views.get(address) ?? unparsedView(address, t) };
}

export type InviteCheck = ReturnType<typeof useInviteCheck>;
