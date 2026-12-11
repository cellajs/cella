// review status:unreviewed

export type DocsSearchResultType = 'page' | 'heading' | 'text' | 'operation' | 'schema';

export type DocsSearchResult = {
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
};

export type DocsSearchScope = 'all' | 'pages' | 'api';

/** Keeps the engine swappable: the docs dialog renders `DocsSearchResult` rows without knowing the engine. */
export type DocsSearchClient = {
  /** Returns a flat, pre-ordered list: page row first, then its child rows. */
  search: (term: string, scope?: DocsSearchScope) => Promise<DocsSearchResult[]>;
};
