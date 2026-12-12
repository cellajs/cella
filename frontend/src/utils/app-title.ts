// review:flipvanhaaren status:reviewed (2026-12-12, 8f9da19b)

import type { StaticDataRouteOption } from '@tanstack/react-router';
import i18n from 'i18next';
import { appConfig } from 'shared';

/** @public */
export function appTitle(title?: string) {
  if (!title) return appConfig.name;
  return `${title} - ${appConfig.name}`;
}

export function pageHead(title?: string, description?: string) {
  const meta: { title?: string; name?: string; content?: string }[] = [{ title: appTitle(title) }];
  if (description) meta.push({ name: 'description', content: description });
  return { meta };
}

/** Route `head` of a tab; `within` is the name of the page the tab belongs to. */
export function tabHead({ staticData }: { staticData: StaticDataRouteOption }, within?: string) {
  const label = staticData.navTab && i18n.t(staticData.navTab.label);
  return pageHead([label, within].filter(Boolean).join(' · '));
}
