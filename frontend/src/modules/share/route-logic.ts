// review:unreviewed

import { redirect } from '@tanstack/react-router';
import { locateLink } from 'sdk';
import { hierarchy } from 'shared';
import { getProductModule } from '~/lib/entity-modules';
import { linkCodeFrom } from '~/modules/share/link-code';
import { userStore } from '~/modules/user/user-store';

/**
 * A signed-in reader of the shared row opens it in the app; a visitor, and a user who may not read it, stay on the visitor view.
 * A browser without a stored user asks nothing.
 */
export async function sharePageBeforeLoad(hash: string): Promise<void> {
  const code = linkCodeFrom(hash);
  if (!code || !userStore.getState().user) return;
  const readsRow = await locateLink({ path: { code } }).then(
    () => true,
    () => false,
  );
  if (readsRow) throw redirect({ to: '/link/$code', params: { code }, replace: true });
}

/** Starts the visitor view's code while the route loads. */
export function sharePageLoader(entityType: string): void {
  if (hierarchy.isProduct(entityType))
    void getProductModule(entityType)
      ?.visitorView?.preload?.()
      .catch(() => {});
}
