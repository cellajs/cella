// review status:unreviewed

import { registerOpenApiDocs, writeOpenApiCache } from '#/core/openapi-registration';
import { baseApp } from '#/routes';
import { generateSdk } from '../../sdk/src/generate-sdk';

// One process for both steps: a second one costs more time than building the spec.
await writeOpenApiCache(registerOpenApiDocs(baseApp));
await generateSdk();
