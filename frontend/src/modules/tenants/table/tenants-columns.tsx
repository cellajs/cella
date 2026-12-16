// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import i18n from 'i18next';
import { ArrowUpRightIcon, UserRoundPlusIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Tenant } from 'sdk';
import { isAuthMethodEnabled } from 'shared';
import { enumSelectEditorOptions, RenderEnumSelect } from '~/modules/common/data-grid/cell-renderers/render-enum-select';
import { checkboxColumn } from '~/modules/common/data-grid/checkbox-column';
import { CellLabel, dateColumn } from '~/modules/common/data-table/columns';
import type { TableColumn } from '~/modules/common/data-table/types';
import { useColumnVisibility } from '~/modules/common/data-table/use-column-visibility';
import { EntityAvatar } from '~/modules/common/entity-avatar';
import { HighlightText } from '~/modules/common/match-highlight/highlight-text';
import { NamedText } from '~/modules/common/named-text';
import type { TriggerRef } from '~/modules/common/overlay/trigger-focus';
import { sheeter } from '~/modules/common/sheeter/sheeter-store';
import { StatusDot, type StatusDotVariant } from '~/modules/common/status-dot';
import { ToolCard } from '~/modules/common/tool-card';
import { findMembership } from '~/modules/me/memberships-cache';
import { myMembershipsQueryOptions } from '~/modules/me/query';
import { ConnectionsCard } from '~/modules/tenants/connections/connections-card';
import { CopyChip } from '~/modules/tenants/copy-chip';
import { useJoinOrganizationMutation } from '~/modules/tenants/query';
import { statusOptions, UpdateTenantForm, updateTenantFormId } from '~/modules/tenants/update-tenant-form';
import { Badge } from '~/modules/ui/badge';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

const statusDots: Record<Tenant['status'], StatusDotVariant> = { active: 'success', suspended: 'warning', deleted: 'muted' };

/** A demo shows as a badge; the other kinds as text, a test tenant's faded. */
const kindTextClasses: Record<Exclude<Tenant['kind'], 'demo'>, string> = { live: 'text-foreground', test: 'text-muted-foreground' };

function TenantStatus({ status, className }: { status: Tenant['status']; className?: string }) {
  const { t } = useTranslation();
  return (
    <span className={cn('flex items-center gap-2', status === 'deleted' && 'text-muted-foreground', className)}>
      <StatusDot variant={statusDots[status]} pulse={false} />
      {t(`c:${status}`)}
    </span>
  );
}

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
      id: `update-tenant-${tenant.id}`,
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
      // A tenant is named by the organization it holds; on mobile its status takes the id's line.
      key: 'organization',
      name: t('c:organization'),
      sortable: true,
      resizable: true,
      minWidth: 240,
      renderCell: ({ row, tabIndex }) => (
        <Button variant="cell" size="cell" tabIndex={tabIndex} onClick={(event) => openUpdateTenantSheet(row, { current: event.currentTarget })}>
          {row.organization ? (
            <EntityAvatar entity={row.organization} className="size-8" />
          ) : (
            <span className="size-8 shrink-0 rounded-md border border-dashed" />
          )}
          <span className="min-w-0 text-start">
            <CellLabel className={cn('block font-medium', !row.organization && 'text-muted-foreground')}>
              {row.organization ? <HighlightText text={row.organization.name} /> : t('c:no_organization_held')}
            </CellLabel>
            <code className="text-muted-foreground block truncate text-xs max-sm:hidden">
              <HighlightText text={row.id} />
            </code>
            <TenantStatus status={row.status} className="text-muted-foreground text-xs sm:hidden" />
          </span>
        </Button>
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
          options={statusOptions}
          currentValue={props.row.status}
          setValue={(row, status) => ({ ...row, status })}
          renderOption={(status) => t(`c:${status}`)}
        />
      ),
    },
    {
      key: 'kind',
      name: t('c:kind'),
      minBreakpoint: 'md',
      width: 100,
      renderCell: ({ row }) =>
        row.kind === 'demo' ? (
          <Badge variant="outline">{t('c:demo')}</Badge>
        ) : (
          <span className={kindTextClasses[row.kind]}>{t(`c:${row.kind}`)}</span>
        ),
    },
    dateColumn('createdAt', { name: t('c:created_at') }),
    dateColumn('expiresAt', { name: t('c:expires_at'), sortable: false, hidden: true }),
  ];

  return useColumnVisibility(columns);
};
