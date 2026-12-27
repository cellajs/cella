// review:unreviewed

import { registerOpenApiDocs, writeOpenApiCache } from '#/core/openapi-registration';
import { apiApp } from '#/routes';
import { checkMark } from '#/utils/spinner';

// The spec alone, for a deploy's frontend build: it serves the committed SDK with its own environment's spec.
await writeOpenApiCache(registerOpenApiDocs(apiApp));
console.info(`${checkMark} OpenAPI spec generated`);
