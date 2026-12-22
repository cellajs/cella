// review:unreviewed

import { functionSql } from '#/db/sql-objects';
import type { SideEffectBlock, SideEffectProducer } from '../types';

/** The database side of `foldText` (shared/utils/text-match): both must fold alike for a term to match a column. */
async function run(): Promise<SideEffectBlock> {
  const foldSearch = functionSql({
    name: 'fold_search',
    params: 'text',
    returns: 'text',
    language: 'sql',
    attributes: 'IMMUTABLE STRICT PARALLEL SAFE',
    body: "RETURN regexp_replace(normalize(lower($1), NFD), '[\\u0300-\\u036f]', '', 'g')",
  });

  return {
    tag: 'search_functions',
    title: 'Search folding, fold_search',
    sql: `-- Search folding
-- fold_search(text): case- and accent-insensitive comparison for text search filters.

${foldSearch}
`,
    notes: ['Function: fold_search(text) → text'],
  };
}

export const sideEffect: SideEffectProducer = {
  name: 'Search folding',
  produce: run,
};
