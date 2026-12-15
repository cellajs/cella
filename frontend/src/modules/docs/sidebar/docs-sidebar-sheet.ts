// review:unreviewed

import type { MouseEvent } from 'react';
import { type InternalSheet, sheeter } from '~/modules/common/sheeter/sheeter-store';
import { getRouter } from '~/routes/-router-instance';
import { isModifiedClick } from '~/utils/is-modified-click';

/** The sheet that holds the docs sidebar below `md`. */
export const docsSidebarSheetId = 'docs-sidebar';

/** A closed sheet stays in the list until its exit ends. */
export const isDocsSidebarOpen = (sheets: InternalSheet[]) => sheets.some((sheet) => sheet.id === docsSidebarSheetId && sheet.open);

/** Closes the open mobile sheet and navigates a frame later: the slide-out starts before the new page renders. */
export function closeSidebarSheetAndNavigate(event: MouseEvent<HTMLAnchorElement>) {
  if (isModifiedClick(event) || !isDocsSidebarOpen(sheeter.getState().sheets)) return;
  sheeter.getState().remove(docsSidebarSheetId);

  const href = event.currentTarget.getAttribute('href');
  if (!href) return;
  event.preventDefault();
  requestAnimationFrame(() => setTimeout(() => getRouter().navigate({ href })));
}
