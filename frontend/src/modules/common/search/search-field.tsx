// review:unreviewed

import { type KeyboardEvent, type ReactNode, useEffect, useEffectEvent, useRef, useState } from 'react';
import { useDebounce } from '~/hooks/use-debounce';
import { SearchClearButton } from '~/modules/common/search/search-buttons';
import { SearchSpinner } from '~/modules/common/search/search-spinner';
import { skipPasswordManagers } from '~/modules/ui/input';
import { InputGroup, InputGroupAddon, InputGroupInput } from '~/modules/ui/input-group';
import { cn } from '~/utils/cn';
import { isComposingKey } from '~/utils/is-composing-key';

interface SearchFieldProps {
  /** The applied query; the field adopts it while the input has no focus. */
  value: string;
  /** Receives the typed query once typing pauses. */
  onSearch: (value: string) => void;
  /** Accessible name, and the placeholder. */
  label: string;
  name?: string;
  id?: string;
  disabled?: boolean;
  isSearching?: boolean;
  children?: ReactNode;
  /** Runs first; `preventDefault` skips the field's own keys. */
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
  className?: string;
}

/** How long a search waits after a keystroke before it applies. */
export const typingPause = 250;

/** In-page search with words only; Escape clears the text, and a second Escape leaves the field. */
export function SearchField({ value, onSearch, label, name, id, disabled, isSearching = false, children, onKeyDown, className }: SearchFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  const [inputValue, setInputValue] = useState(value);
  const typedValue = useDebounce(inputValue, typingPause);
  const sentRef = useRef(value);

  const send = (next: string) => {
    sentRef.current = next;
    onSearch(next);
  };

  const sendTyped = useEffectEvent((typed: string) => {
    if (typed !== value) send(typed);
  });
  useEffect(() => {
    sendTyped(typedValue);
  }, [typedValue]);

  // A focused input keeps its text against a stale `value`; only a clear from outside replaces it
  useEffect(() => {
    const isClearedOutside = !value && !!sentRef.current;
    if (isClearedOutside) sentRef.current = '';
    if (isClearedOutside || document.activeElement !== inputRef.current) setInputValue(value);
  }, [value]);

  const clear = () => {
    setInputValue('');
    send('');
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isComposingKey(event.nativeEvent)) return;
    onKeyDown?.(event);
    if (event.defaultPrevented || event.key !== 'Escape') return;
    if (!inputValue) return event.currentTarget.blur();
    // A bubbling Escape would close a sheet around the field
    event.stopPropagation();
    clear();
  };

  return (
    <InputGroup className={className}>
      <InputGroupInput
        ref={inputRef}
        type="search"
        id={id}
        name={name}
        className="pl-0! [&::-webkit-search-cancel-button]:hidden"
        disabled={disabled}
        placeholder={label}
        aria-label={label}
        value={inputValue}
        enterKeyHint="search"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        {...skipPasswordManagers}
        onChange={(event) => setInputValue(event.target.value)}
        onKeyDown={handleKeyDown}
      />

      <InputGroupAddon className="pl-1.5 sm:pl-[calc(1rem-1px)]">
        <SearchSpinner hasSearch={!!inputValue} isSearching={isSearching} />
      </InputGroupAddon>

      <InputGroupAddon className="gap-0.5 pr-1.5 has-[>button]:mr-0" align="inline-end">
        {inputValue && children}
        <SearchClearButton
          className={cn(!inputValue && 'invisible')}
          onClick={(event) => {
            clear();
            // Only a keyboard press has its focus on the X, which hides now
            if (document.activeElement === event.currentTarget) inputRef.current?.focus();
          }}
        />
      </InputGroupAddon>
    </InputGroup>
  );
}
