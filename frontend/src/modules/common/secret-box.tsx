// review:unreviewed

import { CopyIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { CopiedIcon } from '~/modules/common/copied-icon';
import { useCopyToClipboard } from '~/modules/common/use-copy-to-clipboard';
import { Button } from '~/modules/ui/button';

export function SecretBox({ value }: { value: string }) {
  const { t } = useTranslation();
  const { copied, copyToClipboard } = useCopyToClipboard();

  return (
    <div className="bg-background flex items-center gap-2 rounded-lg border border-dashed py-1 pr-1 pl-3 font-mono text-sm">
      <div className="min-w-0 grow break-all select-all">{value}</div>
      <Button
        variant="ghost"
        size="icon"
        className="shrink-0"
        aria-label={t('c:copy')}
        onClick={(event) => void copyToClipboard(value, event.currentTarget)}
      >
        <CopiedIcon copied={copied} icon={CopyIcon} />
      </Button>
    </div>
  );
}
