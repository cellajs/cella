// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { DataGrid } from '../data-grid';
import type { Column } from '../types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

type Row = { id: string };

const cases: { name: string; columns: Column<Row>[]; tracks: string }[] = [
  {
    name: 'a flexible width, a percentage with and without a maximum, and a number each get their own track',
    columns: [
      { key: 'name', name: 'Name', minWidth: 150 },
      { key: 'service', name: 'Service', width: '10%', minWidth: 150, maxWidth: 200 },
      { key: 'time', name: 'Time', width: '8%', minWidth: 120 },
      { key: 'count', name: 'Count', width: 80 },
    ],
    tracks: 'minmax(150px, 150fr) clamp(150px, 10%, 200px) max(120px, 8%) 80px',
  },
  {
    name: 'a grid without a flexible width gives the free width to its last column',
    columns: [
      { key: 'service', name: 'Service', width: '10%', minWidth: 150, maxWidth: 200 },
      { key: 'count', name: 'Count', width: 80 },
    ],
    tracks: 'clamp(150px, 10%, 200px) minmax(50px, 50fr)',
  },
];

it.each(cases)('$name', ({ columns, tracks }) => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);

  act(() => root.render(<DataGrid<Row> columns={columns} rows={[{ id: 'a' }]} rowKeyGetter={(row) => row.id} />));

  expect(container.querySelector<HTMLElement>('[role="grid"]')!.style.gridTemplateColumns).toBe(tracks);
  act(() => root.unmount());
  container.remove();
});
