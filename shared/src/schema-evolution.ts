// review status:unreviewed

// The `shared/schema-evolution` entry, through the `./*` -> `./src/*.ts` export map.
export type { LensEntityType } from './schema-evolution/define.ts';
export type { RegistryHooks } from './schema-evolution/engine.ts';
export {
  configureLensTelemetry,
  currentSchemaVersion,
  migrateCachedRow,
  migrateQueuedMutation,
  normalizeOps,
  widenedOpsKeyMap,
} from './schema-evolution/engine.ts';
