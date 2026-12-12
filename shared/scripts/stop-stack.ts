// review:flipvanhaaren status:reviewed (2026-12-12, 56e85bc2)

import { spawnSync } from 'node:child_process';
import os from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { appConfig } from '../src/config-builder/app-config.ts';
import { drizzleStudioPort, frontendDevPort, storybookPort } from '../src/tool-ports.ts';
import { checkMark, crossMark } from '../src/utils/console.ts';
import { portListeners } from './port-listeners.ts';

/**
 * Ends the pnpm run behind each listener on this checkout's dev ports: `tsx --watch` restarts a listener ended alone.
 * The database container and a stack on other ports keep running.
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

const processRows = new Map<number, ProcessRow | undefined>();

/**
 * One process of this machine, read once. The script reads this process, each listener and the processes above it up to its pnpm.
 * @returns Undefined for a process that has ended, and on Windows, where each listener ends alone.
 */
function processRow(pid: number): ProcessRow | undefined {
  if (os.platform() === 'win32') return undefined;
  if (!processRows.has(pid)) {
    const { error, stdout } = spawnSync('ps', ['-o', 'ppid=,pgid=,args=', '-p', String(pid)], { encoding: 'utf8' });
    if (error) throw error;
    const match = stdout.match(/^\s*(\d+)\s+(\d+)\s+(.*)$/m);
    processRows.set(pid, match ? { ppid: Number(match[1]), pgid: Number(match[2]), args: match[3] } : undefined);
  }
  return processRows.get(pid);
}
const ownGroup = processRow(process.pid)?.pgid;

/** True for pnpm's binary or its script run by node or a shell; a path into `node_modules/.pnpm` is no match. */
const runsPnpm = (args: string) => /^(\S+\s+)?(\S*\/)?pnpm(\.[cm]?js)?(\s|$)/.test(args);

/** The nearest pnpm above `listener`, else the negative id of its process group, which holds the rest of its run. */
function stackOf(listener: number): number {
  for (let pid = processRow(listener)?.ppid; pid && pid > 1; pid = processRow(pid)?.ppid) {
    if (runsPnpm(processRow(pid)?.args ?? '')) return pid;
  }
  const group = processRow(listener)?.pgid;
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
    // The target ended after the process table was read: ending one stack can end another's listener.
    if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) throw error;
  }
  const what =
    target < 0 ? `process group ${-target}, whose pnpm is gone` : runsPnpm(processRow(target)?.args ?? '') ? `pnpm ${target}` : `pid ${target}`;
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
