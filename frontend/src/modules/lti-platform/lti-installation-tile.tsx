// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { TFunction } from 'i18next';
import { BlocksIcon, CheckIcon, PowerIcon, PowerOffIcon, TrashIcon, XIcon } from 'lucide-react';
import { type MouseEvent, type ReactNode, useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { ListLtiInstallationTabsResponse, LtiInstallation } from 'sdk';
import { zUpdateLtiInstallationBody } from 'sdk/zod.gen';
import { DeleteForm } from '~/modules/common/confirm/delete-form';
import { openConfirm } from '~/modules/common/confirm/open-confirm';
import { DateTooltip } from '~/modules/common/date-tooltip';
import { dialoger } from '~/modules/common/dialoger/dialoger-store';
import { ExpandableTile, ExpandableTileDetail } from '~/modules/common/expandable-tile';
import { FormActions } from '~/modules/common/form-fields/form-actions';
import { NamedText } from '~/modules/common/named-text';
import { useOverlayClose } from '~/modules/common/overlay/overlay-close';
import { scopeLabel } from '~/modules/common/scope-badges';
import type { StatusDotVariant } from '~/modules/common/status-dot';
import { toaster } from '~/modules/common/toaster/toaster';
import { type EntityRoute, getChannelPageRoute } from '~/modules/entities/channel-route';
import { launchHosts } from '~/modules/lti-platform/lti-tabs';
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
import { HelpText } from '~/modules/ui/help-toggle';
import { Switch } from '~/modules/ui/switch';
import type { QueryOrgContext } from '~/query/types';
import { dateShort } from '~/utils/format-date';

type PersonalField = LtiInstallation['requestedFields'][number];

type RequestedScope = LtiInstallation['requestedScopes'][number];

type TabChannelType = LtiInstallation['channelTypes'][number];

/** Channel types that hold LTI tabs in this app. */
const tabChannelTypes = zUpdateLtiInstallationBody.shape.channelTypes.unwrap().element.options;

const fieldLabels = { name: 'c:name', email: 'c:email', picture: 'c:profile_picture' } as const satisfies Record<PersonalField, string>;

const statusVariants = { pending: 'warning', active: 'info', disabled: 'muted' } as const satisfies Record<
  LtiInstallation['status'],
  StatusDotVariant
>;

const statusLabels = { pending: 'c:waiting_for_approval', active: 'c:active', disabled: 'c:disabled' } as const;

type LtiInstallationTab = ListLtiInstallationTabsResponse['results'][number];

function FieldList({ fields }: { fields: PersonalField[] }) {
  const { t } = useTranslation();
  if (!fields.length) return t('c:no_personal_fields');
  return fields.map((field) => t(fieldLabels[field])).join(', ');
}

function Origins({ origins }: { origins: string[] }) {
  return (
    <span className="flex flex-col break-all">
      {origins.map((origin) => (
        <span key={origin}>{origin}</span>
      ))}
    </span>
  );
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

/** `member:read` gets its own label: the LTI tool reads people only in contexts where it has a tab that opens. */
const ltiScopeLabel = (t: TFunction, scope: RequestedScope) => (scope === 'member:read' ? t('c:lti_scope_member_read') : scopeLabel(t, scope));

/** Shows what an approval trusts; the tile sets personal fields, access scopes and channel types after approval. */
function ApproveLtiToolDialog({ installation, context }: { installation: LtiInstallation; context: QueryOrgContext }) {
  const { t } = useTranslation();
  const overlay = useOverlayClose();
  const pages = ltiToolPages(t, installation);
  const { mutate: approve, isPending } = useApproveLtiInstallationMutation();

  const onApprove = () => approve({ path: { ...context, ltiInstallationId: installation.id } }, { onSuccess: () => overlay?.close() });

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

interface SettingsSectionProps {
  title: string;
  help: string;
  children: ReactNode;
}

function SettingsSection({ title, help, children }: SettingsSectionProps) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-2">
      <HelpText content={help}>
        <h4 id={titleId} className="text-sm font-medium">
          {title}
        </h4>
      </HelpText>
      {children}
    </section>
  );
}

function SettingsRows({ children }: { children: ReactNode }) {
  return <div className="flex flex-col rounded-md border text-sm">{children}</div>;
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
    <SettingsSection title={t('c:lti_tool_tabs')} help={t('c:lti_tool_tabs.text')}>
      {tabs.length > 0 && (
        <SettingsRows>
          {tabs.map((tab) => {
            const route: EntityRoute = getChannelPageRoute({ ...context, channelType: tab.channelType, channelId: tab.channelId });
            const closed = tab.enabled ? tab.blockReason && t(`error:${tab.blockReason}`) : t('c:lti_tab_off');
            return (
              <div key={tab.id} className="flex min-h-11 items-center gap-2 py-0.5 pr-0.5 pl-3 not-last:border-b">
                <div className="flex min-w-0 grow flex-wrap items-baseline gap-x-2 py-1.5">
                  <Link {...route} className="link-reveal max-w-full truncate font-medium">
                    {tab.channelName}
                  </Link>
                  <span className="text-muted-foreground">{t(`c:${tab.channelType}`)}</span>
                  {closed && <span className="text-muted-foreground">{closed}</span>}
                  <span className="text-muted-foreground max-sm:w-full sm:ml-auto">{t(`c:lti_audience.${tab.audience}`)}</span>
                </div>
                {tab.deletable && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="shrink-0"
                    aria-label={`${tab.channelName}: ${t('c:remove_resource', { resource: t('c:tab') })}`}
                    onClick={(event) => openRemoveConfirm(event, tab)}
                  >
                    <XIcon className="size-4" />
                  </Button>
                )}
              </div>
            );
          })}
        </SettingsRows>
      )}
      {data && !tabs.length && <p className="text-muted-foreground text-sm">{t('c:no_resource_yet', { resource: t('c:tabs') })}</p>}
    </SettingsSection>
  );
}

interface ConsentRowProps {
  label: string;
  on: boolean;
  disabled: boolean;
  /** Gets the switch, where a confirmation opens. */
  onChange: (trigger: HTMLElement) => void;
}

/** One consent the organization gives an LTI tool: a field shared, an access scope or a channel type allowed. */
function ConsentRow({ label, on, disabled, onChange }: ConsentRowProps) {
  const switchId = useId();
  const switchRef = useRef<HTMLElement>(null);

  return (
    <label htmlFor={switchId} className="flex min-h-11 items-center gap-4 px-3 py-1.5 not-last:border-b">
      <span className="min-w-0 grow">{label}</span>
      <Switch
        id={switchId}
        ref={switchRef}
        checked={on}
        disabled={disabled}
        onCheckedChange={() => switchRef.current && onChange(switchRef.current)}
      />
    </label>
  );
}

const toggled = <T,>(values: T[], value: T) => (values.includes(value) ? values.filter((kept) => kept !== value) : [...values, value]);

/** Only a released field is sent with the LTI tool's launches and member rows. */
function InstallationReleasedFields({ installation, context }: { installation: LtiInstallation; context: QueryOrgContext }) {
  const { t } = useTranslation();
  const { mutate, isPending, variables } = useUpdateLtiInstallationMutation();
  const releasedFields = (isPending && variables.body.releasedFields) || installation.releasedFields;

  const toggle = (field: PersonalField) =>
    mutate({ path: { ...context, ltiInstallationId: installation.id }, body: { releasedFields: toggled(releasedFields, field) } });

  return (
    <SettingsSection title={t('c:released_fields')} help={t('c:released_fields.text')}>
      <SettingsRows>
        {installation.requestedFields.map((field) => (
          <ConsentRow
            key={field}
            label={t(fieldLabels[field])}
            on={releasedFields.includes(field)}
            disabled={isPending}
            onChange={() => toggle(field)}
          />
        ))}
      </SettingsRows>
    </SettingsSection>
  );
}

function InstallationApiAccess({ installation, context }: { installation: LtiInstallation; context: QueryOrgContext }) {
  const { t } = useTranslation();
  const { mutate, isPending, variables } = useUpdateLtiInstallationMutation();
  const grantedScopes = (isPending && variables.body.grantedScopes) || installation.grantedScopes;

  const toggle = (scope: RequestedScope) =>
    mutate({ path: { ...context, ltiInstallationId: installation.id }, body: { grantedScopes: toggled(grantedScopes, scope) } });

  const openWithdrawConfirm = (trigger: HTMLElement, scope: RequestedScope) =>
    openConfirm(trigger, {
      id: `withdraw-lti-scope-${installation.id}-${scope}`,
      title: <NamedText i18nKey="c:confirm.withdraw_api_access" name={installation.name} />,
      label: 'c:revoke',
      variant: 'destructive',
      icon: XIcon,
      onConfirm: () => toggle(scope),
    });

  return (
    <SettingsSection title={t('c:api_access')} help={t('c:api_access.text')}>
      <SettingsRows>
        {installation.requestedScopes.map((scope) => {
          const granted = grantedScopes.includes(scope);
          return (
            <ConsentRow
              key={scope}
              label={ltiScopeLabel(t, scope)}
              on={granted}
              disabled={isPending}
              onChange={(trigger) => (granted ? openWithdrawConfirm(trigger, scope) : toggle(scope))}
            />
          );
        })}
      </SettingsRows>
    </SettingsSection>
  );
}

/** Withdrawing a channel type states how many tabs of that type stop opening. */
function InstallationChannelTypes({ installation, context }: { installation: LtiInstallation; context: QueryOrgContext }) {
  const { t } = useTranslation();
  const { mutate, isPending, variables } = useUpdateLtiInstallationMutation();
  const { data } = useQuery(ltiInstallationTabsQueryOptions(context, installation.id));
  const channelTypes = (isPending && variables.body.channelTypes) || installation.channelTypes;

  const toggle = (channelType: TabChannelType) =>
    mutate({ path: { ...context, ltiInstallationId: installation.id }, body: { channelTypes: toggled(channelTypes, channelType) } });

  const tabs = data?.results ?? [];

  const openWithdrawConfirm = (trigger: HTMLElement, channelType: TabChannelType) => {
    const count = tabs.filter((tab) => !tab.blockReason && tab.channelType === channelType).length;
    const i18nKey =
      count > 1
        ? 'c:confirm.withdraw_lti_channel_type_tab_counted'
        : count
          ? 'c:confirm.withdraw_lti_channel_type_tab'
          : 'c:confirm.withdraw_lti_channel_type';
    return openConfirm(trigger, {
      id: `withdraw-lti-channel-type-${installation.id}-${channelType}`,
      title: <NamedText i18nKey={i18nKey} name={installation.name} values={{ resource: t(`c:${channelType}`), count }} />,
      label: 'c:disallow',
      variant: 'destructive',
      icon: XIcon,
      onConfirm: () => toggle(channelType),
    });
  };

  const openAllowConfirm = (trigger: HTMLElement, channelType: TabChannelType) =>
    openConfirm(trigger, {
      id: `allow-lti-channel-type-${installation.id}-${channelType}`,
      title: <NamedText i18nKey="c:confirm.allow_lti_channel_type" name={installation.name} values={{ resource: t(`c:${channelType}`) }} />,
      label: 'c:allow',
      icon: CheckIcon,
      onConfirm: () => toggle(channelType),
    });

  return (
    <SettingsSection title={t('c:lti_tab_channel_types')} help={t('c:lti_tab_channel_types.text')}>
      <SettingsRows>
        {tabChannelTypes.map((channelType) => {
          const allowed = channelTypes.includes(channelType);
          return (
            <ConsentRow
              key={channelType}
              label={t(`c:${channelType}`)}
              on={allowed}
              disabled={isPending}
              onChange={(trigger) => (allowed ? openWithdrawConfirm(trigger, channelType) : openAllowConfirm(trigger, channelType))}
            />
          );
        })}
      </SettingsRows>
      {!channelTypes.length && (
        <p className="text-muted-foreground text-sm">{t(tabs.length ? 'c:lti_tab_channel_types.none_closed' : 'c:lti_tab_channel_types.none')}</p>
      )}
    </SettingsSection>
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
  const overlay = useOverlayClose();
  const { data } = useQuery(ltiInstallationTabsQueryOptions(context, installation.id));
  const { mutate: remove, isPending } = useDeleteLtiInstallationMutation();

  return (
    <div className="flex flex-col gap-4 text-sm">
      {data && <DeletedTabs tabs={data.results} />}
      {(installation.releasedFields.length > 0 || installation.grantedScopes.length > 0) && <p>{t('c:lti_tool_delete.access')}</p>}
      <DeleteForm
        resource="c:lti_tool"
        loading={isPending}
        onConfirm={() =>
          remove(
            { path: { ...context, ltiInstallationId: installation.id } },
            {
              onSuccess: () => {
                overlay?.close();
                toaster.success(t('c:success.delete_resource', { resource: t('c:lti_tool') }));
              },
            },
          )
        }
      />
    </div>
  );
}

interface LtiInstallationTileProps {
  installation: LtiInstallation;
  organization: EnrichedOrganization;
  open: boolean;
  onClose: () => void;
}

export function LtiInstallationTile({ installation, organization, open, onClose }: LtiInstallationTileProps) {
  const { t } = useTranslation();
  const approveRef = useRef<HTMLButtonElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const { mutate: deleteInstallation } = useDeleteLtiInstallationMutation();
  const { mutate: setStatus, isPending: settingStatus } = useSetLtiInstallationStatusMutation();
  const context = { organizationId: organization.id };
  const isPending = installation.status === 'pending';
  const pages = ltiToolPages(t, installation);

  const openApproveDialog = () =>
    dialoger.getState().create(<ApproveLtiToolDialog installation={installation} context={context} />, {
      id: `approve-lti-tool-${installation.id}`,
      triggerRef: approveRef,
      className: 'sm:max-w-xl',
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
        deleteInstallation(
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
      id: `delete-lti-tool-${installation.id}`,
      triggerRef: deleteRef,
      className: 'sm:max-w-xl',
      title: t('c:delete_resource', { resource: t('c:lti_tool') }),
      description: <NamedText i18nKey="c:confirm.delete_lti_tool" name={installation.name} />,
    });

  return (
    <ExpandableTile
      value={installation.id}
      icon={<BlocksIcon />}
      title={installation.name}
      status={{ variant: statusVariants[installation.status], label: t(statusLabels[installation.status]) }}
      meta={launchHosts(installation.launchOrigins)}
      details={
        <>
          {installation.description && (
            <ExpandableTileDetail label={t('c:description')} wide>
              {installation.description}
            </ExpandableTileDetail>
          )}
          <ExpandableTileDetail label={t('c:added')}>
            <DateTooltip date={installation.createdAt}>
              <span>{dateShort(installation.createdAt)}</span>
            </DateTooltip>
          </ExpandableTileDetail>
          <ExpandableTileDetail label={t('c:launch_origins')} wide="phone">
            <Origins origins={installation.launchOrigins} />
          </ExpandableTileDetail>
          <ExpandableTileDetail label={t('c:key_set_origin')} wide="phone">
            <Origins origins={[installation.keySetOrigin]} />
          </ExpandableTileDetail>
          {pages.length > 0 && (
            <ExpandableTileDetail label={t('c:lti_tool_pages')} wide>
              <LtiToolPageLinks pages={pages} />
            </ExpandableTileDetail>
          )}
          {/* Once approved, each field it asks for has a row in the settings */}
          {isPending && (
            <ExpandableTileDetail label={t('c:asks_for')}>
              <FieldList fields={installation.requestedFields} />
            </ExpandableTileDetail>
          )}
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
      settings={
        isPending
          ? undefined
          : {
              open,
              onClose,
              content: (
                <>
                  <InstallationChannelTypes installation={installation} context={context} />
                  <InstallationTabs installation={installation} context={context} />
                  {installation.requestedFields.length > 0 && <InstallationReleasedFields installation={installation} context={context} />}
                  {installation.requestedScopes.length > 0 && <InstallationApiAccess installation={installation} context={context} />}
                </>
              ),
            }
      }
    />
  );
}
