// review:unreviewed

import type { Plugin } from 'vite';

/** As long as a UUID: the swap in `generateBundle` keeps every column the chunk's map points to. */
const placeholder = 'debug-id-placeholder-000000000000000';

/** The registration `@sentry/browser` reads: a stack whose frames name this file, mapped to its debug id. */
const snippet = `!function(){try{var e=globalThis,s=new e.Error().stack;s&&((e._sentryDebugIds=e._sentryDebugIds||{})[s]="${placeholder}")}catch(e){}}();`;

/**
 * Registers each chunk's debug id, which Rolldown's `sourcemapDebugIds` writes into the chunk and its map, for the
 * error tracker to find the map an uploaded bundle holds.
 */
export const debugIds = (): Plugin => ({
  name: 'debug-ids',
  apply: 'build',
  config: () => ({ build: { rolldownOptions: { output: { sourcemapDebugIds: true } } } }),
  renderChunk(_code, chunk, _options, meta) {
    // A chunk of imports and re-exports alone has no map, and Vite drops the page's entry chunk while it stays one.
    if (Object.values(chunk.modules).every((module) => module.renderedLength === 0)) return null;
    if (!meta.magicString) this.error(`No magic string to register the debug id of ${chunk.fileName}`);
    return { code: meta.magicString.prepend(snippet) };
  },
  generateBundle(_options, bundle) {
    for (const chunk of Object.values(bundle)) {
      // A chunk of modules without maps, such as locale data, gets neither map nor debug id, and the SDK skips an empty id.
      if (chunk.type === 'chunk') chunk.code = chunk.code.replace(placeholder, chunk.map?.debugId ?? '');
    }
  },
});
