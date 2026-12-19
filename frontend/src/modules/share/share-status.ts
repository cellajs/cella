// review:unreviewed

import { useEffect, useState } from 'react';
import { appConfig, tenantKindValues } from 'shared';
import { ApiError } from '~/lib/api';

/** What a row whose type has a visitor view says about its share. */
export interface ShareFields {
  shared: boolean;
  shareEndsAt: string | null;
}

/** The fields `~share` and `~unshare` write, which their answer brings into a cached row. */
export const shareFieldKeys = ['shared', 'shareEndsAt'] satisfies (keyof ShareFields)[];

/** True when `~share` refuses an end that has passed: the share with that end is over. */
export const isPassedEndRefusal = (error: unknown) => error instanceof ApiError && error.status === 400 && error.field === 'shareEndsAt';

/** Shares need the server and never queue. */
export const shareMutationOptions = {
  networkMode: 'always',
  retry: false,
  meta: { suppressGlobalErrorToast: isPassedEndRefusal },
} as const;

/** `ended` once the end has passed: the row stays `shared`, and its link opens to no visitor. */
export const shareStatus = ({ shared, shareEndsAt }: ShareFields): 'none' | 'active' | 'ended' => {
  if (!shared) return 'none';
  return shareEndsAt && Date.parse(shareEndsAt) <= Date.now() ? 'ended' : 'active';
};

/** What a copy of a row's link says once done: the link of a shared row opens to anyone who holds it. */
export const linkCopiedKey = (row: ShareFields) => (shareStatus(row) === 'active' ? 'c:share.link_copied' : 'c:copied');

/** `setTimeout` runs a longer delay at once. */
const maxTimerDelayMs = 2 ** 31 - 1;

/** `shareStatus` that re-renders to `ended` when the end passes. */
export const useShareStatus = (row: ShareFields) => {
  const status = shareStatus(row);
  const [, setChecks] = useState(0);
  // Each render schedules the next check: a delay past the timer's maximum checks again when it fires.
  useEffect(() => {
    if (status !== 'active' || !row.shareEndsAt) return;
    const timer = setTimeout(() => setChecks((checks) => checks + 1), Math.min(Date.parse(row.shareEndsAt) - Date.now(), maxTimerDelayMs));
    return () => clearTimeout(timer);
  });
  return status;
};

/**
 * True while any tenant kind shares publicly: no response tells a member the kind of the tenant at hand.
 * The server refuses a share in a kind that does not.
 */
export const shareLinksOn = tenantKindValues.some((kind) => appConfig.tenantKinds[kind].shareLinks);
