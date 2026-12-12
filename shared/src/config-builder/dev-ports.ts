// review:flipvanhaaren status:reviewed (2026-12-12, cee0cdca)

import type { AppServiceConfig } from './types.ts';

/**
 * The offsets a linked worktree claims: 100 ports apart, as `devAppIndex` adds at most 90 and two checkouts' ports never meet.
 * They stay below 1000, the distance from the frontend port to the API block.
 */
const offsets = [100, 200, 300, 400, 500, 600, 700, 800, 900];

/** Moves the port of a `localhost` URL by `by`; any other URL is returned unchanged. */
export const shiftLocalPort = (url: string, by: number): string =>
  url.replace(/^(\w+:\/\/localhost:)(\d+)/, (_, head: string, port: string) => `${head}${Number(port) + by}`);

/**
 * Claims a port offset for the git directory `worktree`: the offset it holds, else a free one.
 * @throws Error naming the holders when other worktrees hold every offset.
 */
export function claimPortOffset(offsetsDir: string, worktree: string): number {
  const fs = process.getBuiltinModule('node:fs');
  fs.mkdirSync(offsetsDir, { recursive: true });
  const file = (offset: number) => `${offsetsDir}/${offset}`;
  const claims = offsets.map((offset) => ({ offset, holder: fs.existsSync(file(offset)) ? fs.readFileSync(file(offset), 'utf8') : null }));

  const claim = claims.find(({ holder }) => holder === worktree) ?? claims.find(({ holder }) => !holder || !fs.existsSync(holder));
  if (!claim) {
    const holders = claims.map(({ offset, holder }) => `  +${offset}: ${holder}`).join('\n');
    throw new Error(
      `Every dev port offset is held by a worktree:\n${holders}\nRemove one with \`git worktree remove\`, clear deleted ones with \`git worktree prune\`, or set DEV_PORT_OFFSET to ports no stack uses.`,
    );
  }
  if (claim.holder !== worktree) fs.writeFileSync(file(claim.offset), worktree);
  return claim.offset;
}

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
 * @throws Error when `DEV_PORT_OFFSET` is negative or not whole, and from `claimPortOffset` when every offset is held.
 */
export function resolveDevPortOffset(): number {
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
  return checkout ? claimPortOffset(checkout.offsetsDir, checkout.worktree) : 0;
}

/** The config keys that hold a local stack's ports, which the shifts below move in place. */
interface DevPortsConfig {
  devAppIndex: number;
  origin: string;
  ltiFrameAncestors: string[];
  services: Record<string, AppServiceConfig>;
}

/** Moves the frontend port by `frontendBy` and every other service port by `othersBy`. */
const shiftPorts = (config: DevPortsConfig, frontendBy: number, othersBy: number) => {
  for (const [slug, service] of Object.entries(config.services)) {
    const by = slug === 'frontend' ? frontendBy : othersBy;
    service.port += by;
    if (service.internalPort !== undefined) service.internalPort += by;
  }
  // The localhost origin follows the frontend port, and so does a frame ancestor that names it: the app launching itself.
  config.origin = shiftLocalPort(config.origin, frontendBy);
  config.ltiFrameAncestors = config.ltiFrameAncestors.map((ancestor) => shiftLocalPort(ancestor, frontendBy));
};

/**
 * Moves a local stack's ports by the app's `devAppIndex`: each app's services keep a block of ten ports, and a person
 * switches apps by the frontend port's last digit.
 * @throws Error when `devAppIndex` is not a whole number from 0 to 9.
 */
export function shiftByAppIndex(config: DevPortsConfig): void {
  const index = config.devAppIndex;
  if (!Number.isInteger(index) || index < 0 || index > 9)
    throw new Error(`Invalid config devAppIndex "${index}": must be a whole number from 0 to 9.`);
  shiftPorts(config, index, index * 10);
}

/**
 * Moves a checkout's ports and localhost origin by its offset.
 * @returns The offset `resolveDevPortOffset` gives, 0 in the main checkout.
 */
export function shiftByCheckoutOffset(config: DevPortsConfig): number {
  const offset = resolveDevPortOffset();
  shiftPorts(config, offset, offset);
  return offset;
}

/** Fetch-standard bad ports the shifted blocks can reach: fetch refuses them, and the Yjs relay dials `internal` with fetch. */
const refusedPorts = [4045, 4190];

/** @throws Error naming a service port that fetch refuses. */
export function validateDevPorts(config: DevPortsConfig): void {
  for (const [slug, service] of Object.entries(config.services)) {
    for (const port of [service.port, service.internalPort]) {
      if (port !== undefined && refusedPorts.includes(port))
        throw new Error(`Dev port ${port} of ${slug} is one fetch refuses: pick another devAppIndex or DEV_PORT_OFFSET.`);
    }
  }
}
