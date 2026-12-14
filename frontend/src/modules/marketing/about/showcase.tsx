// review:unreviewed

import { useTranslation } from 'react-i18next';
import type { CarouselItemData } from '~/modules/attachment/attachment-viewer';
import { ExternalArrow } from '~/modules/common/external-arrow';
import { DeviceMockup } from '~/modules/marketing/device-mockup';
import { showcaseItems } from '~/modules/marketing/marketing-config';

export interface ShowcaseItem {
  /** Numbers the item's translation keys. */
  id: number;
  url: string;
  lightItems: readonly CarouselItemData[];
  darkItems: readonly CarouselItemData[];
}

export function Showcase() {
  const { t } = useTranslation();

  const lightItems = showcaseItems.flatMap((item) => item.lightItems);
  const darkItems = showcaseItems.flatMap((item) => item.darkItems);

  return (
    <div className="mx-auto mt-20 mb-12 flex max-w-3xl items-start gap-8 max-sm:flex-col lg:mb-16">
      <div className="flex w-full flex-col">
        {showcaseItems.map((item) => {
          const title = `about:showcase.title_${item.id}` as const;
          const text = `about:showcase.text_${item.id}` as const;

          return (
            <div key={item.id}>
              <h3 className="mt-4 mb-2 text-xl font-medium 2xl:text-[1.38rem]">
                <a href={item.url} target="_blank" rel="noreferrer" className="group/external-link link-inline focus-effect rounded-sm">
                  {t(title)}
                  <ExternalArrow />
                </a>
              </h3>
              <p className="mb-6 leading-relaxed sm:mb-12">{t(text)}</p>
            </div>
          );
        })}
      </div>
      <div>
        <DeviceMockup type="mobile" lightItems={lightItems} darkItems={darkItems} />
      </div>
    </div>
  );
}
