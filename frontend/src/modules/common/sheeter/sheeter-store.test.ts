// review:unreviewed

// @vitest-environment jsdom
import { createRef } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type SheetData, sheeter } from './sheeter-store';

const sheet = (id: string, data: Partial<SheetData> = {}): SheetData => ({ id, side: 'right', triggerRef: createRef(), ...data });

const openIds = () => sheeter.getState().sheets.flatMap((s) => (s.open ? [s.id] : []));

describe('sheeter store', () => {
  beforeEach(() => sheeter.setState({ sheets: [] }));

  it('runs onClose after the store closed the sheet, so a sheet that onClose opens stays', () => {
    let idsDuringClose: string[] | null = null;
    sheeter.getState().create(
      null,
      sheet('a', {
        onClose: () => {
          idsDuringClose = openIds();
          sheeter.getState().create(null, sheet('b'));
        },
      }),
    );

    sheeter.getState().remove('a');

    expect(idsDuringClose).toEqual([]);
    expect(openIds()).toEqual(['b']);
  });

  it('replace merges into an open sheet in place', () => {
    sheeter.getState().create('first', sheet('a', { title: 'A', keepOnRouteChange: true }));
    sheeter.getState().create(null, sheet('b'));

    const id = sheeter.getState().replace('second', sheet('a', { side: 'left' }));

    expect(id).toBe('a');
    expect(openIds()).toEqual(['a', 'b']);
    expect(sheeter.getState().get('a')).toMatchObject({ content: 'second', side: 'left', title: 'A', open: true, keepOnRouteChange: true });
  });

  it('closes a sheet in place on remove and runs onClose once', () => {
    const onClose = vi.fn();
    sheeter.getState().create(null, sheet('a', { onClose }));

    sheeter.getState().remove('a');
    sheeter.getState().remove('a');

    expect(sheeter.getState().sheets.map((s) => [s.id, s.open])).toEqual([['a', false]]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
