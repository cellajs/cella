// review:unreviewed

import { CopyIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { CopiedIcon } from '~/modules/common/copied-icon';
import { useCopyToClipboard } from '~/modules/common/use-copy-to-clipboard';
import { Button, type ButtonProps } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

interface CodeCopyButtonProps extends Pick<ButtonProps, 'tabIndex' | 'className'> {
  /** A getter for text that exists only once rendered. */
  value: string | (() => string);
  variant?: Extract<ButtonProps['variant'], 'outline' | 'ghost'>;
}

export function CodeCopyButton({ value, variant = 'outline', tabIndex, className }: CodeCopyButtonProps) {
  const { t } = useTranslation();
  const { copied, copyToClipboard } = useCopyToClipboard();

  return (
    <Button
      variant={variant}
      size="micro"
      aria-label={t('c:copy')}
      tabIndex={tabIndex}
      className={cn('size-7 p-0', className)}
      onClick={(event) => void copyToClipboard(typeof value === 'string' ? value : value(), event.currentTarget)}
    >
      <CopiedIcon copied={copied} icon={CopyIcon} />
    </Button>
  );
}
