import { useEffect, useState } from 'react';
import { appConfig, tenantKindValues } from 'shared';
import { ApiError } from '~/lib/api';

/** The served mark of a row whose type has a visitor view. */
export type ShareMarkFields = { shared: boolean; shareEndsAt: string | null };

/** The fields `~share` and `~unshare` write, which their answer brings into a cached row. */
export const shareMarkKeys = ['shared', 'shareEndsAt'] satisfies (keyof ShareMarkFields)[];

/** `~share` refusing an end that has passed: the share with that end is over. */
export const isPassedEndRefusal = (error: unknown) => error instanceof ApiError && error.status === 400 && error.field === 'shareEndsAt';

/** `ended` once the end has passed: the row keeps its code, and its link opens nothing. */
export const shareStatus = ({ shared, shareEndsAt }: ShareMarkFields): 'none' | 'active' | 'ended' => {
  if (!shared) return 'none';
  return shareEndsAt && Date.parse(shareEndsAt) <= Date.now() ? 'ended' : 'active';
};

/** `setTimeout` runs a longer delay at once. */
const maxTimerDelay = 2 ** 31 - 1;

/** `shareStatus` of a shown row, which turns to ended as its end passes. */
export const useShareStatus = (row: ShareMarkFields) => {
  const status = shareStatus(row);
  const [, setChecks] = useState(0);
  // Each render schedules the next check: a delay past the timer's maximum checks again when it fires.
  useEffect(() => {
    if (status !== 'active' || !row.shareEndsAt) return;
    const timer = setTimeout(() => setChecks((checks) => checks + 1), Math.min(Date.parse(row.shareEndsAt) - Date.now(), maxTimerDelay));
    return () => clearTimeout(timer);
  });
  return status;
};

/**
 * Whether a tenant kind of the app shares with the public. No response tells a member the kind of the tenant at hand:
 * the control shows while any kind shares, and the server refuses a share in a kind that does not.
 */
export const publicSharingOn = tenantKindValues.some((kind) => appConfig.tenantKinds[kind].publicSharing);
