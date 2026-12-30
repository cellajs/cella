// review:unreviewed

import { HashIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { CopiedIcon } from '~/modules/common/copied-icon';
import { useCopyToClipboard } from '~/modules/common/use-copy-to-clipboard';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

interface HashUrlButtonProps {
  /** Section id, without `#`. */
  hash: string;
  /** Path, search and hash, for a section shown away from its page. */
  href?: string;
  className?: string;
}

/** Shows while a parent with the `group/hash-url` class is hovered, and always on touch. */
export function HashUrlButton({ hash, href, className }: HashUrlButtonProps) {
  const { t } = useTranslation();
  const { copyToClipboard, copied } = useCopyToClipboard();

  return (
    <Button
      variant="ghost"
      tabIndex={-1}
      size="icon-xs"
      onClick={(event) =>
        void copyToClipboard(
          `${window.location.origin}${href ?? `${window.location.pathname}${window.location.search}#${hash}`}`,
          event.currentTarget,
        )
      }
      className={cn('opacity-0 transition-opacity group-hover/hash-url:opacity-70 hover:opacity-100 pointer-coarse:opacity-70', className)}
      aria-label={t('c:copy_resource', { resource: t('c:link') })}
    >
      <CopiedIcon copied={copied} icon={HashIcon} />
    </Button>
  );
}
