import { shareCodeLength, shareCodePattern } from 'shared/share-link';

/**
 * The share code a page's fragment holds (`#code=…`, `sharedRowUrl`), or null for none or a malformed one, which
 * then sends no request.
 * @param hash - The fragment without its `#`.
 */
export const shareCodeFrom = (hash: string): string | null => {
  const code = new URLSearchParams(hash).get('code');
  return code?.length === shareCodeLength && shareCodePattern.test(code) ? code : null;
};
