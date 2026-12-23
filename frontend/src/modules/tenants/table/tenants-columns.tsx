// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import i18n from 'i18next';
import { ArrowUpRightIcon, CopyIcon, UserRoundPlusIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Tenant } from 'sdk';
import { isAuthMethodEnabled } from 'shared';
import { CopyRef } from '~/modules/common/copy-ref/copy-ref';
import { enumSelectEditorOptions, RenderEnumSelect } from '~/modules/common/data-grid/cell-renderers/render-enum-select';
import { checkboxColumn } from '~/modules/common/data-grid/checkbox-column';
import { CellLabel, dateColumn } from '~/modules/common/data-table/columns';
import type { TableColumn } from '~/modules/common/data-table/types';
import { useColumnVisibility } from '~/modules/common/data-table/use-column-visibility';
import { EntityAvatar } from '~/modules/common/entity-avatar';
import { HighlightText, MatchReason } from '~/modules/common/match-highlight/highlight-text';
import { NamedText } from '~/modules/common/named-text';
import type { TriggerRef } from '~/modules/common/overlay/trigger-focus';
import { sheeter, useSheeter } from '~/modules/common/sheeter/sheeter-store';
import { ToolCard } from '~/modules/common/tool-card';
import { findMembership } from '~/modules/me/memberships-cache';
import { myMembershipsQueryOptions } from '~/modules/me/query';
import { ConnectionsCard } from '~/modules/tenants/connections/connections-card';
import { CopyChip } from '~/modules/tenants/copy-chip';
import { useJoinOrganizationMutation } from '~/modules/tenants/query';
import { TenantKindBadge } from '~/modules/tenants/tenant-kind';
import { TenantStatus, tenantStatuses } from '~/modules/tenants/tenant-status';
import { UpdateTenantForm, updateTenantFormId } from '~/modules/tenants/update-tenant-form';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

const sheetIdPrefix = 'update-tenant-';

/** The tenant whose edit sheet is open, which its table marks as the current row. */
export const useEditingTenantId = () =>
  useSheeter((state) => {
    const sheet = state.sheets.find(({ id, open }) => open && id.startsWith(sheetIdPrefix));
    return sheet ? sheet.id.slice(sheetIdPrefix.length) : null;
  });

export const openUpdateTenantSheet = (tenant: Tenant, triggerRef: TriggerRef) => {
  const hasConnections = isAuthMethodEnabled('sso');

  sheeter.getState().create(
    <div className="container w-full">
      <ToolCard title="c:general" formId={updateTenantFormId(tenant.id)} className={hasConnections ? 'mb-4' : 'mb-20'}>
        <UpdateTenantForm tenant={tenant} />
      </ToolCard>
      {hasConnections && <ConnectionsCard tenant={tenant} className="mb-20" />}
    </div>,
    {
      id: `${sheetIdPrefix}${tenant.id}`,
      triggerRef,
      side: 'right',
      title: i18n.t('c:edit_resource', { resource: i18n.t('c:tenant') }),
      titleAside: <CopyChip value={tenant.id} />,
      description: tenant.organization ? (
        <NamedText i18nKey="c:update_tenant.text" name={tenant.organization.name} />
      ) : (
        <NamedText i18nKey="c:update_tenant_no_organization.text" />
      ),
    },
  );
};

export const useColumns = () => {
  const { t } = useTranslation();
  const { data: myMemberships } = useQuery(myMembershipsQueryOptions());
  const join = useJoinOrganizationMutation();

  const columns: TableColumn<Tenant>[] = [
    checkboxColumn(),
    {
      // A tenant is named by the organization it holds.
      key: 'organization',
      name: t('c:organization'),
      sortable: true,
      resizable: true,
      minWidth: 200,
      renderCell: ({ row, tabIndex }) => (
        <Button
          variant="cell"
          size="cell"
          className="font-medium"
          tabIndex={tabIndex}
          onClick={(event) => openUpdateTenantSheet(row, { current: event.currentTarget })}
        >
          {row.organization ? (
            <EntityAvatar entity={row.organization} className="size-8" />
          ) : (
            <span className="size-8 shrink-0 rounded-md border border-dashed" />
          )}
          <span className="min-w-0 text-start">
            <CellLabel className={cn('block', !row.organization && 'text-muted-foreground')}>
              {row.organization ? <HighlightText text={row.organization.name} /> : t('c:no_organization_held')}
            </CellLabel>
            <MatchReason text={row.id} shownText={row.organization?.name ?? ''} />
          </span>
        </Button>
      ),
    },
    {
      key: 'id',
      name: t('c:id'),
      minBreakpoint: 'md',
      width: 96,
      renderCell: ({ row, tabIndex }) => (
        <CopyRef label={row.id} hint={t('c:copy')} icon={CopyIcon} copy={() => row.id} tabIndex={tabIndex}>
          <HighlightText text={row.id} />
        </CopyRef>
      ),
    },
    {
      // One action per row: join an organization or open one you are in; on mobile only its icon shows.
      key: 'access',
      name: t('c:access'),
      width: 110,
      modes: { mobile: { width: 56, minWidth: 56 } },
      headerCellClass: 'max-sm:*:sr-only',
      renderCell: ({ row, tabIndex }) => {
        const org = row.organization;
        // A tenant that serves no one admits no member and refuses the join.
        if (!org || row.status !== 'active' || !myMemberships) return null;
        if (findMembership(myMemberships.results, org.id)) {
          return (
            <Button
              variant="outline"
              size="xs"
              tabIndex={tabIndex}
              render={<Link to="/$tenantId/$organizationSlug/organization" params={{ tenantId: row.id, organizationSlug: org.slug }} />}
            >
              <ArrowUpRightIcon className="size-4" />
              <span className="max-sm:sr-only">{t('c:open')}</span>
            </Button>
          );
        }
        return (
          <Button
            variant="outline"
            size="xs"
            tabIndex={tabIndex}
            loading={join.isPending && join.variables.body.organizationId === org.id}
            onClick={() => join.mutate({ body: { organizationId: org.id } })}
          >
            <UserRoundPlusIcon className="size-4" />
            <span className="max-sm:sr-only">{t('c:join')}</span>
          </Button>
        );
      },
    },
    {
      key: 'status',
      name: t('c:status'),
      minBreakpoint: 'sm',
      resizable: true,
      width: 120,
      editable: true,
      editorOptions: enumSelectEditorOptions,
      renderCell: ({ row }) => <TenantStatus status={row.status} />,
      renderEditCell: (props) => (
        <RenderEnumSelect
          {...props}
          options={tenantStatuses}
          currentValue={props.row.status}
          setValue={(row, status) => ({ ...row, status })}
          renderOption={(status) => <TenantStatus status={status} />}
        />
      ),
    },
    {
      key: 'kind',
      name: t('c:kind'),
      minBreakpoint: 'md',
      width: 100,
      renderCell: ({ row }) => <TenantKindBadge kind={row.kind} />,
    },
    dateColumn('createdAt', { name: t('c:created_at') }),
    dateColumn('expiresAt', { name: t('c:expires_at'), sortable: false, hidden: true }),
  ];

  return useColumnVisibility(columns);
};
