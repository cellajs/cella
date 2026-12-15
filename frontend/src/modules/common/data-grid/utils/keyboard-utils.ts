// review:unreviewed

import type { KeyboardEvent } from 'react';
import type { Position } from '~/modules/common/data-grid/types';

// https://developer.mozilla.org/en-US/docs/Web/API/KeyboardEvent/key/Key_Values
const nonInputKeys = new Set([
  'Unidentified',
  'Alt',
  'AltGraph',
  'CapsLock',
  'Control',
  'Fn',
  'FnLock',
  'Meta',
  'NumLock',
  'ScrollLock',
  'Shift',
  'Tab',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'End',
  'Home',
  'PageDown',
  'PageUp',
  'Insert',
  'ContextMenu',
  'Escape',
  'Pause',
  'Play',
  'PrintScreen',
  'F1',
  // 'F2', /!\ specifically allowed, do not edit
  'F3',
  'F4',
  'F5',
  'F6',
  'F7',
  'F8',
  'F9',
  'F10',
  'F11',
  'F12',
]);

export const isCtrlKeyHeldDown = (e: KeyboardEvent): boolean => (e.ctrlKey || e.metaKey) && e.key !== 'Control';

// event.keyCode stays stable across keyboard languages, and event.nativeEvent.code would break copy/paste on DVORAK.
const vKey = 86;

/** Ctrl+V also starts the default cell editor: the paste goes into the editor. */
export function isDefaultCellInput(event: KeyboardEvent<HTMLDivElement>): boolean {
  if (isCtrlKeyHeldDown(event) && event.keyCode !== vKey) return false;
  return !nonInputKeys.has(event.key);
}

export function tabLeavesEditor({ key, target }: KeyboardEvent<HTMLDivElement>): boolean {
  if (key === 'Tab' && (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement)) {
    return target.closest('.dg-editor-container')?.querySelectorAll('input, textarea, select').length === 1;
  }
  return false;
}

interface NextPositionArgs {
  key: string;
  ctrlKey: boolean;
  shiftKey: boolean;
  position: Position;
  minRowIdx: number;
  maxRowIdx: number;
  maxColIdx: number;
  /** Row geometry for PageUp and PageDown; `clientHeight` is the rows' viewport height. */
  layout: {
    clientHeight: number;
    totalRowHeight: number;
    getRowTop: (rowIdx: number) => number;
    getRowHeight: (rowIdx: number) => number;
    findRowIdx: (offset: number) => number;
  };
}

/** The position a navigation key moves to, before focusable columns and row wrapping are applied. */
export function getNextPosition({ key, ctrlKey, shiftKey, position, minRowIdx, maxRowIdx, maxColIdx, layout }: NextPositionArgs): Position {
  const { idx, rowIdx } = position;

  switch (key) {
    case 'ArrowUp':
      return { idx, rowIdx: rowIdx - 1 };
    case 'ArrowDown':
      return { idx, rowIdx: rowIdx + 1 };
    case 'ArrowLeft':
      return { idx: idx - 1, rowIdx };
    case 'ArrowRight':
      return { idx: idx + 1, rowIdx };
    case 'Tab':
      return { idx: idx + (shiftKey ? -1 : 1), rowIdx };
    case 'Home':
      return { idx: 0, rowIdx: ctrlKey ? minRowIdx : rowIdx };
    case 'End':
      return { idx: maxColIdx, rowIdx: ctrlKey ? maxRowIdx : rowIdx };
    case 'PageUp': {
      if (rowIdx < 0) return position;
      const nextRowY = layout.getRowTop(rowIdx) + layout.getRowHeight(rowIdx) - layout.clientHeight;
      return { idx, rowIdx: nextRowY > 0 ? layout.findRowIdx(nextRowY) : 0 };
    }
    case 'PageDown': {
      const nextRowY = layout.getRowTop(rowIdx) + layout.clientHeight;
      return { idx, rowIdx: nextRowY < layout.totalRowHeight ? layout.findRowIdx(nextRowY) : maxRowIdx };
    }
    default:
      return position;
  }
}
