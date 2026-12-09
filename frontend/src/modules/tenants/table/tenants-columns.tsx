import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import i18n from 'i18next';
import { Link2OffIcon, UserRoundPlusIcon } from 'lucide-react';
import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import type { Tenant } from 'sdk';
import { isAuthMethodEnabled } from 'shared';
import { CopyChip } from '~/modules/common/copy-chip';
import { enumSelectEditorOptions, RenderEnumSelect } from '~/modules/common/data-grid/cell-renderers';
import { CheckboxColumn } from '~/modules/common/data-table/checkbox-column';
import { CellLabel, dateColumn } from '~/modules/common/data-table/columns';
import type { ColumnOrColumnGroup } from '~/modules/common/data-table/types';
import { useColumnVisibility } from '~/modules/common/data-table/use-column-visibility';
import { EntityAvatar } from '~/modules/common/entity-avatar';
import { HighlightText } from '~/modules/common/match-highlight/highlight-text';
import { NamedText } from '~/modules/common/named-text';
import { sheeter, type TriggerRef } from '~/modules/common/sheeter/use-sheeter';
import { ToolCard } from '~/modules/common/tool-card';
import { findMembership } from '~/modules/me/memberships-cache';
import { myMembershipsQueryOptions } from '~/modules/me/query';
import { ConnectionsCard } from '~/modules/tenants/connections/connections-card';
import { useJoinOrganizationMutation } from '~/modules/tenants/query';
import { statusOptions, UpdateTenantForm } from '~/modules/tenants/update-tenant-form';
import { Badge } from '~/modules/ui/badge';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

type BadgeVariant = ComponentProps<typeof Badge>['variant'];

const statusTextClasses: Record<Tenant['status'], string> = { active: 'text-success', suspended: 'text-warning', deleted: 'text-muted-foreground' };

const kindVariants: Record<Tenant['kind'], BadgeVariant> = { live: 'success', test: 'secondary', demo: 'warning' };

export const openUpdateTenantSheet = (tenant: Tenant, triggerRef: TriggerRef) => {
  const hasConnections = isAuthMethodEnabled('sso');

  sheeter.getState().create(
    <div className="container w-full">
      {/* The section's unsaved badge tracks the form whose `formContainerId` is the card's id */}
      <ToolCard label="c:general" unsaved id="update-tenant-general" className={hasConnections ? 'mb-4' : 'mb-20'}>
        <UpdateTenantForm tenant={tenant} />
      </ToolCard>
      {hasConnections && <ConnectionsCard tenant={tenant} className="mb-20" />}
    </div>,
    {
      id: 'update-tenant',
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

  const columns: ColumnOrColumnGroup<Tenant>[] = [
    CheckboxColumn,
    {
      key: 'id',
      name: t('c:id'),
      minBreakpoint: 'md',
      resizable: true,
      width: 100,
      renderCell: ({ row }) => <code className="text-xs">{row.id}</code>,
    },
    {
      key: 'name',
      name: t('c:name'),
      sortable: true,
      resizable: true,
      minWidth: 180,
      // Narrow enough on mobile for the three columns to fit a phone without sideways scroll.
      modes: { mobile: { minWidth: 120 } },
      renderCell: ({ row, tabIndex }) => (
        <Button variant="cell" size="cell" tabIndex={tabIndex} onClick={(event) => openUpdateTenantSheet(row, { current: event.currentTarget })}>
          <CellLabel className="font-medium">
            <HighlightText text={row.name || '-'} />
          </CellLabel>
        </Button>
      ),
    },
    {
      // One organization per tenant; on mobile only its avatar or join icon shows, and screen readers read its name.
      key: 'organization',
      name: t('c:organization'),
      resizable: true,
      minWidth: 200,
      modes: { mobile: { width: 56, minWidth: 56 } },
      headerCellClass: 'max-sm:*:sr-only',
      renderCell: ({ row, tabIndex }) => {
        const org = row.organization;
        if (!org) {
          return (
            <Badge soft>
              <Link2OffIcon className="sm:hidden" />
              <span className="max-sm:sr-only">{t('c:not_linked')}</span>
            </Badge>
          );
        }
        if (!findMembership(myMemberships?.results ?? [], org.id)) {
          // A tenant that serves no one refuses the join.
          const joinable = !!myMemberships && row.status === 'active';
          return (
            <span className="flex h-full items-center gap-2">
              <EntityAvatar entity={org} className={cn('size-8', joinable && 'max-sm:hidden')} />
              <span className="truncate max-sm:sr-only">{org.name || '-'}</span>
              {joinable && (
                <Button
                  variant="cell"
                  size="cell"
                  className="w-auto shrink-0"
                  tabIndex={tabIndex}
                  loading={join.isPending && join.variables.body.organizationId === org.id}
                  onClick={() => join.mutate({ body: { organizationId: org.id } })}
                >
                  <UserRoundPlusIcon className="size-4" />
                  <CellLabel className="max-sm:sr-only">{t('c:join')}</CellLabel>
                </Button>
              )}
            </span>
          );
        }
        return (
          <Button
            variant="cell"
            size="cell"
            render={
              <Link
                to="/$tenantId/$organizationSlug/organization/members"
                tabIndex={tabIndex}
                params={{ tenantId: row.id, organizationSlug: org.slug }}
              />
            }
          >
            <EntityAvatar entity={org} className="size-8" />
            <CellLabel className="max-sm:sr-only">{org.name || '-'}</CellLabel>
          </Button>
        );
      },
    },
    {
      key: 'status',
      name: t('c:status'),
      resizable: true,
      width: 100,
      editable: true,
      editorOptions: enumSelectEditorOptions,
      renderCell: ({ row }) => <span className={cn('font-medium', statusTextClasses[row.status])}>{t(`c:${row.status}`)}</span>,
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
      renderCell: ({ row }) => (
        <Badge variant={kindVariants[row.kind]} soft>
          {t(`c:${row.kind}`)}
        </Badge>
      ),
    },
    dateColumn('createdAt', { name: t('c:created_at') }),
    dateColumn('expiresAt', { name: t('c:expires_at'), sortable: false, hidden: true }),
  ];

  return useColumnVisibility(columns);
};
