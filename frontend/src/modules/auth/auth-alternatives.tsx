// review:unreviewed

import { ChevronRightIcon, LoaderCircleIcon } from 'lucide-react';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { IconComponent } from '~/modules/common/icons/types';
import { Button, glassClass } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

/** A link (`href`) or a button (`onClick`). */
export type AuthAlternative = {
  id: string;
  icon: IconComponent;
  label: string;
  shortLabel?: string;
  meta?: string;
  loading?: boolean;
} & ({ href: string; onClick?: never } | { onClick: () => void; href?: never });

/** What the other ways in say they do: sign in, or continue into an invitation or a sign-up. */
export type AuthVerb = 'sign_in' | 'continue';

interface AuthAlternativesProps {
  items: AuthAlternative[];
  verb: AuthVerb;
}

export function AuthAlternatives({ items, verb }: AuthAlternativesProps) {
  const { t } = useTranslation();
  const captionId = useId();

  if (!items.length) return null;

  const single = items.length === 1 ? items[0] : undefined;

  return (
    <>
      <div id={captionId} className="text-muted-foreground flex items-center gap-3 text-xs">
        <span className="bg-foreground/15 h-px flex-1" />
        {single ? t('c:or') : t(`c:or_${verb}_with`)}
        <span className="bg-foreground/15 h-px flex-1" />
      </div>

      {single ? (
        <Button
          variant="glass"
          size="block"
          loading={single.loading}
          onClick={single.onClick}
          render={single.href ? (props) => <a {...props} href={single.href} /> : undefined}
        >
          <single.icon />
          <span className="truncate">{single.label}</span>
        </Button>
      ) : (
        <fieldset
          data-slot="auth-alternatives"
          aria-labelledby={captionId}
          className={cn(glassClass, 'flex min-w-0 flex-col overflow-hidden rounded-xl border')}
        >
          {items.map((item, index) => (
            <Button
              key={item.id}
              variant="ghost"
              press={false}
              aria-busy={item.loading || undefined}
              // Stays enabled while busy: a disabled button loses keyboard focus
              onClick={item.loading ? undefined : item.onClick}
              render={item.href ? (props) => <a {...props} href={item.href} /> : undefined}
              className={cn(
                'group/row h-13 justify-start gap-3 rounded-none border-0 px-4 aria-busy:pointer-events-none',
                index > 0 && 'border-foreground/10 border-t',
              )}
            >
              <item.icon />
              <span className="flex-1 truncate text-left">{item.shortLabel ?? item.label}</span>
              {item.meta && <span className="text-muted-foreground text-xs font-normal">{item.meta}</span>}
              {item.loading ? (
                <LoaderCircleIcon className="animate-spin" />
              ) : (
                <ChevronRightIcon className="text-muted-foreground transition-transform group-hover/row:translate-x-0.5" />
              )}
            </Button>
          ))}
        </fieldset>
      )}
    </>
  );
}
