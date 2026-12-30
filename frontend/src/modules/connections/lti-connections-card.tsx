// review:unreviewed

import { onlineManager, useSuspenseInfiniteQuery, useSuspenseQuery } from '@tanstack/react-query';
import { CheckIcon, LinkIcon, PlugIcon, PowerIcon, PowerOffIcon, TrashIcon } from 'lucide-react';
import { type MouseEvent, Suspense, useState } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { useTranslation } from 'react-i18next';
import type { CreateLtiRegistrationLinkResponse, ListLtiContextsResponse, LtiConnection } from 'sdk';
import type { TKey } from '~/lib/i18n-locales';
import { openConfirm } from '~/modules/common/confirm/open-confirm';
import { DateTooltip } from '~/modules/common/date-tooltip';
import { ExpandableTile, ExpandableTileDetail, TileListHeading, TileSection } from '~/modules/common/expandable-tile';
import { NamedText } from '~/modules/common/named-text';
import { SecretBox } from '~/modules/common/secret-box';
import { Spinner } from '~/modules/common/spinner';
import type { StatusDotVariant } from '~/modules/common/status-dot';
import { toastOffline } from '~/modules/common/toaster/toaster';
import { LtiKeptData } from '~/modules/connections/lti-kept-data';
import {
  ltiConnectionsQueryOptions,
  ltiContextIssuesQueryOptions,
  useCreateLtiRegistrationLinkMutation,
  useDeleteLtiConnectionMutation,
  useSetLtiConnectionStatusMutation,
} from '~/modules/connections/query';
import type { EnrichedOrganization } from '~/modules/organization/types';
import { Accordion } from '~/modules/ui/accordion';
import { Button } from '~/modules/ui/button';
import { TileWriterDetails } from '~/modules/user/tile-writer-details';
import { listRows } from '~/query/lists/list-data';
import type { QueryOrgContext } from '~/query/types';
import { clockTime, dateRelative } from '~/utils/format-date';

type LtiContext = ListLtiContextsResponse['results'][number];

const importIssues = {
  register_again: 'c:lti_import.register_again',
  address_rejected: 'c:lti_import.address_rejected',
  scope_not_granted: 'c:lti_import.scope_not_granted',
  token_rejected: 'c:lti_import.token_rejected',
  members_rejected: 'c:lti_import.members_rejected',
  retrying: 'c:lti_import.retrying',
  failed: 'c:lti_import.failed',
  too_many_members: 'c:lti_import.too_many_members',
  unreadable_members: 'c:lti_import.unreadable_members',
  member_limit: 'c:lti_import.member_limit',
  no_role: 'c:lti_import.no_role',
  inactive: 'c:lti_import.inactive',
} as const satisfies Record<NonNullable<LtiContext['importIssue']>, TKey>;

/**
 * How a context's last member import ran, for a channel's page that lists its contexts (`listLtiContexts` by `channelId`).
 * @public
 */
export function ImportState({ context }: { context: LtiContext }) {
  const { t } = useTranslation();
  const { membershipsUrl, importRanAt, importFoundCount, importIssue } = context;

  // First: some issues also clear the member list URL
  if (importIssue && importRanAt)
    return (
      <p>
        <span className={importIssue === 'failed' ? 'text-destructive' : 'text-warning'}>{t(importIssues[importIssue])}</span>{' '}
        <DateTooltip date={importRanAt}>
          <span className="text-muted-foreground">{dateRelative(importRanAt)}</span>
        </DateTooltip>
      </p>
    );
  if (!membershipsUrl) return <p className="text-muted-foreground">{t('c:lti_import.no_memberships')}</p>;
  if (!importRanAt) return <p className="text-muted-foreground">{t('c:lti_import.not_run')}</p>;
  return <p>{t('c:lti_import.found', { count: importFoundCount ?? 0, time: dateRelative(importRanAt) })}</p>;
}

/** The LTI platforms the organization is connected to, a list of the Integrations card. */
export function LtiConnectionsList({ organization }: { organization: EnrichedOrganization }) {
  const { t } = useTranslation();
  const path = { organizationId: organization.id };
  const connections = useSuspenseQuery(ltiConnectionsQueryOptions(path)).data.results;
  const { mutate: createLink, isPending } = useCreateLtiRegistrationLinkMutation();
  // Component state only, never the persisted query cache: the link registers a platform for this tenant
  const [link, setLink] = useState<CreateLtiRegistrationLinkResponse | null>(null);
  const [openTile, setOpenTile] = useState<string[]>([]);

  const onCreateLink = () => {
    if (!onlineManager.isOnline()) return toastOffline('c:offline.create_link');
    createLink({ path }, { onSuccess: setLink });
  };

  return (
    <div className="flex flex-col gap-3">
      <TileListHeading title={t('c:lti_connections')} help={t('c:lti_connections.text')}>
        <Button className="-mr-2" variant="ghost" size="sm" loading={isPending} onClick={onCreateLink}>
          <LinkIcon />
          {t('c:connect')}
        </Button>
      </TileListHeading>
      {link && (
        <div className="flex flex-col gap-2">
          <SecretBox value={link.url} />
          <p className="text-muted-foreground text-sm">{t('c:registration_link.text', { time: clockTime(new Date(link.expiresAt)) })}</p>
        </div>
      )}
      {connections.length > 0 ? (
        <Accordion value={openTile} onValueChange={setOpenTile} className="flex flex-col gap-2">
          {connections.map((connection) => (
            <LtiConnectionTile key={connection.id} connection={connection} path={path} />
          ))}
        </Accordion>
      ) : (
        <p className="text-muted-foreground text-sm">{t('c:no_resource_yet', { resource: t('c:platform_other') })}</p>
      )}
    </div>
  );
}

function LtiConnectionTile({ connection, path }: { connection: LtiConnection; path: QueryOrgContext }) {
  const { t } = useTranslation();
  const { mutate: remove } = useDeleteLtiConnectionMutation();
  const { mutate: setStatus, isPending: settingStatus } = useSetLtiConnectionStatusMutation();
  const disabled = connection.status === 'disabled';
  const platform = 'productFamilyCode' in connection.config ? connection.config.productFamilyCode : null;
  const state = connectionState(connection);
  const host = connection.issuer && new URL(connection.issuer).host;
  const places = connection.contextCount > 0 && t('c:lti_context_count', { count: connection.contextCount });

  // Disabling acts at once: enabling gives the same people their access back
  const toggleStatus = (event: MouseEvent<HTMLButtonElement>) => {
    const ltiConnectionPath = { ...path, ltiConnectionId: connection.id };
    if (!disabled) return setStatus({ path: ltiConnectionPath, body: { status: 'disabled' } });
    openConfirm(event.currentTarget, {
      id: `enable-lti-connection-${connection.id}`,
      title: <NamedText i18nKey="c:confirm.enable_lti_connection" name={connection.name} />,
      label: 'c:enable',
      icon: CheckIcon,
      onConfirm: () => setStatus({ path: ltiConnectionPath, body: { status: 'active' } }),
    });
  };

  // Asks first: deleting ends every launch from this platform
  const openDeleteConfirm = (event: MouseEvent<HTMLButtonElement>) =>
    openConfirm(event.currentTarget, {
      id: `delete-lti-connection-${connection.id}`,
      title: <NamedText i18nKey="c:confirm.delete_lti_connection" name={connection.name} />,
      resource: 'c:connection',
      onConfirm: () => remove({ path: { ...path, ltiConnectionId: connection.id } }),
    });

  return (
    <ExpandableTile
      value={connection.id}
      icon={<PlugIcon />}
      title={connection.name}
      status={{ variant: state.variant, label: t(state.label) }}
      // A platform is named after its host until someone renames it
      meta={[places, host !== connection.name && host].filter(Boolean).join(' · ')}
      details={
        <>
          <ExpandableTileDetail label={t('c:issuer')} wide="phone">
            <span className="break-all">{connection.issuer}</span>
          </ExpandableTileDetail>
          {platform && <ExpandableTileDetail label={t('c:platform')}>{platform}</ExpandableTileDetail>}
          <TileWriterDetails byLabel={t('c:created_by')} by={connection.createdBy} atLabel={t('c:created_at')} at={connection.createdAt} />
          {/* The last writer disabled it: an admin can change only the status */}
          {disabled && (
            <TileWriterDetails byLabel={t('c:disabled_by')} by={connection.updatedBy} atLabel={t('c:disabled')} at={connection.updatedAt} />
          )}
        </>
      }
      actions={
        <>
          <Button variant="secondary" size="sm" className="max-sm:w-full" loading={settingStatus} onClick={toggleStatus}>
            {disabled ? <PowerIcon /> : <PowerOffIcon />}
            {t(disabled ? 'c:enable' : 'c:disable')}
          </Button>
          <Button variant="secondary" size="sm" className="max-sm:w-full" onClick={openDeleteConfirm}>
            <TrashIcon />
            {t('c:delete')}
          </Button>
        </>
      }
      list={
        <>
          {!disabled && connection.issueCount > 0 && <ContextIssues path={path} connection={connection} />}
          <LtiKeptData />
        </>
      }
    />
  );
}

/** The list leaves pending connections out. */
function connectionState({ status, importIssue }: LtiConnection): { variant: StatusDotVariant; label: TKey } {
  if (status !== 'active') return { variant: 'muted', label: 'c:disabled' };
  if (importIssue === 'register_again') return { variant: 'warning', label: 'c:lti_connection.register_again' };
  if (importIssue) return { variant: 'warning', label: 'c:lti_connection.cannot_read_members' };
  return { variant: 'info', label: 'c:active' };
}

/** Its own error boundary keeps the connection and its actions in place when the contexts fail to load. */
function ContextIssues({ path, connection }: { path: QueryOrgContext; connection: LtiConnection }) {
  const { t } = useTranslation();
  return (
    <TileSection title={t('c:lti_context_issue_count', { count: connection.issueCount })} help={t('c:lti_context_issues.text')}>
      <ErrorBoundary fallback={<p className="text-muted-foreground text-sm">{t('c:lti_contexts.failed')}</p>}>
        <Suspense fallback={<Spinner size="sm" />}>
          <ContextIssueList path={path} connectionId={connection.id} />
        </Suspense>
      </ErrorBoundary>
    </TileSection>
  );
}

function ContextIssueList({ path, connectionId }: { path: QueryOrgContext; connectionId: string }) {
  const { t } = useTranslation();
  const { data, hasNextPage, fetchNextPage, isFetchingNextPage } = useSuspenseInfiniteQuery(ltiContextIssuesQueryOptions(path, connectionId));
  const contexts = listRows(data);
  const total = data.pages.at(-1)?.totalSize ?? contexts.length;
  return (
    <>
      <ul className="flex flex-col rounded-md border text-sm">
        {contexts.map((context) => (
          <li key={context.id} className="flex flex-col gap-0.5 px-3 py-2 not-last:border-b">
            <div className="flex min-w-0 items-baseline gap-x-2 max-sm:flex-wrap">
              <span className="truncate font-medium">{context.title ?? context.label ?? context.contextId}</span>
              {context.title && context.label && <span className="text-muted-foreground shrink-0">{context.label}</span>}
              <span className="text-muted-foreground truncate max-sm:w-full sm:ml-auto">{context.channel.name}</span>
            </div>
            <ImportState context={context} />
          </li>
        ))}
      </ul>
      {hasNextPage && (
        <Button variant="ghost" className="w-full" loading={isFetchingNextPage} onClick={() => fetchNextPage()}>
          {t('c:show_more', { count: total - contexts.length })}
        </Button>
      )}
    </>
  );
}
