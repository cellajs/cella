import { ChevronDownIcon, CornerDownRightIcon } from 'lucide-react';
import type { ComponentProps } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import type { RetentionAnchor, RetentionRecord } from 'shared/retention-schedule';
import { cleanupWaitHours, copyDays, entitiesOfKind, recordOfPeriod, retentionAnchorLabels, retentionRecords } from '~/lib/retention-schedule';
import { retentionRecordLabels, retentionRows, sharedDataTypes, subprocessors } from '~/modules/marketing/legal/legal-config';
import { Button } from '~/modules/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '~/modules/ui/collapsible';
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

/** A summary sentence's subject, which its translation wraps in `<strong>`. */
const subject = { strong: <strong /> };

/** The periods a person asks about, a sentence each. A sentence shows only while the schedule holds its periods. */
export function RetentionSummary() {
  const { t } = useTranslation();
  const [tenantHold, productHold] = (['tenant', 'product'] as const).map((kind) => entitiesOfKind(kind)[0]?.hold);
  const sessions = recordOfPeriod('sessionDaysAfterExpiry');
  const devices = recordOfPeriod('deviceDaysSinceSignIn');
  const history = recordOfPeriod('activityDays');
  const requests = recordOfPeriod('requestDays');

  return (
    <ul>
      <li>
        <Trans t={t} i18nKey="c:retention.summary_in_use" components={subject} />
      </li>
      {tenantHold && productHold && (
        <li>
          <Trans
            t={t}
            i18nKey="c:retention.summary_deleted"
            values={{ contentDays: productHold.days, organizationDays: tenantHold.days }}
            components={subject}
          />
        </li>
      )}
      {sessions && devices && (
        <li>
          <Trans t={t} i18nKey="c:retention.summary_sign_in" values={{ sessionDays: sessions.days, deviceDays: devices.days }} components={subject} />
        </li>
      )}
      {history && (
        <li>
          <Trans
            t={t}
            i18nKey="c:retention.summary_history"
            values={{ from: history.days, to: history.days + (history.granularityDays ?? 0) }}
            components={subject}
          />
        </li>
      )}
      {requests && (
        <li>
          <Trans t={t} i18nKey="c:retention.summary_requests" count={requests.days} components={subject} />
        </li>
      )}
      <li>
        <Trans t={t} i18nKey="c:retention.summary_backups" count={copyDays} components={subject} />
      </li>
    </ul>
  );
}

interface RetentionRow {
  key: string;
  data: string;
  /** One line per rule. */
  removed: string[];
  /** Sentences under the lines: the hold before a removal, or a record the row states in words. */
  notes: string[];
}

/** The whole retention schedule, closed until asked for: a row per entity kind and per record or group of records, in whole days. */
export function RetentionSchedule() {
  const { t } = useTranslation();
  const anchor = (from: RetentionAnchor) => t(retentionAnchorLabels[from]);
  const daysAfter = (count: number, from: RetentionAnchor) => t('c:retention.days_after', { count, anchor: anchor(from) });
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
      notes: [t('c:retention.account_note')],
    });
  }
  const tenantHold = tenants[0]?.hold;
  const productHold = products[0]?.hold;
  const held: RetentionRow[] = [];
  if (tenantHold) {
    held.push({
      key: 'tenant',
      data: t('c:retention.tenant'),
      removed: [daysAfter(tenantHold.days, tenantHold.anchor)],
      notes: [t('c:retention.tenant_hold', { count: tenantHold.days })],
    });
  }
  if (productHold) {
    held.push({
      key: 'product',
      data: t('c:retention.product'),
      removed: [daysAfter(productHold.days, productHold.anchor)],
      notes: [t('c:retention.product_hold', { count: productHold.days })],
    });
  }
  const [tenant, product] = held;
  // An organization and its content share a row while they go after the same period.
  if (tenant && product && tenant.removed[0] === product.removed[0]) {
    rows.push({ key: 'deleted', data: t('c:retention.deleted'), removed: tenant.removed, notes: [...tenant.notes, ...product.notes] });
  } else {
    rows.push(...held);
  }
  if (channels.length) rows.push({ key: 'channel', data: t('c:retention.channel'), removed: [t('c:retention.channel_removed')], notes: [] });
  const unreferenced = products.find((entity) => entity.unreferenced)?.unreferenced;
  if (unreferenced && productHold) {
    rows.push({
      key: 'unreferenced',
      data: t('c:retention.unreferenced'),
      removed: [daysAfter(unreferenced.days + productHold.days, unreferenced.anchor)],
      notes: [t('c:retention.unreferenced_hold', { count: unreferenced.days })],
    });
  }

  const recordOf = (what: string) => retentionRecords.find((record) => record.what === what);
  const groups = retentionRows.flatMap(({ label, rule, records: whats, notes = {} }) => {
    const records = whats.flatMap((what) => recordOf(what) ?? []);
    const [first] = records;
    const onePeriod = records.every((record) => record.days === first?.days && record.granularityDays === first.granularityDays);
    if (!first || records.length < whats.length || !onePeriod) return [];
    const noted = Object.entries(notes).flatMap(([what, note]) => {
      const record = recordOf(what);
      return record ? [{ record, text: t(note, { count: record.cap?.count ?? record.days }) }] : [];
    });
    const row = {
      key: label,
      data: t(label),
      removed: [rule ? t(rule, { count: first.days }) : removed(first)],
      notes: noted.map(({ text }) => text),
    };
    return [{ first, row, records: new Set([...records, ...noted.map(({ record }) => record)]) }];
  });
  for (const record of retentionRecords) {
    // A group's row stands where its first record does.
    const group = groups.find(({ records }) => records.has(record));
    if (group) {
      if (group.first === record) rows.push(group.row);
      continue;
    }
    const previous = rows.at(-1);
    // A cap names itself and limits the rows of the record before it: it is a line of that record's row.
    if (record.cap && previous?.key.startsWith(`${record.table}:`)) {
      previous.removed.push(removed(record));
      continue;
    }
    const label = retentionRecordLabels[record.what];
    if (label === null) continue;
    rows.push({ key: `${record.table}:${record.what}`, data: label ? t(label) : record.what, removed: [removed(record)], notes: [] });
  }

  return (
    <Collapsible>
      <CollapsibleTrigger
        nativeButton
        render={
          <Button variant="ghost" size="sm" className="group/retention-schedule -ml-3 gap-2 aria-expanded:not-hover:bg-transparent">
            <span>{t('c:retention.full_schedule')}</span>
            <ChevronDownIcon className="opacity-40 transition-transform duration-200 group-hover/retention-schedule:opacity-70 group-data-panel-open/retention-schedule:rotate-180" />
          </Button>
        }
      />
      {/* Found by the browser's page search while closed, which opens it */}
      <CollapsibleContent hiddenUntilFound>
        <Table role="table" className="mt-2 max-sm:block">
          <TableHeader role="rowgroup" className="max-sm:sr-only">
            <TableRow role="row">
              <TableHead role="columnheader">{t('c:retention.data')}</TableHead>
              <TableHead role="columnheader">{t('c:retention.removed')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody role="rowgroup" className="max-sm:block">
            {rows.map((row) => (
              <TableRow key={row.key} role="row" className="max-sm:block max-sm:py-3.5">
                <TableCell role="cell" className="whitespace-normal max-sm:block max-sm:p-0">
                  <strong>{row.data}</strong>
                </TableCell>
                <TableCell role="cell" className="whitespace-normal max-sm:mt-1 max-sm:block max-sm:p-0">
                  {row.removed.map((line) => (
                    <span key={line} className="block">
                      {line}
                    </span>
                  ))}
                  {row.notes.map((note) => (
                    <span key={note} className="text-muted-foreground block">
                      {note}
                    </span>
                  ))}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <p className="text-muted-foreground text-sm">{t('c:retention.cleanup_wait', { count: cleanupWaitHours })}</p>
      </CollapsibleContent>
    </Collapsible>
  );
}
