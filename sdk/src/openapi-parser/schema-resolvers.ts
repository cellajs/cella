// review:reviewed by:flipvanhaaren (2026-12-12, dd9693a7)

import type { GenSchema } from '../docs-types.ts';
import type { OpenApiSchema, OpenApiSpec } from './types.ts';

const schemaRefPrefix = '#/components/schemas/';

function resolveRef(ref: string, spec: OpenApiSpec): OpenApiSchema | undefined {
  return ref.startsWith(schemaRefPrefix) ? spec.components?.schemas?.[ref.slice(schemaRefPrefix.length)] : undefined;
}

interface NullableReference {
  type: readonly string[];
  ref: string;
  targetDescription?: string;
}

/** Matches a schema whose only alternatives are a `$ref` and null, which a caller collapses to a nullable type. */
function matchNullableReference(schema: OpenApiSchema, spec: OpenApiSpec): NullableReference | undefined {
  if (schema.anyOf && schema.oneOf) return undefined;
  const alternatives = schema.anyOf ?? schema.oneOf;
  if (alternatives?.length !== 2) return undefined;

  const referenced = alternatives.find((candidate) => candidate.$ref);
  const nullable = alternatives.find((candidate) => candidate.type === 'null');
  if (!referenced?.$ref || !nullable || referenced === nullable) return undefined;

  const target = resolveRef(referenced.$ref, spec);
  const targetType = target?.type ?? (target?.properties ? 'object' : undefined);
  if (!targetType) return undefined;

  const types = Array.isArray(targetType) ? targetType : [targetType];
  return {
    type: [...new Set([...types, 'null'])],
    ref: referenced.$ref,
    ...(target?.description && { targetDescription: target.description }),
  };
}

/** Matches an allOf node that holds one `$ref` and nothing beside it but descriptions: a reference with a description of its own. */
function matchDescribedReference(schema: OpenApiSchema): { reference: OpenApiSchema; description: string | undefined } | undefined {
  const { allOf = [], ...own } = schema;
  const [reference, ...otherReferences] = allOf.filter((member) => member.$ref);
  const notes = [...allOf.filter((member) => !member.$ref), own];
  if (!reference || otherReferences.length > 0 || notes.some((note) => Object.keys(note).some((key) => key !== 'description'))) return undefined;
  return { reference, description: notes.findLast((note) => note.description)?.description };
}

interface FlatAllOf {
  members: OpenApiSchema[];
  /** Every `$ref` among the members, nested ones included, the base first. */
  refs: string[];
}

/** The schemas an allOf node combines: each member, a `$ref` or nested allOf replaced once by what it holds, then the node's own keywords. */
function flattenAllOf(schema: OpenApiSchema, spec: OpenApiSpec, flat: FlatAllOf = { members: [], refs: [] }): FlatAllOf {
  for (const member of schema.allOf ?? []) {
    if (member.$ref && flat.refs.includes(member.$ref)) continue;
    if (member.$ref) flat.refs.push(member.$ref);
    flattenAllOf((member.$ref && resolveRef(member.$ref, spec)) || member, spec, flat);
  }
  flat.members.push(schema);
  return flat;
}

/** Later members override earlier properties, type, description and additionalProperties, and required arrays are combined. */
function mergeAllOf(members: readonly OpenApiSchema[]): OpenApiSchema {
  const properties: NonNullable<OpenApiSchema['properties']> = Object.assign({}, ...members.map((member) => member.properties));
  return {
    type: members.findLast((member) => member.type)?.type ?? 'object',
    properties: Object.keys(properties).length > 0 ? properties : undefined,
    required: members.flatMap((member) => member.required ?? []),
    description: members.findLast((member) => member.description)?.description,
    additionalProperties: members.findLast((member) => member.additionalProperties !== undefined)?.additionalProperties,
  };
}

interface ResolveOptions {
  /** A nested node collapses a nullable reference; a top-level node keeps both alternatives expanded. */
  nested: boolean;
  /** Set for a property or parameter that must be present. */
  required?: boolean;
}

const numericConstraints = ['minimum', 'maximum', 'minLength', 'maxLength', 'minItems', 'maxItems'] as const;

function copyDefined<K extends keyof GenSchema>(source: GenSchema, target: GenSchema, keys: readonly K[]) {
  for (const key of keys) {
    if (source[key] !== undefined) target[key] = source[key];
  }
}

/** Dereferences $refs, folds the required array into inline flags, and keeps reference metadata on the node. */
function resolveNode(
  schema: OpenApiSchema,
  spec: OpenApiSpec,
  opts: ResolveOptions,
  /** The `$ref`s and allOf nodes whose expansion holds this node. */
  visited: ReadonlySet<string | OpenApiSchema> = new Set(),
): GenSchema {
  const node = (type: GenSchema['type']): GenSchema => (opts.required ? { type, required: true } : { type });
  const circular = (ref: string | undefined): GenSchema => ({ ...node('object'), ...(ref && { ref }), description: '(circular reference)' });

  if (schema.$ref) {
    if (visited.has(schema.$ref)) return circular(schema.$ref);

    const resolved = resolveRef(schema.$ref, spec);
    if (!resolved) return { ...node('object'), ref: schema.$ref };

    const result = resolveNode(resolved, spec, opts, new Set(visited).add(schema.$ref));
    result.ref = schema.$ref;
    return result;
  }

  const nullableRef = opts.nested ? matchNullableReference(schema, spec) : undefined;
  if (nullableRef) {
    const result: GenSchema = { ...node(nullableRef.type), ref: nullableRef.ref };
    const description = schema.description || nullableRef.targetDescription;
    if (description) result.description = description;
    return result;
  }

  const described = matchDescribedReference(schema);
  if (described) {
    const result = resolveNode(described.reference, spec, opts, visited);
    if (described.description) result.description = described.description;
    return result;
  }

  if (schema.allOf) {
    const { members, refs } = flattenAllOf(schema, spec);
    // An allOf node met inside its own expansion ends there, as a `$ref` does.
    if (visited.has(schema)) return circular(refs[0]);
    const merged = resolveNode(mergeAllOf(members), spec, opts, new Set(visited).add(schema));
    if (refs[0]) merged.extendsRef = refs[0];
    return merged;
  }

  // A schema that specifies no type and no alternatives allows any value.
  const result = node(schema.type ?? (schema.anyOf || schema.oneOf ? undefined : 'any'));

  if (schema.description) result.description = schema.description;
  if (schema.format) result.format = schema.format;
  if (schema.enum) result.enum = schema.enum as GenSchema['enum'];
  for (const key of numericConstraints) {
    if (schema[key] !== undefined) result[key] = schema[key];
  }

  if (schema.properties) {
    const requiredSet = new Set(schema.required ?? []);
    result.properties = {};
    for (const [key, value] of Object.entries(schema.properties)) {
      if (value === true) continue;
      result.properties[key] = resolveNode(value, spec, { nested: true, required: requiredSet.has(key) }, visited);
    }
  }

  if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
    result.additionalProperties = resolveNode(schema.additionalProperties, spec, { nested: true }, visited);
  }

  if (schema.items) {
    const item = resolveNode(schema.items, spec, { nested: true }, visited);
    result.itemType = item.type;
    copyDefined(item, result, ['enum', 'format', 'ref', 'minimum', 'maximum', 'minLength', 'maxLength']);
    if (item.properties || item.items || item.anyOf || item.oneOf || item.additionalProperties) result.items = item;
    // A reference that is not kept as `items` gives its description to an array without one.
    else if (item.ref && item.description) result.description ??= item.description;
  }

  for (const combinator of ['anyOf', 'oneOf'] as const) {
    const alternatives = schema[combinator];
    if (alternatives) result[combinator] = alternatives.map((alternative) => resolveNode(alternative, spec, { nested: opts.nested }, visited));
  }

  return result;
}

/** Resolves a top-level schema: a response body, a request body, or a component schema. */
export function resolveSchema(schema: OpenApiSchema, spec: OpenApiSpec): GenSchema {
  return resolveNode(schema, spec, { nested: false });
}

/** Resolves a parameter or property schema, with its required flag inline. */
export function resolveSchemaProperty(schema: OpenApiSchema, isRequired: boolean, spec: OpenApiSpec): GenSchema {
  return resolveNode(schema, spec, { nested: true, required: isRequired });
}
