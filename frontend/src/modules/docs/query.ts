// review:unreviewed

import { queryOptions, useSuspenseQueries } from '@tanstack/react-query';
import type { GenComponentSchema, GenInfoSummary, GenOperationDetail, GenOperationSummary, GenSchemaTagSummary, GenTagSummary } from 'sdk/docs-types';
import { appConfig } from 'shared';
import { NetworkError } from '~/lib/api';
import { buildDefinitionIndex } from '~/modules/docs/helpers/extract-definitions';
import { queryClient } from '~/query/query-client';

/** Appends the build SHA to a /static URL: browser and service worker caches roll over per release. */
const versionedUrl = (url: string) => `${url}?v=${__APP_VERSION__}`;

/** Where Vite serves the docs JSON that the sdk generates into sdk/gen. */
const docsBaseUrl = `${appConfig.frontendUrl}/static/docs.gen`;

const openApiPath = `${appConfig.frontendUrl}/static/openapi.json`;

export const openApiUrl = versionedUrl(openApiPath);

const docsKeys = {
  spec: ['openapi-spec'] as const,
  operations: ['docs', 'operations'] as const,
  operationTags: ['docs', 'operation-tags'] as const,
  info: ['docs', 'info'] as const,
  schemas: ['docs', 'schemas'] as const,
  schemaTags: ['docs', 'schema-tags'] as const,
  tagDetails: (tagName: string) => ['docs', 'tag-details', tagName] as const,
  zodIndex: ['docs', 'zod-index'] as const,
  typesIndex: ['docs', 'types-index'] as const,
};

export const openApiSpecQueryOptions = queryOptions({
  queryKey: docsKeys.spec,
  queryFn: () => fetchJson(openApiPath),
  staleTime: 'static',
});

const fetchJson = async <T>(url: string) => (await fetchStatic(url)).json() as Promise<T>;

/** Throws for an HTML response: a server without the file sends the app's own page, with status 200. */
async function fetchStatic(url: string): Promise<Response> {
  const response = await fetch(versionedUrl(url)).catch((error: unknown) => {
    throw error instanceof TypeError ? new NetworkError(error.message, { cause: error }) : error;
  });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  if (response.headers.get('content-type')?.includes('text/html')) throw new Error(`Expected a file from ${url} but got a page`);
  return response;
}

export const operationsQueryOptions = queryOptions({
  queryKey: docsKeys.operations,
  queryFn: () => fetchJson<GenOperationSummary[]>(`${docsBaseUrl}/operations.gen.json`),
  staleTime: 'static',
});

export const operationsByTagQueryOptions = queryOptions({
  ...operationsQueryOptions,
  select: (ops: GenOperationSummary[]) => groupBy(ops, (op) => op.tags),
});

function groupBy<T>(items: T[], getKeys: (item: T) => string | string[]): Record<string, T[]> {
  const result: Record<string, T[]> = {};
  for (const item of items) {
    const keys = getKeys(item);
    for (const key of Array.isArray(keys) ? keys : [keys]) {
      result[key] ??= [];
      result[key].push(item);
    }
  }
  return result;
}

export const tagsQueryOptions = queryOptions({
  queryKey: docsKeys.operationTags,
  queryFn: () => fetchJson<GenTagSummary[]>(`${docsBaseUrl}/tags.gen.json`),
  staleTime: 'static',
});

export const nonEmptyTagsQueryOptions = queryOptions({
  ...tagsQueryOptions,
  select: (tags: GenTagSummary[]) => tags.filter((tag) => tag.count > 0),
});

export const infoQueryOptions = queryOptions({
  queryKey: docsKeys.info,
  queryFn: () => fetchJson<GenInfoSummary>(`${docsBaseUrl}/info.gen.json`),
  staleTime: 'static',
});

export const schemasQueryOptions = queryOptions({
  queryKey: docsKeys.schemas,
  queryFn: () => fetchJson<GenComponentSchema[]>(`${docsBaseUrl}/schemas.gen.json`),
  staleTime: 'static',
});

export const schemasByTagQueryOptions = queryOptions({
  ...schemasQueryOptions,
  select: (schemas: GenComponentSchema[]) => groupBy(schemas, (schema) => schema.schemaTag),
});

export const schemaTagsQueryOptions = queryOptions({
  queryKey: docsKeys.schemaTags,
  queryFn: () => fetchJson<GenSchemaTagSummary[]>(`${docsBaseUrl}/schema-tags.gen.json`),
  staleTime: 'static',
});

export const tagDetailsQueryOptions = (tagName: string) =>
  queryOptions({
    queryKey: docsKeys.tagDetails(tagName),
    queryFn: async (): Promise<GenOperationDetail[]> => (tagName ? fetchJson(`${docsBaseUrl}/details.gen/${tagName}.gen.json`) : []),
    staleTime: 'static',
  });

/** A failed prefetch reports nothing: the section's own query fetches again. */
export function prefetchTagDetails(tagName: string) {
  void queryClient.query(tagDetailsQueryOptions(tagName)).catch(() => {});
}

/**
 * The `buildDefinitionIndex` of a generated sdk file, which Vite serves from /static. A file that could not be fetched gives
 * an empty index, so that it costs a page its code tabs alone; a later view fetches it again.
 */
const definitionIndexQueryOptions = (queryKey: readonly string[], file: string) =>
  queryOptions({
    queryKey,
    queryFn: async () => {
      try {
        const response = await fetchStatic(`${appConfig.frontendUrl}/static/${file}`);
        return buildDefinitionIndex(await response.text());
      } catch (error) {
        console.warn(`[docs] ${file} not loaded`, error);
        return buildDefinitionIndex('');
      }
    },
    staleTime: ({ state }) => (state.data?.size ? 'static' : 0),
  });

const zodIndexQueryOptions = definitionIndexQueryOptions(docsKeys.zodIndex, 'zod.gen.ts');
const typesIndexQueryOptions = definitionIndexQueryOptions(docsKeys.typesIndex, 'types.gen.ts');

/** Fetches both indexes in parallel: two `useSuspenseQuery` calls would start the second after the first resolved. */
export function useDefinitionIndexes() {
  const [{ data: zodIndex }, { data: typesIndex }] = useSuspenseQueries({ queries: [zodIndexQueryOptions, typesIndexQueryOptions] });
  return { zodIndex, typesIndex };
}
