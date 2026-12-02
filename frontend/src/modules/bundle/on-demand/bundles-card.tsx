import { useQuery } from '@tanstack/react-query';
import { DownloadIcon, PackageIcon } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Bundle } from 'sdk';
import { appConfig } from 'shared';
import { formatBytes } from 'shared/utils/format-bytes';
import { useRelativeDate } from '~/hooks/use-relative-date';
import { channelExportDefinition } from '~/modules/bundle/export-definition';
import { useRefreshBuilding } from '~/modules/bundle/on-demand/use-refresh-building';
import { openExportDialog } from '~/modules/bundle/open-export-dialog';
import { bundleDownloadLink, bundlesCanonicalOptions, useBundleDeleteMutation } from '~/modules/bundle/query';
import { DateTooltip } from '~/modules/common/date-tooltip';
import { DeleteForm } from '~/modules/common/delete-form';
import { ExpandableTile, ExpandableTileDetail, type TileTone } from '~/modules/common/expandable-tile';
import { NamedText } from '~/modules/common/named-text';
import { countText } from '~/modules/common/search-chips/count-text';
import { toaster } from '~/modules/common/toaster/toaster';
import { ToolCard } from '~/modules/common/tool-card';
import { useCan } from '~/modules/entities/use-can';
import type { EnrichedOrganization } from '~/modules/organization/types';
import { Accordion } from '~/modules/ui/accordion';
import { Button } from '~/modules/ui/button';
import { useUserStore } from '~/modules/user/user-store';
import type { QueryOrgContext } from '~/query/types';
import { dateShort } from '~/utils/date-short';

const statusTones = { draft: 'muted', building: 'info', ready: 'success', failed: 'destructive' } as const satisfies Record<
  Bundle['status'],
  TileTone
>;

const newestFirst = (a: Bundle, b: Bundle) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0);

/** The viewer's stored exports of the organization, and the button that exports it. */
export function BundlesCard({ organization }: { organization: Pick<EnrichedOrganization, 'id' | 'tenantId' | 'name' | 'entityType'> }) {
  const { t } = useTranslation();
  const can = useCan();
  const userId = useUserStore((state) => state.user?.id);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const context = { tenantId: organization.tenantId, organizationId: organization.id };

  // A system admin reads every bundle of the organization: the card lists the viewer's own
  const { data: bundles = [] } = useQuery({
    ...bundlesCanonicalOptions(context),
    select: ({ results }) => results.filter((bundle) => bundle.createdBy?.id === userId).sort(newestFirst),
  });
  useRefreshBuilding(bundles);

  const canCreate = can('create', 'bundle', organization);

  const openDialog = () =>
    openExportDialog(channelExportDefinition({ ...context, entityType: 'organization', id: organization.id, name: organization.name }), triggerRef);

  return (
    <ToolCard label="c:bundle_other" description={t('c:export.card.text', { days: appConfig.retention.bundleDaysAfterReady })}>
      <div className="flex flex-col gap-4">
        {canCreate && (
          <div>
            <Button ref={triggerRef} variant="secondary" className="max-sm:w-full" onClick={openDialog}>
              <DownloadIcon />
              {t('c:export_resource', { resource: t('c:organization') })}
            </Button>
          </div>
        )}
        {bundles.length === 0 ? (
          <p className="text-faint-foreground text-sm">{t('c:no_resource_yet', { resource: t('c:bundle_other') })}</p>
        ) : (
          <Accordion className="flex flex-col gap-2">
            {bundles.map((bundle) => (
              <BundleTile key={bundle.id} bundle={bundle} context={context} />
            ))}
          </Accordion>
        )}
      </div>
    </ToolCard>
  );
}

const packingVolume = (bundle: Bundle) => {
  const index = bundle.volumes.findIndex(({ state }) => state !== 'stored');
  const volume = index === -1 ? bundle.volumes.length : index + 1;
  return { volume, startedAt: bundle.volumes[volume - 1]?.startedAt ?? null };
};

// Long enough for the download to begin; the frame holds an error page, if any, out of view
const downloadFrameMs = 60_000;

/**
 * Loads a signed link to a volume's zip in a hidden frame: its disposition saves it, and the app stays in the tab
 * whatever the bucket answers. Never by fetch: the bucket lets only the deployed app's origin read it that way.
 */
const saveFromLink = (url: string) => {
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.src = url;
  document.body.append(frame);
  window.setTimeout(() => frame.remove(), downloadFrameMs);
};

function TileMeta({ bundle }: { bundle: Bundle }) {
  const { t } = useTranslation();
  const packing = packingVolume(bundle);
  const since = useRelativeDate(packing.startedAt ?? bundle.createdAt, { ago: true });
  const parts = bundle.volumes.length;
  const part = { volume: packing.volume, volumes: parts };

  if (bundle.status === 'ready') return t('c:export.available_until', { date: dateShort(bundle.expiresAt, 'day') });
  if (bundle.status === 'failed') return t(`c:export.failure.${bundle.failure ?? 'packing_failed'}`);
  if (bundle.status === 'building' && packing.startedAt)
    return parts > 1 ? t('c:export.packing_part', { ...part, time: since }) : t('c:export.packing', { time: since });
  if (bundle.status === 'building' && parts > 1) return t('c:export.waiting_part', part);
  return since;
}

function BundleTile({ bundle, context }: { bundle: Bundle; context: QueryOrgContext }) {
  const { t } = useTranslation();
  const partsId = useId();
  const { mutate: deleteBundles, isPending } = useBundleDeleteMutation(context);
  const [confirming, setConfirming] = useState(false);
  const [downloading, setDownloading] = useState<number | null>(null);
  const ready = bundle.status === 'ready';
  const parts = bundle.volumes.length;

  const download = (volume: number) => {
    setDownloading(volume);
    bundleDownloadLink({ ...context, bundleId: bundle.id }, volume)
      .then(saveFromLink, () => toaster.error(t('error:download_failed')))
      .then(() => setDownloading(null));
  };

  return (
    <ExpandableTile
      value={bundle.id}
      icon={<PackageIcon />}
      title={bundle.name}
      status={{ tone: statusTones[bundle.status], label: t(`c:export.status.${bundle.status}`) }}
      meta={<TileMeta bundle={bundle} />}
      details={
        <>
          <ExpandableTileDetail label={t('c:export.scope')}>{bundle.scope.name}</ExpandableTileDetail>
          <ExpandableTileDetail label={t('c:file_other')}>
            {bundle.filesMissing > 0
              ? t('c:export.files_missing', { count: bundle.fileCount, missing: bundle.filesMissing })
              : bundle.fileCount.toLocaleString()}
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
          <div className="intent-destructive soft-bg soft-border flex w-full flex-col gap-3 rounded-md border p-3">
            <p className="text-sm">
              <NamedText i18nKey="c:confirm.delete_resource" name={bundle.name} values={{ resource: t('c:bundle') }} />
            </p>
            <DeleteForm resource="c:bundle" pending={isPending} onDelete={() => deleteBundles([bundle])} onCancel={() => setConfirming(false)} />
          </div>
        ) : (
          <>
            {ready && parts > 1 && (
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
                          {formatBytes(volume.bytes)} · {countText(t, { count: volume.fileCount, resource: 'c:file' })}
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
                        {/* A phone's row needs the width for the size and file count */}
                        <span className="max-sm:sr-only">{t('c:download')}</span>
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
            {ready && parts === 1 && (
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
