// review status:unreviewed

import { useTranslation } from 'react-i18next';
import { useBreakpointAbove } from '~/hooks/use-breakpoints';
import type { TKey } from '~/lib/i18n-locales';
import { ExpandableList } from '~/modules/common/expandable-list';

/** A tile per tool with its SVG from `/static/marketing/features/<id>.svg`; below `md` four show until expanded. */
export function StackGrid({ items }: { items: { id: string }[] }) {
  const { t } = useTranslation();
  const isMediumScreen = useBreakpointAbove('md');

  const renderTile = ({ id }: { id: string }) => (
    <div key={id} className="bg-background h-full overflow-hidden rounded-lg p-2">
      <div className="flex h-full min-h-44 flex-col gap-2 rounded-md p-2 sm:p-6">
        {/* Decorative: the heading below names it */}
        <img src={`/static/marketing/features/${id}.svg`} alt="" className="mb-2 size-8 object-contain dark:invert" loading="lazy" />
        <h3 className="font-medium">{t(`about:stack.${id}` as TKey)}</h3>
        <p className="text-muted-foreground grow text-sm">{t(`about:stack.${id}.text` as TKey)}</p>
      </div>
    </div>
  );

  return (
    <div className="mx-auto grid max-w-5xl justify-center gap-4 sm:grid-cols-2 md:auto-rows-fr md:grid-cols-3">
      <ExpandableList items={items} renderItem={renderTile} initialDisplayCount={4} alwaysShowAll={isMediumScreen} />
    </div>
  );
}
