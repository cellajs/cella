// review:unreviewed

export type DocsSearchResultType = 'page' | 'heading' | 'text' | 'operation' | 'schema';

export interface DocsSearchResult {
  id: string;
  /** Group key: child rows (heading/text) directly follow their page row. */
  pageId: string;
  type: DocsSearchResultType;
  /** Row text: a title, or for body text a window around the first match. */
  title: string;
  /** A page's ancestors, or the section label and tags of an operation or schema. */
  breadcrumbs: string[];
  to: string;
  params?: { _splat: string };
  /** Opens the tag section that holds the result, on an API reference page. */
  search?: Record<string, string>;
  /** Section id without the `spy-` DOM prefix. */
  hash?: string;
  method?: string;
  deprecated?: boolean;
  switchedOff?: boolean;
}

export const docsFacets = ['where', 'section', 'kind', 'method', 'tag'] as const;
export type DocsFacet = (typeof docsFacets)[number];

/** The values chosen per filter; an absent or empty list leaves the filter open. */
export type DocsSearchFilters = Partial<Record<DocsFacet, string[]>>;

export interface DocsSearchFound {
  /** A flat, pre-ordered list: page row first, then its child rows. */
  rows: DocsSearchResult[];
  /** Results the filters keep: a page with its child rows counts once. */
  total: number;
  /** Per filter, how many results each value of the whole index keeps, with the other filters applied. */
  counts: Record<DocsFacet, Record<string, number>>;
}

/** Keeps the engine swappable: the docs dialog renders `DocsSearchResult` rows without knowing the engine. */
export interface DocsSearchClient {
  /** Blank words list every page, operation and schema the filters keep. */
  search: (term: string, filters: DocsSearchFilters) => Promise<DocsSearchFound>;
}
