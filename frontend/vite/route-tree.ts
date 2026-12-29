// review:unreviewed

import path from 'node:path';
import { type Config, Generator, getConfig } from '@tanstack/router-generator';

export const routerOptions = {
  target: 'react',
  autoCodeSplitting: true,
  routesDirectory: 'src/routes',
  generatedRouteTree: 'src/routes/routeTree.gen.ts',
  // Helpers beside the routes without the `-` prefix: the router and the generated tree
  routeFileIgnorePattern: '(router\\.ts|routeTree\\.gen\\.ts)$',
} satisfies Partial<Config>;

// `pnpm --filter frontend routes`: the tree the Vite plugin writes, for a typecheck without a build. It changes no route file.
if (import.meta.main) {
  const root = path.resolve(import.meta.dirname, '..');
  await new Generator({ config: getConfig(routerOptions, root), root, writeRouteFiles: false }).run();
}
