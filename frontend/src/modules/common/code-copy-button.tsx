import { CopyIcon } from 'lucide-react';
import type { MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useCopyToClipboard } from '~/hooks/use-copy-to-clipboard';
import { announce } from '~/modules/common/announce';
import { CopiedIcon } from '~/modules/common/copied-icon';
import { Button, type ButtonProps } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

interface CodeCopyButtonProps extends Pick<ButtonProps, 'tabIndex' | 'className'> {
  /** A getter for text that exists only once rendered. */
  value: string | (() => string);
  variant?: Extract<ButtonProps['variant'], 'outline' | 'ghost'>;
}

/** Copies code and reads the result out to a screen reader. */
export function CodeCopyButton({ value, variant = 'outline', tabIndex, className }: CodeCopyButtonProps) {
  const { t } = useTranslation();
  const { copied, copyToClipboard } = useCopyToClipboard();

  const handleCopy = async ({ currentTarget }: MouseEvent<HTMLButtonElement>) => {
    const text = typeof value === 'string' ? value : value();
    if (await copyToClipboard(text)) announce(currentTarget, t('c:copied'));
  };

  return (
    <Button variant={variant} size="micro" aria-label={t('c:copy')} tabIndex={tabIndex} className={cn('size-7 p-0', className)} onClick={handleCopy}>
      <CopiedIcon copied={copied} icon={CopyIcon} />
    </Button>
  );
}
