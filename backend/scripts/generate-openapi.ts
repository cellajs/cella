// review status:unreviewed

import { registerOpenApiDocs, writeOpenApiCache } from '#/core/openapi-registration';
import { baseApp } from '#/routes';
import { checkMark } from '#/utils/console';

// The spec alone, for a deploy's frontend build: it serves the committed SDK with its own environment's spec.
await writeOpenApiCache(registerOpenApiDocs(baseApp));
console.info(`${checkMark} OpenAPI spec generated`);
