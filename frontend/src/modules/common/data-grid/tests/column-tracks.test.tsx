// review:unreviewed

// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { DataGrid } from '~/modules/common/data-grid/data-grid';
import type { Column } from '~/modules/common/data-grid/types';

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

interface Row {
  id: string;
}

const cases: { name: string; columns: Column<Row>[]; widths?: [string, number][]; tracks: string }[] = [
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
  {
    name: 'right of a pinned column the flexible column shares the free width and a fixed one may shrink to its minimum',
    columns: [
      { key: 'id', name: 'ID', width: 72 },
      { key: 'name', name: 'Name', minWidth: 280, resizable: true },
      { key: 'bars', name: 'Bars', width: '18%', minWidth: 124, maxWidth: 280 },
      { key: 'count', name: 'Count', minWidth: 120 },
      { key: 'writes', name: 'Writes', width: 92 },
    ],
    widths: [['name', 400]],
    tracks: '72px 400px minmax(124px, clamp(124px, 18%, 280px)) minmax(120px, 120fr) minmax(50px, 92px)',
  },
  {
    name: 'with no flexible column left, the column a drag pinned fills the grid from its width',
    columns: [
      { key: 'name', name: 'Name', minWidth: 280, resizable: true },
      { key: 'count', name: 'Count', width: 104 },
    ],
    widths: [['name', 300]],
    tracks: 'minmax(300px, 1fr) minmax(50px, 104px)',
  },
];

it.each(cases)('$name', ({ columns, widths, tracks }) => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);

  act(() =>
    root.render(
      <DataGrid<Row>
        columns={columns}
        rows={[{ id: 'a' }]}
        rowKeyGetter={(row) => row.id}
        rowHeight={52}
        enableVirtualization
        columnWidths={new Map(widths)}
        onColumnWidthsChange={() => {}}
      />,
    ),
  );

  expect(container.querySelector<HTMLElement>('[role="grid"]')!.style.gridTemplateColumns).toBe(tracks);
  act(() => root.unmount());
  container.remove();
});
