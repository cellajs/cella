// review:flipvanhaaren status:reviewed (2026-12-12, 66833818)

import { redirect } from '@tanstack/react-router';

/** `to: '.'` resolves against the pending location: a layout's redirect keeps the path below the layout. */
export const rewriteUrlToSlug = <T extends Record<string, string>>(params: T, slugOverrides: Partial<Record<keyof T, string>>) => {
  const newParams: Record<string, string> = { ...params };
  let hasChanges = false;

  for (const [key, slug] of Object.entries(slugOverrides)) {
    if (slug && params[key] !== slug) {
      newParams[key] = slug;
      hasChanges = true;
    }
  }

  if (hasChanges) throw redirect({ to: '.', params: newParams, search: true, hash: true, replace: true });
};
