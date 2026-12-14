// review status:unreviewed

import { PlusIcon } from 'lucide-react';
import { type ClipboardEvent, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { lowercaseLabel } from 'shared/i18n-text';
import { tileTones } from '~/modules/common/expandable-tile';
import { StatusDot } from '~/modules/common/status-dot';
import type { EnrichedChannel } from '~/modules/entities/types';
import { FormControl, FormItem, FormLabel } from '~/modules/ui/field';
import { Input, skipPasswordManagers } from '~/modules/ui/input';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from '~/modules/ui/input-group';
import { isInviteEmail, parseInviteText } from '~/modules/user/invite/invite-text';
import type { InviteCheck } from '~/modules/user/invite/use-invite-check';
import type { InviteList } from '~/modules/user/invite/use-invite-list';
import { UserCombobox } from '~/modules/user/invite/user-combobox';
import { cn } from '~/utils/cn';
import { focusOnMount } from '~/utils/focus-on-mount';

export interface InviteFieldProps {
  channel?: EnrichedChannel;
  check: InviteCheck;
  list: InviteList;
  /** Takes focus on arrival, for a person who just picked this mode. */
  autoFocus: boolean;
  onToEmail: () => void;
}

// Outlasts the press that took focus: a list growing mid-press moves the element under the pointer.
const blurDelay = 200;

const afterFocusLeaves = (field: HTMLElement | null, run: () => void) => {
  setTimeout(() => {
    if (document.activeElement !== field) run();
  }, blurDelay);
};

/** Newlines around the paste keep an address typed before it whole. */
const withPasted = (event: ClipboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
  const { value, selectionStart, selectionEnd } = event.currentTarget;
  const before = value.slice(0, selectionStart ?? value.length);
  const after = value.slice(selectionEnd ?? value.length);
  return `${before}\n${event.clipboardData.getData('text')}\n${after}`;
};

/** Stays mounted for screen readers to hear each change; visible only for text that is no address. */
function InviteFieldLine({ list, check }: { list: InviteList; check: InviteCheck }) {
  const { t } = useTranslation();
  const { last, typedInvalid, people, emails, unparsed } = list;
  const listed = last && !last.repeat && (emails.includes(last.address) || unparsed.includes(last.address)) ? last.address : null;

  const content = () => {
    if (typedInvalid) {
      return (
        <>
          <StatusDot variant="destructive" pulse={false} />
          <span className="min-w-0">
            <span className={cn('font-medium', tileTones.destructive.text)}>{t('c:invite_state_not_address')}</span>
            {` · ${lowercaseLabel(t('c:invite_state_check_spelling'))}`}
          </span>
        </>
      );
    }
    if (last?.repeat) return t('c:invite_already_listed', { address: last.address });
    if (listed) {
      const { word, note } = check.viewOf(listed);
      return [word, people.get(listed)?.name ?? listed, note].filter(Boolean).join(' · ');
    }
    return null;
  };

  return (
    <div role="status" className={cn('text-muted-foreground flex items-baseline gap-1.5 text-sm', !typedInvalid && 'sr-only')}>
      {content()}
    </div>
  );
}

/** One address at a time: Enter, a separator or leaving the field moves it below. */
export function InviteEmailField({ check, list, autoFocus }: InviteFieldProps) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleChange = (value: string) => {
    const whole = value.match(/^(\S+)[\s,;]$/)?.[1];
    if (whole && isInviteEmail(whole)) list.commitTyped(whole);
    else list.setTyped(value);
  };

  // An input flattens pasted lines to spaces, which would lose what sets the parts apart.
  const handlePaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = event.clipboardData.getData('text');
    if (!list.typed && isInviteEmail(pasted.trim())) return;
    if (!/[\n,;]|@.+\./.test(pasted)) return;
    event.preventDefault();
    list.add(withPasted(event));
    list.setTyped('');
  };

  return (
    <FormItem name="invite-emails">
      <FormLabel help={t('c:invite_hint_email')}>{t('c:invite_who')}</FormLabel>
      <FormControl>
        <Input
          ref={(node) => {
            inputRef.current = node;
            if (autoFocus) focusOnMount(node);
          }}
          type="text"
          inputMode="email"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="enter"
          {...skipPasswordManagers}
          placeholder={t('c:placeholder.email')}
          aria-invalid={list.typedInvalid || undefined}
          value={list.typed}
          onChange={({ target }) => handleChange(target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            // Also on an empty input, so Enter never submits the surrounding form
            event.preventDefault();
            list.commitTyped();
          }}
          onPaste={handlePaste}
          onBlur={() => afterFocusLeaves(inputRef.current, () => list.commitTyped())}
        />
      </FormControl>
      <InviteFieldLine list={list} check={check} />
    </FormItem>
  );
}

/** One person at a time: a pick moves them below and marks their result, where a press removes them again. */
export function InviteSearchField({ channel, check, list, autoFocus, onToEmail }: InviteFieldProps) {
  const { t } = useTranslation();

  if (!channel) return null;

  return (
    <FormItem name="invite-people">
      <FormLabel help={t('c:invite_hint_search')}>{t('c:invite_who')}</FormLabel>
      <UserCombobox {...{ channel, autoFocus, onToEmail }} chosen={list.emails} onPick={list.addPerson} onRemove={list.remove} />
      <InviteFieldLine list={list} check={check} />
    </FormItem>
  );
}

/** Any text. Its bar counts the addresses in it and moves them below; a paste or leaving the box moves nothing. */
export function InviteBulkField({ check, list, autoFocus }: InviteFieldProps) {
  const { t } = useTranslation();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const hasText = !!list.pasted.trim();
  const { emails, unparsed } = parseInviteText(list.pasted);
  const found = emails.length ? t('c:invite_paste_found', { count: emails.length }) : t('c:invite_state_no_address');
  const count = [found, emails.length && unparsed.length && t('c:invite_paste_unparsed', { count: unparsed.length })].filter(Boolean).join(' · ');

  const addToList = () => {
    list.commitPasted();
    textareaRef.current?.focus();
  };

  return (
    <FormItem name="bulk-emails">
      <FormLabel help={t('c:invite_hint_bulk')}>{t('c:invite_who')}</FormLabel>
      <InputGroup>
        <FormControl>
          <InputGroupTextarea
            ref={(node) => {
              textareaRef.current = node;
              if (autoFocus) focusOnMount(node);
            }}
            value={list.pasted}
            onChange={({ target }) => list.setPasted(target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
              event.preventDefault();
              addToList();
            }}
            placeholder={t('c:placeholder.paste_emails')}
            rows={4}
            className="max-h-[40vh] min-h-26 resize-y"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
        </FormControl>
        <InputGroupAddon align="block-end" divided className={cn('transition-opacity', !hasText && 'opacity-0')}>
          <span role="status" className="mr-auto font-normal">
            {hasText && count}
          </span>
          <InputGroupButton size="sm" variant="default" inert={!hasText} aria-keyshortcuts="Meta+Enter Control+Enter" onClick={addToList}>
            <PlusIcon />
            {t('c:invite_add_to_list')}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      <InviteFieldLine list={list} check={check} />
    </FormItem>
  );
}
