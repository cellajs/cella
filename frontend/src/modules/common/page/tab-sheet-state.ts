// review:unreviewed

import { type HistoryState, type ParsedLocation, useMatch, useRouterState } from '@tanstack/react-router';
import { isRecord } from 'shared/utils/as-record';

/** History state of an open tab sheet; `backgroundBelow`: the entry below shows the same tab without it, so closing steps back. */
export interface TabSheetState {
  id: string;
  backgroundBelow: boolean;
}

/** History state outlives a release, so it is narrowed on read. */
export function readTabSheet(state: unknown): TabSheetState | undefined {
  if (!isRecord(state) || !isRecord(state.tabSheet)) return undefined;
  const { id, backgroundBelow } = state.tabSheet;
  return typeof id === 'string' && typeof backgroundBelow === 'boolean' ? { id, backgroundBelow } : undefined;
}

export const useTabSheetId = () => useRouterState({ select: (state) => readTabSheet(state.location.state)?.id });

/** Whether a tab's own route renders the component; false in a tab sheet, whose list keeps its search out of the URL. */
export const useOwnsPage = () => useMatch({ strict: false, select: (match) => !!match.staticData.navTab });

/** History state for a navigation on the page below an open tab sheet: the sheet stays, and closing it no longer steps back. */
export function keepTabSheet(state: HistoryState): HistoryState {
  const tabSheet = readTabSheet(state);
  return tabSheet ? { tabSheet: { ...tabSheet, backgroundBelow: false } } : {};
}

/** Options for a navigation from `location` to another tab: an open tab sheet stays over it, with its own URL in the address bar. */
export function keepTabSheetOverTab({ state, maskedLocation }: ParsedLocation) {
  const { pathname, search, hash } = (readTabSheet(state) && maskedLocation) ?? {};
  return { state: keepTabSheet(state), mask: pathname ? { to: pathname, search, hash } : undefined };
}
