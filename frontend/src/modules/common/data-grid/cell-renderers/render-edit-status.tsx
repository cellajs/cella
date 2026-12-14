// review:unreviewed

import { CheckIcon } from 'lucide-react';
import { createContext, type ReactNode, useContext, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDelayedFlag } from '~/hooks/use-delayed-flag';
import { spinnerDelayMs } from '~/modules/common/spinner';
import { Spinner } from '~/modules/ui/spinner';
import { cn } from '~/utils/cn';
import type { CalculatedColumn, RowsChangeData } from '../types';

/** `pending` while an edit saves, `saved` for `savedShowMs` after the save succeeds. */
type EditStatus = 'pending' | 'saved';

interface Edit<TRow> {
  row: TRow;
  columnKey: string;
  status: EditStatus;
}

const savedShowMs = 1200;

/** The status of the edit in a row's column, looked up by the row object a cell renders. */
export const EditStatusContext = createContext<(row: unknown, columnKey: string) => EditStatus | undefined>(() => undefined);

/** The `onRowsChange` promise must resolve after the cache holds the change; the caller reports a rejection's error. */
export function useEditStatus<TRow>(
  rows: TRow[],
  rowKeyGetter: (row: TRow) => string,
  onRowsChange?: (rows: TRow[], data: RowsChangeData<TRow>) => unknown,
) {
  const [edits, setEdits] = useState<ReadonlyMap<string, Edit<TRow>>>(() => new Map());

  // A newer edit of the same row replaces its entry, so a settling older save changes nothing
  const replace = (key: string, from: Edit<TRow>, to?: Edit<TRow>) =>
    setEdits((current) => {
      if (current.get(key) !== from) return current;
      const next = new Map(current);
      if (to) next.set(key, to);
      else next.delete(key);
      return next;
    });

  const handleRowsChange = (changedRows: TRow[], data: RowsChangeData<TRow>) => {
    const result = onRowsChange?.(changedRows, data);
    if (!(result instanceof Promise)) return;

    const started = data.indexes.map((index) => {
      const edit: Edit<TRow> = { row: changedRows[index], columnKey: data.column.key, status: 'pending' };
      return [rowKeyGetter(edit.row), edit] as const;
    });
    setEdits((current) => new Map([...current, ...started]));

    result.then(
      () => {
        for (const [key, edit] of started) {
          const saved: Edit<TRow> = { ...edit, status: 'saved' };
          replace(key, edit, saved);
          setTimeout(() => replace(key, saved), savedShowMs);
        }
      },
      () => {
        for (const [key, edit] of started) replace(key, edit);
      },
    );
  };

  const editByRow = new Map<unknown, Edit<TRow>>();
  const shownRows = edits.size
    ? rows.map((row) => {
        const edit = edits.get(rowKeyGetter(row));
        if (!edit) return row;
        const shown = edit.status === 'pending' ? edit.row : row;
        editByRow.set(shown, edit);
        return shown;
      })
    : rows;

  const statusOf = (row: unknown, columnKey: string) => {
    const edit = editByRow.get(row);
    return edit?.columnKey === columnKey ? edit.status : undefined;
  };

  return { rows: shownRows, onRowsChange: onRowsChange && handleRowsChange, statusOf };
}

interface RenderEditStatusProps<TRow> {
  row: TRow;
  column: Pick<CalculatedColumn<TRow>, 'key' | 'placeholderValue'>;
  children?: ReactNode;
}

export function RenderEditStatus<TRow>({ row, column, children }: RenderEditStatusProps<TRow>) {
  const { t } = useTranslation();
  const status = useContext(EditStatusContext)(row, column.key);
  const slow = useDelayedFlag(status === 'pending', spinnerDelayMs);

  const content = children ?? <span className="text-muted-foreground">{column.placeholderValue}</span>;
  if (!status) return content;

  return (
    <span aria-busy={status === 'pending' || undefined} className="flex min-w-0 flex-1 items-center justify-between gap-1.5">
      <span className={cn('truncate', status === 'pending' && 'text-muted-foreground')}>{content}</span>
      {slow && <Spinner className="text-muted-foreground size-4 shrink-0" />}
      {status === 'saved' && <CheckIcon role="status" aria-label={t('c:saved')} className="mount-fade text-success size-4 shrink-0" />}
    </span>
  );
}
