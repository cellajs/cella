// review:unreviewed

import { useState } from 'react';

interface ListCount {
  /** Null or undefined while the list loads. */
  total: number | null | undefined;
  /** The count is of a search or filter. */
  found: boolean;
  /** What is counted: another value drops the kept count. */
  counted?: string;
}

/** The last known count and its wording while the next one loads: a bar's count stays put. */
export function useKeptCount({ total, found, counted = '' }: ListCount) {
  const [kept, setKept] = useState({ total, found, counted });
  if (counted !== kept.counted || (typeof total === 'number' && (total !== kept.total || found !== kept.found))) setKept({ total, found, counted });
  return kept;
}
