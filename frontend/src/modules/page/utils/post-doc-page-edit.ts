// review:unreviewed

import { appConfig } from 'shared';
import { isRecord } from 'shared/utils/as-record';
import { toaster } from '~/modules/common/toaster/toaster';
import type { DocEditOps, PageEditInput } from '~/modules/page/docs-schema';

/** Only the Vite dev server persists page edits to the MDX source files, and not behind a tunnel, which serves any visitor. */
export const canEditDocs = import.meta.env.DEV && new URL(appConfig.frontendUrl).hostname === 'localhost';

export async function postDocPageEdit(slug: string, ops: DocEditOps): Promise<void> {
  if (!canEditDocs) return;
  try {
    const response = await fetch('/__docs-edit', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ slug, ops } satisfies PageEditInput),
    });
    if (!response.ok) {
      const detail = await response.json().catch(() => null);
      throw new Error(isRecord(detail) && typeof detail.error === 'string' ? detail.error : `Request failed (${response.status})`);
    }
  } catch (error) {
    toaster.error(error instanceof Error ? error.message : 'Failed to save page');
    throw error;
  }
}
