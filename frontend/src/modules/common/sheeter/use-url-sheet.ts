// review:unreviewed

import { useMatch, useNavigate, useSearch } from '@tanstack/react-router';
import { type ReactNode, useEffect, useEffectEvent } from 'react';
import { lastTriggerRef } from '~/modules/common/overlay/trigger-focus';
import { keepTabSheet } from '~/modules/common/page/tab-sheet-state';
import { type SheetData, sheeter } from '~/modules/common/sheeter/sheeter-store';

type UrlSheetOptions = Omit<SheetData, 'id' | 'triggerRef' | 'onClose'>;

interface UseUrlSheetConfig {
  searchParamKey: string;
  renderContent: (id: string, organizationId: string | undefined) => ReactNode;
  /** Called on close, not when an effect cleanup removes the sheet. */
  onAfterClose?: (id: string) => void;
  /** Read once, when the sheet opens; a function receives the search param value. */
  options: UrlSheetOptions | ((id: string) => UrlSheetOptions);
}

/** Null while the param is absent. */
export const useUrlSheetValue = (searchParamKey: string) =>
  useSearch({ strict: false, select: (search) => (search as Record<string, string | undefined>)[searchParamKey] ?? null });

/** Opens a sheet while the search param `searchParamKey` is present, and returns the param's value or null. */
export function useUrlSheet(config: UseUrlSheetConfig) {
  const { searchParamKey, renderContent, onAfterClose, options } = config;

  const value = useUrlSheetValue(searchParamKey);
  const organizationId = useMatch({
    from: '/_app/@{$organizationSlug}',
    shouldThrow: false,
    select: (match) => match.context.organizationId,
  });
  const navigate = useNavigate();

  const openSheet = useEffectEvent((id: string, value: string) => {
    const handleClose = (isCleanup?: boolean) => {
      if (isCleanup) return;
      onAfterClose?.(value);
      void navigate({
        to: '.',
        replace: true,
        resetScroll: false,
        search: (prev) => ({ ...prev, [searchParamKey]: undefined }),
        state: keepTabSheet,
      });
    };
    const sheetOptions = typeof options === 'function' ? options(value) : options;
    sheeter.getState().create(renderContent(value, organizationId), { id, triggerRef: lastTriggerRef, onClose: handleClose, ...sheetOptions });
  });

  useEffect(() => {
    if (!value) return;

    const id = `${searchParamKey}-${value}`;
    if (sheeter.getState().get(id)) return;

    let cancelled = false;
    // A cleanup in the same tick cancels the open, as StrictMode's simulated remount does.
    queueMicrotask(() => {
      if (!cancelled) openSheet(id, value);
    });

    return () => {
      cancelled = true;
      sheeter.getState().remove(id, { isCleanup: true });
    };
  }, [value, organizationId, searchParamKey]);

  return value;
}
