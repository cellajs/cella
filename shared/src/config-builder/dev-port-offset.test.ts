// review status:unreviewed

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { claimPortOffset, resolveDevPortOffset, shiftLocalPort } from './dev-port-offset.ts';

describe('shiftLocalPort', () => {
  it('moves the port of a localhost URL and keeps the rest', () => {
    expect(shiftLocalPort('http://localhost:3000/api/auth', 100)).toBe('http://localhost:3100/api/auth');
    expect(shiftLocalPort('ws://localhost:3000/yjs', 200)).toBe('ws://localhost:3200/yjs');
    expect(shiftLocalPort('http://localhost:3100', -100)).toBe('http://localhost:3000');
  });

  it('leaves a public URL and a portless URL unchanged', () => {
    expect(shiftLocalPort('https://app.example.com/api', 100)).toBe('https://app.example.com/api');
    expect(shiftLocalPort('http://localhost/api', 100)).toBe('http://localhost/api');
  });
});

describe('claimPortOffset', () => {
  let dir: string;
  const worktree = (name: string) => {
    const gitDir = path.join(dir, 'worktrees', name);
    fs.mkdirSync(gitDir, { recursive: true });
    return gitDir;
  };
  const claim = (owner: string, isRunning = (_offset: number) => true) => claimPortOffset(fs, path.join(dir, 'offsets'), owner, isRunning);

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dev-port-offsets-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('gives each worktree its own offset and the same one on the next run', () => {
    const [a, b] = [worktree('a'), worktree('b')];
    expect(claim(a)).toBe(100);
    expect(claim(b)).toBe(200);
    expect(claim(a)).toBe(100);
    expect(claim(b)).toBe(200);
  });

  it('reuses the offset of a removed worktree', () => {
    const [a, b] = [worktree('a'), worktree('b')];
    claim(a);
    claim(b);
    fs.rmSync(a, { recursive: true });
    expect(claim(worktree('c'))).toBe(100);
  });

  it('takes an offset whose stack is stopped once all nine are held, and never one whose stack runs', () => {
    const owners = Array.from({ length: 9 }, (_, index) => worktree(`w${index}`));
    for (const owner of owners) claim(owner);
    const latecomer = worktree('late');
    expect(claim(latecomer, (offset) => offset !== 400)).toBe(400);
    expect(claim(latecomer)).toBe(400);
    // Sharing a running stack's ports would let `pnpm stop` in one worktree end the other's stack.
    expect(() => claim(owners[3])).toThrow(latecomer);
  });
});

describe('resolveDevPortOffset', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('takes DEV_PORT_OFFSET as given, 0 included', () => {
    vi.stubEnv('DEV_PORT_OFFSET', '900');
    expect(resolveDevPortOffset([])).toBe(900);
    vi.stubEnv('DEV_PORT_OFFSET', '0');
    expect(resolveDevPortOffset([])).toBe(0);
  });

  it('refuses a value that is not a whole number of ports', () => {
    vi.stubEnv('DEV_PORT_OFFSET', 'abc');
    expect(() => resolveDevPortOffset([])).toThrow('Invalid DEV_PORT_OFFSET');
    vi.stubEnv('DEV_PORT_OFFSET', '-100');
    expect(() => resolveDevPortOffset([])).toThrow('Invalid DEV_PORT_OFFSET');
  });
});
