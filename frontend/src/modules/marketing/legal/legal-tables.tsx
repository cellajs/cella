import { CornerDownRightIcon } from 'lucide-react';
import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import type { RetentionAnchor, RetentionEntity, RetentionRecord } from 'shared/retention-schedule';
import {
  entitiesOfKind,
  entityRemovedHours,
  hoursUntilRemoved,
  lastCopyHours,
  retentionAnchorLabels,
  retentionRecords,
  unreferencedRemovedHours,
} from '~/lib/retention-schedule';
import { retentionRecordLabels, sharedDataTypes, subprocessors } from '~/modules/marketing/legal/legal-config';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '~/modules/ui/table';
import { cn } from '~/utils/cn';

interface LegalFieldCellProps extends ComponentProps<typeof TableCell> {
  label: string;
}

/**
 * A cell that stacks under its row's name on a phone, where it names itself because the column header is out of view.
 * A legal table states its roles because `display: block` can strip them.
 */
function LegalFieldCell({ label, className, children, ...props }: LegalFieldCellProps) {
  return (
    <TableCell role="cell" className={cn('whitespace-normal max-sm:mt-1 max-sm:block max-sm:p-0', className)} {...props}>
      <span className="group-label mr-0.5 sm:hidden">
        <CornerDownRightIcon className="mr-1 inline size-3.5 align-[-0.125em]" />
        {label}
      </span>{' '}
      {children}
    </TableCell>
  );
}

export function Subprocessors() {
  const { t } = useTranslation();

  return (
    <Table title="Subprocessors" role="table" className="mt-2 max-sm:block">
      <TableHeader role="rowgroup" className="max-sm:sr-only">
        <TableRow role="row">
          <TableHead role="columnheader">Company</TableHead>
          <TableHead role="columnheader">Country</TableHead>
          <TableHead role="columnheader">Services</TableHead>
          <TableHead role="columnheader">Personal data</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody role="rowgroup" className="max-sm:block">
        {subprocessors.map(({ slug, name, legalName, website, country, servicesProvided, categoriesOfPersonalData, retention }) => (
          <TableRow key={slug} role="row" className="max-sm:flex max-sm:flex-wrap max-sm:justify-between max-sm:gap-x-3 max-sm:py-3.5">
            <TableCell role="cell" className="max-sm:p-0">
              <a href={website} target="_blank" rel="noreferrer">
                {legalName.includes(name) ? legalName : `${name} (${legalName})`}
              </a>
            </TableCell>
            <TableCell role="cell" className="max-sm:text-muted-foreground whitespace-normal max-sm:p-0">
              {country}
            </TableCell>
            <LegalFieldCell label="Services" className="max-sm:w-full">
              {servicesProvided.join(', ')}
            </LegalFieldCell>
            <LegalFieldCell label="Personal data" className="max-sm:w-full">
              {categoriesOfPersonalData.join(', ')}
              {retention && (
                <span className="text-muted-foreground block">
                  {t('c:retention.processor_kept', { what: retention.what, count: retention.days })}
                </span>
              )}
            </LegalFieldCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export function ProcessedDataTypes() {
  return (
    <Table title="Processed data" role="table" className="mt-2 max-sm:block">
      <TableHeader role="rowgroup" className="max-sm:sr-only">
        <TableRow role="row">
          <TableHead role="columnheader">Data</TableHead>
          <TableHead role="columnheader">Purpose</TableHead>
          <TableHead role="columnheader">Legal basis</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody role="rowgroup" className="max-sm:block">
        {sharedDataTypes.map((type) => (
          <TableRow key={type.slug} role="row" className="max-sm:block max-sm:py-3.5">
            <TableCell role="cell" className="whitespace-normal max-sm:block max-sm:p-0">
              <strong>{type.name}</strong>
              <br />
              <span className="text-muted-foreground">{type.dataCategories.join(', ')}</span>
            </TableCell>
            <LegalFieldCell label="Purpose">{type.purpose}</LegalFieldCell>
            <LegalFieldCell label="Legal basis" className="first-letter:uppercase">
              {type.legalBasis}
            </LegalFieldCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

interface RetentionRow {
  key: string;
  data: string;
  /** The hold between a delete and the removal; empty for a record. */
  before?: string;
  /** One line per rule, aligned with `lastCopy`. */
  removed: string[];
  lastCopy: string[];
}

/** Lines of a retention cell, a block each when there are several. */
function RetentionLines({ lines }: { lines: string[] }) {
  return lines.map((line) => (
    <span key={line} className={cn(lines.length > 1 && 'block')}>
      {line}
    </span>
  ));
}

/** How long each kind of data lives, a row per entity kind and per record of the retention schedule, in whole days. */
export function RetentionTable() {
  const { t } = useTranslation();
  const anchor = (from: RetentionAnchor) => t(retentionAnchorLabels[from]);
  const daysAfter = (count: number, from: RetentionAnchor) => t('c:retention.days_after', { count, anchor: anchor(from) });
  const lastCopy = (entities: RetentionEntity[], removedHours: (entity: RetentionEntity) => number, from: RetentionAnchor) =>
    daysAfter(Math.round(Math.max(...entities.map((entity) => lastCopyHours(removedHours(entity), entity.storage))) / 24), from);
  const removed = (record: RetentionRecord) => {
    if (record.cap) return t('c:retention.beyond_cap', { count: record.cap.count });
    if (!record.period) return t('c:retention.at_anchor', { anchor: anchor(record.anchor) });
    if (!record.granularityDays) return daysAfter(record.days, record.anchor);
    return t('c:retention.days_range_after', { from: record.days, to: record.days + record.granularityDays, anchor: anchor(record.anchor) });
  };

  const rows: RetentionRow[] = [];
  const [accounts, tenants, channels, products] = (['account', 'tenant', 'channel', 'product'] as const).map(entitiesOfKind);
  if (accounts.length) {
    rows.push({
      key: 'account',
      data: t('c:retention.account'),
      removed: [t('c:retention.account_removed')],
      lastCopy: [lastCopy(accounts, entityRemovedHours, 'delete')],
    });
  }
  const tenantHold = tenants[0]?.hold;
  if (tenantHold) {
    rows.push({
      key: 'tenant',
      data: t('c:retention.tenant'),
      before: t('c:retention.tenant_hold', { count: tenantHold.days }),
      removed: [daysAfter(tenantHold.days, tenantHold.anchor)],
      lastCopy: [lastCopy(tenants, entityRemovedHours, tenantHold.anchor)],
    });
  }
  if (channels.length) {
    rows.push({
      key: 'channel',
      data: t('c:retention.channel'),
      removed: [t('c:retention.channel_removed')],
      lastCopy: [lastCopy(channels, entityRemovedHours, 'delete')],
    });
  }
  const productHold = products[0]?.hold;
  if (productHold) {
    rows.push({
      key: 'product',
      data: t('c:retention.product'),
      before: t('c:retention.product_hold', { count: productHold.days }),
      removed: [daysAfter(productHold.days, productHold.anchor)],
      lastCopy: [lastCopy(products, entityRemovedHours, productHold.anchor)],
    });
  }
  const owned = products.filter((entity) => entity.unreferenced);
  const unreferenced = owned[0]?.unreferenced;
  if (unreferenced && productHold) {
    rows.push({
      key: 'unreferenced',
      data: t('c:retention.unreferenced'),
      before: t('c:retention.unreferenced_hold', { count: unreferenced.days }),
      removed: [daysAfter(unreferenced.days + productHold.days, unreferenced.anchor)],
      lastCopy: [lastCopy(owned, unreferencedRemovedHours, unreferenced.anchor)],
    });
  }
  for (const record of retentionRecords) {
    const lastCopyLine = daysAfter(Math.round(lastCopyHours(hoursUntilRemoved(record)) / 24), record.anchor);
    const previous = rows.at(-1);
    // A cap names itself and limits the rows of the record before it: it is a line of that record's row.
    if (record.cap && previous?.key.startsWith(`${record.table}:`)) {
      previous.removed.push(removed(record));
      previous.lastCopy.push(lastCopyLine);
      continue;
    }
    const label = retentionRecordLabels[record.what];
    if (label === null) continue;
    rows.push({ key: `${record.table}:${record.what}`, data: label ? t(label) : record.what, removed: [removed(record)], lastCopy: [lastCopyLine] });
  }

  return (
    <Table role="table" className="mt-2 max-sm:block">
      <TableHeader role="rowgroup" className="max-sm:sr-only">
        <TableRow role="row">
          <TableHead role="columnheader">{t('c:retention.data')}</TableHead>
          <TableHead role="columnheader">{t('c:retention.before_removal')}</TableHead>
          <TableHead role="columnheader">{t('c:retention.removed')}</TableHead>
          <TableHead role="columnheader">{t('c:retention.last_copy_gone')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody role="rowgroup" className="max-sm:block">
        {rows.map((row) => (
          <TableRow key={row.key} role="row" className="max-sm:block max-sm:py-3.5">
            <TableCell role="cell" className="whitespace-normal max-sm:block max-sm:p-0">
              <strong>{row.data}</strong>
            </TableCell>
            <LegalFieldCell label={t('c:retention.before_removal')} className={cn(!row.before && 'max-sm:hidden')}>
              {row.before}
            </LegalFieldCell>
            <LegalFieldCell label={t('c:retention.removed')}>
              <RetentionLines lines={row.removed} />
            </LegalFieldCell>
            <LegalFieldCell label={t('c:retention.last_copy_gone')} className={cn(!row.lastCopy.length && 'max-sm:hidden')}>
              <RetentionLines lines={row.lastCopy} />
            </LegalFieldCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
