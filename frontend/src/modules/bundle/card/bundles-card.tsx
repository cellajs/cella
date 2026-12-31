// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import { DownloadIcon, PackageIcon } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Bundle } from 'sdk';
import { appConfig } from 'shared';
import { formatBytes } from 'shared/utils/format-bytes';
import { useRelativeDate } from '~/hooks/use-relative-date';
import { openExportDialog } from '~/modules/bundle/dialog/open-export-dialog';
import { channelExportDefinition } from '~/modules/bundle/helpers/export-definition';
import { useRefreshBuilding } from '~/modules/bundle/hooks/use-refresh-building';
import { bundleDownloadLink, bundlesCanonicalOptions, useBundleDeleteMutation } from '~/modules/bundle/query';
import { DeleteForm } from '~/modules/common/confirm/delete-form';
import { TileConfirm } from '~/modules/common/confirm/tile-confirm';
import { ErrorPlaceholder } from '~/modules/common/content-placeholder';
import { DateTooltip } from '~/modules/common/date-tooltip';
import { ExpandableTile, ExpandableTileDetail } from '~/modules/common/expandable-tile';
import { NamedText } from '~/modules/common/named-text';
import { Spinner } from '~/modules/common/spinner';
import type { StatusDotVariant } from '~/modules/common/status-dot';
import { toaster } from '~/modules/common/toaster/toaster';
import { ToolCard } from '~/modules/common/tool-card';
import type { EnrichedOrganization } from '~/modules/organization/types';
import { Accordion } from '~/modules/ui/accordion';
import { Button } from '~/modules/ui/button';
import { useUserStore } from '~/modules/user/user-store';
import { inPlaceErrorMeta } from '~/query/query-meta';
import type { QueryOrgContext } from '~/query/types';
import { dateShort } from '~/utils/format-date';

const statusVariants = { building: 'info', ready: 'success', failed: 'destructive' } as const satisfies Record<Bundle['status'], StatusDotVariant>;

const newestFirst = (a: Bundle, b: Bundle) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0);

export function BundlesCard({ organization }: { organization: Pick<EnrichedOrganization, 'id' | 'name' | 'entityType'> }) {
  const { t } = useTranslation();
  const userId = useUserStore((state) => state.user?.id);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const context = { organizationId: organization.id };

  // A system admin reads every bundle of the organization: the card lists the viewer's own
  const {
    data: bundles = [],
    isPending,
    isLoadingError,
    refetch,
    error,
  } = useQuery({
    ...bundlesCanonicalOptions(context),
    meta: inPlaceErrorMeta(),
    select: ({ results }) => results.filter((bundle) => bundle.createdBy?.id === userId).sort(newestFirst),
  });
  useRefreshBuilding(bundles);

  const openDialog = () =>
    openExportDialog(channelExportDefinition({ ...context, entityType: 'organization', id: organization.id, name: organization.name }), triggerRef);

  return (
    <ToolCard title="c:bundle_other" description={t('c:export.card.text', { days: appConfig.retention.bundleDaysAfterReady })}>
      <div className="flex flex-col gap-4">
        <div>
          <Button ref={triggerRef} variant="secondary" className="max-sm:w-full" onClick={openDialog}>
            <PackageIcon />
            {t('c:export_data', { resource: t('c:organization') })}
          </Button>
        </div>
        {isPending ? (
          <Spinner size="sm" />
        ) : isLoadingError ? (
          <ErrorPlaceholder error={error} size="sm" onRetry={() => refetch()} />
        ) : (
          bundles.length > 0 && (
            <Accordion className="flex flex-col gap-2">
              {bundles.map((bundle) => (
                <BundleTile key={bundle.id} bundle={bundle} context={context} />
              ))}
            </Accordion>
          )
        )}
      </div>
    </ToolCard>
  );
}

// Long enough for the download to begin; the frame holds an error page, if any, out of view
const downloadFrameMs = 60_000;

function BundleTile({ bundle, context }: { bundle: Bundle; context: QueryOrgContext }) {
  const { t, i18n } = useTranslation();
  const partsId = useId();
  const { mutate: deleteBundles, isPending } = useBundleDeleteMutation(context);
  const [confirming, setConfirming] = useState(false);
  const [downloading, setDownloading] = useState<number | null>(null);
  const ready = bundle.status === 'ready';
  const volumes = bundle.volumes.length;

  const download = (volume: number) => {
    setDownloading(volume);
    bundleDownloadLink({ ...context, bundleId: bundle.id }, volume)
      .then(saveFromLink)
      .catch(() => toaster.error(t('error:download_failed')))
      .finally(() => setDownloading(null));
  };

  return (
    <ExpandableTile
      value={bundle.id}
      icon={<PackageIcon />}
      title={bundle.name}
      status={{ variant: statusVariants[bundle.status], label: t(`c:export.status.${bundle.status}`) }}
      meta={<TileMeta bundle={bundle} />}
      details={
        <>
          <ExpandableTileDetail label={t('c:from')}>{bundle.channel.name}</ExpandableTileDetail>
          <ExpandableTileDetail label={t('c:file_other')}>
            {bundle.filesMissing > 0
              ? t('c:export.files_missing', { count: bundle.fileCount, missing: bundle.filesMissing })
              : bundle.fileCount.toLocaleString(i18n.language)}
          </ExpandableTileDetail>
          <ExpandableTileDetail label={t('c:size')}>{formatBytes(bundle.totalBytes)}</ExpandableTileDetail>
          <ExpandableTileDetail label={t('c:created_at')}>
            <DateTooltip date={bundle.createdAt}>
              <span>{dateShort(bundle.createdAt)}</span>
            </DateTooltip>
          </ExpandableTileDetail>
        </>
      }
      actions={
        confirming ? (
          <TileConfirm title={<NamedText i18nKey="c:confirm.delete_resource" name={bundle.name} values={{ resource: t('c:bundle') }} />}>
            <DeleteForm resource="c:bundle" loading={isPending} onConfirm={() => deleteBundles([bundle])} onCancel={() => setConfirming(false)} />
          </TileConfirm>
        ) : (
          <>
            {ready && volumes > 1 && (
              <ul aria-label={t('c:export.parts')} className="bg-background w-full rounded-md border">
                {bundle.volumes.map((volume, index) => {
                  const labelId = `${partsId}-${index}`;
                  return (
                    // biome-ignore lint/suspicious/noArrayIndexKey: a volume is its place in the list, which never changes
                    <li key={index} className="flex items-center gap-3 border-b py-1.5 pr-1.5 pl-3 text-sm last:border-b-0">
                      <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-center sm:gap-3">
                        <span id={labelId} className="font-medium">
                          {t('c:export.download_part', { volume: index + 1 })}
                        </span>
                        <span className="text-muted-foreground truncate">
                          {formatBytes(volume.bytes)} ·{' '}
                          {t('c:resource_count', { count: volume.fileCount, resource: t('c:file', { count: volume.fileCount }) })}
                        </span>
                      </span>
                      <Button
                        id={`${labelId}-download`}
                        variant="secondary"
                        size="sm"
                        aria-labelledby={`${labelId}-download ${labelId}`}
                        loading={downloading === index + 1}
                        disabled={downloading !== null}
                        onClick={() => download(index + 1)}
                      >
                        <DownloadIcon />
                        <span className="max-sm:sr-only">{t('c:download')}</span>
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
            {ready && volumes === 1 && (
              <Button size="sm" className="max-sm:w-full" loading={downloading === 1} disabled={downloading !== null} onClick={() => download(1)}>
                <DownloadIcon />
                {t('c:download')}
              </Button>
            )}
            <Button variant="secondary" size="sm" className="max-sm:w-full" onClick={() => setConfirming(true)}>
              {t('c:delete')}
            </Button>
          </>
        )
      }
    />
  );
}

/** Saves in a hidden frame: a bucket error never replaces the app, and fetch works only from the deployed origin. */
function saveFromLink(url: string) {
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.src = url;
  document.body.append(frame);
  window.setTimeout(() => frame.remove(), downloadFrameMs);
}

function TileMeta({ bundle }: { bundle: Bundle }) {
  const { t } = useTranslation();
  const packing = packingVolume(bundle);
  const since = useRelativeDate(packing.startedAt ?? bundle.createdAt, { ago: true });
  const volumes = bundle.volumes.length;
  const part = { volume: packing.volume, volumes };

  if (bundle.status === 'ready' && bundle.expiresAt) return t('c:export.available_until', { date: dateShort(bundle.expiresAt, 'day') });
  if (bundle.status === 'failed') return t(`c:export.failure.${bundle.volumes.find(({ failure }) => failure)?.failure ?? 'packing_failed'}`);
  if (bundle.status === 'building' && packing.startedAt)
    return volumes > 1 ? t('c:export.packing_part', { ...part, time: since }) : t('c:export.packing', { time: since });
  if (bundle.status === 'building' && volumes > 1) return t('c:export.waiting_part', part);
  return since;
}

function packingVolume(bundle: Bundle) {
  const index = bundle.volumes.findIndex(({ status }) => status !== 'stored');
  const volume = index === -1 ? bundle.volumes.length : index + 1;
  return { volume, startedAt: bundle.volumes[volume - 1]?.startedAt ?? null };
}
