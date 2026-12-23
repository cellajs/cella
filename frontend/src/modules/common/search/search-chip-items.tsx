// review:unreviewed

import { useTranslation } from 'react-i18next';
import type { SearchChip, WordLook } from '~/modules/common/search/types';
import { Button } from '~/modules/ui/button';
import { Chip, type ChipSize } from '~/modules/ui/chip';
import { cn } from '~/utils/cn';

interface FilterChipProps {
  chip: SearchChip;
  isPicking?: boolean;
  onPress?: () => void;
  size?: ChipSize;
  className?: string;
}

export function FilterChip({ chip, isPicking = false, onPress, size, className }: FilterChipProps) {
  const { t } = useTranslation();

  return (
    <Chip
      size={size}
      start={chip.start && <span className={cn('flex *:size-6', size === 'lg' && '*:size-7')}>{chip.start}</span>}
      onRemove={chip.onRemove}
      removeLabel={t('c:remove_resource', { resource: chip.label })}
      onPress={onPress}
      pressLabel={t('c:change_resource', { resource: chip.label })}
      isExpanded={isPicking}
      className={cn(
        'bg-foreground-soft text-background [&_button]:hover:bg-background/20 [&_button]:hover:text-background max-w-[min(12rem,100%)] border-transparent',
        isPicking && 'outline-foreground-soft outline-2 outline-offset-1',
        chip.className,
        className,
      )}
    >
      <span className="flex items-center gap-1 [&_svg]:size-3.5 [&_svg]:shrink-0">
        {chip.icon}
        {chip.label}
      </span>
    </Chip>
  );
}

interface WordChipProps {
  text: string;
  /** The word as the list's syntax reads it; without `look`, the chip shows `text`. */
  look?: WordLook;
  onPress: () => void;
  onRemove: () => void;
  size?: ChipSize;
  className?: string;
}

export function WordChip({ text, look, onPress, onRemove, size, className }: WordChipProps) {
  const { t } = useTranslation();
  const word = look?.label ?? text;

  return (
    <Chip
      {...{ size, onRemove, onPress }}
      removeLabel={look?.isExcluded ? t('c:remove_excluded_word', { word }) : t('c:remove_resource', { resource: word })}
      pressLabel={look?.isExcluded ? t('c:edit_excluded_word', { word }) : t('c:edit_resource', { resource: word })}
      end={look?.end}
      className={cn('max-w-48 *:data-[slot=chip-value]:cursor-text', className)}
    >
      {look?.isExcluded ? <span className="line-through">{word}</span> : word}
    </Chip>
  );
}

interface MoreChipsButtonProps {
  count: number;
  size?: ChipSize;
  onPress: () => void;
  className?: string;
}

export function MoreChipsButton({ count, size, onPress, className }: MoreChipsButtonProps) {
  const { t } = useTranslation();

  return (
    <Button
      variant="secondary"
      size="xs"
      aria-label={t('c:counted_more', { count })}
      // Focus waits for the click: a focus on press would show the hidden chips and move another chip under the pointer
      onMouseDown={(event) => event.preventDefault()}
      onClick={onPress}
      className={cn('w-9 shrink-0 rounded-full px-0 tabular-nums', size === 'lg' ? 'h-7' : 'h-6', className)}
    >
      +{count}
    </Button>
  );
}
