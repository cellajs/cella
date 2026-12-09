import type { JSONSchemaDraft2020_12, OpenAPIV3_1 } from '@hey-api/spec-types';
import type { OpenApiTagKind } from '../../../backend/src/core/openapi-tag-registry.ts';

/** JSON Schema 2020-12 with OpenAPI v3.1 extensions, re-exported as a stable alias for the parser. */
export type OpenApiSchema = JSONSchemaDraft2020_12.Document;

export type OpenApiParameter = OpenAPIV3_1.ParameterObject;

export type OpenApiRequestBody = OpenAPIV3_1.RequestBodyObject;

export type OpenApiResponseObject = OpenAPIV3_1.ResponseObject;

export type OpenApiReferenceObject = OpenAPIV3_1.ReferenceObject;

export type OpenApiSpec = OpenAPIV3_1.Document;

export type OpenApiOperation = OpenAPIV3_1.OperationObject;

export type { OpenApiTagKind };

/** Tag object plus `x-kind` and `x-parent`, which carry the OpenAPI 3.2 tag fields in a 3.1 document. */
export type OpenApiTag = OpenAPIV3_1.TagObject & {
  'x-kind'?: OpenApiTagKind;
  'x-parent'?: string;
  /** On a schema-kind tag: marks the fallback bucket for a schema whose `x-tags` name no schema-kind tag. */
  'x-default'?: boolean;
};
