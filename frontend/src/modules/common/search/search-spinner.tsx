// review:unreviewed

import { SearchIcon } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useDelayedFlag } from '~/hooks/use-delayed-flag';
import { fadeMotion } from '~/modules/common/motion-presets';
import { Spinner, spinnerDelayMs } from '~/modules/common/spinner';
import { cn } from '~/utils/cn';

interface SearchSpinnerProps {
  isSearching: boolean;
  hasSearch: boolean;
  className?: string;
}

/** In a `SearchDialogBar` the icon grows to size-5. */
export function SearchSpinner({ isSearching, hasSearch, className }: SearchSpinnerProps) {
  // A search that returns within the delay leaves the magnifier in place.
  const showsSpinner = useDelayedFlag(isSearching, spinnerDelayMs);

  return (
    <AnimatePresence mode="wait" initial={false}>
      {showsSpinner ? (
        <motion.div key="spinner" {...fadeMotion}>
          <Spinner size="sm" className={cn('mr-2 h-auto in-data-[slot=search-dialog-bar]:size-5', className)} noDelay />
        </motion.div>
      ) : (
        <motion.div key="search" {...fadeMotion}>
          <SearchIcon className={cn('mr-2 size-4 h-auto in-data-[slot=search-dialog-bar]:size-5', !hasSearch && 'opacity-50', className)} />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
