// review:unreviewed

import { ChevronDownIcon } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { collapseMotion } from '~/modules/common/motion-presets';
import { Button } from '~/modules/ui/button';

interface ExpandableListProps<T extends { id: string }> {
  items: readonly T[];
  renderItem: (item: T) => ReactNode;
  initialDisplayCount: number;
  alwaysShowAll?: boolean;
}

export function ExpandableList<T extends { id: string }>({ items, renderItem, initialDisplayCount, alwaysShowAll = false }: ExpandableListProps<T>) {
  const { t } = useTranslation();
  // Holds only the Show more click: `alwaysShowAll` can change after mount, at a breakpoint
  const [expanded, setExpanded] = useState(false);
  const showAll = expanded || alwaysShowAll;

  return (
    <>
      {items.map((item, index) => {
        const isInitiallyVisible = index < initialDisplayCount;
        const shouldAnimate = expanded && !isInitiallyVisible;

        return (
          <AnimatePresence key={item.id}>
            {isInitiallyVisible || showAll ? (
              <motion.div {...collapseMotion} initial={shouldAnimate ? collapseMotion.initial : false}>
                {renderItem(item)}
              </motion.div>
            ) : null}
          </AnimatePresence>
        );
      })}

      {!showAll && items.length > initialDisplayCount && (
        <Button variant="ghost" className="group/expandable-list flex w-full" onClick={() => setExpanded(true)}>
          {t('c:show_more', { count: items.length - initialDisplayCount })}
          <ChevronDownIcon className="opacity-50 transition-opacity group-hover/expandable-list:opacity-100" />
        </Button>
      )}
    </>
  );
}
