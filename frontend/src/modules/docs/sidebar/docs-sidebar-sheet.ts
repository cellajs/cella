// review:unreviewed

import type { MouseEvent } from 'react';
import { sheeter } from '~/modules/common/sheeter/sheeter-store';
import { getRouter } from '~/routes/-router-instance';
import { isModifiedClick } from '~/utils/is-modified-click';

/** The sheet that holds the docs sidebar below `md`. */
export const docsSidebarSheetId = 'docs-sidebar';

/** Closes the open mobile sheet and navigates a frame later: the slide-out starts before the new page renders. */
export function closeSidebarSheetAndNavigate(event: MouseEvent<HTMLAnchorElement>) {
  if (isModifiedClick(event) || !sheeter.getState().get(docsSidebarSheetId)) return;
  sheeter.getState().remove(docsSidebarSheetId);

  const href = event.currentTarget.getAttribute('href');
  if (!href) return;
  event.preventDefault();
  requestAnimationFrame(() => setTimeout(() => getRouter().navigate({ href })));
}
