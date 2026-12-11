// review status:unreviewed

import { afterEach, beforeEach } from 'vitest';
import { appConfig } from '../config-builder/app-config.ts';
import type { SlotArrangement } from '../config-builder/types.ts';

type Arrangements = Record<string, SlotArrangement | undefined>;

/** Call at a test file's top: each test runs without the app's arranged slots, which return after the test. */
export function assumeNoArrangements() {
  const arrangements = appConfig.arrangements as Arrangements;
  let configured: Arrangements = {};
  beforeEach(() => {
    configured = { ...arrangements };
    for (const slot of Object.keys(arrangements)) delete arrangements[slot];
  });
  afterEach(() => {
    for (const slot of Object.keys(arrangements)) delete arrangements[slot];
    Object.assign(arrangements, configured);
  });
}

/** Arranges one slot while `run` executes, and puts back what the slot held before. */
export function withArrangement(slot: string, arrangement: SlotArrangement, run: () => void) {
  const arrangements = appConfig.arrangements as Arrangements;
  const previous = arrangements[slot];
  arrangements[slot] = arrangement;
  try {
    run();
  } finally {
    if (previous) arrangements[slot] = previous;
    else delete arrangements[slot];
  }
}
