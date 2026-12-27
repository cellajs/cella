// review:unreviewed

import { useEffect, useState } from 'react';
import { lazyNamed } from '~/utils/lazy-named';

// The React Compiler cannot lower an `import()` inside a hook, so the dynamic imports live at module level
const loadRenderer = () =>
  Promise.all([import('~/modules/common/blocknote/full-html'), import('~/modules/common/blocknote/helpers/blocknote-helpers')]);

/** Shared by every importer: preloading resolves this same wrapper, and no Suspense spinner flashes. */
export const LazyBlockNoteFullHtml = lazyNamed(() => import('~/modules/common/blocknote/full-html'), 'BlockNoteFullHtml');

// Later mounts skip the gate once warm: a card computes within a frame or renders from the first-pass cache
let rendererWarm = false;

/** True once `documents` render at full height in their first commit; pass `null` until they are known. */
export function useStaticDocumentsReady(documents: string[] | null, organizationId?: string): boolean {
  const [ready, setReady] = useState(rendererWarm);
  useEffect(() => {
    if (ready || !documents) return;
    let cancelled = false;
    void (async () => {
      try {
        // The async continuation runs outside React's render/commit, which blocksToFullHTML requires.
        const [fullHtml, helpers] = await loadRenderer();
        if (cancelled) return;
        helpers.getHeadlessEditor();
        for (const document of documents) fullHtml.precomputeDocumentHtml(document, organizationId);
        rendererWarm = true;
      } catch (error) {
        // A failed warm-up still reveals the list, and each document renders on demand
        console.info('Static document renderer warm-up failed', error);
      }
      if (!cancelled) setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [ready, documents, organizationId]);
  return ready;
}
