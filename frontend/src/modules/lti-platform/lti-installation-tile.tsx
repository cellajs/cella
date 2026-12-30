// review:unreviewed

import type { TFunction } from 'i18next';
import { BlocksIcon, CheckIcon, PowerIcon, PowerOffIcon, TrashIcon, XIcon } from 'lucide-react';
import { type MouseEvent, type ReactNode, useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { LtiInstallation } from 'sdk';
import { zUpdateLtiInstallationBody } from 'sdk/zod.gen';
import { DeleteForm } from '~/modules/common/confirm/delete-form';
import { openConfirm } from '~/modules/common/confirm/open-confirm';
import { dialoger } from '~/modules/common/dialoger/dialoger-store';
import { ExpandableTile, ExpandableTileDetail, TileSection } from '~/modules/common/expandable-tile';
import { FormActions } from '~/modules/common/form-fields/form-actions';
import { NamedText } from '~/modules/common/named-text';
import { useOverlayClose } from '~/modules/common/overlay/overlay-close';
import { scopeLabel } from '~/modules/common/scope-badges';
import type { StatusDotVariant } from '~/modules/common/status-dot';
import { toaster } from '~/modules/common/toaster/toaster';
import { launchHosts } from '~/modules/lti-platform/lti-tabs';
import {
  useApproveLtiInstallationMutation,
  useDeleteLtiInstallationMutation,
  useSetLtiInstallationStatusMutation,
  useUpdateLtiInstallationMutation,
} from '~/modules/lti-platform/query';
import type { EnrichedOrganization } from '~/modules/organization/types';
import { Button } from '~/modules/ui/button';
import { Switch } from '~/modules/ui/switch';
import { TileWriterDetail, TileWriterDetails } from '~/modules/user/tile-writer-details';
import type { QueryOrgContext } from '~/query/types';

type PersonalField = LtiInstallation['requestedFields'][number];

type RequestedScope = LtiInstallation['requestedScopes'][number];

/** Channel types that hold LTI tabs in this app. */
const tabChannelTypes = zUpdateLtiInstallationBody.shape.channelTypes.unwrap().element.options;

const fieldLabels = { name: 'c:name', email: 'c:email', picture: 'c:profile_picture' } as const satisfies Record<PersonalField, string>;

const statusVariants = { pending: 'warning', active: 'info', disabled: 'muted' } as const satisfies Record<
  LtiInstallation['status'],
  StatusDotVariant
>;

const statusLabels = { pending: 'c:waiting_for_approval', active: 'c:active', disabled: 'c:disabled' } as const;

const totalTabs = ({ tabCounts }: LtiInstallation) => tabCounts.reduce((total, { count }) => total + count, 0);

const ltiToolPages = (t: TFunction, { clientUri, tosUri, policyUri }: LtiInstallation) =>
  [
    { href: clientUri, label: t('c:home_page') },
    { href: tosUri, label: t('c:terms_of_use') },
    { href: policyUri, label: t('c:privacy_policy') },
  ].flatMap(({ href, label }) => (href ? [{ href, label }] : []));

/** `member:read` gets its own label: the LTI tool reads people only in contexts where it has a tab that opens. */
const ltiScopeLabel = (t: TFunction, scope: RequestedScope) => (scope === 'member:read' ? t('c:lti_scope_member_read') : scopeLabel(t, scope));

const toggled = <T,>(values: T[], value: T) => (values.includes(value) ? values.filter((kept) => kept !== value) : [...values, value]);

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
  const tabCount = totalTabs(installation);
  const hosts = launchHosts(installation.launchOrigins);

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
      title: t('c:delete_resource', { resource: t('c:app') }),
      description: <NamedText i18nKey="c:confirm.delete_lti_tool" name={installation.name} />,
    });

  return (
    <ExpandableTile
      value={installation.id}
      icon={<BlocksIcon />}
      title={installation.name}
      status={{ variant: statusVariants[installation.status], label: t(statusLabels[installation.status]) }}
      meta={tabCount ? `${t('c:resource_count', { count: tabCount, resource: t('c:page', { count: tabCount }) })} · ${hosts}` : hosts}
      details={
        <>
          {installation.description && (
            <ExpandableTileDetail label={t('c:description')} wide>
              {installation.description}
            </ExpandableTileDetail>
          )}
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
          <TileWriterDetails byLabel={t('c:created_by')} by={installation.createdBy} atLabel={t('c:created_at')} at={installation.createdAt} />
          <TileWriterDetail label={t('c:approved_by')} writer={installation.approvedBy} />
          <TileWriterDetails byLabel={t('c:disabled_by')} by={installation.disabledBy} atLabel={t('c:disabled')} at={installation.disabledAt} />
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
                  {installation.requestedFields.length > 0 && <InstallationReleasedFields installation={installation} context={context} />}
                  {installation.requestedScopes.length > 0 && <InstallationApiAccess installation={installation} context={context} />}
                </>
              ),
            }
      }
    />
  );
}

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

function FieldList({ fields }: { fields: PersonalField[] }) {
  const { t } = useTranslation();
  if (!fields.length) return t('c:no_personal_fields');
  return fields.map((field) => t(fieldLabels[field])).join(', ');
}

/** Deleting an LTI tool takes along its tabs and what it was shared or granted. */
function DeleteLtiToolForm({ installation, context }: { installation: LtiInstallation; context: QueryOrgContext }) {
  const { t, i18n } = useTranslation();
  const overlay = useOverlayClose();
  const count = totalTabs(installation);
  const { mutate: remove, isPending } = useDeleteLtiInstallationMutation();

  return (
    <div className="flex flex-col gap-4 text-sm">
      <p>{count ? t('c:lti_tool_delete.tabs', { count }) : t('c:lti_tool_delete.no_tabs')}</p>
      {count > 1 && (
        <ul className="flex flex-col rounded-md border">
          {installation.tabCounts.map((counted) => (
            <li key={counted.channelType} className="flex justify-between gap-4 px-3 py-2 not-last:border-b">
              {t(`c:${counted.channelType}`, { count: counted.count })}
              <span className="text-muted-foreground tabular-nums">{counted.count.toLocaleString(i18n.language)}</span>
            </li>
          ))}
        </ul>
      )}
      {(installation.releasedFields.length > 0 || installation.grantedScopes.length > 0) && <p>{t('c:lti_tool_delete.access')}</p>}
      <DeleteForm
        resource="c:app"
        loading={isPending}
        onConfirm={() =>
          remove(
            { path: { ...context, ltiInstallationId: installation.id } },
            {
              onSuccess: () => {
                overlay?.close();
                toaster.success(t('c:success.delete_resource', { resource: t('c:app') }));
              },
            },
          )
        }
      />
    </div>
  );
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

type TabChannelType = LtiInstallation['channelTypes'][number];

/** Withdrawing a channel type states how many tabs stay closed. */
function InstallationChannelTypes({ installation, context }: { installation: LtiInstallation; context: QueryOrgContext }) {
  const { t } = useTranslation();
  const { mutate, isPending, variables } = useUpdateLtiInstallationMutation();
  const channelTypes = (isPending && variables.body.channelTypes) || installation.channelTypes;

  const toggle = (channelType: TabChannelType) =>
    mutate({ path: { ...context, ltiInstallationId: installation.id }, body: { channelTypes: toggled(channelTypes, channelType) } });

  const tabCount = (channelType: TabChannelType) => installation.tabCounts.find((counted) => counted.channelType === channelType)?.count ?? 0;

  const openWithdrawConfirm = (trigger: HTMLElement, channelType: TabChannelType) => {
    const count = tabCount(channelType);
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
    <TileSection title={t('c:lti_tab_channel_types')} help={t('c:lti_tab_channel_types.text')}>
      <SettingsRows>
        {tabChannelTypes.map((channelType) => {
          const allowed = channelTypes.includes(channelType);
          const count = tabCount(channelType);
          return (
            <ConsentRow
              key={channelType}
              label={t(`c:${channelType}`)}
              note={count > 0 ? t(allowed && installation.status === 'active' ? 'c:tab_count' : 'c:tab_count_closed', { count }) : undefined}
              on={allowed}
              disabled={isPending}
              onChange={(trigger) => (allowed ? openWithdrawConfirm(trigger, channelType) : openAllowConfirm(trigger, channelType))}
            />
          );
        })}
      </SettingsRows>
      {!channelTypes.length && (
        <p className="text-muted-foreground text-sm">
          {t(totalTabs(installation) ? 'c:lti_tab_channel_types.none_closed' : 'c:lti_tab_channel_types.none')}
        </p>
      )}
    </TileSection>
  );
}

function SettingsRows({ children }: { children: ReactNode }) {
  return <div className="flex flex-col rounded-md border text-sm">{children}</div>;
}

interface ConsentRowProps {
  label: string;
  /** Muted, beside the switch. */
  note?: string;
  on: boolean;
  disabled: boolean;
  /** Gets the switch, where a confirmation opens. */
  onChange: (trigger: HTMLElement) => void;
}

/** One consent the organization gives an LTI tool: a field shared, an access scope or a channel type allowed. */
function ConsentRow({ label, note, on, disabled, onChange }: ConsentRowProps) {
  const switchId = useId();
  const switchRef = useRef<HTMLElement>(null);

  return (
    <label htmlFor={switchId} className="flex min-h-11 items-center gap-4 px-3 py-1.5 not-last:border-b">
      <span className="flex min-w-0 grow flex-wrap gap-x-4">
        {label}
        {note && <span className="text-muted-foreground sm:ml-auto">{note}</span>}
      </span>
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

/** Only a released field is sent with the LTI tool's launches and member rows. */
function InstallationReleasedFields({ installation, context }: { installation: LtiInstallation; context: QueryOrgContext }) {
  const { t } = useTranslation();
  const { mutate, isPending, variables } = useUpdateLtiInstallationMutation();
  const releasedFields = (isPending && variables.body.releasedFields) || installation.releasedFields;

  const toggle = (field: PersonalField) =>
    mutate({ path: { ...context, ltiInstallationId: installation.id }, body: { releasedFields: toggled(releasedFields, field) } });

  return (
    <TileSection title={t('c:released_fields')} help={t('c:released_fields.text')}>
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
    </TileSection>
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
    <TileSection title={t('c:api_access')} help={t('c:api_access.text')}>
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
    </TileSection>
  );
}
