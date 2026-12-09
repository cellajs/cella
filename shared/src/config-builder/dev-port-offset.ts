/** Ports between two checkouts of one app: `devAppIndex` adds at most 90, and the checkouts' ports never meet. */
const slotSize = 100;

/** Offsets stay below 1000, the distance from the frontend port to the API block. */
const slotCount = 9;

/** Moves the port of a `localhost` URL by `by`; any other URL is returned unchanged. */
export const shiftLocalPort = (url: string, by: number): string =>
  url.replace(/^(\w+:\/\/localhost:)(\d+)/, (_, head: string, port: string) => `${head}${Number(port) + by}`);

/**
 * Claims a slot for the git directory `worktree`: the slot it holds, else a free slot, else a stopped stack's slot.
 * @param isRunning - Whether something listens on a slot's ports; asked only once every slot is held.
 * @throws Error naming the holders when every slot's stack runs.
 */
export function claimPortOffset(fs: typeof import('node:fs'), slotsDir: string, worktree: string, isRunning: (slot: number) => boolean): number {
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
    `Every dev port slot holds a running stack:\n${holders}\nEnd one with \`pnpm stop\` in its worktree, remove a worktree, or set DEV_PORT_OFFSET to ports no stack uses.`,
  );
}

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

/** The slots directory and this checkout's git directory; null outside a linked worktree. */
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
 * `DEV_PORT_OFFSET` when set, else 0 in the main checkout and a claimed slot's offset in a linked git worktree.
 * @param services - The configured services, whose ports tell whether a slot's stack runs.
 * @throws Error when `DEV_PORT_OFFSET` is negative or not whole, and from `claimPortOffset` when every slot's stack runs.
 */
export function resolveDevPortOffset(services: { port: number; internalPort?: number }[]): number {
  const explicit = process.env.DEV_PORT_OFFSET;
  if (explicit) {
    const offset = Number(explicit);
    if (!Number.isInteger(offset) || offset < 0)
      throw new Error(`Invalid DEV_PORT_OFFSET "${explicit}": must be a whole number of ports, 0 or higher.`);
    return offset;
  }

  // The browser bundle evaluates this module with its offset in `DEV_PORT_OFFSET`, and never imports a Node built-in.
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
  return claimPortOffset(process.getBuiltinModule('node:fs'), checkout.slotsDir, checkout.worktree, isRunning) * slotSize;
}
