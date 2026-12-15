// review:unreviewed

import { Combobox as ComboboxPrimitive } from '@base-ui/react/combobox';
import { SearchSpinner } from '~/modules/common/search/search-spinner';
import { skipPasswordManagers } from '~/modules/ui/input';
import { cn } from '~/utils/cn';

interface ComboboxSearchInputProps extends Omit<ComboboxPrimitive.Input.Props, 'value'> {
  value: string;
  /** Brightens the search icon. */
  hasSearch?: boolean;
  wrapClassName?: string;
  isSearching?: boolean;
  /** Truncates the placeholder with an ellipsis, which a focused input's native placeholder never gets. */
  truncatePlaceholder?: boolean;
}

export function ComboboxSearchInput({
  className,
  wrapClassName,
  isSearching = false,
  value,
  hasSearch,
  placeholder,
  truncatePlaceholder,
  ...props
}: ComboboxSearchInputProps) {
  const inputClassName = cn(
    // text-md is at least 16px on phones: iOS zooms into a focused field with smaller text.
    'text-md placeholder:text-muted-foreground flex h-10 w-full rounded-md bg-transparent py-3 outline-hidden disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm [&::-webkit-search-cancel-button]:hidden',
    className,
  );

  const input = (
    <ComboboxPrimitive.Input
      data-slot="combobox-search-input"
      className={inputClassName}
      placeholder={truncatePlaceholder ? undefined : placeholder}
      value={value}
      type="search"
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      {...skipPasswordManagers}
      {...props}
    />
  );

  return (
    <div data-slot="combobox-search-input-wrapper" className={cn('relative flex h-10 items-center border-b px-3', wrapClassName)}>
      <SearchSpinner isSearching={isSearching} hasSearch={hasSearch ?? value.length > 0} />
      {truncatePlaceholder ? (
        <div className="relative flex min-w-0 flex-1 items-center">
          {input}
          {!value && (
            <span aria-hidden="true" className={cn(inputClassName, 'text-muted-foreground pointer-events-none absolute inset-0 block truncate')}>
              {placeholder}
            </span>
          )}
        </div>
      ) : (
        input
      )}
    </div>
  );
}
