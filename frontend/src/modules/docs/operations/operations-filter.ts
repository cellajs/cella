// review:unreviewed

import { useTranslation } from 'react-i18next';
import type { GenOperationSummary } from 'sdk/docs-types';
import { foldText, matchesTerms, parseTerms } from 'shared/utils/text-match';
import type { OperationSearch } from '~/modules/docs/types';
import { upperFirst } from '~/utils/upper-first';

/** The MCP tools filter cannot collide with a tag filter: every tag filter holds a colon. */
const mcpToolFilter = 'mcp';

const kindOrder = ['maintainer', 'entity'];

/** Tag kinds without a filter option: the sidebar picks the module, and schema tags do not apply to operations. */
const unfilteredKinds = ['module', 'schema'];

/** Only text a table row shows: every match is visible in its row. */
const searchFields = (op: GenOperationSummary) =>
  [op.summary, op.id, op.method, op.path, ...op.tags, ...Object.values(op.tagsByKind).flat(), ...op.extensionNames].map(foldText);

/** `filter` is `${kind}:${value}` or the MCP tools filter. */
export function filterOperations(operations: GenOperationSummary[], { q, filter }: OperationSearch) {
  let matches = operations;
  if (filter === mcpToolFilter) {
    matches = matches.filter((op) => op.tool);
  } else if (filter) {
    const colonIndex = filter.indexOf(':');
    if (colonIndex > 0) {
      const kind = filter.slice(0, colonIndex);
      const value = filter.slice(colonIndex + 1);
      matches = matches.filter((op) => Object.entries(op.tagsByKind).some(([tagKind, values]) => tagKind === kind && values.includes(value)));
    }
  }

  const terms = parseTerms(q);
  if (!terms.length) return matches;

  return matches.filter((op) => matchesTerms(searchFields(op), terms));
}

/** Counts run over every operation: the numbers hold still while a search narrows the rows. */
export function useOperationFilterOptions(operations: GenOperationSummary[]) {
  const { t } = useTranslation();

  const countsByKind: Record<string, Record<string, number>> = {};
  for (const op of operations) {
    for (const [kind, values] of Object.entries(op.tagsByKind)) {
      if (unfilteredKinds.includes(kind)) continue;
      const counts = countsByKind[kind] ?? {};
      for (const value of values) counts[value] = (counts[value] ?? 0) + 1;
      countsByKind[kind] = counts;
    }
  }
  const orderedKinds = [...kindOrder.filter((kind) => countsByKind[kind]), ...Object.keys(countsByKind).filter((kind) => !kindOrder.includes(kind))];

  const tagOptions = orderedKinds.flatMap((kind) =>
    Object.entries(countsByKind[kind]).map(([value, count]) => ({
      value: `${kind}:${value}`,
      label: kind === 'entity' ? t('c:docs.entity_tag', { name: upperFirst(value) }) : upperFirst(value),
      count,
    })),
  );
  const toolCount = operations.filter((op) => op.tool).length;
  const toolOptions = toolCount ? [{ value: mcpToolFilter, label: t('c:docs.mcp_tools'), count: toolCount }] : [];

  // An option that every operation matches filters nothing, e.g. maintainer "cella" in the template
  return [...tagOptions, ...toolOptions].filter((option) => option.count < operations.length);
}

/** Clears the search on a link to a section the search hides: the section renders, and a queued scroll finds it. */
export const clearedOperationSearch = { q: undefined, filter: undefined };
