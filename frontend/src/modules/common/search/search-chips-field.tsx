// review:unreviewed

import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { InlineSearchChips } from '~/modules/common/search/inline-search-chips';
import { PhoneSearchChips } from '~/modules/common/search/phone-search-chips';
import type { SearchChipsFieldProps } from '~/modules/common/search/types';

/** A search where every word and filter is a chip with its own X. */
export function SearchChipsField(props: SearchChipsFieldProps) {
  const isMobile = useBreakpointBelow('sm');
  return isMobile ? <PhoneSearchChips {...props} /> : <InlineSearchChips {...props} />;
}
