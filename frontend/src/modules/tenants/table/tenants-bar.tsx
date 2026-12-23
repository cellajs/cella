// review:unreviewed

import { MailboxIcon } from 'lucide-react';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { Tenant } from 'sdk';
import { TableBarButton } from '~/modules/common/data-table/table-bar-button';
import { TableBarShell } from '~/modules/common/data-table/table-bar-shell';
import type { BaseTableBarProps } from '~/modules/common/data-table/types';
import { sheeter } from '~/modules/common/sheeter/sheeter-store';
import { UnsavedBadge } from '~/modules/common/unsaved-badge';
import { CreateNewsletterForm, newsletterFormId } from '~/modules/system/create-newsletter-form';
import { NewsletterPreview } from '~/modules/system/newsletter-preview';
import { NewsletterRecipients } from '~/modules/system/newsletter-recipients';
import { type SheetTab, SheetTabs } from '~/modules/tenants/sheet-tabs';
import type { TenantsRouteSearchParams } from '~/modules/tenants/types';
import { useTenantKindFilter } from '~/modules/tenants/use-tenant-kind-filter';
import { useListQueryTotal } from '~/query/lists/use-list-query-total';

type TenantsTableBarProps = BaseTableBarProps<Tenant, TenantsRouteSearchParams>;

export function TenantsTableBar({ selection, queryKey, searchVars, filters, setSearch, columnState }: TenantsTableBarProps) {
  const { t } = useTranslation();
  const total = useListQueryTotal(queryKey);
  const newsletterButtonRef = useRef<HTMLButtonElement>(null);

  const searchFilters = useTenantKindFilter({
    value: searchVars.kind,
    onChange: (kind) => setSearch({ kind }),
  });

  const organizations = selection.rows.flatMap(({ organization }) => (organization ? [organization] : []));
  const organizationIds = organizations.map(({ id }) => id);

  const openNewsletterSheet = () => {
    const newsletterTabs: SheetTab[] = [
      { id: 'write', label: 'c:write', element: <CreateNewsletterForm organizationIds={organizationIds} /> },
      { id: 'preview', label: 'c:preview', element: <NewsletterPreview /> },
    ];

    const sheet = (
      <>
        <NewsletterRecipients organizations={organizations} />
        <SheetTabs tabs={newsletterTabs} />
      </>
    );

    sheeter.getState().create(sheet, {
      id: newsletterFormId,
      side: 'right',
      triggerRef: newsletterButtonRef,
      title: <UnsavedBadge title={t('c:newsletter')} formId={newsletterFormId} />,
      description: t('c:newsletter.text'),
      onClose: selection.clear,
    });
  };

  return (
    <TableBarShell
      {...{ filters, searchVars, total, queryKey }}
      viewMenu={columnState}
      resource="c:tenant"
      searchName="tenantSearch"
      searchFilters={searchFilters}
      selection={selection}
      selectionActions={
        organizationIds.length > 0 && (
          <TableBarButton ref={newsletterButtonRef} onClick={openNewsletterSheet} label={t('c:newsletter')} icon={MailboxIcon} />
        )
      }
    />
  );
}
