// review:unreviewed

import { queryOptions, skipToken } from '@tanstack/react-query';
import { checkOrganizationSlug, checkSlug } from 'sdk';
import type { ChannelEntityType } from 'shared';

/** An organization slug is unique across organizations; a slug of a channel below it, within its organization. */
export type SlugCheckIn = { entityType: 'organization' } | { entityType: Exclude<ChannelEntityType, 'organization'>; organizationId: string };

type SlugCheck = SlugCheckIn & { slug: string };

const fetchSlugAvailability = async (check: SlugCheck, signal: AbortSignal) => {
  if (check.entityType === 'organization') return (await checkOrganizationSlug({ body: { slug: check.slug }, signal })).available;
  const { organizationId, slug, entityType } = check;
  return (await checkSlug({ path: { organizationId }, body: { slug, entityType }, signal })).available;
};

export const slugAvailabilityQueryOptions = (check?: SlugCheck) =>
  queryOptions({
    queryKey: ['slugAvailability', check],
    queryFn: check ? ({ signal }) => fetchSlugAvailability(check, signal) : skipToken,
    retry: false,
    meta: { persist: false },
  });
