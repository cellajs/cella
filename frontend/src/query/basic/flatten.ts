import { getQueryItems, isInfiniteQueryData, isQueryData } from '~/query/basic/mutate-query';

/** Rows of flat or paged list data; anything else, undefined included, has none. */
export const flattenInfiniteData = <T>(data: unknown): T[] => (isQueryData<T>(data) || isInfiniteQueryData<T>(data) ? getQueryItems(data) : []);
