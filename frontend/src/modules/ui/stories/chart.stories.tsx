// review:reviewed by:flipvanhaaren (2026-12-16, 102261a0)

import type { Meta, StoryObj } from '@storybook/react-vite';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Label, Line, LineChart, Pie, PieChart, XAxis } from 'recharts';
import { type ChartConfig, ChartContainer, ChartTooltip, ChartTooltipContent } from '~/modules/ui/chart';

const multiSeriesData = [
  { month: 'January', desktop: 186, mobile: 80 },
  { month: 'February', desktop: 305, mobile: 200 },
  { month: 'March', desktop: 237, mobile: 120 },
  { month: 'April', desktop: 73, mobile: 190 },
  { month: 'May', desktop: 209, mobile: 130 },
  { month: 'June', desktop: 214, mobile: 140 },
];

// shadcn's neutral series ramp: zinc 300, 500 and 800
const series = { light: 'oklch(0.871 0.006 286.286)', mid: 'oklch(0.552 0.016 285.938)', dark: 'oklch(0.274 0.006 286.033)' };

const multiSeriesConfig = {
  desktop: { label: 'Desktop', color: series.light },
  mobile: { label: 'Mobile', color: series.mid },
} satisfies ChartConfig;

const singleSeriesData = [
  { browser: 'chrome', visitors: 275, fill: 'var(--color-chrome)' },
  { browser: 'safari', visitors: 200, fill: 'var(--color-safari)' },
  { browser: 'other', visitors: 190, fill: 'var(--color-other)' },
];

const singleSeriesConfig = {
  visitors: { label: 'Visitors' },
  chrome: { label: 'Chrome', color: series.light },
  safari: { label: 'Safari', color: series.mid },
  other: { label: 'Other', color: series.dark },
} satisfies ChartConfig;

/** Charts built on Recharts. */
const meta = {
  title: 'ui/Chart',
  component: ChartContainer,
  tags: ['autodocs'],
  argTypes: {},
  args: {
    children: <div />,
    className: 'aspect-video',
  },
} satisfies Meta<typeof ChartContainer>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Combine multiple Area components to create a stacked area chart. */
export const StackedAreaChart: Story = {
  args: { config: multiSeriesConfig },
  render: (args) => (
    <ChartContainer {...args}>
      <AreaChart accessibilityLayer data={multiSeriesData} margin={{ left: 12, right: 12 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="month" tickLine={false} axisLine={false} tickMargin={8} tickFormatter={(value) => value.slice(0, 3)} />
        <ChartTooltip
          cursor={false}
          content={<ChartTooltipContent indicator="dot" payload={[]} coordinate={{ x: 0, y: 0 }} activeIndex={null} accessibilityLayer={false} />}
        />
        <Area dataKey="mobile" type="natural" fill="var(--color-mobile)" fillOpacity={0.4} stroke="var(--color-mobile)" stackId="a" />
        <Area dataKey="desktop" type="natural" fill="var(--color-desktop)" fillOpacity={0.4} stroke="var(--color-desktop)" stackId="a" />
      </AreaChart>
    </ChartContainer>
  ),
};

/** Combine multiple Bar components to create a stacked bar chart. */
export const StackedBarChart: Story = {
  args: { config: multiSeriesConfig },
  render: (args) => (
    <ChartContainer {...args}>
      <BarChart accessibilityLayer data={multiSeriesData}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="month" tickLine={false} tickMargin={10} axisLine={false} tickFormatter={(value) => value.slice(0, 3)} />
        <ChartTooltip
          cursor={false}
          content={<ChartTooltipContent indicator="dashed" payload={[]} coordinate={{ x: 0, y: 0 }} activeIndex={null} accessibilityLayer={false} />}
        />
        <Bar dataKey="desktop" fill="var(--color-desktop)" radius={4} />
        <Bar dataKey="mobile" fill="var(--color-mobile)" radius={4} />
      </BarChart>
    </ChartContainer>
  ),
};

/** Combine multiple Line components in one line chart. */
export const MultiLineChart: Story = {
  args: { config: multiSeriesConfig },
  render: (args) => (
    <ChartContainer {...args}>
      <LineChart accessibilityLayer data={multiSeriesData} margin={{ left: 12, right: 12 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="month" tickLine={false} axisLine={false} tickMargin={8} tickFormatter={(value) => value.slice(0, 3)} />
        <ChartTooltip
          cursor={false}
          content={<ChartTooltipContent hideLabel payload={[]} coordinate={{ x: 0, y: 0 }} activeIndex={null} accessibilityLayer={false} />}
        />
        <Line dataKey="desktop" type="natural" stroke="var(--color-desktop)" strokeWidth={2} dot={false} />
        <Line dataKey="mobile" type="natural" stroke="var(--color-mobile)" strokeWidth={2} dot={false} />
      </LineChart>
    </ChartContainer>
  ),
};

/** Combine Pie and Label components to create a doughnut chart. */
export const DoughnutChart: Story = {
  args: { config: singleSeriesConfig },
  render: (args) => {
    const totalVisitors = singleSeriesData.reduce((acc, curr) => acc + curr.visitors, 0);
    return (
      <ChartContainer {...args}>
        <PieChart>
          <ChartTooltip
            cursor={false}
            content={<ChartTooltipContent hideLabel payload={[]} coordinate={{ x: 0, y: 0 }} activeIndex={null} accessibilityLayer={false} />}
          />
          <Pie data={singleSeriesData} dataKey="visitors" nameKey="browser" innerRadius={48} strokeWidth={5}>
            <Label
              content={({ viewBox }) => {
                if (viewBox && 'cx' in viewBox && 'cy' in viewBox) {
                  return (
                    <text x={viewBox.cx} y={viewBox.cy} textAnchor="middle" dominantBaseline="middle">
                      <tspan x={viewBox.cx} y={viewBox.cy} className="fill-foreground text-3xl font-bold">
                        {totalVisitors.toLocaleString()}
                      </tspan>
                      <tspan x={viewBox.cx} y={(viewBox.cy || 0) + 24} className="fill-muted-foreground">
                        Visitors
                      </tspan>
                    </text>
                  );
                }
                return null;
              }}
            />
          </Pie>
        </PieChart>
      </ChartContainer>
    );
  },
};
