// review status:unreviewed

import { faker } from '@faker-js/faker';
import { chunks } from 'shared/utils/chunks';

/** Multiplies the counts an app seed passes through `vary`; raise it and reseed to stress-test. */
const SEED_MULTIPLIER = 1;

/**
 * Varies a base count per call: 50% to 200% of `base * SEED_MULTIPLIER`, never below `floor`.
 * @public
 */
export const vary = (base: number, floor = 1) => Math.max(floor, Math.round(faker.number.float({ min: 0.5, max: 2 }) * base * SEED_MULTIPLIER));

/** Splits rows into insert batches to stay clear of the Postgres bind-parameter limit. */
export const toBatches = <T>(rows: T[], size = 500): T[][] => chunks(rows, size);
