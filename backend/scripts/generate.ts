import { generateSideEffects } from './migrations/helpers/combine-side-effects';
import { runDrizzleGenerate } from './migrations/helpers/run-drizzle-generate';
import { sideEffectProducers } from './scripts-discovery';

/** Writes the side-effect folder (raw SQL drizzle-kit cannot express) second: it must apply after the schema diff. */
async function generate(): Promise<void> {
  // pnpm 11 hands the `--` of `pnpm generate -- --hints ...` on to the script, and drizzle-kit refuses it as an option.
  const args = process.argv.slice(2);
  await runDrizzleGenerate(args[0] === '--' ? args.slice(1) : args);
  await generateSideEffects(sideEffectProducers);
}

generate().catch((err) => {
  console.error('Generation failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
