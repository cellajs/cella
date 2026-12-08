import pc from 'picocolors';
import { checkMark } from '#/utils/console';
import type { SideEffectBlock, SideEffectProducer } from '../../types';
import { logMigrationResult, upsertMigration } from './drizzle-utils';

/** All producers share one tag: a generate run writes one migration folder for all of them. */
const SIDE_EFFECT_TAG = 'side_effects';

function sectionRule(tag: string, title: string): string {
  const rule = `-- ${'═'.repeat(74)}`;
  return `${rule}\n-- [${tag}] ${title}\n${rule}`;
}

/** Combines the non-empty side-effect blocks, in order, into one transactional migration. */
export async function generateSideEffects(producers: SideEffectProducer[]): Promise<void> {
  console.info('');
  console.info(pc.bold(`Collecting side-effects from ${producers.length} producers...`));

  const blocks: SideEffectBlock[] = [];
  const seenTags = new Set<string>();

  for (const producer of producers) {
    const label = pc.cyan(`[${producer.name}]`);
    let block: SideEffectBlock;
    try {
      block = await producer.produce();
    } catch (err) {
      console.error(`${label} ${pc.red('Failed')}`);
      throw err;
    }

    if (!block.sql.trim()) {
      console.info(`${label} ${pc.dim('(no SQL: skipped)')}`);
      continue;
    }
    // Duplicate tags would merge unrelated blocks.
    if (seenTags.has(block.tag)) throw new Error(`Duplicate side-effect tag: "${block.tag}"`);
    seenTags.add(block.tag);
    blocks.push(block);
    console.info(`${label} ${pc.dim(`→ ${block.tag}`)}`);
  }

  if (blocks.length === 0) {
    console.info(`${checkMark} No side-effects to generate.`);
    return;
  }

  const tagList = blocks.map((b) => b.tag).join(', ');
  const body = blocks.map((block) => `${sectionRule(block.tag, block.title)}\n${block.sql.trim()}`).join('\n--> statement-breakpoint\n');

  const combinedSql = `-- Combined side-effect migration.
-- Blocks (in order): ${tagList}
-- Regenerate with \`pnpm generate\`. Every block is idempotent; the whole set re-runs
-- whenever ANY block changes, so this file always reflects the full current side-effect state.

${body}
`;

  const result = upsertMigration(SIDE_EFFECT_TAG, combinedSql);
  logMigrationResult(result, `side-effects: ${tagList}`);

  for (const block of blocks) {
    for (const note of block.notes ?? []) {
      console.info(`  ${pc.dim(`[${block.tag}]`)} ${note}`);
    }
  }
  console.info('');
}
