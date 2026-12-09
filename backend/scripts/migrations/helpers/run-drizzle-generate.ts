import { spawn } from 'node:child_process';

/**
 * Runs `drizzle-kit generate` under tsx, which resolves the `#/` path aliases while drizzle-kit scans the schema.
 * The side-effect collector runs after it: its folder must sort, and apply, after the schema changes.
 */
export function runDrizzleGenerate(args: readonly string[] = []): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('tsx', ['node_modules/drizzle-kit/bin.js', 'generate', '--config', 'drizzle.config.ts', ...args], {
      cwd: process.cwd(),
      stdio: 'inherit',
    });

    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`drizzle-kit exited with code ${code}`));
    });

    child.on('error', reject);
  });
}
