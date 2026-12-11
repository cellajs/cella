// review status:unreviewed

import { useMatch, useNavigate, useSearch } from '@tanstack/react-router';
import { type ReactNode, useEffect } from 'react';
import { type SheetData, sheeter } from '~/modules/common/sheeter/use-sheeter';
import { fallbackContentRef } from '~/utils/fallback-content-ref';

type UrlSheetOptions = Omit<SheetData, 'id' | 'triggerRef' | 'onClose'>;

interface UseUrlSheetConfig {
  searchParamKey: string;
  /** Receives the search param value and, inside an organization route, its organization id. */
  renderContent: (id: string, organizationId: string | undefined) => ReactNode;
  /** Called on close, not when an effect cleanup removes the sheet. */
  onAfterClose?: (id: string) => void;
  /** Read once, when the sheet opens; a function receives the search param value. */
  options: UrlSheetOptions | ((id: string) => UrlSheetOptions);
}

/** @public The value of the search param `searchParamKey`, or null while the param is absent. */
export const useUrlSheetValue = (searchParamKey: string) =>
  // Selects a primitive: a write to another search key does not re-render the host.
  useSearch({ strict: false, select: (search) => (search as Record<string, string | undefined>)[searchParamKey] ?? null });

/** Opens a sheet while the search param `searchParamKey` is present, and returns the param's value or null. */
export function useUrlSheet(config: UseUrlSheetConfig) {
  const { searchParamKey, renderContent, onAfterClose, options } = config;

  const value = useUrlSheetValue(searchParamKey);
  const organizationId = useMatch({
    from: '/_app/$tenantId/$organizationSlug',
    shouldThrow: false,
    select: (match) => match.context.organizationId,
  });
  const navigate = useNavigate();

  useEffect(() => {
    if (!value) return;

    const id = `${searchParamKey}-${value}`;
    if (sheeter.getState().get(id)) return;

    const handleClose = (isCleanup?: boolean) => {
      if (isCleanup) return;
      onAfterClose?.(value);
      navigate({ to: '.', replace: true, resetScroll: false, search: (prev) => ({ ...prev, [searchParamKey]: undefined }) });
    };

    queueMicrotask(() => {
      const sheetOptions = typeof options === 'function' ? options(value) : options;
      sheeter.getState().create(renderContent(value, organizationId), { id, triggerRef: fallbackContentRef, onClose: handleClose, ...sheetOptions });
    });

    return () => {
      sheeter.getState().remove(id, { isCleanup: true });
    };
  }, [value, organizationId]);

  return value;
}
