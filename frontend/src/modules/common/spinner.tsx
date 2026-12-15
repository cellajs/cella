// review:unreviewed

import { LoaderCircleIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useDelayedFlag } from '~/hooks/use-delayed-flag';
import { cn } from '~/utils/cn';

const sizes = { sm: 'size-4', md: 'size-8', lg: 'size-12' };

/** How long a pending state waits before it shows a spinner: a fast answer shows none. */
export const spinnerDelayMs = 300;

interface SpinnerProps {
  size?: keyof typeof sizes;
  className?: string;
  noDelay?: boolean;
}

/**
 * Stands for content that loads: a labelled status, shown after `spinnerDelayMs`.
 * A busy control draws `LoaderCircleIcon` in its icon slot without a role, and states that it is busy (`Button` `loading`, `aria-busy`).
 */
export function Spinner({ size = 'md', className, noDelay = false }: SpinnerProps) {
  const { t } = useTranslation();
  const held = useDelayedFlag(true, spinnerDelayMs);

  return (
    <div data-shown={noDelay || held} className="transition-opacity duration-300 data-[shown=false]:opacity-0">
      <LoaderCircleIcon
        role="status"
        aria-label={t('c:loading')}
        data-slot="spinner"
        className={cn('text-foreground mx-auto animate-spin opacity-50', sizes[size], className)}
      />
    </div>
  );
}

export function PageSpinner() {
  return <Spinner size="lg" className="mt-[45vh]" />;
}
