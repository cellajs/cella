// review:reviewed by:flipvanhaaren (2026-12-16, 014c7049)

import { ChevronDownIcon } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig } from 'shared';
import { KeyedTrans } from '~/modules/common/keyed-trans';
import { retentionRows, sharedDataTypes, subprocessors } from '~/modules/legal/legal-config';
import { Button } from '~/modules/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '~/modules/ui/collapsible';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '~/modules/ui/table';
import { cn } from '~/utils/cn';
import { formatList } from '~/utils/format-list';

export function Subprocessors() {
  const { t } = useTranslation();

  return (
    <LegalTable label="Subprocessors" head={['Company', 'Country', 'Services', 'Personal data']}>
      {subprocessors.map(({ slug, name, legalName, website, country, servicesProvided, categoriesOfPersonalData, retention }) => (
        <TableRow key={slug} role="row" className="max-sm:flex max-sm:flex-wrap max-sm:justify-between max-sm:gap-x-3 max-sm:py-5">
          <LegalCell className="whitespace-nowrap">
            <a href={website} target="_blank" rel="noreferrer">
              {legalName === appConfig.company.name ? `${name} (our own service)` : legalName.includes(name) ? legalName : `${name} (${legalName})`}
            </a>
          </LegalCell>
          <LegalCell className="max-sm:text-muted-foreground">{country}</LegalCell>
          <LegalCell label="Services" className="max-sm:w-full">
            {servicesProvided.join(', ')}
          </LegalCell>
          <LegalCell label="Personal data" className="max-sm:w-full">
            {categoriesOfPersonalData.join(', ')}
            {retention && (
              <span className="text-muted-foreground block">{t('c:retention.processor_kept', { what: retention.what, count: retention.days })}</span>
            )}
          </LegalCell>
        </TableRow>
      ))}
    </LegalTable>
  );
}

interface LegalTableProps {
  label: string;
  head: string[];
  children: ReactNode;
}

/** Rows stack on a phone, where only a screen reader gets the header row. Tables set roles: `display: block` can strip them. */
function LegalTable({ label, head, children }: LegalTableProps) {
  return (
    <Table aria-label={label} role="table" className="mt-2 max-sm:block">
      <TableHeader role="rowgroup" className="max-sm:sr-only">
        <TableRow role="row">
          {head.map((title) => (
            <TableHead key={title} role="columnheader">
              {title}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody role="rowgroup" className="max-sm:block">
        {children}
      </TableBody>
    </Table>
  );
}

interface LegalCellProps extends ComponentProps<typeof TableCell> {
  /** Shown before the content on a phone. */
  label?: string;
}

function LegalCell({ label, className, children, ...props }: LegalCellProps) {
  return (
    <TableCell role="cell" className={cn('whitespace-normal max-sm:block max-sm:p-0', label && 'max-sm:mt-2', className)} {...props}>
      {label && (
        <>
          <span className="group-label sm:hidden">{label}</span>
          <span aria-hidden="true" className="text-muted-foreground mx-1.5 sm:hidden">
            ·
          </span>
        </>
      )}
      {children}
    </TableCell>
  );
}

export function ProcessedDataTypes() {
  return (
    <LegalTable label="Processed data" head={['Data', 'Purpose', 'Legal basis']}>
      {sharedDataTypes.map((type) => (
        <TableRow key={type.slug} role="row" className="max-sm:block max-sm:py-5">
          <LegalCell>
            <strong className="text-foreground max-sm:text-base">{type.name}</strong>
            <br />
            <span className="text-foreground-soft">{type.dataCategories.join(', ')}</span>
          </LegalCell>
          <LegalCell label="Purpose">{type.purpose}</LegalCell>
          <LegalCell label="Legal basis" className="first-letter:uppercase">
            {type.legalBasis}
          </LegalCell>
        </TableRow>
      ))}
    </LegalTable>
  );
}

/** A summary sentence's subject, which its translation wraps in `<strong>`. */
const subject = { strong: <strong /> };

export function RetentionSummary() {
  const { t } = useTranslation();
  const { activityDays, backupDays, deletedDays, deviceDays, signInRecordDays, submissionDays } = appConfig.retention;

  return (
    <ul>
      <li>
        <KeyedTrans t={t} i18nKey="c:retention.summary_in_use" components={subject} />
      </li>
      <li>
        <KeyedTrans t={t} i18nKey="c:retention.summary_deleted" values={{ days: deletedDays }} components={subject} />
      </li>
      <li>
        <KeyedTrans t={t} i18nKey="c:retention.summary_sign_in" values={{ sessionDays: signInRecordDays, deviceDays }} components={subject} />
      </li>
      <li>
        <KeyedTrans t={t} i18nKey="c:retention.summary_history" values={{ days: activityDays }} components={subject} />
      </li>
      <li>
        <KeyedTrans
          t={t}
          i18nKey={appConfig.has.waitlist ? 'c:retention.summary_submissions_waitlist' : 'c:retention.summary_submissions'}
          count={submissionDays}
          components={subject}
        />
      </li>
      {subprocessors.map(
        ({ slug, name, retention }) =>
          retention && (
            <li key={slug}>
              <KeyedTrans
                t={t}
                i18nKey="c:retention.summary_processor"
                values={{ what: retention.what, name }}
                count={retention.days}
                components={subject}
              />
            </li>
          ),
      )}
      <li>
        <KeyedTrans t={t} i18nKey="c:retention.summary_backups" count={backupDays} components={subject} />
      </li>
    </ul>
  );
}

export function RetentionSchedule() {
  const { t } = useTranslation();

  return (
    <Collapsible>
      <CollapsibleTrigger
        render={
          <Button variant="ghost" size="sm" className="group/retention-schedule -ml-3 gap-2 aria-expanded:not-hover:bg-transparent">
            <span>{t('c:retention.full_schedule')}</span>
            <ChevronDownIcon className="opacity-40 transition-transform duration-200 group-hover/retention-schedule:opacity-70 group-data-panel-open/retention-schedule:rotate-180" />
          </Button>
        }
      />
      <CollapsibleContent hiddenUntilFound>
        <LegalTable label={t('c:retention.full_schedule')} head={[t('c:data'), t('c:removed')]}>
          {retentionRows.map(({ slug, data, removed, count, notes }) => (
            <TableRow key={slug} role="row" className="max-sm:block max-sm:py-3.5">
              <LegalCell>
                <strong>{t(data)}</strong>
              </LegalCell>
              <LegalCell className="max-sm:mt-1">
                {t(removed, { count })}
                {notes?.map((note) => (
                  <span key={note.text} className="text-muted-foreground block">
                    {t(note.text, { count: note.count, roles: note.roles && formatList(note.roles.map((role) => t(`c:${role}`))) })}
                  </span>
                ))}
              </LegalCell>
            </TableRow>
          ))}
        </LegalTable>
        <p className="text-muted-foreground text-sm">{t('c:retention.cleanup_wait')}</p>
      </CollapsibleContent>
    </Collapsible>
  );
}
