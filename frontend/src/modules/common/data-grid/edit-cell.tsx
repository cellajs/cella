// review:unreviewed

import { type KeyboardEvent, useEffectEvent, useLayoutEffect, useRef } from 'react';
import type { RenderEditCellProps } from '~/modules/common/data-grid/types';
import { tabLeavesEditor } from '~/modules/common/data-grid/utils/keyboard-utils';
import { bodyCellFocusRing, getCellClassname, getCellStyle } from '~/modules/common/data-grid/utils/style-utils';
import { isComposingKey } from '~/utils/is-composing-key';

const canUsePostTask = typeof scheduler !== 'undefined' && typeof scheduler.postTask === 'function';

interface EditCellProps<TRow> extends Omit<RenderEditCellProps<TRow>, 'onRowChange' | 'onClose'> {
  rowIdx: number;
  editCell: (columnKey: string) => void;
  editRow: (row: TRow, commitChanges: boolean, shouldFocusCell: boolean) => void;
  closeEditor: (shouldFocusCell: boolean) => void;
  navigate: (event: KeyboardEvent<HTMLDivElement>) => void;
}

/** Commits on an outside mousedown before blur unmounts the editor; a scheduled task commits if propagation stops. */
export function EditCell<TRow>({ column, row, rowIdx, editCell, editRow, closeEditor, navigate }: EditCellProps<TRow>) {
  const captureEventRef = useRef<MouseEvent | undefined>(undefined);
  const abortControllerRef = useRef<AbortController>(undefined);
  const frameRequestRef = useRef<number>(undefined);
  const commitOnOutsideClick = column.editorOptions?.commitOnOutsideClick ?? true;

  function onClose(commitChanges = false, shouldFocusCell = true) {
    if (commitChanges) editRow(row, true, shouldFocusCell);
    else closeEditor(shouldFocusCell);
  }

  // useEffectEvent keeps the useLayoutEffect from tearing down between renders, which would drop valid mousedowns.
  const commitOnOutsideMouseDown = useEffectEvent(() => onClose(true, false));

  function cancelTask() {
    captureEventRef.current = undefined;
    if (abortControllerRef.current !== undefined) {
      abortControllerRef.current.abort();
      abortControllerRef.current = undefined;
    }
    if (frameRequestRef.current !== undefined) {
      cancelAnimationFrame(frameRequestRef.current);
      frameRequestRef.current = undefined;
    }
  }

  useLayoutEffect(() => {
    if (!commitOnOutsideClick) return;

    function onWindowCaptureMouseDown(event: MouseEvent) {
      captureEventRef.current = event;

      if (canUsePostTask) {
        const abortController = new AbortController();
        const { signal } = abortController;
        abortControllerRef.current = abortController;
        // postTask runs the handler outside a React render and before the next paint; the catch ignores abort errors.
        scheduler.postTask(commitOnOutsideMouseDown, { priority: 'user-blocking', signal }).catch(() => {});
      } else {
        frameRequestRef.current = requestAnimationFrame(commitOnOutsideMouseDown);
      }
    }

    function onWindowMouseDown(event: MouseEvent) {
      if (captureEventRef.current === event) commitOnOutsideMouseDown();
    }

    addEventListener('mousedown', onWindowCaptureMouseDown, { capture: true });
    addEventListener('mousedown', onWindowMouseDown);

    return () => {
      removeEventListener('mousedown', onWindowCaptureMouseDown, { capture: true });
      removeEventListener('mousedown', onWindowMouseDown);
      cancelTask();
    };
  }, [commitOnOutsideClick, cancelTask]);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (isComposingKey(event.nativeEvent)) return;
    if (event.key === 'Escape') onClose();
    else if (event.key === 'Enter') onClose(true);
    else if (tabLeavesEditor(event)) navigate(event);
  }

  function onEditorRowChange(row: TRow, commitChangesAndFocus = false) {
    editRow(row, commitChangesAndFocus, commitChangesAndFocus);
  }

  const { cellClass } = column;
  const className = getCellClassname(
    column,
    bodyCellFocusRing,
    'dg-editor-container',
    !column.editorOptions?.displayCellContent && 'p-0! [&>input]:border-0 [&>input]:bg-transparent',
    typeof cellClass === 'function' ? cellClass(row) : cellClass,
  );

  return (
    <div
      role="gridcell"
      aria-colindex={column.idx + 1}
      aria-selected
      className={className}
      style={getCellStyle(column)}
      onKeyDown={handleKeyDown}
      onMouseDownCapture={cancelTask}
    >
      {column.renderEditCell != null && (
        <>
          {column.renderEditCell({ column, row, rowIdx, onRowChange: onEditorRowChange, onClose })}
          {column.editorOptions?.displayCellContent &&
            column.renderCell({ column, row, rowIdx, isCellEditable: true, tabIndex: -1, onRowChange: onEditorRowChange, editCell })}
        </>
      )}
    </div>
  );
}
