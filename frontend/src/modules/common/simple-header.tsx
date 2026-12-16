// review:unreviewed

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TKey } from '~/lib/i18n-locales';
import { useHasScrolled } from '~/modules/common/use-has-scrolled';
import { cn } from '~/utils/cn';

interface SimpleHeaderProps {
  title?: TKey;
  text?: TKey;
  children?: ReactNode;
  className?: string;
  /** Collapses the text after a scroll inside a stuck `StickyBox` (`group/sticky`). */
  collapseText?: boolean;
}

export function SimpleHeader({ title, text, children, className, collapseText = false }: SimpleHeaderProps) {
  const { t } = useTranslation();
  const hasScrolled = useHasScrolled(collapseText);

  return (
    <div className={cn('flex flex-col', !collapseText && 'gap-1', className)}>
      {title && <h1 className="font-heading text-xl font-semibold">{t(title)}</h1>}
      {text && (
        <p
          className={cn(
            'text-muted-foreground text-sm',
            collapseText && 'mt-1 max-h-24 transition-[max-height,opacity,margin] duration-300 ease-in-out',
            collapseText &&
              hasScrolled &&
              'overflow-hidden group-data-stuck/sticky:mt-0 group-data-stuck/sticky:max-h-0 group-data-stuck/sticky:opacity-0',
          )}
        >
          {t(text)}
        </p>
      )}
      {children}
    </div>
  );
}
