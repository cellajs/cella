// review:unreviewed

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { RetentionEntity } from 'shared/retention-schedule';
import { hoursUntilRemoved, lastCopyHours, retentionAnchorLabels, retentionDataKinds, retentionSchedule } from '~/modules/docs/retention-schedule';

function ScheduleTable({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table>
        <thead>
          <tr>
            {head.map((label) => (
              <th key={label}>{label}</th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

/** Hours as days and hours, an upper bound to the hour. */
function useDuration() {
  const { t } = useTranslation();
  return (hours: number) => {
    if (!hours) return t('c:docs.retention_at_once');
    const days = Math.floor(hours / 24);
    if (hours % 24) return t('c:docs.retention_days_hours', { days, hours: hours % 24 });
    return t('c:docs.retention_days', { days });
  };
}

export function RetentionEntities() {
  const { t } = useTranslation();
  const duration = useDuration();
  const stored = ({ storage }: RetentionEntity) => {
    if (storage?.files && storage.document) return t('c:docs.retention_files_document');
    if (storage?.files) return t('c:docs.retention_files');
    if (storage?.document) return t('c:docs.retention_document');
    return null;
  };

  return (
    <ScheduleTable
      head={[
        t('c:docs.retention_entity_type'),
        t('c:kind'),
        t('c:docs.retention_hold'),
        t('c:docs.retention_row_gone'),
        t('c:docs.retention_stored'),
        t('c:retention.last_copy_gone'),
      ]}
    >
      {retentionSchedule.entities.flatMap((entity) => {
        const { entityType, kind, hold, quiet, archived, unreferenced } = entity;
        const removedHours = hold ? hoursUntilRemoved(hold) : 0;
        // An unreferenced row becomes a tombstone first, which the hold then keeps.
        const unreferencedHours = unreferenced ? hoursUntilRemoved(unreferenced) + removedHours : 0;
        const archivedHours = archived ? hoursUntilRemoved(archived) : 0;
        // A quiet channel is archived first and a quiet tenant deleted, which the archive period or the hold then keeps.
        const quietHours = quiet ? hoursUntilRemoved(quiet) + (archived ? archivedHours : removedHours) : 0;
        const ruleRow = (rule: string, text: string, hours: number) => (
          <tr key={`${entityType}-${rule}`}>
            <td>
              <code>{entityType}</code>
            </td>
            <td>{kind}</td>
            <td>{text}</td>
            <td>{duration(hours)}</td>
            <td>{stored(entity)}</td>
            <td>{duration(lastCopyHours(hours, entity.storage))}</td>
          </tr>
        );
        return [
          <tr key={entityType}>
            <td>
              <code>{entityType}</code>
            </td>
            <td>{kind}</td>
            <td>{hold && t(kind === 'tenant' ? 'c:docs.retention_hold_restorable' : 'c:docs.retention_hold_tombstone', { days: hold.days })}</td>
            <td>{duration(removedHours)}</td>
            <td>{stored(entity)}</td>
            <td>{duration(lastCopyHours(removedHours, entity.storage))}</td>
          </tr>,
          unreferenced && ruleRow('unreferenced', t('c:docs.retention_unreferenced', { days: unreferenced.days }), unreferencedHours),
          archived && ruleRow('archived', t('c:docs.retention_archived', { days: archived.days }), archivedHours),
          quiet &&
            ruleRow('quiet', t(archived ? 'c:docs.retention_quiet_channel' : 'c:docs.retention_quiet_tenant', { days: quiet.days }), quietHours),
        ];
      })}
    </ScheduleTable>
  );
}

export function RetentionDataKinds() {
  const { t } = useTranslation();
  const duration = useDuration();

  return (
    <ScheduleTable
      head={[
        t('c:docs.retention_table'),
        t('c:docs.retention_what'),
        t('c:docs.retention_period'),
        t('c:docs.retention_counted_from'),
        t('c:docs.retention_row_gone'),
        t('c:retention.last_copy_gone'),
      ]}
    >
      {retentionDataKinds.map((dataKind) => {
        const removedHours = hoursUntilRemoved(dataKind);
        return (
          <tr key={`${dataKind.table}:${dataKind.what}`}>
            <td>
              <code>{dataKind.table}</code>
            </td>
            <td>{dataKind.what}</td>
            <td>
              {dataKind.cap ? (
                <code>{`${dataKind.cap.key}: ${dataKind.cap.count}`}</code>
              ) : (
                dataKind.period && <code>{`${dataKind.period}: ${dataKind.days}`}</code>
              )}
            </td>
            <td>{t(retentionAnchorLabels[dataKind.anchor])}</td>
            <td>{duration(removedHours)}</td>
            <td>{duration(lastCopyHours(removedHours))}</td>
          </tr>
        );
      })}
    </ScheduleTable>
  );
}

/** Copies outside the database, kept by the deploy's infra. */
export function RetentionCopies() {
  const { t } = useTranslation();
  const duration = useDuration();

  return (
    <ScheduleTable head={[t('c:docs.retention_what'), t('c:docs.retention_period'), t('c:docs.retention_counted_from'), t('c:docs.retention_kept')]}>
      {retentionSchedule.copies.map((copy) => (
        <tr key={copy.what}>
          <td>{copy.what}</td>
          <td>{copy.period && <code>{`${copy.period}: ${copy.days}`}</code>}</td>
          <td>{t(retentionAnchorLabels[copy.anchor])}</td>
          <td>{duration(copy.days * 24)}</td>
        </tr>
      ))}
    </ScheduleTable>
  );
}
