// review:reviewed by:flipvanhaaren (2026-12-16, ab908602)

import { XIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button, type ButtonProps } from '~/modules/ui/button';

export function CloseButton({ variant = 'ghost', size = 'icon-xs', ...props }: ButtonProps) {
  const { t } = useTranslation();

  return (
    <Button variant={variant} size={size} aria-label={t('c:close')} {...props}>
      <XIcon className="size-4" />
    </Button>
  );
}
