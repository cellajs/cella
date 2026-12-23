// review:unreviewed

import { isLinkCode } from 'shared/short-link';

/**
 * The `#code=…` link code of a shared row; null when missing or malformed, and on null the page sends no request.
 * @param hash - The fragment without its `#`.
 */
export const linkCodeFrom = (hash: string): string | null => {
  const code = new URLSearchParams(hash).get('code');
  return code && isLinkCode(code) ? code : null;
};
