// review:unreviewed

import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { tabText } from '~/modules/common/page/tab-nav-shell';
import { getTabsRouteId, resolveChannelTabs, splitMoreTabs } from '~/modules/common/page/tab-routes';
import { getChannelRouteParams } from '~/modules/entities/channel-route';
import { useChannelTabOptions } from '~/modules/entities/use-channel-tab-options';
import type { UserMenuItem } from '~/modules/navigation/types';
import { cn } from '~/utils/cn';

/** A channel's page tabs as menu rows, where `appConfig.navigation.pageTabs` puts them in the menu. */
export function MenuSheetChannelTabs({ channel, className }: { channel: UserMenuItem; className?: string }) {
  const { t } = useTranslation();
  const tabOptions = useChannelTabOptions(channel);
  const routeId = getTabsRouteId(`${channel.entityType}.tabs`);
  // The page's More menu shows the rest
  const tabs = routeId
    ? splitMoreTabs(routeId, resolveChannelTabs(channel.entityType, getChannelRouteParams(channel), tabOptions), tabOptions.slotConfig).bar
    : [];

  if (!tabs.length) return null;

  return (
    <nav aria-label={channel.name} className={className}>
      <ul className="flex flex-col gap-0.5">
        {tabs.map(({ id, path, params, ...caption }) => (
          <li key={id}>
            <Link
              to={path}
              params={params}
              draggable={false}
              resetScroll={false}
              activeOptions={{ exact: true, includeSearch: false }}
              activeProps={{ 'data-active': true }}
              className={cn(
                'focus-effect focus-inset text-muted-foreground sm:hover:bg-hover sm:hover:text-foreground flex h-10 items-center rounded-sm px-3 text-sm',
                'data-[active=true]:bg-accent data-[active=true]:text-foreground data-[active=true]:font-medium',
              )}
            >
              {tabText(t, caption)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
