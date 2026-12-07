import { appConfig, tenantKindValues } from 'shared';

/** The served mark of a row whose type has a visitor view. */
export type ShareMarkFields = { shared: boolean; shareEndsAt: string | null };

/** `ended` once the end has passed: the row keeps its code, and its link opens nothing. */
export const shareStatus = ({ shared, shareEndsAt }: ShareMarkFields): 'none' | 'active' | 'ended' => {
  if (!shared) return 'none';
  return shareEndsAt && Date.parse(shareEndsAt) <= Date.now() ? 'ended' : 'active';
};

/**
 * Whether a tenant kind of the app shares with the public. No response tells a member the kind of the tenant at hand:
 * the control shows while any kind shares, and the server refuses a share in a kind that does not.
 */
export const publicSharingOn = tenantKindValues.some((kind) => appConfig.tenantKinds[kind].publicSharing);
