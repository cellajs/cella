import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { RetentionEntity } from 'shared/retention-schedule';
import {
  entityRemovedHours,
  hoursUntilRemoved,
  lastCopyHours,
  retentionAnchorLabels,
  retentionRecords,
  retentionSchedule,
  unreferencedRemovedHours,
} from '~/lib/retention-schedule';

/** A docs table in the page's markdown table style, scrolling inside its own container. */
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

/** Each entity type of the hierarchy: its hold after a delete, when its row and its last copy are gone. */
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
        const { entityType, kind, hold, unreferenced } = entity;
        const removedHours = entityRemovedHours(entity);
        const unreferencedHours = unreferencedRemovedHours(entity);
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
          unreferenced && (
            <tr key={`${entityType}-unreferenced`}>
              <td>
                <code>{entityType}</code>
              </td>
              <td>{kind}</td>
              <td>{t('c:docs.retention_unreferenced', { days: unreferenced.days })}</td>
              <td>{duration(unreferencedHours)}</td>
              <td>{stored(entity)}</td>
              <td>{duration(lastCopyHours(unreferencedHours, entity.storage))}</td>
            </tr>
          ),
        ];
      })}
    </ScheduleTable>
  );
}

/** Each retention rule over a table: its period, what it counts from, when the row and its last copy are gone. */
export function RetentionRecords() {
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
      {retentionRecords.map((record) => {
        const removedHours = hoursUntilRemoved(record);
        return (
          <tr key={`${record.table}:${record.what}`}>
            <td>
              <code>{record.table}</code>
            </td>
            <td>{record.what}</td>
            <td>
              {record.cap ? (
                <code>{`${record.cap.key}: ${record.cap.count}`}</code>
              ) : (
                record.period && <code>{`${record.period}: ${record.days}`}</code>
              )}
            </td>
            <td>{t(retentionAnchorLabels[record.anchor])}</td>
            <td>{duration(removedHours)}</td>
            <td>{duration(lastCopyHours(removedHours))}</td>
          </tr>
        );
      })}
    </ScheduleTable>
  );
}

/** Each copy outside the live data and how long the deploy's infra keeps it. */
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
