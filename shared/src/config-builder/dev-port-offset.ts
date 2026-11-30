/** Ports between two checkouts of one app. `devAppIndex` moves the service ports by at most 90, so the two never meet. */
const slotSize = 100;

/** Offsets stay below 1000, the distance from the frontend port to the API block. */
const slotCount = 9;

/** Moves the port of a `localhost` URL by `by`; any other URL is returned unchanged. */
export const shiftLocalPort = (url: string, by: number): string =>
  url.replace(/^(\w+:\/\/localhost:)(\d+)/, (_, head: string, port: string) => `${head}${Number(port) + by}`);

/**
 * Claims a slot for `worktree`, a git directory path. Each slot is a file in `slotsDir` that holds its holder's path. A
 * worktree keeps its slot between runs. A new one takes the first slot that is free or whose holder is gone from disk,
 * else a slot whose stack is stopped: two stacks on one slot share ports, and `pnpm killports` in either ends both.
 * @param isRunning - Whether something listens on a slot's ports; asked only once every slot is held.
 * @throws Error naming the holders when every slot's stack runs.
 */
export function claimSlot(fs: typeof import('node:fs'), slotsDir: string, worktree: string, isRunning: (slot: number) => boolean): number {
  fs.mkdirSync(slotsDir, { recursive: true });
  const file = (slot: number) => `${slotsDir}/${slot}`;
  const holderOf = (slot: number) => (fs.existsSync(file(slot)) ? fs.readFileSync(file(slot), 'utf8') : null);

  const slots = Array.from({ length: slotCount }, (_, index) => index + 1);
  const held = slots.find((slot) => holderOf(slot) === worktree);
  if (held) return held;

  const free =
    slots.find((slot) => {
      const holder = holderOf(slot);
      return !holder || !fs.existsSync(holder);
    }) ?? slots.find((slot) => !isRunning(slot));
  if (free) {
    fs.writeFileSync(file(free), worktree);
    return free;
  }

  const holders = slots.map((slot) => `  +${slot * slotSize}: ${holderOf(slot)}`).join('\n');
  throw new Error(
    `Every dev port slot holds a running stack:\n${holders}\nEnd one with \`pnpm killports\` in its worktree, remove a worktree, or set DEV_PORT_OFFSET to ports no stack uses.`,
  );
}

/** The TCP ports something on this machine listens on. */
const listeningPorts = (): Set<number> => {
  const { execSync } = process.getBuiltinModule('node:child_process');
  const command =
    process.platform === 'win32'
      ? 'powershell -Command "(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue).LocalPort"'
      : 'lsof -nP -iTCP -sTCP:LISTEN -Fn || true';
  // lsof prints each address as `n<host>:<port>`, PowerShell a bare port per line.
  const ports = execSync(command, { encoding: 'utf8' }).matchAll(/(?:^|:)(\d+)\r?$/gm);
  return new Set(Array.from(ports, ([, port]) => Number(port)));
};

/** The slot directory, in the shared git directory, and this checkout's git directory; null outside a linked worktree. */
const linkedWorktree = (): { slotsDir: string; worktree: string } | null => {
  const fs = process.getBuiltinModule('node:fs');
  const path = process.getBuiltinModule('node:path');
  const { fileURLToPath } = process.getBuiltinModule('node:url');
  try {
    const dotGit = path.join(fileURLToPath(new URL('../../..', import.meta.url)), '.git');
    // A linked worktree's `.git` is a file that points at its directory inside the shared git directory.
    if (!fs.statSync(dotGit).isFile()) return null;
    const [, pointer] = /^gitdir: (.+)$/m.exec(fs.readFileSync(dotGit, 'utf8')) ?? [];
    if (!pointer) return null;
    const worktree = path.resolve(path.dirname(dotGit), pointer);
    const sharedGitDir = path.resolve(worktree, fs.readFileSync(path.join(worktree, 'commondir'), 'utf8').trim());
    return { slotsDir: path.join(sharedGitDir, 'dev-port-slots'), worktree };
  } catch {
    // No git checkout, or a `.git` file that is not a worktree pointer: the configured ports apply.
    return null;
  }
};

/**
 * How far this checkout's dev ports sit from the configured ones. `DEV_PORT_OFFSET` sets it by hand.
 * Unset, the main checkout gets 0 and a linked git worktree claims a slot of its own, so its stack
 * runs beside the main one. Slots live in the shared git directory, where removing a worktree frees
 * its slot.
 * @param services - The configured services, whose ports tell whether a slot's stack runs.
 * @throws Error when every slot's stack runs, as `claimSlot`.
 */
export function resolveDevPortOffset(services: { port: number; internalPort?: number }[]): number {
  const explicit = process.env.DEV_PORT_OFFSET;
  if (explicit) {
    const offset = Number(explicit);
    if (!Number.isInteger(offset) || offset < 0)
      throw new Error(`Invalid DEV_PORT_OFFSET "${explicit}": must be a whole number of ports, 0 or higher.`);
    return offset;
  }

  // The browser bundle evaluates this module too and receives the offset through `DEV_PORT_OFFSET`.
  // Node built-ins are looked up at runtime, so the bundle never imports them.
  if (typeof process === 'undefined' || typeof process.getBuiltinModule !== 'function') return 0;
  const checkout = linkedWorktree();
  if (!checkout) return 0;

  const ports = services.flatMap(({ port, internalPort }) => (internalPort === undefined ? [port] : [port, internalPort]));
  let listening: Set<number> | undefined;
  const isRunning = (slot: number) => {
    listening ??= listeningPorts();
    const running = listening;
    return ports.some((port) => running.has(port + slot * slotSize));
  };
  return claimSlot(process.getBuiltinModule('node:fs'), checkout.slotsDir, checkout.worktree, isRunning) * slotSize;
}
