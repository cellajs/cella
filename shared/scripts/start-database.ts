// review:reviewed by:flipvanhaaren (2026-12-27, dced3b92)

import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { composeEnv, localDatabasePort, localDatabaseUrl } from '../src/local-database.ts';

// `pnpm dev` and `pnpm seed` run this first: it starts the dev database's container unless that one runs already.
const container = spawnSync('docker', ['inspect', '--format', '{{.State.Running}}', `${composeEnv().PROJECT_SLUG}_db`], { encoding: 'utf8' });
if (container.status !== 0 || container.stdout.trim() !== 'true') {
  const { loadRootEnv } = await import('../src/service/service-env.ts');
  loadRootEnv(import.meta.url);
  // A URL of another server is the developer's own database or a testbed's.
  const url = new URL(process.env.DATABASE_ADMIN_URL ?? localDatabaseUrl('dev', 'postgres'));
  const devContainer = ['0.0.0.0', '127.0.0.1', 'localhost'].includes(url.hostname) && Number(url.port) === localDatabasePort('dev');
  if (devContainer) process.exit(spawnSync('pnpm docker', { shell: true, stdio: 'inherit' }).status ?? 1);
}
