// review status:unreviewed

import type { SideEffectBlock, SideEffectProducer } from '../types';

/** The database side of `foldText` (shared/utils/text-match): both must fold alike for a term to match a column. */
async function run(): Promise<SideEffectBlock> {
  const migrationSql = `-- Search folding
-- fold_search(text): case- and accent-insensitive comparison for text search filters.

CREATE OR REPLACE FUNCTION fold_search(text)
RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
RETURN regexp_replace(normalize(lower($1), NFD), '[\\u0300-\\u036f]', '', 'g');
`;

  return {
    tag: 'search_functions',
    title: 'Search folding, fold_search',
    sql: migrationSql,
    notes: ['Function: fold_search(text) → text'],
  };
}

export const sideEffect: SideEffectProducer = {
  name: 'Search folding',
  produce: run,
};
