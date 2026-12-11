// review status:unreviewed

import { useQuery } from '@tanstack/react-query';
import type { YjsDocRef } from 'shared';
import { yjsTokenQueryOptions, yjsTokenRefusal } from '~/modules/common/yjs/query';

/** One entity's Yjs token, shared with the connection layer; `denied` means view only. */
export function useYjsToken({ enabled, ...scope }: YjsDocRef & { enabled: boolean }) {
  const { data: token, error } = useQuery({ ...yjsTokenQueryOptions(scope), enabled });
  const refusal = yjsTokenRefusal(error);
  // A refusal wins over a cached token: revoked access or a deletion disables collaborative mode.
  return { token: refusal ? undefined : token, denied: refusal === 'denied', deleted: refusal === 'deleted' };
}
