// review status:unreviewed

/** Ports between two checkouts of one app: `devAppIndex` adds at most 90, and the checkouts' ports never meet. */
const offsetStep = 100;

/** Offsets stay below 1000, the distance from the frontend port to the API block. */
const offsetCount = 9;

/** Moves the port of a `localhost` URL by `by`; any other URL is returned unchanged. */
export const shiftLocalPort = (url: string, by: number): string =>
  url.replace(/^(\w+:\/\/localhost:)(\d+)/, (_, head: string, port: string) => `${head}${Number(port) + by}`);

/**
 * Claims a port offset for the git directory `worktree`: the offset it holds, else a free offset, else a stopped stack's offset.
 * @param isRunning - Whether something listens on an offset's ports; asked only once every offset is held.
 * @throws Error naming the holders when every offset's stack runs.
 */
export function claimPortOffset(fs: typeof import('node:fs'), offsetsDir: string, worktree: string, isRunning: (offset: number) => boolean): number {
  fs.mkdirSync(offsetsDir, { recursive: true });
  const file = (offset: number) => `${offsetsDir}/${offset}`;
  const holderOf = (offset: number) => (fs.existsSync(file(offset)) ? fs.readFileSync(file(offset), 'utf8') : null);

  const offsets = Array.from({ length: offsetCount }, (_, index) => (index + 1) * offsetStep);
  const held = offsets.find((offset) => holderOf(offset) === worktree);
  if (held) return held;

  const free =
    offsets.find((offset) => {
      const holder = holderOf(offset);
      return !holder || !fs.existsSync(holder);
    }) ?? offsets.find((offset) => !isRunning(offset));
  if (free) {
    fs.writeFileSync(file(free), worktree);
    return free;
  }

  const holders = offsets.map((offset) => `  +${offset}: ${holderOf(offset)}`).join('\n');
  throw new Error(
    `Every dev port offset holds a running stack:\n${holders}\nEnd one with \`pnpm stop\` in its worktree, remove a worktree, or set DEV_PORT_OFFSET to ports no stack uses.`,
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

/** The offsets directory and this checkout's git directory; null outside a linked worktree. */
const linkedWorktree = (): { offsetsDir: string; worktree: string } | null => {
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
    return { offsetsDir: path.join(sharedGitDir, 'dev-port-offsets'), worktree };
  } catch {
    // No git checkout, or a `.git` file that is not a worktree pointer: the configured ports apply.
    return null;
  }
};

/**
 * `DEV_PORT_OFFSET` when set, else 0 in the main checkout and a claimed offset in a linked git worktree.
 * @param services - The configured services, whose ports tell whether an offset's stack runs.
 * @throws Error when `DEV_PORT_OFFSET` is negative or not whole, and from `claimPortOffset` when every offset's stack runs.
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
  const isRunning = (offset: number) => {
    listening ??= listeningPorts();
    const running = listening;
    return ports.some((port) => running.has(port + offset));
  };
  return claimPortOffset(process.getBuiltinModule('node:fs'), checkout.offsetsDir, checkout.worktree, isRunning);
}
