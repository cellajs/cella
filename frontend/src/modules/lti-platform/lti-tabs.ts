// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import { appConfig } from 'shared';
import { ltiTabId } from 'shared/tools-config';
import type { OrgChannel } from '~/modules/entities/types';
import { ltiResourceLinksQueryOptions } from '~/modules/lti-platform/query';

/** With the moment of adding, tells apart two LTI tools of the same name. */
export const launchHosts = (launchOrigins: string[]) => launchOrigins.map((origin) => new URL(origin).host).join(', ');

/** The channel's LTI tabs that are on, in the order they were placed. */
export function useLtiTabs(channel: OrgChannel) {
  const query = useQuery({ ...ltiResourceLinksQueryOptions(channel), enabled: appConfig.has.ltiPlatform });
  const tabs = (query.data?.results ?? [])
    .filter((link) => link.enabled)
    .map((link) => ({ id: ltiTabId(link.installationId), title: link.title, link }));
  return { tabs, query };
}
