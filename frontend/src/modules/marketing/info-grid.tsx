// review:unreviewed

import { useTranslation } from 'react-i18next';
import type { IconComponent } from '~/modules/common/icons/types';
import type { FeatureCategory, featuresPageItems, SyncCategory, syncPageItems } from '~/modules/marketing/marketing-config';
import { Badge } from '~/modules/ui/badge';

/** An id with a title `about:features.<id>` and a text `about:features.<id>.text`. */
type InfoGridId = (typeof featuresPageItems)[number]['id'] | (typeof syncPageItems)[number]['id'];

export interface InfoGridItem<C extends string = string, I extends string = string> {
  id: I;
  category: C;
  /** Stack layers rendered as badges after the title. */
  layers?: readonly string[];
  /** Standards the item follows, rendered as outline badges after the layers. */
  specs?: readonly string[];
}

interface InfoTileProps {
  id: InfoGridId;
  layers?: readonly string[];
  specs?: readonly string[];
}

function InfoTile({ id, layers, specs }: InfoTileProps) {
  const { t } = useTranslation();
  const title = `about:features.${id}` as const;
  const text = `about:features.${id}.text` as const;

  return (
    <div className="bg-card rounded-lg p-3 sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-medium">{t(title)}</h3>
        {layers?.map((layer) => (
          <Badge key={layer} variant="brand" soft size="micro" className="border-0">
            {layer}
          </Badge>
        ))}
        {specs?.map((spec) => (
          <Badge key={spec} variant="outline" size="micro" className="font-mono">
            {spec}
          </Badge>
        ))}
      </div>
      <p className="text-muted-foreground mt-1 text-sm sm:mt-2">{t(text)}</p>
    </div>
  );
}

interface InfoGridProps<C extends FeatureCategory | SyncCategory> {
  items: readonly InfoGridItem<C, InfoGridId>[];
  /** Items group by category under a header with this icon. */
  categoryIcons: Record<C, IconComponent>;
}

/** Tiles grouped by category, each with its layers and specs as badges. */
export function InfoGrid<C extends FeatureCategory | SyncCategory>({ items, categoryIcons }: InfoGridProps<C>) {
  const { t } = useTranslation();

  const renderTile = (item: InfoGridItem<C, InfoGridId>) => <InfoTile key={item.id} id={item.id} layers={item.layers} specs={item.specs} />;

  const categories = items.reduce<C[]>((acc, item) => {
    if (!acc.includes(item.category)) acc.push(item.category);
    return acc;
  }, []);

  return (
    <div className="flex flex-col gap-16">
      {categories.map((category) => {
        const CategoryIcon: IconComponent = categoryIcons[category];
        const categoryItems = items.filter((item) => item.category === category);
        return (
          <div key={category}>
            <h2 className="mb-6 flex items-center gap-2 pl-3 text-xl font-semibold sm:pl-6">
              <CategoryIcon className="text-muted-foreground size-5" />
              {t(`about:features.category_${category}` as const)}
            </h2>
            <div className="grid gap-4 md:grid-cols-2">{categoryItems.map(renderTile)}</div>
          </div>
        );
      })}
    </div>
  );
}
