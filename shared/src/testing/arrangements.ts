import { afterEach, beforeEach } from 'vitest';
import { appConfig } from '../config-builder/app-config.ts';
import type { SurfaceArrangement } from '../config-builder/types.ts';

type Surfaces = Record<string, SurfaceArrangement | undefined>;

/** Call at a test file's top: each test runs without the app's arranged surfaces, which return after the test. */
export function assumeNoArrangements() {
  const surfaces = appConfig.surfaces as Surfaces;
  let configured: Surfaces = {};
  beforeEach(() => {
    configured = { ...surfaces };
    for (const slot of Object.keys(surfaces)) delete surfaces[slot];
  });
  afterEach(() => {
    for (const slot of Object.keys(surfaces)) delete surfaces[slot];
    Object.assign(surfaces, configured);
  });
}

/** Arranges one surface while `run` executes, and puts back what the slot held before. */
export function withArrangement(slot: string, arrangement: SurfaceArrangement, run: () => void) {
  const surfaces = appConfig.surfaces as Surfaces;
  const previous = surfaces[slot];
  surfaces[slot] = arrangement;
  try {
    run();
  } finally {
    if (previous) surfaces[slot] = previous;
    else delete surfaces[slot];
  }
}
