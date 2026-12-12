// review:flipvanhaaren status:reviewed (2026-12-12, 17f92209)

import { parseOpenApiSpec } from './parse-spec.ts';
import type { OpenApiSpec } from './types.ts';

/** Maps each docs file's path under `/static/docs.gen/` to its compact JSON, derived from the spec. */
export const buildDocsFiles = (spec: OpenApiSpec): Map<string, string> => {
  const parsed = parseOpenApiSpec(spec);
  const files = new Map<string, string>();
  for (const [tagName, tagOperations] of parsed.tagDetails) files.set(`details.gen/${tagName}.gen.json`, JSON.stringify(tagOperations));
  files.set('operations.gen.json', JSON.stringify(parsed.operations));
  files.set('tags.gen.json', JSON.stringify(parsed.tags));
  files.set('info.gen.json', JSON.stringify(parsed.info));
  files.set('schemas.gen.json', JSON.stringify(parsed.schemas));
  files.set('schema-tags.gen.json', JSON.stringify(parsed.schemaTags));
  return files;
};
