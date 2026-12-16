// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { BookOpenIcon, ExternalLinkIcon, InfoIcon, LifeBuoyIcon, MailIcon } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig } from 'shared';
import type { HealthStatus } from 'shared/health-status';
import { useOnlineManager } from '~/hooks/use-online-manager';
import type { TKey } from '~/lib/i18n-locales';
import { askForHelp } from '~/modules/common/chat-support/ask-for-help';
import { contactFormHandler } from '~/modules/common/contact-form/contact-form-handler';
import { collapseMotion } from '~/modules/common/motion-presets';
import { StatusDot, type StatusDotVariant } from '~/modules/common/status-dot';
import { NavSheetDivider } from '~/modules/navigation/nav-sheet-divider';
import { NavSheetRow } from '~/modules/navigation/nav-sheet-row';
import { healthQueryOptions } from '~/modules/navigation/panels/query';
import { type GradedStatusEntry, gradeStatusEntries, worstEntryStatus } from '~/modules/navigation/panels/status-entries';
import { Badge } from '~/modules/ui/badge';
import { Button } from '~/modules/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '~/modules/ui/popover';
import { Skeleton } from '~/modules/ui/skeleton';

const statusVariant: Record<HealthStatus, StatusDotVariant> = { healthy: 'success', degraded: 'warning', unhealthy: 'destructive' };

function StatusEntryCard({ graded: { entry, status, component, reason } }: { graded: GradedStatusEntry }) {
  const { t } = useTranslation();

  return (
    <Popover>
      <PopoverTrigger openOnHover closeDelay={150} className="focus-effect flex items-center gap-2 rounded-sm px-1 py-1 text-left text-xs">
        <StatusDot variant={statusVariant[status]} className="mx-1" />
        <span className="min-w-0">{t(entry.label)}</span>
      </PopoverTrigger>
      <PopoverContent side="top" aria-label={t(entry.label)} className="flex w-60 flex-col gap-1 p-3 text-sm">
        <p className="font-medium">{t(entry.label)}</p>
        <p className="text-muted-foreground text-xs">{t(entry.description)}</p>
        {status !== 'healthy' && (
          <p className="mt-1 flex items-center gap-2 text-xs">
            <StatusDot variant={statusVariant[status]} />
            {t(`c:${status}`)}
            {component && <span className="text-muted-foreground truncate font-mono">{reason ? `${component}: ${reason}` : component}</span>}
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}

export function InfoIndicator() {
  const { t } = useTranslation();
  const isOnline = useOnlineManager();
  // Fetches when the sheet opens with a stale result; only the open panel polls
  const { data: health } = useQuery({ ...healthQueryOptions(), enabled: isOnline, refetchInterval: false });

  const status = isOnline && health ? worstEntryStatus(gradeStatusEntries(health)) : 'healthy';
  if (status === 'healthy') return null;
  return <StatusDot variant={statusVariant[status]} label={t(`c:${status}`)} />;
}

export function InfoContent() {
  const { t } = useTranslation();
  const supportRef = useRef<HTMLButtonElement>(null);
  const contactRef = useRef<HTMLButtonElement>(null);

  return (
    <div className="flex flex-col gap-4 pt-2 pb-8">
      <div className="flex flex-col gap-1">
        <NavSheetRow icon={InfoIcon} label={t('c:about')} render={<Link to={appConfig.aboutUrl} />} />
        <NavSheetRow icon={BookOpenIcon} label={t('c:docs')} render={<Link to="/docs" />} />
        {appConfig.has.chatSupport && (
          <NavSheetRow ref={supportRef} icon={LifeBuoyIcon} label={t('c:support')} onClick={() => askForHelp(supportRef)} />
        )}
        <NavSheetRow ref={contactRef} icon={MailIcon} label={t('c:contact_us')} onClick={() => contactFormHandler(contactRef)} />
      </div>
      <NavSheetDivider className="mx-0 mb-1" />
      <StatusTile />
    </div>
  );
}

/** Offline, no health check runs and the status reads unknown. */
function StatusTile() {
  const { t } = useTranslation();
  const isOnline = useOnlineManager();
  const { data: health } = useQuery({ ...healthQueryOptions(), enabled: isOnline });
  const statusEntries = isOnline && health ? gradeStatusEntries(health) : [];
  const status = isOnline && health ? worstEntryStatus(statusEntries) : undefined;
  const statusText: TKey = !isOnline
    ? 'c:status_unknown_offline'
    : !status
      ? 'c:status_unavailable'
      : status === 'healthy'
        ? 'c:all_systems_healthy'
        : `c:${status}`;

  const hasStatusPage = !!appConfig.statusUrl.trim();
  const sourceUrl = appConfig.repositoryUrl;

  return (
    // Not a button: its entries and status page link are. The transparent border matches a NavSheetRow's box.
    <div className="flex flex-col border border-transparent px-3 py-2.5">
      <div className="flex min-h-6 items-center gap-2 text-sm">
        {/* Fills a NavSheetRow's 16px icon column: the label lines up with the rows above */}
        <span className="flex size-4 shrink-0 items-center justify-center">
          <StatusDot variant={status ? statusVariant[status] : 'muted'} pulse={!!status} />
        </span>
        {isOnline && health === undefined ? (
          <Skeleton className="mr-auto h-3 w-36" />
        ) : (
          <span className="min-w-0 flex-1 truncate">{t(statusText)}</span>
        )}
        <Badge
          variant="secondary"
          render={sourceUrl ? (props) => <a {...props} href={sourceUrl} target="_blank" rel="noreferrer" title={t('c:source_code')} /> : undefined}
        >
          <span className="sr-only">{t('c:version')}</span>
          {__PKG_VERSION__}
        </Badge>
        {hasStatusPage && (
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={t('c:details')}
            className="text-muted-foreground -my-1.5 -mr-2"
            onClick={() => window.open(appConfig.statusUrl, '_blank', 'noopener,noreferrer')}
          >
            <ExternalLinkIcon className="size-4" />
          </Button>
        )}
      </div>
      <AnimatePresence initial={false}>
        {status && status !== 'healthy' && (
          // The 4px beside and below hold an entry's focus ring, which the clip would cut
          <motion.div {...collapseMotion} className="-mx-2 -mb-1 overflow-hidden px-1 pb-1">
            <div className="grid grid-cols-2 gap-1 pt-2">
              {statusEntries.map((graded) => (
                <StatusEntryCard key={graded.entry.id} graded={graded} />
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
