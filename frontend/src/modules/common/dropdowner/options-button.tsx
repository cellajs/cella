// review:unreviewed

import { EllipsisVerticalIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { DropdownerTriggerIcon } from '~/modules/common/dropdowner/trigger-icon';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

interface OptionsButtonProps {
  id: string;
  /** Opens the options menu through the dropdowner, with the button as its trigger. */
  onOpen: (trigger: HTMLButtonElement) => void;
  className?: string;
}

/** The three-dot button of a card or tile, filled while its options menu is open. A table row takes `TableEllipsis`. */
export function OptionsButton({ id, onOpen, className }: OptionsButtonProps) {
  const { t } = useTranslation();

  return (
    <Button
      id={id}
      variant="ghost"
      size="xs"
      aria-label={t('c:actions')}
      className={cn('data-dropdowner-active:bg-muted', className)}
      onClick={(event) => onOpen(event.currentTarget)}
    >
      <DropdownerTriggerIcon icon={EllipsisVerticalIcon} className="size-3.5" />
    </Button>
  );
}
