// review:unreviewed

import { useNavigate, useRouter } from '@tanstack/react-router';
import type { EnrichedChannel } from '~/modules/entities/types';

/** A form's `onSaved`: a new slug replaces the one in the URL, an unchanged one reloads the routes so their `head` reads the saved name. */
export function useFollowSavedChannel(channel: EnrichedChannel) {
  const navigate = useNavigate();
  const router = useRouter();

  return (saved: EnrichedChannel): void => {
    if (saved.slug === channel.slug) return void router.invalidate();
    // The slug param names of `buildChannelRoute`
    const slugParam = saved.entityType === 'organization' ? { organizationSlug: saved.slug } : { slug: saved.slug };
    void navigate({ to: '.', params: (prev) => ({ ...prev, ...slugParam }), search: true, hash: '', replace: true });
  };
}
