// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { TFunction } from 'i18next';
import { BlocksIcon, CheckIcon, KeyRoundIcon, PowerIcon, PowerOffIcon, TrashIcon, XIcon } from 'lucide-react';
import { type MouseEvent, useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { ListLtiInstallationTabsResponse, LtiInstallation } from 'sdk';
import { zUpdateLtiInstallationBody } from 'sdk/zod.gen';
import { type EntityRoute, getChannelPageRoute } from '~/lib/channel-route';
import { DeleteForm } from '~/modules/common/confirm/delete-form';
import { openConfirm } from '~/modules/common/confirm/open-confirm';
import { dialoger } from '~/modules/common/dialoger/dialoger-store';
import { ExpandableTile, ExpandableTileDetail } from '~/modules/common/expandable-tile';
import { FormActions } from '~/modules/common/form-fields/form-actions';
import { NamedText } from '~/modules/common/named-text';
import { scopeLabel } from '~/modules/common/scope-badges';
import type { StatusDotVariant } from '~/modules/common/status-dot';
import { toaster } from '~/modules/common/toaster/toaster';
import { LtiToolOrigin } from '~/modules/lti-platform/lti-tool-origin';
import {
  ltiInstallationTabsQueryOptions,
  useApproveLtiInstallationMutation,
  useDeleteLtiInstallationMutation,
  useDeleteLtiResourceLinkMutation,
  useSetLtiInstallationStatusMutation,
  useUpdateLtiInstallationMutation,
} from '~/modules/lti-platform/query';
import type { EnrichedOrganization } from '~/modules/organization/types';
import { Button } from '~/modules/ui/button';
import type { QueryOrgContext } from '~/query/types';

type PersonalField = LtiInstallation['requestedFields'][number];

type RequestedScope = LtiInstallation['requestedScopes'][number];

type TabChannelType = LtiInstallation['channelTypes'][number];

/** Channel types that hold LTI tabs in this app. */
const tabChannelTypes = zUpdateLtiInstallationBody.shape.channelTypes.unwrap().element.options;

const fieldLabels = { name: 'c:name', email: 'c:email', picture: 'c:profile_picture' } as const satisfies Record<PersonalField, string>;

const statusTones = { pending: 'warning', active: 'info', disabled: 'muted' } as const satisfies Record<LtiInstallation['status'], StatusDotVariant>;

const statusLabels = { pending: 'c:waiting_for_approval', active: 'c:active', disabled: 'c:disabled' } as const;

const approveDialogId = (installation: LtiInstallation) => `approve-lti-tool-${installation.id}`;

const deleteDialogId = (installation: LtiInstallation) => `delete-lti-tool-${installation.id}`;

type LtiInstallationTab = ListLtiInstallationTabsResponse['results'][number];

/** Why a tab that is on does not open, in the Tabs card's words; null for a tab that opens or is off. */
const refusalText = (t: TFunction, { refusal, channelType }: LtiInstallationTab) =>
  refusal && refusal !== 'lti_tab_switched_off' ? t(`error:${refusal}.text`, { resource: t(`c:${channelType}`) }) : null;

function FieldList({ fields }: { fields: PersonalField[] }) {
  const { t } = useTranslation();
  if (!fields.length) return t('c:no_personal_fields');
  return fields.map((field) => t(fieldLabels[field])).join(', ');
}

const ltiToolPages = (t: TFunction, { clientUri, tosUri, policyUri }: LtiInstallation) =>
  [
    { href: clientUri, label: t('c:home_page') },
    { href: tosUri, label: t('c:terms_of_use') },
    { href: policyUri, label: t('c:privacy_policy') },
  ].flatMap(({ href, label }) => (href ? [{ href, label }] : []));

/** Each page with the host it goes to beside it: a lookalike shows before the click. */
function LtiToolPageLinks({ pages }: { pages: ReturnType<typeof ltiToolPages> }) {
  return (
    <span className="flex flex-wrap gap-x-4 gap-y-1">
      {pages.map(({ href, label }) => (
        <span key={label} className="break-all">
          <a href={href} target="_blank" rel="noreferrer" className="link-inline">
            {label}
          </a>{' '}
          <span className="text-muted-foreground">{new URL(href).host}</span>
        </span>
      ))}
    </span>
  );
}

/** `user:read` gets its own label: the LTI tool reads people only in contexts where it has a tab that opens. */
const ltiScopeLabel = (t: TFunction, scope: RequestedScope) => (scope === 'user:read' ? t('c:lti_scope_user_read') : scopeLabel(t, scope));

/** Shows what an approval trusts; the tile sets personal fields, access scopes and channel types after approval. */
function ApproveLtiToolDialog({ installation, context }: { installation: LtiInstallation; context: QueryOrgContext }) {
  const { t } = useTranslation();
  const pages = ltiToolPages(t, installation);
  const { mutate: approve, isPending } = useApproveLtiInstallationMutation();

  const onApprove = () =>
    approve(
      { path: { ...context, ltiInstallationId: installation.id } },
      { onSuccess: () => dialoger.getState().remove(approveDialogId(installation)) },
    );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <span className="group-label text-xs">{t('c:launch_origins')}</span>
        <ul className="text-sm break-all">
          {installation.launchOrigins.map((origin) => (
            <li key={origin}>{origin}</li>
          ))}
        </ul>
        <p className="text-muted-foreground text-sm">{t('c:launch_origins.text')}</p>
      </div>
      <div className="flex flex-col gap-2">
        <span className="group-label text-xs">{t('c:key_set_origin')}</span>
        <p className="text-sm break-all">{installation.keySetOrigin}</p>
        <p className="text-muted-foreground text-sm">{t('c:key_set_origin.text')}</p>
      </div>
      {pages.length > 0 && (
        <div className="flex flex-col gap-2">
          <span className="group-label text-xs">{t('c:lti_tool_pages')}</span>
          <p className="text-sm">
            <LtiToolPageLinks pages={pages} />
          </p>
          <p className="text-muted-foreground text-sm">{t('c:lti_tool_pages.text')}</p>
        </div>
      )}
      <div className="flex flex-col gap-2">
        <span className="group-label text-xs">{t('c:asks_for')}</span>
        <p className="text-sm">
          <FieldList fields={installation.requestedFields} />
        </p>
      </div>
      <p className="text-sm">{t('c:lti_tool_approve.text')}</p>
      <FormActions>
        <Button loading={isPending} onClick={onApprove}>
          <CheckIcon />
          {t('c:approve')}
        </Button>
      </FormActions>
    </div>
  );
}

/** A tab is `deletable` for whoever may update its channel; channels switch tabs on and off in their own Tabs card. */
function InstallationTabs({ installation, context }: { installation: LtiInstallation; context: QueryOrgContext }) {
  const { t } = useTranslation();
  const { data } = useQuery(ltiInstallationTabsQueryOptions(context, installation.id));
  const { mutate: remove } = useDeleteLtiResourceLinkMutation();
  const tabs = data?.results ?? [];

  const openRemoveConfirm = (event: MouseEvent<HTMLButtonElement>, tab: (typeof tabs)[number]) =>
    openConfirm(event.currentTarget, {
      id: `remove-lti-tab-${tab.id}`,
      title: <NamedText i18nKey="c:confirm.remove_lti_tab" name={tab.channelName} />,
      label: 'c:remove',
      variant: 'destructive',
      icon: XIcon,
      onConfirm: () => remove({ path: { ...context, ltiResourceLinkId: tab.id }, channelId: tab.channelId }),
    });

  return (
    <div className="flex flex-col gap-2">
      <span className="group-label text-xs">{t('c:tabs')}</span>
      {tabs.map((tab) => {
        const route: EntityRoute = getChannelPageRoute({ ...context, channelType: tab.channelType, channelId: tab.channelId });
        return (
          <div key={tab.id} className="flex min-h-10 items-center gap-2 rounded-md border py-1 pr-1 pl-3 text-sm">
            <div className="flex min-w-0 grow flex-col">
              <div className="flex min-w-0 items-baseline gap-2">
                <Link {...route} className="link-reveal min-w-0 truncate font-medium">
                  {tab.channelName}
                </Link>
                <span className="text-muted-foreground">{t(`c:${tab.channelType}`)}</span>
                {!tab.enabled && <span className="text-muted-foreground">{t('c:lti_tab_off')}</span>}
              </div>
              <span className="text-muted-foreground text-xs">{t(`c:lti_audience.${tab.audience}`)}</span>
              {refusalText(t, tab) && <span className="text-muted-foreground text-xs">{refusalText(t, tab)}</span>}
            </div>
            {tab.deletable && (
              <Button
                variant="ghost"
                size="icon"
                aria-label={`${tab.channelName}: ${t('c:remove_resource', { resource: t('c:tab') })}`}
                onClick={(event) => openRemoveConfirm(event, tab)}
              >
                <XIcon className="size-4" />
              </Button>
            )}
          </div>
        );
      })}
      {data && !tabs.length && <p className="text-muted-foreground text-sm">{t('c:no_resource_yet', { resource: t('c:tabs') })}</p>}
      <p className="text-muted-foreground text-sm">{t('c:lti_tool_tabs.text')}</p>
    </div>
  );
}

interface ConsentRowProps {
  label: string;
  on: boolean;
  disabled: boolean;
  /** The button's label while off. */
  offLabel: 'c:grant' | 'c:allow' | 'c:share';
  onChange: (event: MouseEvent<HTMLButtonElement>) => void;
}

/** One consent the organization gives an LTI tool: a field shared, an access scope or a channel type allowed. */
function ConsentRow({ label, on, disabled, offLabel, onChange }: ConsentRowProps) {
  const { t } = useTranslation();
  const [labelId, actionId] = [useId(), useId()];

  return (
    <div className="flex items-center gap-2 rounded-md border py-1 pr-1 pl-3 text-sm">
      {on && <CheckIcon className="text-success size-4 shrink-0" />}
      <span id={labelId} className={on ? 'min-w-0 grow' : 'text-muted-foreground min-w-0 grow pl-6'}>
        {label}
      </span>
      <Button variant={on ? 'ghost' : 'secondary'} size="sm" disabled={disabled} aria-labelledby={`${actionId} ${labelId}`} onClick={onChange}>
        {!on && <KeyRoundIcon />}
        <span id={actionId}>{t(on ? 'c:withdraw' : offLabel)}</span>
      </Button>
    </div>
  );
}

/** Only a released field is sent with the LTI tool's launches and member rows. */
function InstallationReleasedFields({ installation, context }: { installation: LtiInstallation; context: QueryOrgContext }) {
  const { t } = useTranslation();
  const { mutate, isPending } = useUpdateLtiInstallationMutation();

  const update = (releasedFields: PersonalField[]) => mutate({ path: { ...context, ltiInstallationId: installation.id }, body: { releasedFields } });

  return (
    <div className="flex flex-col gap-2">
      <span className="group-label text-xs">{t('c:released_fields')}</span>
      {installation.requestedFields.map((field) => {
        const released = installation.releasedFields.includes(field);
        const onChange = () =>
          update(released ? installation.releasedFields.filter((kept) => kept !== field) : [...installation.releasedFields, field]);
        return <ConsentRow key={field} label={t(fieldLabels[field])} on={released} offLabel="c:share" disabled={isPending} onChange={onChange} />;
      })}
      <p className="text-muted-foreground text-sm">{t('c:released_fields.text')}</p>
    </div>
  );
}

function InstallationApiAccess({ installation, context }: { installation: LtiInstallation; context: QueryOrgContext }) {
  const { t } = useTranslation();
  const { mutate, isPending } = useUpdateLtiInstallationMutation();

  const update = (grantedScopes: RequestedScope[]) => mutate({ path: { ...context, ltiInstallationId: installation.id }, body: { grantedScopes } });
  const grant = (scope: RequestedScope) => update([...installation.grantedScopes, scope]);
  const withdraw = (scope: RequestedScope) => update(installation.grantedScopes.filter((granted) => granted !== scope));

  const openWithdrawConfirm = (event: MouseEvent<HTMLButtonElement>, scope: RequestedScope) =>
    openConfirm(event.currentTarget, {
      id: `withdraw-lti-scope-${installation.id}-${scope}`,
      title: <NamedText i18nKey="c:confirm.withdraw_api_access" name={installation.name} />,
      label: 'c:withdraw',
      variant: 'destructive',
      icon: XIcon,
      onConfirm: () => withdraw(scope),
    });

  return (
    <div className="flex flex-col gap-2">
      <span className="group-label text-xs">{t('c:api_access')}</span>
      {installation.requestedScopes.map((scope) => {
        const granted = installation.grantedScopes.includes(scope);
        const onChange = (event: MouseEvent<HTMLButtonElement>) => (granted ? openWithdrawConfirm(event, scope) : grant(scope));
        return <ConsentRow key={scope} label={ltiScopeLabel(t, scope)} on={granted} offLabel="c:grant" disabled={isPending} onChange={onChange} />;
      })}
      <p className="text-muted-foreground text-sm">{t('c:api_access.text')}</p>
    </div>
  );
}

/** Withdrawing a channel type names how many tabs of that type stop opening. */
function InstallationChannelTypes({ installation, context }: { installation: LtiInstallation; context: QueryOrgContext }) {
  const { t } = useTranslation();
  const { mutate, isPending } = useUpdateLtiInstallationMutation();
  const { data } = useQuery(ltiInstallationTabsQueryOptions(context, installation.id));

  const update = (channelTypes: TabChannelType[]) => mutate({ path: { ...context, ltiInstallationId: installation.id }, body: { channelTypes } });

  const tabs = data?.results ?? [];

  const openWithdrawConfirm = (event: MouseEvent<HTMLButtonElement>, channelType: TabChannelType) => {
    const count = tabs.filter((tab) => !tab.refusal && tab.channelType === channelType).length;
    const i18nKey =
      count > 1
        ? 'c:confirm.withdraw_lti_channel_type_tab_counted'
        : count
          ? 'c:confirm.withdraw_lti_channel_type_tab'
          : 'c:confirm.withdraw_lti_channel_type';
    return openConfirm(event.currentTarget, {
      id: `withdraw-lti-channel-type-${installation.id}-${channelType}`,
      title: <NamedText i18nKey={i18nKey} name={installation.name} values={{ resource: t(`c:${channelType}`), count }} />,
      label: 'c:withdraw',
      variant: 'destructive',
      icon: XIcon,
      onConfirm: () => update(installation.channelTypes.filter((allowed) => allowed !== channelType)),
    });
  };

  const openAllowConfirm = (event: MouseEvent<HTMLButtonElement>, channelType: TabChannelType) =>
    openConfirm(event.currentTarget, {
      id: `allow-lti-channel-type-${installation.id}-${channelType}`,
      title: <NamedText i18nKey="c:confirm.allow_lti_channel_type" name={installation.name} values={{ resource: t(`c:${channelType}`) }} />,
      label: 'c:allow',
      icon: CheckIcon,
      onConfirm: () => update([...installation.channelTypes, channelType]),
    });

  return (
    <div className="flex flex-col gap-2">
      <span className="group-label text-xs">{t('c:lti_tab_channel_types')}</span>
      {tabChannelTypes.map((channelType) => {
        const allowed = installation.channelTypes.includes(channelType);
        const onChange = (event: MouseEvent<HTMLButtonElement>) =>
          allowed ? openWithdrawConfirm(event, channelType) : openAllowConfirm(event, channelType);
        return (
          <ConsentRow key={channelType} label={t(`c:${channelType}`)} on={allowed} offLabel="c:allow" disabled={isPending} onChange={onChange} />
        );
      })}
      {!installation.channelTypes.length && (
        <p className="text-sm">{t(tabs.length ? 'c:lti_tab_channel_types.none_closed' : 'c:lti_tab_channel_types.none')}</p>
      )}
      <p className="text-muted-foreground text-sm">{t('c:lti_tab_channel_types.text')}</p>
    </div>
  );
}

function DeletedTabs({ tabs }: { tabs: LtiInstallationTab[] }) {
  const { t } = useTranslation();
  if (!tabs.length) return <p>{t('c:lti_tool_delete.no_tabs')}</p>;
  if (tabs.length === 1)
    return (
      <p>
        <NamedText i18nKey="c:lti_tool_delete.tab" name={tabs[0].channelName} />
      </p>
    );
  return (
    <div className="flex flex-col gap-2">
      <p>{t('c:lti_tool_delete.tab_counted', { count: tabs.length })}</p>
      <ul className="flex flex-col gap-1">
        {tabs.map((tab) => (
          <li key={tab.id} className="flex min-w-0 items-baseline gap-2">
            <span className="min-w-0 truncate font-medium">{tab.channelName}</span>
            <span className="text-muted-foreground">{t(`c:${tab.channelType}`)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Deleting an LTI tool takes along its tabs and what it was shared or granted. */
function DeleteLtiToolForm({ installation, context }: { installation: LtiInstallation; context: QueryOrgContext }) {
  const { t } = useTranslation();
  const { data } = useQuery(ltiInstallationTabsQueryOptions(context, installation.id));
  const { mutate: remove, isPending } = useDeleteLtiInstallationMutation();
  const close = () => dialoger.getState().remove(deleteDialogId(installation));

  return (
    <div className="flex flex-col gap-4 text-sm">
      {data && <DeletedTabs tabs={data.results} />}
      {(installation.releasedFields.length > 0 || installation.grantedScopes.length > 0) && <p>{t('c:lti_tool_delete.access')}</p>}
      <DeleteForm
        resource="c:lti_tool"
        pending={isPending}
        onCancel={close}
        onDelete={() =>
          remove(
            { path: { ...context, ltiInstallationId: installation.id } },
            {
              onSuccess: () => {
                close();
                toaster.success(t('c:success.delete_resource', { resource: t('c:lti_tool') }));
              },
            },
          )
        }
      />
    </div>
  );
}

export function LtiInstallationTile({ installation, organization }: { installation: LtiInstallation; organization: EnrichedOrganization }) {
  const { t } = useTranslation();
  const approveRef = useRef<HTMLButtonElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const { mutate: reject } = useDeleteLtiInstallationMutation();
  const { mutate: setStatus, isPending: settingStatus } = useSetLtiInstallationStatusMutation();
  const context = { tenantId: organization.tenantId, organizationId: organization.id };
  const isPending = installation.status === 'pending';
  const pages = ltiToolPages(t, installation);

  const openApproveDialog = () =>
    dialoger.getState().create(<ApproveLtiToolDialog installation={installation} context={context} />, {
      id: approveDialogId(installation),
      triggerRef: approveRef,
      className: 'md:max-w-xl',
      title: <NamedText i18nKey="c:confirm.approve_lti_tool" name={installation.name} />,
    });

  const openRejectConfirm = (event: MouseEvent<HTMLButtonElement>) =>
    openConfirm(event.currentTarget, {
      id: `reject-lti-tool-${installation.id}`,
      title: <NamedText i18nKey="c:confirm.reject_lti_tool" name={installation.name} />,
      label: 'c:reject',
      variant: 'destructive',
      icon: XIcon,
      onConfirm: () =>
        reject(
          { path: { ...context, ltiInstallationId: installation.id } },
          { onSuccess: () => toaster.success(t('c:success.reject_lti_tool', { name: installation.name })) },
        ),
    });

  const toggleStatus = (event: MouseEvent<HTMLButtonElement>) => {
    const status = installation.status === 'active' ? 'disabled' : 'active';
    const setTo = () => setStatus({ path: { ...context, serviceAccountId: installation.id }, body: { status } });
    if (status === 'disabled') return setTo();
    openConfirm(event.currentTarget, {
      id: `enable-lti-tool-${installation.id}`,
      title: <NamedText i18nKey="c:confirm.enable_lti_tool" name={installation.name} />,
      label: 'c:enable',
      icon: CheckIcon,
      onConfirm: setTo,
    });
  };

  const openDeleteDialog = () =>
    dialoger.getState().create(<DeleteLtiToolForm installation={installation} context={context} />, {
      id: deleteDialogId(installation),
      triggerRef: deleteRef,
      className: 'md:max-w-xl',
      title: t('c:delete_resource', { resource: t('c:lti_tool') }),
      description: <NamedText i18nKey="c:confirm.delete_lti_tool" name={installation.name} />,
    });

  return (
    <ExpandableTile
      value={installation.id}
      icon={<BlocksIcon />}
      title={installation.name}
      badges={<LtiToolOrigin createdAt={installation.createdAt} />}
      status={{ tone: statusTones[installation.status], label: t(statusLabels[installation.status]) }}
      meta={installation.launchOrigins.map((origin) => new URL(origin).host).join(', ')}
      lead={
        !isPending && (
          <>
            <InstallationTabs installation={installation} context={context} />
            <InstallationChannelTypes installation={installation} context={context} />
            {installation.requestedFields.length > 0 && <InstallationReleasedFields installation={installation} context={context} />}
            {installation.requestedScopes.length > 0 && <InstallationApiAccess installation={installation} context={context} />}
          </>
        )
      }
      details={
        <>
          {installation.description && (
            <ExpandableTileDetail label={t('c:description')} wide>
              {installation.description}
            </ExpandableTileDetail>
          )}
          <ExpandableTileDetail label={t('c:launch_origins')} wide>
            {installation.launchOrigins.join(', ')}
          </ExpandableTileDetail>
          <ExpandableTileDetail label={t('c:key_set_origin')} wide>
            {installation.keySetOrigin}
          </ExpandableTileDetail>
          {pages.length > 0 && (
            <ExpandableTileDetail label={t('c:lti_tool_pages')}>
              <LtiToolPageLinks pages={pages} />
            </ExpandableTileDetail>
          )}
          <ExpandableTileDetail label={t('c:asks_for')}>
            <FieldList fields={installation.requestedFields} />
          </ExpandableTileDetail>
        </>
      }
      actions={
        isPending ? (
          <>
            <Button ref={approveRef} size="sm" className="max-sm:w-full" onClick={openApproveDialog}>
              <CheckIcon />
              {t('c:approve')}
            </Button>
            <Button variant="secondary" size="sm" className="max-sm:w-full" onClick={openRejectConfirm}>
              <XIcon />
              {t('c:reject')}
            </Button>
          </>
        ) : (
          <>
            <Button variant="secondary" size="sm" className="max-sm:w-full" loading={settingStatus} onClick={toggleStatus}>
              {installation.status === 'active' ? <PowerOffIcon /> : <PowerIcon />}
              {t(installation.status === 'active' ? 'c:disable' : 'c:enable')}
            </Button>
            <Button ref={deleteRef} variant="secondary" size="sm" className="max-sm:w-full" onClick={openDeleteDialog}>
              <TrashIcon />
              {t('c:delete')}
            </Button>
          </>
        )
      }
    />
  );
}
