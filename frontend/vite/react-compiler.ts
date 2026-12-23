// review:unreviewed

import type { ReactCompilerOptions } from '@vitejs/plugin-react';

/**
 * The React Compiler options of the build and of `check-react-compiler.ts`.
 * An effect reads a value it must not re-run on through `useEffectEvent`: a missing dependency is rejected.
 */
export const reactCompilerOptions = {
  panicThreshold: 'all_errors',
  environment: { validateExhaustiveEffectDependencies: 'missing-only' },
} satisfies ReactCompilerOptions;
