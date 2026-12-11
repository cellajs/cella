// review status:unreviewed

import { execSync } from 'node:child_process';
import { appConfig } from 'shared';
import { composeEnv } from 'shared/local-database';
import { checkMark } from '#/utils/console';

// A checkout on shifted dev ports shares the container with the main checkout, whose stack would lose its database.
if (appConfig.devPortOffset) {
  console.info(`${checkMark} Database left running: the main checkout shares it`);
} else {
  execSync('docker compose down', { stdio: 'inherit', env: { ...process.env, ...composeEnv() } });
}
