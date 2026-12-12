// review:flipvanhaaren status:reviewed (2026-12-12, 6ca4e501)

import { toColumnName } from '../utils/schema-naming.ts';

/** The id-column key of any entity type; config validation pins `appConfig.entityIdColumnKeys` to this shape. */
export const entityIdColumnKey = <T extends string>(entityType: T): `${T}Id` => `${entityType}Id`;

/** The id column's SQL name. */
export const entityIdColumnName = (entityType: string): string => `${toColumnName(entityType)}_id`;
