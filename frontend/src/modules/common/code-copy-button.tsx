// review:unreviewed

import { CopyIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { CopiedIcon } from '~/modules/common/copied-icon';
import { useCopyToClipboard } from '~/modules/common/use-copy-to-clipboard';
import { Button, type ButtonProps } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

interface CodeCopyButtonProps extends Omit<ButtonProps, 'value' | 'onClick' | 'children'> {
  value: string | (() => string);
}

export function CodeCopyButton({ value, variant = 'outline', size, className, ...props }: CodeCopyButtonProps) {
  const { t } = useTranslation();
  const { copied, copyToClipboard } = useCopyToClipboard();

  return (
    <Button
      variant={variant}
      size={size}
      aria-label={t('c:copy')}
      className={cn(!size && 'size-7 p-0', className)}
      onClick={(event) => void copyToClipboard(typeof value === 'string' ? value : value(), event.currentTarget)}
      {...props}
    >
      <CopiedIcon copied={copied} icon={CopyIcon} />
    </Button>
  );
}
