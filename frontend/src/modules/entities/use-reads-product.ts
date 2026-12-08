import { useQuery } from '@tanstack/react-query';
import type { ProductEntityType } from 'shared';
import { type CanRow, useCan } from '~/modules/entities/use-can';
import { myMembershipsQueryOptions } from '~/modules/me/query';
import { useUserStore } from '~/modules/user/user-store';

/** @public {@link useReadsProduct} for the channels of one list. */
export function useReadsProductOf(productType: ProductEntityType): (channel: CanRow) => boolean {
  const user = useUserStore((state) => state.user);
  const { data: myMemberships } = useQuery({ ...myMembershipsQueryOptions(), enabled: !!user });
  const can = useCan();
  return (channel) => (!!user && !myMemberships) || can('read', productType, channel);
}

/** @public Whether the viewer reads the `productType` rows homed in `channel`; true while a signed-in viewer's memberships load, when the server decides. */
export const useReadsProduct = (channel: CanRow, productType: ProductEntityType): boolean => useReadsProductOf(productType)(channel);
