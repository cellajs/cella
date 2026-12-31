// review:unreviewed

import { Suspense } from 'react';
import { UrlThreadObservers } from '~/modules/notification/thread-observer';
import { SeenTracker } from '~/modules/seen/seen-tracker';
import { BackgroundFill } from '~/query/sync/background-fill';
import { TabCoordinator } from '~/query/sync/tab-coordinator';
import { lazyNamed } from '~/utils/lazy-named';

// Renders null until opened: lazy loading defers it to the interaction that opens it.
const AttachmentDialogHandler = lazyNamed(() => import('~/modules/attachment/dialog/attachment-dialog-handler'), 'AttachmentDialogHandler');

/** The stream, tab election, seen and read tracking, and attachment links of a signed-in layout that keeps its data. */
export function SignedInHandlers() {
  return (
    <>
      <TabCoordinator />
      <BackgroundFill />
      <SeenTracker />
      <UrlThreadObservers />
      <Suspense fallback={null}>
        <AttachmentDialogHandler />
      </Suspense>
    </>
  );
}
