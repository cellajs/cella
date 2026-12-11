// review status:unreviewed

import { and, type Column, or, type SQL, sql } from 'drizzle-orm';
import { parseTerms } from 'shared/utils/text-match';

const escapeLikePattern = (value: string) => value.replace(/[\\%_]/g, '\\$&');

/**
 * Case- and accent-insensitive substring filter; `fold_search` must match as `foldText` does in the browser.
 * @public
 */
export const textSearchFilter = (column: Column, q: string): SQL =>
  sql`fold_search(${column}) like fold_search(${`%${escapeLikePattern(q.trim())}%`})`;

/**
 * Substring filter on a column the app stores folded: the calling code folds `term` as the column was.
 * @public
 */
export const foldedColumnFilter = (column: Column, term: string): SQL => sql`${column} like ${`%${escapeLikePattern(term)}%`}`;

/**
 * A list's search over `columns`: every word of `q` is found in some column.
 * @returns undefined when `q` holds no word
 */
export const searchFilter = (columns: Column[], q: string | undefined): SQL | undefined =>
  and(...parseTerms(q).map((term) => or(...columns.map((column) => textSearchFilter(column, term)))));
