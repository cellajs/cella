import { MailboxIcon } from 'lucide-react';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { Tenant } from 'sdk';
import { TableBarButton } from '~/modules/common/data-table/table-bar-button';
import { TableBarShell, useTableBarFilters } from '~/modules/common/data-table/table-bar-shell';
import type { BaseTableBarProps } from '~/modules/common/data-table/types';
import { type SheetTab, SheetTabs } from '~/modules/common/sheet-tabs';
import { sheeter } from '~/modules/common/sheeter/use-sheeter';
import { UnsavedBadge } from '~/modules/common/unsaved-badge';
import { CreateNewsletterForm, newsletterFormId } from '~/modules/system/create-newsletter-form';
import { NewsletterPreview } from '~/modules/system/newsletter-preview';
import type { TenantsRouteSearchParams } from '~/modules/tenants/types';
import { useTenantKindFilter } from '~/modules/tenants/use-tenant-kind-filter';
import { useListQueryTotal } from '~/query/lists/use-list-query-total';

type TenantsTableBarProps = BaseTableBarProps<Tenant, TenantsRouteSearchParams>;

export function TenantsTableBar({ selected, queryKey, searchVars, setSearch, columns, setColumns, clearSelection }: TenantsTableBarProps) {
  const { t } = useTranslation();
  const total = useListQueryTotal(queryKey);
  const newsletterButtonRef = useRef<HTMLButtonElement>(null);

  const barFilters = useTableBarFilters({ searchVars, setSearch, clearSelection, reset: { q: '', kind: [] } });
  const searchFilters = useTenantKindFilter({
    value: searchVars.kind,
    onChange: (kind) => {
      clearSelection();
      setSearch({ kind });
    },
  });

  const organizationIds = selected.flatMap(({ organization }) => (organization ? [organization.id] : []));

  const openNewsletterSheet = () => {
    const newsletterTabs: SheetTab[] = [
      { id: 'write', label: 'c:write', element: <CreateNewsletterForm organizationIds={organizationIds} /> },
      { id: 'preview', label: 'c:preview', element: <NewsletterPreview /> },
    ];

    sheeter.getState().create(<SheetTabs tabs={newsletterTabs} />, {
      id: newsletterFormId,
      side: 'right',
      triggerRef: newsletterButtonRef,
      title: t('c:newsletter'),
      titleContent: <UnsavedBadge title={t('c:newsletter')} />,
      description: t('c:newsletter.text'),
      onClose: clearSelection,
    });
  };

  return (
    <TableBarShell
      {...barFilters}
      {...{ searchVars, total, columns, setColumns }}
      label="c:tenant"
      searchName="tenantSearch"
      searchFilters={searchFilters}
      selection={{
        count: selected.length,
        onClear: clearSelection,
        children: organizationIds.length > 0 && (
          <TableBarButton ref={newsletterButtonRef} onClick={openNewsletterSheet} label="c:newsletter" icon={MailboxIcon} />
        ),
      }}
    />
  );
}
