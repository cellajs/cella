// review:unreviewed

import { CopyIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { CopiedIcon } from '~/modules/common/copied-icon';
import { useCopyToClipboard } from '~/modules/common/use-copy-to-clipboard';
import { Button } from '~/modules/ui/button';

export function CopyChip({ value }: { value: string }) {
  const { t } = useTranslation();
  const { copied, copyToClipboard } = useCopyToClipboard();

  return (
    <Button
      variant="secondary"
      size="micro"
      className="shrink-0 px-1.5 font-mono font-normal"
      onClick={(event) => void copyToClipboard(value, event.currentTarget)}
    >
      {value}
      <span className="sr-only">{t('c:copy')}</span>
      <CopiedIcon copied={copied} icon={CopyIcon} />
    </Button>
  );
}
