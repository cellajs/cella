// review:unreviewed

import { appConfig, type ConfigSwitch, isSwitchOn, type ProductEntityType } from 'shared';

interface SchemaNode {
  $ref?: string;
  anyOf?: SchemaNode[];
  items?: SchemaNode;
  properties?: Record<string, SchemaNode>;
  enum?: unknown[];
}

/** A product list route that takes `afterSeq`, as the OpenAPI spec declares it. */
export interface ProductRangeFetch {
  operationId: string;
  entityType: ProductEntityType;
  path: string;
  /** The product serves one row at `<path>/{<entity>Id}`. */
  hasDetail: boolean;
  /** The keys the spec declares on a tombstone item. */
  declaredKeys: string[];
  queryNames: string[];
  /** The `orderBy` the route applies when a query specifies none. */
  defaultOrderBy: string;
}

/** Every product range fetch the API serves, read from its OpenAPI spec; a route whose config switch is off is left out. */
export async function readProductRangeFetches(): Promise<ProductRangeFetch[]> {
  const { baseApp } = await import('#/routes');
  const { paths = {}, components } = baseApp.getOpenAPI31Document({ openapi: '3.1.0', info: { title: 'range fetches', version: '0' } });
  const schemas: Record<string, SchemaNode> = components?.schemas ?? {};

  return Object.entries(paths).flatMap(([path, item]) => {
    const operation = item.get;
    const parameters = (operation?.parameters ?? []).flatMap((parameter) => ('name' in parameter ? [parameter] : []));
    const enabledBy: ConfigSwitch | undefined = operation?.['x-enabled-by'];
    if (!operation || !parameters.some(({ name }) => name === 'afterSeq') || (enabledBy && !isSwitchOn(enabledBy))) return [];
    const operationId = String(operation.operationId);
    const response = operation.responses?.['200'];
    const page: SchemaNode | undefined = response && 'content' in response ? response.content?.['application/json']?.schema : undefined;
    const itemSchema = page?.properties?.results?.items;
    const variants = itemSchema?.anyOf ?? (itemSchema ? [itemSchema] : []);
    const fullName =
      variants
        .find((variant) => variant.$ref)
        ?.$ref?.split('/')
        .pop() ?? '';
    const tombstone = variants.find((variant) => !variant.$ref);
    const entityType = appConfig.productEntityTypes.find((type) => type === schemas[fullName]?.properties?.entityType?.enum?.[0]);
    if (!entityType) throw new Error(`${operationId}: its items name no product entity type`);
    const orderBy = parameters.find(({ name }) => name === 'orderBy')?.schema;
    const defaultOrderBy: unknown = orderBy && 'default' in orderBy ? orderBy.default : undefined;
    if (typeof defaultOrderBy !== 'string') throw new Error(`${operationId}: its orderBy specifies no default`);
    return [
      {
        operationId,
        entityType,
        path,
        hasDetail: !!paths[`${path}/{${appConfig.entityIdColumnKeys[entityType]}}`]?.get,
        declaredKeys: Object.keys(tombstone?.properties ?? {}),
        queryNames: parameters.filter((parameter) => parameter.in === 'query').map(({ name }) => name),
        defaultOrderBy,
      },
    ];
  });
}
