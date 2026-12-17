// review:reviewed by:flipvanhaaren (2026-12-14, 1c9c278b)

import type { Rolldown } from 'vite';

/** A tagged group takes only modules the entry loads at start-up. */
const startup: Rolldown.CodeSplittingGroup['tags'] = ['$initial'];

const packages = (names: string) => new RegExp(`node_modules[\\\\/](?:${names})[\\\\/]`);

/**
 * Rolldown's chunk groups, in order: a group also captures its matches' dependencies before any later group can.
 * Start-up code loads as the tagged chunks; Rolldown splits the rest along the dynamic imports that reach it.
 */
export const codeSplitting = {
  groups: [
    // One chunk per grammar, dependencies excluded: a code block loads only its own language.
    {
      name: (id: string) => {
        const m = id.match(/node_modules[\\/]@shikijs[\\/]langs-precompiled[\\/]dist[\\/]([\w.+-]+?)\.m?js$/);
        if (!m || m[1] === 'index') return null;
        return `grammars-${m[1].replace(/[^\w-]/g, '-')}`;
      },
      includeDependenciesRecursively: false,
    },
    { name: 'icons', test: packages('lucide-react'), tags: startup },
    { name: 'base-ui', test: packages('@base-ui|@floating-ui'), tags: startup },
    { name: 'tanstack', test: packages('@tanstack'), tags: startup },
    { name: 'react', test: packages('react|react-dom|scheduler'), tags: startup },
    // `lib/zod-config.ts` joins this chunk to run its `jitless` call before any chunk builds a schema.
    { name: 'zod', test: /node_modules[\\/]zod[\\/]|src[\\/]lib[\\/]zod-config\.ts$/, tags: startup },
    { name: 'motion', test: packages('motion|framer-motion|motion-dom|motion-utils'), tags: startup },
    { name: 'monitoring', test: packages('@sentry'), tags: startup },
    { name: 'vendor', test: /node_modules[\\/]/, tags: startup },
    { name: 'app', tags: startup },
    // The service worker's `globIgnores` in `vite.config.ts` leaves these two out of the precache by name.
    { name: 'gleap', test: packages('gleap') },
    { name: 'maps', test: packages('maplibre-gl') },
  ],
} satisfies Rolldown.CodeSplittingOptions;
