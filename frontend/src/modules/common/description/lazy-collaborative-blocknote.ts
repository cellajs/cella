// review status:unreviewed

import { lazyNamed } from '~/utils/lazy-named';

/** Keeps BlockNote, Uppy and Yjs out of a boot chunk that renders the editor; render it under a `Suspense`. */
export const LazyCollaborativeBlockNote = lazyNamed(() => import('~/modules/common/description/collaborative-blocknote'), 'CollaborativeBlockNote');
