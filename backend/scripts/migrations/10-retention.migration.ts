import type { SideEffectBlock, SideEffectProducer } from '../types';

/** Drops the retention objects older migrations created: the nightly job runs retention from TypeScript (`runRetention`). */
const run = (): SideEffectBlock => ({
  tag: 'retention',
  title: 'Retention objects of older migrations',
  sql: `DROP EXTENSION IF EXISTS pg_partman CASCADE;
DROP SCHEMA IF EXISTS partman CASCADE;
DROP PROCEDURE IF EXISTS public.maintain_partitions();
DROP PROCEDURE IF EXISTS public.apply_retention();
DROP PROCEDURE IF EXISTS public.apply_retention(boolean);`,
});

export const sideEffect: SideEffectProducer = {
  name: 'Retention',
  produce: run,
};
