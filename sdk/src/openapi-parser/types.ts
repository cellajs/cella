// review:reviewed by:flipvanhaaren (2026-12-12, 4fa640db)

import type { JSONSchemaDraft2020_12, OpenAPIV3_1 } from '@hey-api/spec-types';
import type { GenOperationExtensions, GenTagExtensions } from '../docs-types.ts';

/** JSON Schema 2020-12 with OpenAPI v3.1 extensions, re-exported as a stable alias for the parser. */
export type OpenApiSchema = JSONSchemaDraft2020_12.Document;

export type OpenApiResponseObject = OpenAPIV3_1.ResponseObject;

export type OpenApiReferenceObject = OpenAPIV3_1.ReferenceObject;

export type OpenApiSpec = OpenAPIV3_1.Document;

export type OpenApiOperation = OpenAPIV3_1.OperationObject & GenOperationExtensions;

export type OpenApiTag = OpenAPIV3_1.TagObject & GenTagExtensions;
