// review:unreviewed

import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { CheckIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChannelBase } from 'sdk';
import { isRecord } from 'shared/utils/as-record';
import { useDebounce } from '~/hooks/use-debounce';
import { EntityAvatar } from '~/modules/common/entity-avatar';
import { variantTextClasses } from '~/modules/common/expandable-tile';
import { InlineLinkButton } from '~/modules/common/inline-link-button';
import { MiddleCut } from '~/modules/common/middle-cut';
import { typingPause } from '~/modules/common/search/search-field';
import { SearchResultsSkeleton } from '~/modules/common/search/search-results-skeleton';
import { SearchSpinner } from '~/modules/common/search/search-spinner';
import { StatusDot } from '~/modules/common/status-dot';
import { outcomeView } from '~/modules/memberships/invite/use-invite-check';
import type { InvitePerson } from '~/modules/memberships/invite/use-invite-list';
import { inviteCheckQueryOptions } from '~/modules/memberships/query';
import { Badge } from '~/modules/ui/badge';
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxItemIndicator, ComboboxList } from '~/modules/ui/combobox';
import { skipPasswordManagers } from '~/modules/ui/input';
import { InputGroupAddon } from '~/modules/ui/input-group';
import { usersListQueryOptions } from '~/modules/user/query';
import { cn } from '~/utils/cn';
import { isComposingKey } from '~/utils/is-composing-key';

// How long the badge for the last add or remove stays in the field
const noticeShownMs = 5000;
// One letter matches nearly everyone
const minSearchLength = 2;

/** Whether a users list query key holds a search: the empty search's list is the users table's, never results. */
const isSearchKey = (queryKey: readonly unknown[]) => queryKey.some((part) => isRecord(part) && !!part.q);

interface UserComboboxProps {
  /** Addresses already in the list, lowercased, which the results show checked. */
  chosen: string[];
  onPick: (person: InvitePerson) => void;
  onRemove: (address: string) => void;
  channel: ChannelBase & { organizationId?: string };
  autoFocus?: boolean;
  /** Without a match, a way to invite by address. */
  onToEmail: () => void;
}

export function UserCombobox({ chosen, onPick, onRemove, channel, autoFocus, onToEmail }: UserComboboxProps) {
  const { t } = useTranslation();

  const [searchQuery, setSearchQuery] = useState('');
  const typedSearch = searchQuery.trim();
  const hasSearch = typedSearch.length >= minSearchLength;
  const debouncedSearchQuery = useDebounce(hasSearch ? typedSearch : '', typingPause);
  // Results wait for a search: a shorter field suggests nobody
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState<string>();
  // The row a press just changed shows its new state until the highlight leaves it
  const [toggled, setToggled] = useState<string>();
  // Each add or remove is a new count, which shows the badge again and restarts its timer
  const [notice, setNotice] = useState<{ added: boolean; count: number } | null>(null);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), noticeShownMs);
    return () => clearTimeout(timer);
  }, [notice]);

  // Keeping the last results while the next arrive holds the popup's height when the search changes
  const { data: found, isFetching } = useInfiniteQuery({
    ...usersListQueryOptions({ q: debouncedSearchQuery }),
    enabled: !!debouncedSearchQuery,
    placeholderData: (previous, previousQuery) => (previousQuery && isSearchKey(previousQuery.queryKey) ? previous : undefined),
  });
  const data = debouncedSearchQuery ? found : undefined;
  // Leaves out anonymous accounts, which have no address to invite by
  const items = (data?.pages.flatMap((page) => page.results) ?? []).flatMap((user) =>
    user.email ? [{ ...user, email: user.email.toLowerCase() }] : [],
  );

  // The check typed addresses get: a member is left out, and a past invite shows its date
  const resultEmails = items.map((user) => user.email).sort();
  const { data: outcomes } = useQuery({ ...inviteCheckQueryOptions(channel, resultEmails), placeholderData: keepPreviousData });
  const outcomeByEmail = new Map((outcomes ?? []).map((outcome) => [outcome.email, outcome]));
  const isLeftOut = (email: string) => {
    const outcome = outcomeByEmail.get(email);
    return !!outcome && outcomeView(outcome, t).group === 'out';
  };

  const afterToggle = (email: string, added: boolean) => {
    setToggled(email);
    setNotice((current) => ({ added, count: (current?.count ?? 0) + 1 }));
    setSearchQuery('');
  };

  const pick = (person?: (typeof items)[number]) => {
    if (!person) return;
    onPick({ ...person, outcome: outcomeByEmail.get(person.email) });
    afterToggle(person.email, true);
  };

  const toggle = (next: string[]) => {
    const added = next.find((email) => !chosen.includes(email));
    if (added) return pick(items.find((user) => user.email === added));
    const removed = chosen.find((email) => !next.includes(email));
    if (!removed) return;
    onRemove(removed);
    afterToggle(removed, false);
  };

  return (
    <Combobox<string, true>
      multiple
      items={items.map((user) => user.email)}
      itemToStringLabel={(email) => email}
      itemToStringValue={(email) => email}
      value={chosen}
      onValueChange={toggle}
      open={open && hasSearch}
      onOpenChange={(next, details) => {
        // `afterToggle` clears the search: a clear by the combobox would also end the badge
        if (!next && details.reason === 'item-press') return details.cancel();
        setOpen(next);
      }}
      onItemHighlighted={(email) => {
        setHighlighted(email);
        if (email !== toggled) setToggled(undefined);
      }}
      inputValue={searchQuery}
      onInputValueChange={(value) => {
        setSearchQuery(value);
        setNotice(null);
      }}
      filter={() => true}
    >
      <ComboboxInput
        autoFocus={autoFocus}
        placeholder={t('c:placeholder.name_or_email')}
        showTrigger={false}
        // Visual only: the option's selected state already tells a screen reader
        detail={
          notice && (
            <Badge key={notice.count} aria-hidden variant={notice.added ? 'success' : 'secondary'} soft className="mount-fade">
              {t(notice.added ? 'c:invite_person_added' : 'c:invite_person_removed')}
            </Badge>
          )
        }
        className="w-full"
        autoCapitalize="none"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="enter"
        {...skipPasswordManagers}
        onBlur={() => setNotice(null)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || isComposingKey(event.nativeEvent)) return;
          // Enter without a highlighted result would submit the surrounding form
          event.preventDefault();
          // Results arrive after the typing stops, too late for the combobox to highlight the first result
          const isCurrent = hasSearch && typedSearch === debouncedSearchQuery && !isFetching;
          if (isCurrent && !highlighted) pick(items.find(({ email }) => !isLeftOut(email) && !chosen.includes(email)));
        }}
      >
        <InputGroupAddon>
          <SearchSpinner hasSearch={hasSearch} isSearching={isFetching} />
        </InputGroupAddon>
      </ComboboxInput>

      <ComboboxContent>
        {!data && <SearchResultsSkeleton />}
        <ComboboxList>
          <ComboboxEmpty>
            {data && (
              <p className="p-2">
                {t('c:invite_search_none')} <InlineLinkButton onClick={onToEmail}>{t('c:invite_by_email')}</InlineLinkButton>
              </p>
            )}
          </ComboboxEmpty>
          {items.map(({ id, name, email, entityType, thumbnailUrl }) => {
            const outcome = outcomeByEmail.get(email);
            const view = outcome ? outcomeView(outcome, t) : null;
            const hasState = !!view && view.group !== 'new';
            const isMember = outcome?.outcome === 'member';
            return (
              <ComboboxItem key={id} value={email} disabled={isLeftOut(email)} className="group/user-item justify-between">
                <div className="flex min-w-0 items-center gap-2">
                  <EntityAvatar entity={{ entityType, id, name, thumbnailUrl }} className="size-8" />
                  <span className="link-decoration truncate font-medium group-hover/user-item:underline group-active/user-item:decoration-current">
                    <MiddleCut text={email} className="sm:hidden" />
                    <span className="max-sm:hidden">{name}</span>
                  </span>
                </div>

                <div className={cn('flex min-w-0 items-center gap-2', hasState && 'shrink-0')}>
                  {view && hasState ? (
                    <span className="flex shrink-0 items-center gap-1.5 text-sm">
                      {!isMember && <StatusDot variant={view.variant} pulse={false} />}
                      <span className={cn('font-medium', variantTextClasses[view.variant])}>{view.word}</span>
                    </span>
                  ) : (
                    <MiddleCut text={email} className="max-sm:hidden" />
                  )}
                  {/* The check marks a member as in already, not added by this invite */}
                  {isMember ? (
                    <CheckIcon aria-hidden className="text-muted-foreground size-4 shrink-0 pointer-coarse:size-5" />
                  ) : (
                    <ComboboxItemIndicator asRemove={highlighted === email && toggled !== email} />
                  )}
                </div>
              </ComboboxItem>
            );
          })}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
