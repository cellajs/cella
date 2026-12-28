// review:reviewed by:flipvanhaaren (2026-12-12, 6ca4e501)

/** The id column's key of any entity type: `entityIdColumnKey('organization')` gives `'organizationId'`. */
export const entityIdColumnKey = <T extends string>(entityType: T): `${T}Id` => `${entityType}Id`;

/** The id column's SQL name: its key in the snake_case drizzle gives a table's columns. */
export const entityIdColumnName = (entityType: string): string =>
  entityIdColumnKey(entityType).replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
