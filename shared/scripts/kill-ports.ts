import { appConfig } from '../src/config-builder/app-config.ts';
import { checkMark } from '../src/utils/console.ts';
import { portListeners } from '../src/utils/port-listeners.ts';
import { drizzleStudioPort, frontendDevPort, storybookPort } from '../src/utils/tool-ports.ts';

/**
 * Ends every listener on this checkout's dev ports: the services, Vite, Storybook and Drizzle Studio. The database
 * container stays, and a stack on other ports, another checkout's or the developer's, keeps running.
 */
const ports = new Set([
  ...Object.values(appConfig.services).flatMap((service) => ('internalPort' in service ? [service.port, service.internalPort] : [service.port])),
  frontendDevPort(),
  storybookPort(),
  drizzleStudioPort(),
]);

// One process can listen on several ports, as the backend does on `port` and `internalPort`: it is ended once.
const ended = new Set<number>();

/** Ends a process, unless it ended since its port was read: ending one service can end its siblings. */
const end = (pid: number) => {
  if (ended.has(pid)) return;
  ended.add(pid);
  try {
    process.kill(pid);
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) throw error;
  }
};

let freed = 0;
for (const port of ports) {
  const pids = portListeners(port);
  if (pids.length === 0) continue;
  for (const pid of pids) end(pid);
  console.info(`${checkMark} Port ${port} freed (pid ${pids.join(', ')})`);
  freed += 1;
}
if (freed === 0) console.info(`${checkMark} Nothing listens on this checkout's dev ports`);
