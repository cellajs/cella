import { shareCodeLength } from 'shared/share-link';

/** A share code as `shareLinkPath` reads one: a digit, then lowercase letters and digits. */
const shareCodePattern = new RegExp(`^[0-9][a-z0-9]{${shareCodeLength - 1}}$`);

/**
 * The share code a page's fragment holds (`#code=…`, `sharedRowUrl`), or null for none or a malformed one, which
 * then sends no request.
 * @param hash - The fragment without its `#`.
 */
export const shareCodeFrom = (hash: string): string | null => {
  const code = new URLSearchParams(hash).get('code');
  return code && shareCodePattern.test(code) ? code : null;
};
