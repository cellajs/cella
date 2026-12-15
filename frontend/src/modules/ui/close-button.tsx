// review:unreviewed

import { XIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button, type ButtonProps } from '~/modules/ui/button';

/** The close X of a dialog, drawer, alert or toast: a ghost icon button named "Close". */
export function CloseButton({ variant = 'ghost', size = 'icon-xs', ...props }: ButtonProps) {
  const { t } = useTranslation();

  return (
    <Button variant={variant} size={size} aria-label={t('c:close')} {...props}>
      <XIcon className="size-4" />
    </Button>
  );
}
