import { execFileSync } from 'node:child_process';
import os from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { appConfig } from '../src/config-builder/app-config.ts';
import { checkMark, crossMark } from '../src/utils/console.ts';
import { portListeners } from '../src/utils/port-listeners.ts';
import { drizzleStudioPort, frontendDevPort, storybookPort } from '../src/utils/tool-ports.ts';

/**
 * Ends this checkout's dev stack, found through its dev ports: the services, Vite, Storybook and Drizzle Studio. Each
 * listener ends through the pnpm that started it, which ends every script of its run, the watchers without a port
 * included. Ending the listener alone leaves its `tsx --watch` parent, which starts it again on the next save. The
 * database container stays, and a stack on other ports, another checkout's or the developer's, keeps running.
 */
const ports = [
  ...new Set([
    ...Object.values(appConfig.services).flatMap((service) => ('internalPort' in service ? [service.port, service.internalPort] : [service.port])),
    frontendDevPort(),
    storybookPort(),
    drizzleStudioPort(),
  ]),
];

interface ProcessRow {
  ppid: number;
  pgid: number;
  args: string;
}

/** Every process of this machine by pid. Empty on Windows, where each listener ends alone. */
const processes = new Map<number, ProcessRow>();
if (os.platform() !== 'win32') {
  for (const line of execFileSync('ps', ['-A', '-o', 'pid=,ppid=,pgid=,args='], { encoding: 'utf8' }).split('\n')) {
    const match = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/);
    if (match) processes.set(Number(match[1]), { ppid: Number(match[2]), pgid: Number(match[3]), args: match[4] });
  }
}
const ownGroup = processes.get(process.pid)?.pgid;

/** pnpm itself, as its binary or as the script node or a shell runs; a path into `node_modules/.pnpm` is no match. */
const runsPnpm = (args: string) => /^(\S+\s+)?(\S*\/)?pnpm(\.[cm]?js)?(\s|$)/.test(args);

/**
 * What `process.kill` ends for a listener: the nearest pnpm above it, or, when that pnpm is gone, the listener's
 * process group, where the rest of its run waits. A negative number is a group.
 */
function stackOf(listener: number): number {
  for (let pid = processes.get(listener)?.ppid; pid && pid > 1; pid = processes.get(pid)?.ppid) {
    if (runsPnpm(processes.get(pid)?.args ?? '')) return pid;
  }
  const group = processes.get(listener)?.pgid;
  return group && group !== ownGroup ? -group : listener;
}

const held = () => ports.filter((port) => portListeners(port).length > 0);

const targets = new Map<number, number[]>();
for (const port of ports) {
  for (const listener of portListeners(port)) {
    const target = stackOf(listener);
    targets.set(target, [...new Set([...(targets.get(target) ?? []), port])]);
  }
}
if (targets.size === 0) {
  console.info(`${checkMark} Nothing listens on this checkout's dev ports`);
  process.exit(0);
}

for (const [target, targetPorts] of targets) {
  try {
    process.kill(target);
  } catch (error) {
    // It ended since the process table was read: ending one stack can end another's listener.
    if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) throw error;
  }
  const what =
    target < 0 ? `process group ${-target}, whose pnpm is gone` : runsPnpm(processes.get(target)?.args ?? '') ? `pnpm ${target}` : `pid ${target}`;
  console.info(`${checkMark} Ended ${what}: port ${targetPorts.join(', ')}`);
}

// A service takes a few seconds to shut down; the stack has ended once its ports are free.
const deadline = Date.now() + 15_000;
while (held().length > 0 && Date.now() < deadline) await sleep(250);
const left = held();
if (left.length > 0) {
  console.error(`${crossMark} Port ${left.join(', ')} still held after 15 s`);
  process.exit(1);
}
