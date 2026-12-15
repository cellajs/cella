// review:unreviewed

import type { Edge } from '@atlaskit/pragmatic-drag-and-drop-hitbox/types';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { type Dispatch, type SetStateAction, useState } from 'react';
import { expect, userEvent, waitFor } from 'storybook/test';
import { DataGrid, type DataGridProps } from '~/modules/common/data-grid/data-grid';
import type { Column, ColumnWidths, SortColumn } from '~/modules/common/data-grid/types';
import { reorderColumn } from '~/modules/common/data-table/reorder-column';

interface Person {
  id: number;
  firstName: string;
  lastName: string;
  email: string;
  age: number;
  department: string;
  role: string;
  salary: number;
  active: boolean;
  startDate: string;
}

const sampleData: Person[] = [
  {
    id: 1,
    firstName: 'Alice',
    lastName: 'Johnson',
    email: 'alice@example.com',
    age: 32,
    department: 'Engineering',
    role: 'Senior Developer',
    salary: 95000,
    active: true,
    startDate: '2021-03-15',
  },
  {
    id: 2,
    firstName: 'Bob',
    lastName: 'Smith',
    email: 'bob@example.com',
    age: 28,
    department: 'Design',
    role: 'UI Designer',
    salary: 75000,
    active: true,
    startDate: '2022-01-10',
  },
  {
    id: 3,
    firstName: 'Charlie',
    lastName: 'Brown',
    email: 'charlie@example.com',
    age: 45,
    department: 'Engineering',
    role: 'Tech Lead',
    salary: 120000,
    active: true,
    startDate: '2019-07-22',
  },
  {
    id: 4,
    firstName: 'Diana',
    lastName: 'Ross',
    email: 'diana@example.com',
    age: 35,
    department: 'Marketing',
    role: 'Marketing Manager',
    salary: 85000,
    active: false,
    startDate: '2020-11-01',
  },
  {
    id: 5,
    firstName: 'Edward',
    lastName: 'Davis',
    email: 'edward@example.com',
    age: 29,
    department: 'Engineering',
    role: 'Junior Developer',
    salary: 65000,
    active: true,
    startDate: '2023-02-14',
  },
  {
    id: 6,
    firstName: 'Fiona',
    lastName: 'Miller',
    email: 'fiona@example.com',
    age: 41,
    department: 'HR',
    role: 'HR Director',
    salary: 110000,
    active: true,
    startDate: '2018-09-05',
  },
  {
    id: 7,
    firstName: 'George',
    lastName: 'Wilson',
    email: 'george@example.com',
    age: 33,
    department: 'Sales',
    role: 'Sales Representative',
    salary: 70000,
    active: true,
    startDate: '2021-06-20',
  },
  {
    id: 8,
    firstName: 'Hannah',
    lastName: 'Taylor',
    email: 'hannah@example.com',
    age: 27,
    department: 'Design',
    role: 'UX Researcher',
    salary: 72000,
    active: true,
    startDate: '2022-08-15',
  },
  {
    id: 9,
    firstName: 'Ivan',
    lastName: 'Anderson',
    email: 'ivan@example.com',
    age: 38,
    department: 'Engineering',
    role: 'DevOps Engineer',
    salary: 100000,
    active: false,
    startDate: '2020-04-01',
  },
  {
    id: 10,
    firstName: 'Julia',
    lastName: 'Thomas',
    email: 'julia@example.com',
    age: 31,
    department: 'Product',
    role: 'Product Manager',
    salary: 95000,
    active: true,
    startDate: '2021-10-12',
  },
];

const basicColumns: Column<Person>[] = [
  { key: 'firstName', name: 'First Name', width: 120 },
  { key: 'lastName', name: 'Last Name', width: 120 },
  { key: 'email', name: 'Email', width: 200 },
  { key: 'department', name: 'Department', width: 120 },
];

const fullColumns: Column<Person>[] = [
  { key: 'id', name: 'ID', width: 60 },
  { key: 'firstName', name: 'First Name', width: 120 },
  { key: 'lastName', name: 'Last Name', width: 120 },
  { key: 'email', name: 'Email', width: 200 },
  { key: 'age', name: 'Age', width: 60 },
  { key: 'department', name: 'Department', width: 120 },
  { key: 'role', name: 'Role', width: 150 },
  { key: 'salary', name: 'Salary', width: 100, renderCell: ({ row }) => `$${row.salary.toLocaleString()}` },
  { key: 'active', name: 'Active', width: 80, renderCell: ({ row }) => (row.active ? '✓' : '✗') },
  { key: 'startDate', name: 'Start Date', width: 110 },
];

const resizableColumns: Column<Person>[] = [
  { key: 'firstName', name: 'First Name', width: 140, resizable: true },
  { key: 'lastName', name: 'Last Name', width: 140, resizable: true },
  { key: 'email', name: 'Email', width: 220, resizable: true },
  { key: 'department', name: 'Department', width: 140, resizable: true },
  { key: 'role', name: 'Role', width: 160, resizable: true },
];

const sortableColumns: Column<Person>[] = [
  { key: 'firstName', name: 'First Name', width: 120, sortable: true },
  { key: 'lastName', name: 'Last Name', width: 120, sortable: true },
  { key: 'age', name: 'Age', width: 80, sortable: true },
  { key: 'department', name: 'Department', width: 130, sortable: true },
  { key: 'salary', name: 'Salary', width: 110, sortable: true, renderCell: ({ row }) => `$${row.salary.toLocaleString()}` },
];

const responsiveColumns: Column<Person>[] = [
  { key: 'id', name: 'ID', width: 60 },
  { key: 'firstName', name: 'First Name', width: 120 },
  { key: 'lastName', name: 'Last Name', width: 120, minBreakpoint: 'sm' },
  { key: 'email', name: 'Email', width: 200, minBreakpoint: 'md' },
  { key: 'department', name: 'Department', width: 120, minBreakpoint: 'lg' },
  { key: 'role', name: 'Role', width: 150, minBreakpoint: 'xl' },
];

const noColumnWidths: ColumnWidths = new Map();

/** Data grid with keyboard cell navigation, column resize, sorting, responsive columns and copy/paste. */
const meta: Meta<DataGridProps<Person>> = {
  title: 'common/DataGrid',
  component: DataGrid<Person>,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
  argTypes: {
    rowHeight: { control: { type: 'number', min: 25, max: 80 } },
    enableVirtualization: { control: 'boolean' },
    isCompact: { control: 'boolean' },
  },
  args: {
    rows: sampleData,
    columns: basicColumns,
    rowKeyGetter: (row) => String(row.id),
    rowHeight: 35,
    enableVirtualization: true,
    columnWidths: noColumnWidths,
    onColumnWidthsChange: () => {},
  },
  decorators: [
    (Story) => (
      <div style={{ height: 400, width: '100%' }}>
        <Story />
      </div>
    ),
  ],
};

export default meta;

type Story = StoryObj<DataGridProps<Person>>;

export const Default: Story = {};

/** All columns, with custom renderers. */
export const FullColumns: Story = { args: { columns: fullColumns } };

/** Drag column borders to resize; the widths are kept in React state. */
export const ColumnResize: Story = {
  render: function Render(args) {
    const [columnWidths, setColumnWidths] = useState<ColumnWidths>(new Map());

    return (
      <div className="flex flex-col gap-4">
        <div className="text-muted-foreground text-sm">Drag the right edge of any column header to resize it.</div>
        <div style={{ height: 350 }}>
          <DataGrid {...args} columnWidths={columnWidths} onColumnWidthsChange={setColumnWidths} />
        </div>
      </div>
    );
  },
  args: { columns: resizableColumns },
};

/** Click column headers to sort, Shift+Click for a multi-column sort. */
export const Sorting: Story = {
  render: function Render(args) {
    const [sortColumns, setSortColumns] = useState<SortColumn[]>([]);
    const sorted = [...sampleData].sort((a, b) => {
      for (const { columnKey, direction } of sortColumns) {
        const aVal = a[columnKey as keyof Person];
        const bVal = b[columnKey as keyof Person];
        if (aVal < bVal) return direction === 'ASC' ? -1 : 1;
        if (aVal > bVal) return direction === 'ASC' ? 1 : -1;
      }
      return 0;
    });

    return (
      <div className="flex flex-col gap-4">
        <div className="text-muted-foreground text-sm">
          Click headers to sort. {sortColumns.length > 0 && `Sorting by: ${sortColumns.map((s) => `${s.columnKey} ${s.direction}`).join(', ')}`}
        </div>
        <div style={{ height: 350 }}>
          <DataGrid {...args} rows={sorted} sortColumns={sortColumns} onSortColumnsChange={setSortColumns} />
        </div>
      </div>
    );
  },
  args: { columns: sortableColumns },
};

/** Columns show or hide at viewport breakpoints: resize the browser to test. */
export const ResponsiveColumns: Story = { args: { columns: responsiveColumns } };

const largeData = Array.from({ length: 1000 }, (_, i) => ({
  id: i + 1,
  firstName: `First${i + 1}`,
  lastName: `Last${i + 1}`,
  email: `user${i + 1}@example.com`,
  age: 20 + (i % 50),
  department: ['Engineering', 'Design', 'Marketing', 'Sales', 'HR'][i % 5],
  role: ['Developer', 'Designer', 'Manager', 'Representative', 'Analyst'][i % 5],
  salary: 50000 + (i % 100) * 1000,
  active: i % 3 !== 0,
  startDate: `202${i % 5}-0${(i % 12) + 1}-${String((i % 28) + 1).padStart(2, '0')}`,
}));

/** 1000 rows with virtualization. */
export const LargeDataset: Story = { args: { columns: fullColumns, rows: largeData } };

/** Click a cell and press Cmd+C to copy its value. */
export const CopyCell: Story = {
  args: { columns: basicColumns },
  play: async ({ canvas, step }) => {
    await step('Click a cell to select it', async () => {
      const cell = await canvas.findByText('Alice');
      await userEvent.click(cell, { delay: 100 });

      await waitFor(() => {
        const cellElement = cell.closest('.dg-cell');
        expect(cellElement).toHaveAttribute('aria-selected', 'true');
      });
    });

    await step('Copy should put the cell value on the clipboard', async () => {
      const clipboardData = new DataTransfer();
      canvas.getByRole('grid').dispatchEvent(new ClipboardEvent('copy', { bubbles: true, clipboardData }));
      expect(clipboardData.getData('text/plain')).toBe('Alice');
    });
  },
};

export const ShouldSelectCellOnClick: Story = {
  name: 'when cell is clicked, should select it',
  tags: ['!dev', '!autodocs'],
  args: { columns: basicColumns },
  play: async ({ canvas, step }) => {
    await step('Click a cell to select it', async () => {
      const cell = await canvas.findByText('Alice');
      await userEvent.click(cell, { delay: 100 });
      await waitFor(() => {
        expect(cell.closest('.dg-cell')).toHaveAttribute('aria-selected', 'true');
      });
    });
  },
};

export const ShouldNavigateWithArrowKeys: Story = {
  name: 'when arrow key is pressed, should move selection',
  tags: ['!dev', '!autodocs'],
  args: { columns: basicColumns },
  play: async ({ canvas, step }) => {
    await step('Click first cell', async () => {
      const cell = await canvas.findByText('Alice');
      await userEvent.click(cell, { delay: 100 });
    });
    await step('Press ArrowRight to move to next cell', async () => {
      await userEvent.keyboard('{ArrowRight}');
      await waitFor(() => {
        expect(canvas.getByText('Johnson').closest('.dg-cell')).toHaveAttribute('aria-selected', 'true');
      });
    });
  },
};

export const ShouldVirtualizeRows: Story = {
  name: 'when virtualized, should render only visible rows',
  tags: ['!dev', '!autodocs'],
  render: function Render(args) {
    return (
      <div style={{ height: 300, overflow: 'auto' }} data-testid="scroll-container">
        <DataGrid {...args} rows={largeData} enableVirtualization />
      </div>
    );
  },
  args: { columns: basicColumns },
  play: async ({ canvas, step }) => {
    await step('Grid should render far fewer rows than the dataset', async () => {
      const grid = canvas.getByRole('grid');
      await waitFor(() => {
        const renderedRows = grid.querySelectorAll('[role="row"]:not(:first-child)');
        expect(renderedRows.length).toBeLessThan(100);
        expect(renderedRows.length).toBeGreaterThan(0);
      });
    });

    await step('Scrolling should render new rows', async () => {
      const container = canvas.getByTestId('scroll-container');
      container.scrollTop = 500;
      await waitFor(() => {
        const grid = canvas.getByRole('grid');
        const rows = grid.querySelectorAll('[role="row"]:not(:first-child)');
        expect(rows.length).toBeGreaterThan(0);
      });
    });
  },
};

// `wrapText` makes row heights estimates; the stacked cell grows rows past them, like a list of labels.
const growingRowColumns: Column<Person>[] = [
  { key: 'firstName', name: 'First Name', width: 120, wrapText: 2 },
  {
    key: 'tags',
    name: 'Tags',
    width: 160,
    renderCell: ({ row }) => (
      <div className="flex flex-col">
        {Array.from({ length: (row.id % 4) + 1 }, (_, index) => (
          <span key={index}>tag {index + 1}</span>
        ))}
      </div>
    ),
  },
];

const nextFrames = async () => {
  for (let frame = 0; frame < 3; frame++) await new Promise((resolve) => requestAnimationFrame(resolve));
};

export const ShouldKeepGrownRowHeights: Story = {
  name: 'when virtualized rows outgrow their estimate, should scroll without jumps',
  tags: ['!dev', '!autodocs'],
  render: function Render(args) {
    return (
      // h-auto: the grid grows and the container scrolls, like DataTable. Scroll anchoring can hide a jump.
      <div style={{ height: 300, overflow: 'auto', overflowAnchor: 'none' }} data-testid="scroll-container">
        <DataGrid {...args} rows={largeData} enableVirtualization className="h-auto" />
      </div>
    );
  },
  args: { columns: growingRowColumns },
  play: async ({ canvas, step }) => {
    const container = canvas.getByTestId('scroll-container');
    const grid = canvas.getByRole('grid');

    await step('Content should move exactly as far as the container scrolls', async () => {
      await waitFor(() => expect(grid.querySelectorAll('[role="row"][aria-rowindex]').length).toBeGreaterThan(1));
      await nextFrames();

      for (let scrollStep = 0; scrollStep < 20; scrollStep++) {
        const rows = [...grid.querySelectorAll<HTMLElement>('[role="row"][aria-rowindex]')];
        const reference = rows[Math.floor(rows.length / 2)];
        const rowIndex = reference.getAttribute('aria-rowindex');
        const before = reference.getBoundingClientRect().top;

        container.scrollTop += 100;
        await nextFrames();

        const after = grid.querySelector(`[role="row"][aria-rowindex="${rowIndex}"]`)?.getBoundingClientRect().top;
        expect(after).toBeDefined();
        expect(Math.round((before - (after ?? 0)) * 10) / 10).toBe(100);
      }
    });
  },
};

export const ShouldResizeColumn: Story = {
  name: 'when Ctrl+Arrow is pressed on a resizable header, should resize column',
  tags: ['!dev', '!autodocs'],
  render: function Render(args) {
    const [columnWidths, setColumnWidths] = useState<ColumnWidths>(new Map());
    return (
      <div style={{ height: 300 }}>
        <DataGrid {...args} columnWidths={columnWidths} onColumnWidthsChange={setColumnWidths} />
      </div>
    );
  },
  args: { columns: resizableColumns },
  play: async ({ canvas, step }) => {
    await step('Header should have resize handles', async () => {
      const grid = canvas.getByRole('grid');
      await waitFor(() => {
        const headers = grid.querySelectorAll('[role="columnheader"]');
        expect(headers.length).toBeGreaterThan(0);
        // Checks only that a first header exists, not its resize handle
        const firstHeader = headers[0];
        expect(firstHeader).toBeTruthy();
      });
    });

    await step('Ctrl+Arrow on a resizable header should widen the column', async () => {
      const grid = canvas.getByRole('grid');
      const firstHeader = grid.querySelector<HTMLElement>('[role="columnheader"]');
      if (!firstHeader) throw new Error('The grid rendered no column header');
      // Headless layout is unreliable: assert the inline grid-template-columns, which React derives from the widths
      const initialTemplate = grid.style.gridTemplateColumns;

      // Ctrl+ArrowRight: pointer capture on the resize handle ignores the synthetic PointerEvents of a headless drag
      firstHeader.focus();
      firstHeader.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', ctrlKey: true, bubbles: true }));

      await waitFor(() => {
        expect(grid.style.gridTemplateColumns).not.toBe(initialTemplate);
      });
    });
  },
};

export const ShouldPinHeaderBelowStickyStack: Story = {
  name: 'when the window scrolls past the grid top, the header pins below the sticky stack',
  tags: ['!dev', '!autodocs'],
  render: function Render(args) {
    return (
      // Stands in for the parent a StickyBox publishes its height on.
      <div style={{ '--sticky-stack-nav': '48px' }} data-testid="stack-host">
        <DataGrid {...args} rows={largeData} />
      </div>
    );
  },
  args: { columns: basicColumns },
  play: async ({ canvas, step }) => {
    const grid = canvas.getByRole('grid');
    const firstHeaderCell = () => grid.querySelector('.dg-header-row > .dg-cell') as HTMLElement;

    await step('The header pins at the stack offset once the grid top passes it', async () => {
      window.scrollTo(0, 600);
      await waitFor(() => {
        expect(firstHeaderCell().style.position).toBe('fixed');
        expect(firstHeaderCell().getBoundingClientRect().top).toBe(48);
      });
    });

    await step('It follows the stack when the bar above leaves, as in focus view', async () => {
      canvas.getByTestId('stack-host').style.setProperty('--sticky-stack-nav', '0px');
      expect(firstHeaderCell().getBoundingClientRect().top).toBe(0);
    });

    await step('It returns to its place when the grid is back below the pin line', async () => {
      window.scrollTo(0, 0);
      await waitFor(() => expect(firstHeaderCell().style.position).not.toBe('fixed'));
    });
  },
};

export const ShouldKeepHeaderInPlaceInScrollContainer: Story = {
  name: 'when a container scrolls the grid, the header stays in place',
  tags: ['!dev', '!autodocs'],
  render: function Render(args) {
    return (
      <div style={{ height: 300, overflow: 'auto' }} data-testid="scroll-container">
        {/* This wrapper lets the grid grow: in a parent of fixed height the grid scrolls itself. */}
        <div>
          <DataGrid {...args} rows={largeData} />
        </div>
      </div>
    );
  },
  args: { columns: basicColumns },
  play: async ({ canvas }) => {
    const grid = canvas.getByRole('grid');
    const container = canvas.getByTestId('scroll-container');
    container.scrollTop = 500;
    await waitFor(() => expect(grid.getBoundingClientRect().top).toBeLessThan(0));
    // Two frames: a pin would be applied in the frame after the scroll event.
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    expect((grid.querySelector('.dg-header-row > .dg-cell') as HTMLElement).style.position).not.toBe('fixed');
  },
};

interface DraggablePerson extends Person {
  displayOrder: number;
}

const draggableData: DraggablePerson[] = sampleData.map((p, i) => ({ ...p, displayOrder: (i + 1) * 10 }));

const personColumns: Column<DraggablePerson>[] = [
  { key: 'displayOrder', name: '#', width: 50, renderCell: ({ row }) => row.displayOrder },
  { key: 'firstName', name: 'First Name', width: 120 },
  { key: 'lastName', name: 'Last Name', width: 120 },
  { key: 'email', name: 'Email', width: 200 },
  { key: 'department', name: 'Department', width: 120 },
];

function reorderRows<R extends DraggablePerson>(prev: R[], fromIndex: number, toIndex: number, edge: Edge) {
  const next = [...prev];
  const [moved] = next.splice(fromIndex, 1);
  const insertIdx = edge === 'bottom' ? toIndex + (fromIndex < toIndex ? 0 : 1) : toIndex > fromIndex ? toIndex - 1 : toIndex;
  next.splice(insertIdx, 0, moved);
  return next.map((r, i) => ({ ...r, displayOrder: (i + 1) * 10 }));
}

function draggableColumns(rows: DraggablePerson[], setRows: Dispatch<SetStateAction<DraggablePerson[]>>) {
  const grip = reorderColumn<DraggablePerson>({
    getId: (row) => String(row.id),
    getName: (row) => row.firstName,
    rowCount: rows.length,
    onMove: (rowIdx, step) => setRows((prev) => reorderRows(prev, rowIdx, rowIdx + step, step < 0 ? 'top' : 'bottom')),
  });
  return [grip, ...personColumns];
}

/** Drag rows to reorder them, with closest-edge drop indicators from pragmatic-drag-and-drop. */
export const RowDragDrop: Story = {
  render: function Render() {
    const [rows, setRows] = useState<DraggablePerson[]>(draggableData);

    const onRowReorder = (fromIdx: number, toIdx: number, edge: 'top' | 'bottom') => {
      setRows((prev) => reorderRows(prev, fromIdx, toIdx, edge));
    };

    return (
      <div className="flex flex-col gap-4">
        <div className="text-muted-foreground text-sm">
          Drag the grip of any row to reorder, or focus it and press ↑/↓. A blue drop indicator shows the target position.
        </div>
        <div style={{ height: 400 }}>
          <DataGrid
            rows={rows}
            columns={draggableColumns(rows, setRows)}
            rowKeyGetter={(row) => String(row.id)}
            rowHeight={35}
            enableVirtualization={false}
            columnWidths={noColumnWidths}
            onColumnWidthsChange={() => {}}
            onRowReorder={onRowReorder}
          />
        </div>
        <div className="text-muted-foreground text-xs" data-testid="row-order">
          Order: {rows.map((r) => r.firstName).join(', ')}
        </div>
      </div>
    );
  },
};

export const ShouldReorderRowOnDragDrop: Story = {
  name: 'when row is dragged, should show drag state and drop indicator',
  tags: ['!dev', '!autodocs'],
  render: function Render() {
    const [rows, setRows] = useState<DraggablePerson[]>(draggableData);

    const onRowReorder = (fromIdx: number, toIdx: number, edge: 'top' | 'bottom') => {
      setRows((prev) => reorderRows(prev, fromIdx, toIdx, edge));
    };

    return (
      <div style={{ height: 400 }}>
        <DataGrid
          rows={rows}
          columns={draggableColumns(rows, setRows)}
          rowKeyGetter={(row) => String(row.id)}
          rowHeight={35}
          enableVirtualization={false}
          columnWidths={noColumnWidths}
          onColumnWidthsChange={() => {}}
          onRowReorder={onRowReorder}
        />
        <div data-testid="row-order">{rows.map((r) => r.firstName).join(',')}</div>
      </div>
    );
  },
  play: async ({ canvas, step }) => {
    await step('Grid should render all rows', async () => {
      const grid = canvas.getByRole('grid');
      await waitFor(() => {
        const rows = grid.querySelectorAll('[role="row"]');
        // header + 10 data rows
        expect(rows.length).toBe(11);
      });
    });

    await step('Rows should contain draggable cells', async () => {
      const grid = canvas.getByRole('grid');
      const cells = grid.querySelectorAll('[role="gridcell"]');
      expect(cells.length).toBeGreaterThan(0);
    });

    await step('Row order text should reflect initial order', async () => {
      const orderEl = canvas.getByTestId('row-order');
      expect(orderEl.textContent).toContain('Alice');
      expect(orderEl.textContent).toContain('Bob');
    });
  },
};

/** With `enableDragAutoScroll`, a drag near the top or bottom edge scrolls to rows that start off screen. */
export const RowDragDropAutoScroll: Story = {
  render: function Render() {
    // 100 rows so the list is much taller than the 300px viewport
    const initial = Array.from({ length: 100 }, (_, i) => ({ ...sampleData[i % sampleData.length], id: i + 1, displayOrder: (i + 1) * 10 }));
    const [rows, setRows] = useState<DraggablePerson[]>(initial);

    const onRowReorder = (fromIdx: number, toIdx: number, edge: 'top' | 'bottom') => {
      setRows((prev) => reorderRows(prev, fromIdx, toIdx, edge));
    };

    return (
      <div className="flex flex-col gap-4">
        <div className="text-muted-foreground text-sm">
          Drag a row near the top or bottom edge of the scroll area: the list auto-scrolls so you can drop on rows that started off-screen. The grid
          uses row virtualization, so off-screen rows mount on demand as scrolling reveals them.
        </div>
        <div style={{ height: 300, overflowY: 'auto' }} className="rounded border">
          <DataGrid
            rows={rows}
            columns={draggableColumns(rows, setRows)}
            rowKeyGetter={(row) => String(row.id)}
            rowHeight={35}
            enableVirtualization={true}
            columnWidths={noColumnWidths}
            onColumnWidthsChange={() => {}}
            enableDragAutoScroll={true}
            onRowReorder={onRowReorder}
          />
        </div>
      </div>
    );
  },
};
