// review:unreviewed

import { isRecord } from 'shared/utils/as-record';
import { foldText } from 'shared/utils/text-match';
import type { SchemaConstraints, SchemaLabelsProps } from '~/modules/docs/json-viewer/schema-labels';
import type { JsonViewerOpenapi } from '~/modules/docs/json-viewer/types';

export type JsonPath = (string | number)[];

const contains = (value: unknown, folded: string) => foldText(String(value)).includes(folded);

/** Paths of the rows that show `searchText`, in render order: a row matches on its key or its primitive value. */
export const matchRowPaths = (value: unknown, searchText: string): JsonPath[] => {
  if (!searchText) return [];
  const folded = foldText(searchText);
  const paths: JsonPath[] = [];

  const visit = (node: unknown, path: JsonPath, key: string | null) => {
    const keyMatches = key !== null && contains(key, folded);
    if (node === null || node === undefined) {
      if (keyMatches) paths.push(path);
      return;
    }
    if (Array.isArray(node)) {
      if (keyMatches) paths.push(path);
      for (const [index, item] of node.entries()) visit(item, [...path, index], null);
      return;
    }
    if (isRecord(node)) {
      if (keyMatches) paths.push(path);
      for (const [childKey, child] of Object.entries(node)) visit(child, [...path, childKey], childKey);
      return;
    }
    if (keyMatches || contains(node, folded)) paths.push(path);
  };

  visit(value, [], null);
  return paths;
};

// Schema keywords that render as labels or inline constraints: their own entries are hidden
const labelKeys = new Set<string | number>([
  'required',
  'maxLength',
  'minLength',
  'maximum',
  'minimum',
  'type',
  'ref',
  'contentType',
  'additionalProperties',
]);

interface NodeDescription {
  labels: SchemaLabelsProps;
  entries: [string | number, unknown][];
  /** The children a reader sees, for the collapsed preview. */
  schemaPropertiesCount: number;
  /** In schema mode, an object is expandable only when a child is an object, not an array; an array always is. */
  isExpandable: boolean;
  /** A schema-mode array of primitives, rendered inline. */
  isPrimitiveArray: boolean;
}

/** Only a string matches: a parameter or property named `description` holds a schema. */
export const isDescriptionKeyword = (key: string | number, value: unknown): value is string => key === 'description' && typeof value === 'string';

export function hasDescriptionKeyword(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasDescriptionKeyword);
  if (!isRecord(value)) return false;
  return Object.entries(value).some(([key, child]) => isDescriptionKeyword(key, child) || hasDescriptionKeyword(child));
}

const constraintKeys = ['maxLength', 'minLength', 'maximum', 'minimum'] as const;

/** `keywords` is null on a 'properties' node, whose keys are property names; its constraints still show. */
function schemaLabels(keywords: Record<string, unknown> | null, schemaRecord: Record<string, unknown> | null): SchemaLabelsProps {
  // A nullable's 'type' is an array, such as ["string", "null"].
  const type = keywords?.type;
  const typeValue = typeof type === 'string' || (Array.isArray(type) && type.every((item) => typeof item === 'string')) ? type : null;

  const constraints: SchemaConstraints = {};
  for (const key of constraintKeys) {
    const bound = schemaRecord?.[key];
    if (typeof bound === 'number') constraints[key] = bound;
  }

  const ref = keywords?.ref;
  const contentType = keywords?.contentType;
  return {
    typeValue,
    refValue: typeof ref === 'string' ? ref : null,
    contentTypeValue: typeof contentType === 'string' ? contentType : null,
    hasAnyOf: Array.isArray(keywords?.anyOf),
    hasOneOf: Array.isArray(keywords?.oneOf),
    constraints: Object.keys(constraints).length > 0 ? constraints : null,
  };
}

/** In schema mode, keywords become labels and an array schema's item properties are hoisted. */
export function describeNode(
  value: Record<string, unknown> | unknown[],
  openapiMode: JsonViewerOpenapi['mode'] | undefined,
  isPropertiesNode: boolean,
  hideDescriptions: boolean,
): NodeDescription {
  const isArray = Array.isArray(value);
  const schemaRecord = openapiMode === 'schema' && isRecord(value) ? value : null;

  // A 'properties' node's keys are property names: none of them is read or hidden as a schema keyword.
  const keywords = isPropertiesNode ? null : schemaRecord;
  const labels = schemaLabels(keywords, schemaRecord);

  const additionalProperties = keywords?.additionalProperties;
  const additionalPropertiesSchema = additionalProperties && typeof additionalProperties === 'object' ? additionalProperties : null;

  const isArraySchema = [labels.typeValue].flat().includes('array');
  const items = schemaRecord?.items;
  // An array shows its item's properties as its own; an item without any, such as a union, stays visible as `items`.
  const itemProperties = isArraySchema && isRecord(items) && isRecord(items.properties) ? items.properties : null;

  const rawEntries: [string | number, unknown][] = isArray ? value.map((item, index) => [index, item]) : Object.entries(value);

  const filteredEntries =
    openapiMode === 'schema' && !isArray
      ? rawEntries.filter(
          ([key, child]) =>
            (isPropertiesNode || !labelKeys.has(key)) &&
            !(itemProperties && key === 'items') &&
            !(hideDescriptions && isDescriptionKeyword(key, child)),
        )
      : rawEntries;

  const hoistedItemsEntries = itemProperties ? Object.entries(itemProperties) : [];

  const entries =
    openapiMode === 'schema' && !isArray
      ? [...filteredEntries, ...hoistedItemsEntries].sort(([, a], [, b]) => {
          const aIsObject = a !== null && typeof a === 'object';
          const bIsObject = b !== null && typeof b === 'object';
          if (aIsObject === bIsObject) return 0;
          return aIsObject ? 1 : -1;
        })
      : filteredEntries;

  if (additionalPropertiesSchema) entries.push(['[key]', additionalPropertiesSchema]);

  const properties = schemaRecord?.properties;
  const ownPropertiesCount = properties && typeof properties === 'object' ? Object.keys(properties).length : entries.length;

  return {
    labels,
    entries,
    schemaPropertiesCount: itemProperties ? hoistedItemsEntries.length : ownPropertiesCount,
    isExpandable: openapiMode === 'schema' && !isArray ? entries.some(([, child]) => isRecord(child)) : true,
    isPrimitiveArray:
      isArray && openapiMode === 'schema' && value.every((item) => item === null || (typeof item !== 'object' && typeof item !== 'undefined')),
  };
}
