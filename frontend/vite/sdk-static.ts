// review:reviewed by:flipvanhaaren (2026-12-14, 549feebe)

import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import type { Plugin } from 'vite';
import { buildDocsFiles } from '../../sdk/src/openapi-parser/docs-files.ts';
import type { OpenApiSpec } from '../../sdk/src/openapi-parser/types.ts';

const sdkGenDir = resolve(import.meta.dirname, '../../sdk/gen');
const specPath = join(sdkGenDir, 'openapi.json');
const readSpec = () => JSON.parse(readFileSync(specPath, 'utf-8')) as OpenApiSpec;

/** The generated SDK files the docs pages fetch. */
const sdkFiles = ['openapi.json', 'zod.gen.ts', 'types.gen.ts'];

const retentionId = 'virtual:retention-schedule';
const resolvedRetentionId = `\0${retentionId}`;

let docsCache: { mtimeMs: number; files: Map<string, string> } | undefined;
const docsFiles = (): Map<string, string> => {
  if (!existsSync(specPath)) return new Map();
  const { mtimeMs } = statSync(specPath);
  if (docsCache?.mtimeMs !== mtimeMs) docsCache = { mtimeMs, files: buildDocsFiles(readSpec()) };
  return docsCache.files;
};

/**
 * Serves the API docs files at `/static/` and emits them there in a build: they are fetched, not bundled.
 * A deploy first writes its environment's spec to `sdk/gen/openapi.json`: every file carries that spec's values.
 */
export const sdkStatic = (): Plugin => ({
  name: 'sdk-static',
  resolveId: (id) => (id === retentionId ? resolvedRetentionId : undefined),
  load(id) {
    if (id !== resolvedRetentionId) return;
    this.addWatchFile(specPath);
    const schedule = existsSync(specPath) ? readSpec()['x-retention'] : undefined;
    if (!schedule) this.error(`${specPath} has no x-retention: run pnpm sdk`);
    return `export const retentionSchedule = ${JSON.stringify(schedule)};`;
  },
  configureServer(server) {
    server.middlewares.use('/static', (req, res, next) => {
      const path = decodeURIComponent((req.url ?? '').split('?')[0]).replace(/^\//, '');
      const docsFile = path.startsWith('docs.gen/') ? docsFiles().get(path.slice('docs.gen/'.length)) : undefined;
      if (docsFile !== undefined) {
        res.setHeader('Content-Type', 'application/json');
        res.end(docsFile);
        return;
      }
      if (!sdkFiles.includes(path)) return next();
      const file = join(sdkGenDir, path);
      if (!existsSync(file)) return next();
      res.setHeader('Content-Type', extname(file) === '.json' ? 'application/json' : 'text/plain; charset=utf-8');
      res.end(readFileSync(file));
    });
  },
  generateBundle() {
    for (const file of sdkFiles) {
      const source = join(sdkGenDir, file);
      if (existsSync(source)) this.emitFile({ type: 'asset', fileName: `static/${file}`, source: readFileSync(source) });
    }
    for (const [file, source] of docsFiles()) this.emitFile({ type: 'asset', fileName: `static/docs.gen/${file}`, source });
  },
});
