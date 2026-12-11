// review status:unreviewed

import { shareCodeLength, shareCodePattern } from 'shared/share-link';

/**
 * The `#code=…` share code; null when missing or malformed, and on null the page sends no request.
 * @param hash - The fragment without its `#`.
 */
export const shareCodeFrom = (hash: string): string | null => {
  const code = new URLSearchParams(hash).get('code');
  return code?.length === shareCodeLength && shareCodePattern.test(code) ? code : null;
};
