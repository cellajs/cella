// review:unreviewed

import { components, create, insertMultiple, search, type Tokenizer } from '@orama/orama';
import type { GenComponentSchema, GenOperationSummary } from 'sdk/docs-types';
import { parseTerms, trimAroundMatch } from 'shared/utils/text-match';
import { operationLinkOptions, schemaLinkOptions } from '~/modules/docs/helpers/reference-links';
import { isSwitchedOff } from '~/modules/docs/operations/switched-off-badge';
import {
  type DocsFacet,
  type DocsSearchFilters,
  type DocsSearchFound,
  type DocsSearchResult,
  type DocsSearchResultType,
  docsFacets,
} from '~/modules/docs/search/types';

export interface EnginePage {
  slug: string;
  title: string;
  description?: string;
  keywords?: string;
  breadcrumbs: string[];
  headings: { id: string; text: string }[];
  sections: { headingId: string | null; text: string }[];
}

/** Indexed fields; display-only fields ride along on the documents unindexed. */
const searchSchema = { kind: 'enum', pageId: 'string', title: 'string', content: 'string', path: 'string', tags: 'enum[]' } as const;

interface SearchDoc extends Omit<DocsSearchResult, 'type'> {
  kind: DocsSearchResultType;
  content: string;
  path: string;
  tags: string[];
  /** A page's top ancestor, or its own title at the top. */
  section?: string;
}

/** One result: a page with its matched child rows, an operation or a schema. */
interface Unit {
  rows: DocsSearchResult[];
  values: Record<DocsFacet, string[]>;
}

// Rows past these scroll out of use: the filters narrow the rest
const maxUnits = 100;
const maxChildRows = 5;

/**
 * Orama keeps `-` inside a word and matches prefixes: without this split, "tenancy" misses "multi-tenancy".
 * Only the parts are kept: with the whole word too, "multi" matches two words and the all-terms check drops the page.
 */
function createHyphenSplittingTokenizer(): Tokenizer {
  const base = components.tokenizer.createTokenizer();
  return {
    ...base,
    tokenize: (raw, language, prop, withCache) => {
      const tokens = base.tokenize(raw, language, prop, withCache);
      if (!tokens.some((token) => token.includes('-'))) return tokens;
      return [...new Set(tokens.flatMap((token) => token.split('-')).filter(Boolean))];
    },
  };
}

function pageDocs(page: EnginePage): SearchDoc[] {
  const base = { pageId: page.slug, path: '', tags: [], breadcrumbs: [], to: '/docs/page/$', params: { _splat: page.slug } };
  return [
    {
      ...base,
      id: `page:${page.slug}`,
      kind: 'page',
      title: page.title,
      content: `${page.description ?? ''} ${page.keywords ?? ''}`.trim(),
      breadcrumbs: page.breadcrumbs,
      section: page.breadcrumbs.at(0) ?? page.title,
    },
    ...page.headings.map(
      (heading): SearchDoc => ({
        ...base,
        id: `heading:${page.slug}#${heading.id}`,
        kind: 'heading',
        title: heading.text,
        content: '',
        hash: heading.id,
      }),
    ),
    ...page.sections.map(
      (section, index): SearchDoc => ({
        ...base,
        id: `text:${page.slug}#${section.headingId ?? ''}:${index}`,
        kind: 'text',
        title: '',
        content: section.text,
        hash: section.headingId ?? undefined,
      }),
    ),
  ];
}

/** Tier-1 breadcrumb labels: bare tag names ("base") are ambiguous on their own. */
interface EngineLabels {
  operations: string;
  schemas: string;
}
const defaultLabels: EngineLabels = { operations: 'operations', schemas: 'schemas' };

const operationDoc = (op: GenOperationSummary, labels: EngineLabels): SearchDoc => ({
  id: `operation:${op.hash}`,
  kind: 'operation',
  pageId: `operation:${op.hash}`,
  title: op.summary || op.id,
  content: op.description,
  path: `${op.method} ${op.path}`,
  tags: op.tags,
  breadcrumbs: [labels.operations, ...op.tags],
  ...operationLinkOptions(op),
  method: op.method,
  deprecated: op.deprecated,
  switchedOff: isSwitchedOff(op.enabledBy),
});

const schemaDoc = (schema: GenComponentSchema, labels: EngineLabels): SearchDoc => ({
  id: `schema:${schema.name}`,
  kind: 'schema',
  pageId: `schema:${schema.name}`,
  title: schema.name,
  content: schema.description ?? '',
  path: '',
  tags: [schema.schemaTag],
  breadcrumbs: [labels.schemas, schema.schemaTag],
  ...schemaLinkOptions(schema),
});

const isUnitDoc = (doc: SearchDoc) => doc.kind === 'page' || doc.kind === 'operation' || doc.kind === 'schema';

const facetValues = (doc: SearchDoc): Record<DocsFacet, string[]> => ({
  where: [doc.kind === 'page' ? 'pages' : 'api'],
  section: doc.section ? [doc.section] : [],
  kind: doc.kind === 'page' ? [] : [doc.kind],
  method: doc.method ? [doc.method] : [],
  tag: doc.tags,
});

/** Whether a result has a chosen value of every filter but `except`. */
const keeps = (values: Record<DocsFacet, string[]>, filters: DocsSearchFilters, except?: DocsFacet) =>
  docsFacets.every((facet) => {
    const chosen = filters[facet];
    return facet === except || !chosen?.length || values[facet].some((value) => chosen.includes(value));
  });

/** `addOperations` and `addSchemas` add the API corpus late, e.g. offline with a cold query cache. */
export function createEngine(
  pages: EnginePage[],
  operations: GenOperationSummary[] | null,
  schemas: GenComponentSchema[] | null = null,
  labels: EngineLabels = defaultLabels,
) {
  const db = create({ schema: searchSchema, components: { tokenizer: createHyphenSplittingTokenizer() } });
  const docsById = new Map<string, SearchDoc>();

  const insert = (docs: SearchDoc[]) => {
    for (const doc of docs) docsById.set(doc.id, doc);
    // biome-ignore lint/suspicious/noExplicitAny: Orama's insert generics reject unindexed ride-along fields; runtime stores them fine.
    void insertMultiple(db, docs as any[]);
  };

  insert(pages.flatMap(pageDocs));
  if (operations) insert(operations.map((op) => operationDoc(op, labels)));
  if (schemas) insert(schemas.map((schema) => schemaDoc(schema, labels)));

  const toRow = ({ kind, title, content, path, tags, section, ...row }: SearchDoc, terms: string[]): DocsSearchResult => ({
    ...row,
    type: kind,
    title: kind === 'text' ? trimAroundMatch(content, terms) : title,
  });

  /** Hits in score order, grouped: each page ranks by its best hit and leads its child rows. */
  const foundUnits = async (term: string, terms: string[]): Promise<Unit[]> => {
    const found = await search(db, {
      term,
      properties: ['title', 'content', 'path'],
      tolerance: 1,
      // 0 = documents must match every term; typo tolerance still applies per term.
      threshold: 0,
      boost: { title: 2, path: 1.5 },
      limit: docsById.size,
    });

    const grouped = new Map<string, SearchDoc[]>();
    for (const hit of found.hits) {
      const doc = docsById.get(String(hit.id));
      if (!doc) continue;
      const group = grouped.get(doc.pageId);
      if (group) group.push(doc);
      else grouped.set(doc.pageId, [doc]);
    }

    return [...grouped].flatMap(([pageId, docs]): Unit[] => {
      if (pageId.startsWith('operation:') || pageId.startsWith('schema:')) {
        return docs.map((doc) => ({ rows: [toRow(doc, terms)], values: facetValues(doc) }));
      }
      // The page row leads its group, also when only its sections matched
      const pageDoc = docsById.get(`page:${pageId}`);
      if (!pageDoc) return [];
      const childRows = docs.filter((doc) => doc.kind !== 'page').slice(0, maxChildRows);
      return [{ rows: [pageDoc, ...childRows].map((doc) => toRow(doc, terms)), values: facetValues(pageDoc) }];
    });
  };

  return {
    addOperations: (operations: GenOperationSummary[]) => insert(operations.map((op) => operationDoc(op, labels))),
    addSchemas: (schemas: GenComponentSchema[]) => insert(schemas.map((schema) => schemaDoc(schema, labels))),

    async search(term: string, filters: DocsSearchFilters): Promise<DocsSearchFound> {
      const terms = parseTerms(term);
      const unitDocs = [...docsById.values()].filter(isUnitDoc);
      const units = terms.length ? await foundUnits(term, terms) : unitDocs.map((doc) => ({ rows: [toRow(doc, [])], values: facetValues(doc) }));

      // Every value of the index starts at zero: a filter row keeps the values the other filters rule out
      const counts: DocsSearchFound['counts'] = { where: {}, section: {}, kind: {}, method: {}, tag: {} };
      for (const doc of unitDocs) for (const facet of docsFacets) for (const value of facetValues(doc)[facet]) counts[facet][value] = 0;
      for (const unit of units) {
        for (const facet of docsFacets) {
          if (keeps(unit.values, filters, facet)) for (const value of unit.values[facet]) counts[facet][value] += 1;
        }
      }

      const kept = units.filter((unit) => keeps(unit.values, filters));
      return { rows: kept.slice(0, maxUnits).flatMap((unit) => unit.rows), total: kept.length, counts };
    },
  };
}
