// review:unreviewed

import { ArrowRightIcon, DatabaseIcon, MonitorIcon, ServerIcon } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { objectEntries } from 'shared/utils/object-keys';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { useInView } from '~/hooks/use-in-view';
import type { TKey } from '~/lib/i18n-locales';
import { KeyedTrans } from '~/modules/common/keyed-trans';
import { fadeMotion } from '~/modules/common/motion-presets';
import { SegmentedControl, SegmentedControlItem } from '~/modules/ui/segmented-control';
import { cn } from '~/utils/cn';

type SyncMode = 'rest' | 'cdc' | 'yjs' | 'vm';

// Parts in story order: a part's own lines are the ones the part before it lacked.
const modeOrder: SyncMode[] = ['rest', 'cdc', 'yjs', 'vm'];

// Node rows in percent of the container height; the columns follow.
const nodes = {
  database: { y: 80, Icon: DatabaseIcon, label: 'Postgres DB' },
  api: { y: 20, Icon: ServerIcon, label: 'API server' },
  cdc: { y: 80, Icon: ServerIcon, label: 'CDC' },
  client: { y: 20, Icon: MonitorIcon, label: 'Client' },
  yjs: { y: 80, Icon: ServerIcon, label: 'Yjs relay' },
} as const;

type NodeKey = keyof typeof nodes;

// Node columns in percent of the container width. A phone spreads them to the edges, where its small boxes would leave
// the margins empty; from `sm` up the gentler line angles keep the labels clear of the boxes.
const columns: Record<'phone' | 'wide', Record<NodeKey, number>> = {
  phone: { yjs: 13, client: 22, database: 50, api: 78, cdc: 87 },
  wide: { yjs: 20, client: 35, database: 50, api: 65, cdc: 80 },
};

interface Edge {
  /** Names a second line between the same two nodes. */
  id?: string;
  from: NodeKey;
  to: NodeKey;
  label: string;
  labelOffset?: number;
  offset?: number;
  /** Adds a start arrowhead. */
  bidirectional?: boolean;
  stroke: string;
  /** A stream connection: dashed, with dashes that flow. Others are solid. */
  stream?: boolean;
}

const requestStroke = '#9ca3af';

const edges: Edge[] = [
  // REST request/response flow.
  { from: 'cdc', to: 'database', stroke: requestStroke, label: 'SQL', offset: -6, labelOffset: -14 },
  { from: 'yjs', to: 'database', stroke: requestStroke, label: 'SQL', labelOffset: -14, bidirectional: true },
  { from: 'yjs', to: 'api', stroke: requestStroke, label: 'Save', labelOffset: 14 },
  // Stream connections.
  { from: 'client', to: 'api', stroke: 'var(--primary)', label: 'HTTP', offset: 10, bidirectional: true, stream: true },
  { from: 'api', to: 'database', stroke: 'var(--primary)', label: 'SQL', labelOffset: 22, bidirectional: true, stream: true },
  { from: 'database', to: 'cdc', stroke: '#eab308', label: 'WAL stream', offset: -8, labelOffset: -14, stream: true },
  { from: 'cdc', to: 'api', stroke: '#3b82f6', label: 'Changes', labelOffset: 30, stream: true },
  { from: 'api', to: 'client', stroke: '#22c55e', label: 'SSE', labelOffset: 14, offset: 18, stream: true },
  { from: 'client', to: 'yjs', stroke: '#a855f7', label: 'Changes', labelOffset: 30, bidirectional: true, stream: true },
  // Part 4: the workers run inside the API server's VM, so their two outside connections end at that VM.
  { id: 'vm-wal', from: 'database', to: 'api', stroke: '#eab308', label: 'WAL stream', offset: 12, labelOffset: 44, stream: true },
  // Runs between HTTP and SSE, so its label stacks above SSE's.
  {
    id: 'vm-socket',
    from: 'client',
    to: 'api',
    stroke: '#a855f7',
    label: 'Changes',
    offset: -4,
    labelOffset: -42,
    bidirectional: true,
    stream: true,
  },
];

const edgeKey = (edge: Edge) => edge.id ?? `${edge.from}-${edge.to}`;

const edgeByKey: Record<string, Edge> = Object.fromEntries(edges.map((edge) => [edgeKey(edge), edge]));

// Which nodes and edges participate in each mode. Edge keys are `${from}-${to}`, or the edge's `id`.
const modeConfig: Record<SyncMode, { nodes: NodeKey[]; edges: string[] }> = {
  rest: { nodes: ['database', 'api', 'client'], edges: ['client-api', 'api-database'] },
  cdc: {
    nodes: ['database', 'api', 'cdc', 'client'],
    edges: ['client-api', 'api-database', 'cdc-database', 'database-cdc', 'cdc-api', 'api-client'],
  },
  yjs: {
    nodes: ['database', 'api', 'cdc', 'client', 'yjs'],
    edges: ['client-api', 'api-database', 'cdc-database', 'database-cdc', 'cdc-api', 'api-client', 'client-yjs', 'yjs-database', 'yjs-api'],
  },
  vm: { nodes: ['database', 'api', 'client'], edges: ['client-api', 'api-database', 'api-client', 'vm-wal', 'vm-socket'] },
};

// Per part: the toggle label, and the text shown between the toggle and the diagram, with inline <strong> markup.
const modeText: Record<SyncMode, { label: TKey; text: TKey }> = {
  rest: { label: 'about:sync_diagram.part_1.label', text: 'about:sync_diagram.part_1.text' },
  cdc: { label: 'about:sync_diagram.part_2.label', text: 'about:sync_diagram.part_2.text' },
  yjs: { label: 'about:sync_diagram.part_3.label', text: 'about:sync_diagram.part_3.text' },
  vm: { label: 'about:sync_diagram.part_4.label', text: 'about:sync_diagram.part_4.text' },
};

// Durations in seconds: the REST base fades in and holds, then the part's node fades in and its lines draw in flow order.
// `snap` switches a line's opacity at once, `dash` is one cycle of a running line, `nudge` one swing of the try-me arrow.
const animTimeline = { fade: 0.6, hold: 1, cdcIn: 0.6, draw: 0.9, sqlDraw: 0.6, gap: 0.4, snap: 0.001, dash: 0.6, nudge: 1 } as const;

// The transition of a part that stops: it jumps to its end.
const noMotion = { duration: 0 } as const;

// Part 4's durations in seconds: the worker lines pull back, the workers fade, the server widens into one VM, the outside lines draw again.
const foldTimeline = { retract: 0.5, stagger: 0.08, fade: 0.5, morph: 0.6, swap: 0.3 } as const;

// Worker lines in the order they pull back: newest first, the reverse of how Parts 2 and 3 drew them.
const foldOrder = ['yjs-api', 'yjs-database', 'client-yjs', 'cdc-api', 'cdc-database', 'database-cdc'];

// What runs in the one VM, shown inside the widened API server.
const vmWorkers = [
  { key: 'api', label: 'API' },
  { key: 'yjs', label: 'Yjs' },
  { key: 'cdc', label: 'CDC' },
] as const;

interface Fold {
  nodes: NodeKey[];
  edges: string[];
}
const noFold: Fold = { nodes: [], edges: [] };

interface EdgeTiming {
  delay: number;
  duration: number;
}

// A line no mode times draws from the start, over the fade time.
const fallbackTiming: EdgeTiming = { delay: 0, duration: animTimeline.fade };

// `lead` is the pause before the mode-specific node appears: the full hold on first reveal, 0 on a toggle.
// `foldAt` is when the last worker line has pulled back in Part 4, which runs on its own clock from the switch.
const buildTimeline = (lead: number, foldAt = 0) => {
  const cdcAt = animTimeline.fade + lead;
  const replicationAt = cdcAt + animTimeline.cdcIn + animTimeline.gap;
  const cdcSqlAt = replicationAt + animTimeline.draw + animTimeline.gap;
  const websocketAt = cdcSqlAt + animTimeline.sqlDraw + animTimeline.gap;
  const sseAt = websocketAt + animTimeline.draw + animTimeline.gap;

  // The Yjs timeline adds the collaboration path to the full CDC flow.
  const yjsAt = sseAt + animTimeline.draw + animTimeline.gap;
  const yjsWebsocketAt = yjsAt + animTimeline.cdcIn + animTimeline.gap;
  const yjsPersistAt = yjsWebsocketAt + animTimeline.draw + animTimeline.gap;
  const yjsSaveAt = yjsPersistAt + animTimeline.sqlDraw + animTimeline.gap;

  // The VM timeline: fold, widen, then draw the two connections to the VM.
  const vmDrawAt = foldAt + foldTimeline.morph + animTimeline.gap;
  const vmAt = { fold: foldAt, workers: foldAt + foldTimeline.swap };

  // A node no mode delays shows from the start.
  const nodeDelay: Record<SyncMode, Partial<Record<NodeKey, number>>> = {
    rest: {},
    cdc: { cdc: cdcAt },
    yjs: { cdc: cdcAt, yjs: yjsAt },
    vm: {},
  };

  const cdcEdgeTiming = {
    'cdc-database': { delay: cdcSqlAt, duration: animTimeline.sqlDraw },
    'database-cdc': { delay: replicationAt, duration: animTimeline.draw },
    'cdc-api': { delay: websocketAt, duration: animTimeline.draw },
    'api-client': { delay: sseAt, duration: animTimeline.draw },
  };

  const edgeTiming: Record<SyncMode, Partial<Record<string, EdgeTiming>>> = {
    rest: {},
    cdc: cdcEdgeTiming,
    yjs: {
      ...cdcEdgeTiming,
      'client-yjs': { delay: yjsWebsocketAt, duration: animTimeline.draw },
      'yjs-database': { delay: yjsPersistAt, duration: animTimeline.sqlDraw },
      'yjs-api': { delay: yjsSaveAt, duration: animTimeline.draw },
    },
    vm: {
      'api-client': { delay: vmDrawAt, duration: animTimeline.draw },
      'vm-wal': { delay: vmDrawAt, duration: animTimeline.draw },
      'vm-socket': { delay: vmDrawAt + animTimeline.gap, duration: animTimeline.draw },
    },
  };

  return { nodeDelay, edgeTiming, vmAt };
};

// Runs of the 0.6 s dash cycle per start: 4.8 s, under the five seconds after which moving content needs a pause control.
const dashRuns = 8;

// Swings of the try-me arrow per hint.
const nudgeRuns = 5;

// Extra room (px) kept between a line end and the icon box edge.
const edgePadding = 8;

interface Point {
  x: number;
  y: number;
}
interface Line {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}
interface Geometry {
  width: number;
  height: number;
  centers: Record<string, Point>;
  halves: Record<string, { w: number; h: number }>;
}

/** The unit vector along `(dx, dy)`; `(0, 0)` for a zero-length one. */
const unitVector = (dx: number, dy: number) => {
  const len = Math.hypot(dx, dy) || 1;
  return { ux: dx / len, uy: dy / len };
};

// A bidirectional stream splits into two collinear halves with a center gap, so its dashes flow outward.
const splitDirections = (line: Line) => {
  const { ux, uy } = unitVector(line.x2 - line.x1, line.y2 - line.y1);
  const gap = 3;
  const mx = (line.x1 + line.x2) / 2;
  const my = (line.y1 + line.y2) / 2;
  return [
    { direction: 'fwd', seg: { x1: mx + ux * gap, y1: my + uy * gap, x2: line.x2, y2: line.y2 } },
    { direction: 'rev', seg: { x1: mx - ux * gap, y1: my - uy * gap, x2: line.x1, y2: line.y1 } },
  ];
};

// How far a line ends from a node's center: where it leaves the box, plus the padding.
const trimOf = (geometry: Geometry, key: NodeKey, ux: number, uy: number) => {
  const { w, h } = geometry.halves[key];
  return Math.min(w / Math.abs(ux), h / Math.abs(uy)) + edgePadding;
};

interface ArrowMarkerProps {
  id: string;
  fill: string;
}

function ArrowMarker({ id, fill }: ArrowMarkerProps) {
  return (
    <marker id={id} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
      <path d="M 0 0 L 10 5 L 0 10 z" fill={fill} />
    </marker>
  );
}

interface EdgeGroupProps {
  id: string;
  line: Line;
  onHover: (id: string | null) => void;
  children: ReactNode;
}

/** An edge's lines and label, over a wide transparent line that makes the thin one easy to hover. */
function EdgeGroup({ id, line, onHover, children }: EdgeGroupProps) {
  return (
    <g onMouseEnter={() => onHover(id)} onMouseLeave={() => onHover(null)}>
      <line {...line} stroke="transparent" strokeWidth={20} />
      {children}
    </g>
  );
}

interface EdgeLabelProps {
  position: Point;
  fill: string;
  show: boolean;
  delay: number;
  children: string;
}

function EdgeLabel({ position, fill, show, delay, children }: EdgeLabelProps) {
  return (
    <motion.text
      x={position.x}
      y={position.y}
      fill={fill}
      fontSize={11}
      textAnchor="middle"
      dominantBaseline="middle"
      initial={{ opacity: 0 }}
      animate={{ opacity: show ? 1 : 0 }}
      transition={{ ...fadeMotion.transition, delay }}
    >
      {children}
    </motion.text>
  );
}

export function SyncDiagram() {
  const containerRef = useRef<HTMLDivElement>(null);
  const boxRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [geometry, setGeometry] = useState<Geometry | null>(null);
  // Tracks which lines have finished drawing, so arrowheads/dashes appear only then.
  const [drawn, setDrawn] = useState<Record<string, boolean>>({});
  const [mode, setMode] = useState<SyncMode>('rest');
  const activeNodes = modeConfig[mode].nodes;
  const activeEdges = modeConfig[mode].edges;
  // Only edges a part introduces get moving dashes; earlier lines stay static. Part 4 is the exception: there every line flows.
  const precedingMode = modeOrder[modeOrder.indexOf(mode) - 1];
  const introducedEdges = new Set(activeEdges.filter((edge) => !precedingMode || !modeConfig[precedingMode].edges.includes(edge)));
  const [lead, setLead] = useState<number>(animTimeline.hold);
  // What the previous part showed and Part 4 folds away: these stay mounted to pull back and fade out.
  const [fold, setFold] = useState<Fold>(noFold);
  const foldAt = fold.edges.length ? (fold.edges.length - 1) * foldTimeline.stagger + foldTimeline.retract : 0;
  const isVm = mode === 'vm';
  // The hovered edge shows its label even where its part did not introduce it.
  const [hovered, setHovered] = useState<string | null>(null);
  const [showAllLabels, setShowAllLabels] = useState(false);
  // Seconds subtracted from delays, so a toggle draws only the new part from t≈0 while the earlier parts stay put.
  const [rebase, setRebase] = useState(0);
  const [showHint, setShowHint] = useState(true);
  const { nodeDelay, edgeTiming, vmAt } = buildTimeline(lead, foldAt);
  const { t } = useTranslation();
  // Finite motion: dashes march under 5 s per start, the hint nudges five times; both rest offscreen and under reduced motion, the hint below sm too.
  const { ref: inViewRef, inView } = useInView();
  const isMobile = useBreakpointBelow('sm');
  const reducedMotion = useReducedMotion();
  const animateHint = inView && !isMobile && !reducedMotion;
  const layout = isMobile ? 'phone' : 'wide';

  // Keeps everything the previous part showed and animates only the delta.
  const switchMode = (target: SyncMode) => {
    if (target === mode) return;
    setShowHint(false);
    const prev = modeConfig[mode];
    const next = modeConfig[target];
    const newEdges = next.edges.filter((edge) => !prev.edges.includes(edge));
    setLead(0);
    setMode(target);

    // Back from Part 4 nothing replays: the workers and their lines return at once, as any step back does.
    if (mode === 'vm') {
      setFold(noFold);
      setRebase(Number.MAX_SAFE_INTEGER);
      return;
    }

    if (target === 'vm') {
      // Part 4 keeps its own clock, so nothing is rebased: the fold comes first, then the new lines.
      setFold({ nodes: prev.nodes.filter((node) => !next.nodes.includes(node)), edges: foldOrder.filter((edge) => prev.edges.includes(edge)) });
      setRebase(0);
    } else {
      const toggleTimeline = buildTimeline(0);
      const newDelays = [
        ...newEdges.map((edge) => toggleTimeline.edgeTiming[target][edge]?.delay ?? 0),
        ...next.nodes.filter((node) => !prev.nodes.includes(node)).map((node) => toggleTimeline.nodeDelay[target][node] ?? 0),
      ];
      setRebase(newDelays.length ? Math.min(...newDelays) : 0);
    }
    setDrawn((prevDrawn) => {
      const draft = { ...prevDrawn };
      for (const edge of newEdges) delete draft[edge];
      return draft;
    });
  };

  // Effective start delay for an item: instant if already drawn, otherwise rebased to t≈0.
  const startDelay = (delay: number, isDrawn = false) => (isDrawn ? 0 : Math.max(0, delay - rebase));

  // Measure real rendered positions/sizes so line trimming scales at any breakpoint.
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const measure = () => {
      const cRect = container.getBoundingClientRect();
      const centers: Record<string, Point> = {};
      const halves: Record<string, { w: number; h: number }> = {};
      for (const key of Object.keys(nodes)) {
        const box = boxRefs.current[key];
        if (!box) continue;
        const bRect = box.getBoundingClientRect();
        centers[key] = { x: bRect.left + bRect.width / 2 - cRect.left, y: bRect.top + bRect.height / 2 - cRect.top };
        halves[key] = { w: bRect.width / 2, h: bRect.height / 2 };
      }
      setGeometry({ width: cRect.width, height: cRect.height, centers, halves });
    };

    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(container);
    // The API server's box resizes by itself when it widens into the VM, and its lines follow.
    if (boxRefs.current.api) ro.observe(boxRefs.current.api);
    return () => ro.disconnect();
  }, [mode]);

  // `offset` shifts the whole line perpendicular, to run parallel lines side by side.
  const trimmedLine = (from: NodeKey, to: NodeKey, offset = 0) => {
    if (!geometry) return null;
    const a = geometry.centers[from];
    const b = geometry.centers[to];
    if (!a || !b) return null;
    const { ux, uy } = unitVector(b.x - a.x, b.y - a.y);
    const px = -uy * offset;
    const py = ux * offset;
    const fromTrim = trimOf(geometry, from, ux, uy);
    const toTrim = trimOf(geometry, to, ux, uy);
    return {
      x1: a.x + ux * fromTrim + px,
      y1: a.y + uy * fromTrim + py,
      x2: b.x - ux * toTrim + px,
      y2: b.y - uy * toTrim + py,
    };
  };

  // `offset` moves the label off the line's midpoint, perpendicular to it.
  const labelPos = (line: Line, offset = 12) => {
    const { ux, uy } = unitVector(line.x2 - line.x1, line.y2 - line.y1);
    return { x: (line.x1 + line.x2) / 2 - uy * offset, y: (line.y1 + line.y2) / 2 + ux * offset };
  };

  return (
    <div ref={inViewRef} className="mx-auto mb-8 flex w-full max-w-3xl flex-col items-center">
      <div className="relative mb-6">
        {showHint && (
          <div className="text-muted-foreground absolute top-1/2 right-full mr-3 flex -translate-y-1/2 items-center gap-1 whitespace-nowrap max-sm:hidden">
            {t('about:try_me')}
            <motion.span
              animate={{ x: animateHint ? [0, 4, 0] : 0 }}
              transition={animateHint ? { repeat: nudgeRuns - 1, ease: 'easeInOut', duration: animTimeline.nudge } : noMotion}
            >
              <ArrowRightIcon />
            </motion.span>
          </div>
        )}
        <SegmentedControl value={mode} onValueChange={switchMode}>
          {modeOrder.map((syncMode) => (
            <SegmentedControlItem key={syncMode} value={syncMode}>
              {t(modeText[syncMode].label)}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
      </div>

      <AnimatePresence mode="wait">
        <motion.p key={mode} {...fadeMotion} className="max-w-measure text-muted-foreground mx-auto mb-4 text-sm font-light sm:text-center">
          <KeyedTrans t={t} i18nKey={modeText[mode].text} components={{ strong: <strong className="text-foreground font-normal" /> }} />
        </motion.p>
      </AnimatePresence>

      {/* biome-ignore lint/a11y/useSemanticElements: decorative diagram acts as a click-to-reveal toggle; a real <button> can't wrap the SVG + absolutely-positioned nodes */}
      <div
        ref={containerRef}
        onClick={() => setShowAllLabels((prev) => !prev)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setShowAllLabels((prev) => !prev);
          }
        }}
        role="button"
        tabIndex={0}
        aria-pressed={showAllLabels}
        aria-label={t('about:sync_diagram.toggle_labels')}
        className="relative aspect-4/3 w-full cursor-pointer sm:aspect-video md:aspect-5/2"
      >
        {/* Unclipped and above the boxes, so a label wider than its gap stays whole */}
        {geometry && (
          <svg className="absolute inset-0 z-1 size-full overflow-visible" viewBox={`0 0 ${geometry.width} ${geometry.height}`} aria-hidden="true">
            <defs>
              {edges.map((edge) => (
                <ArrowMarker key={edgeKey(edge)} id={`arrow-${edgeKey(edge)}`} fill={edge.stroke} />
              ))}
            </defs>

            {/* Part 4: each worker line pulls back into the node that stays, the reverse of how it was drawn. */}
            {fold.edges.map((key, index) => {
              const edge = edgeByKey[key];
              if (!edge) return null;
              const line = fold.nodes.includes(edge.from)
                ? trimmedLine(edge.to, edge.from, -(edge.offset ?? 0))
                : trimmedLine(edge.from, edge.to, edge.offset);
              if (!line) return null;
              const delay = index * foldTimeline.stagger;
              return (
                <motion.line
                  key={`${key}-retract`}
                  {...line}
                  stroke={edge.stroke}
                  strokeWidth={2}
                  strokeLinecap="round"
                  initial={{ pathLength: 1, opacity: 1 }}
                  animate={{ pathLength: 0, opacity: 0 }}
                  transition={{
                    pathLength: { delay, duration: foldTimeline.retract, ease: 'easeInOut' },
                    opacity: { delay: delay + foldTimeline.retract, duration: animTimeline.snap },
                  }}
                />
              );
            })}

            {edges.map((edge) => {
              const { from, to, stroke, label, labelOffset, offset, bidirectional, stream } = edge;
              const key = edgeKey(edge);
              if (!activeEdges.includes(key)) return null;
              const line = trimmedLine(from, to, offset);
              if (!line) return null;
              const timing = edgeTiming[mode][key] ?? fallbackTiming;
              const delay = startDelay(timing.delay, drawn[key]);
              const arrow = drawn[key] ? `url(#arrow-${key})` : undefined;
              const isIntroduced = introducedEdges.has(key);
              // Part 4 is the whole picture, so all its lines flow, starting together once its last line is drawn.
              const flows = isVm ? Boolean(drawn['vm-wal'] && drawn['vm-socket']) : isIntroduced;
              const animateDashes = flows && inView && !reducedMotion;
              // Part 4 names none of its lines by itself, so no line stands out; hover and the label toggle still reveal each name.
              const labelsItself = isIntroduced && !isVm;
              const directions = bidirectional ? splitDirections(line) : [{ direction: 'flow', seg: line }];
              return (
                <EdgeGroup key={key} id={key} line={line} onHover={setHovered}>
                  {stream && drawn[key] ? (
                    directions.map(({ direction, seg }) => (
                      <motion.line
                        key={`${key}-${direction}`}
                        {...seg}
                        stroke={stroke}
                        strokeWidth={2}
                        strokeLinecap="round"
                        strokeDasharray="5 5"
                        markerEnd={arrow}
                        animate={{ strokeDashoffset: animateDashes ? [0, -10] : 0 }}
                        transition={animateDashes ? { repeat: dashRuns - 1, ease: 'linear', duration: animTimeline.dash } : noMotion}
                      />
                    ))
                  ) : (
                    <motion.line
                      key={`${key}-draw`}
                      {...line}
                      stroke={stroke}
                      strokeWidth={2}
                      strokeLinecap="round"
                      markerStart={bidirectional ? arrow : undefined}
                      markerEnd={arrow}
                      initial={{ pathLength: 0, opacity: 0 }}
                      animate={{ pathLength: 1, opacity: 1 }}
                      transition={{
                        pathLength: { delay, duration: timing.duration, ease: 'easeInOut' },
                        opacity: { delay, duration: animTimeline.snap },
                      }}
                      onAnimationComplete={() => setDrawn((prevDrawn) => ({ ...prevDrawn, [key]: true }))}
                    />
                  )}
                  <EdgeLabel
                    position={labelPos(line, labelOffset)}
                    fill={stroke}
                    show={labelsItself || hovered === key || showAllLabels}
                    delay={labelsItself ? delay + timing.duration : 0}
                  >
                    {label}
                  </EdgeLabel>
                </EdgeGroup>
              );
            })}
          </svg>
        )}

        {objectEntries(nodes).map(([key, { y, Icon, label }]) => {
          // A worker Part 4 folds away stays mounted to fade out where it stands.
          const folding = fold.nodes.includes(key);
          if (!activeNodes.includes(key) && !folding) return null;
          const isLastNode = (mode === 'cdc' && key === 'cdc') || (mode === 'yjs' && key === 'yjs');
          const becomesVm = key === 'api' && isVm;
          return (
            <motion.div
              key={key}
              aria-hidden={folding || undefined}
              className={cn('absolute flex -translate-x-1/2 -translate-y-1/2 items-center gap-2', y < 50 ? 'flex-col-reverse' : 'flex-col')}
              style={{ left: `${columns[layout][key]}%`, top: `${y}%` }}
              initial={{ opacity: 0 }}
              animate={{ opacity: folding ? 0 : 1 }}
              transition={
                folding
                  ? { delay: vmAt.fold, duration: foldTimeline.fade }
                  : { delay: startDelay(nodeDelay[mode][key] ?? 0), duration: isLastNode ? animTimeline.cdcIn : animTimeline.fade }
              }
            >
              {/* The node is centered on its column, so the API server's box widens into the VM around its own center. */}
              <div
                ref={(el) => {
                  boxRefs.current[key] = el;
                }}
                className={cn(
                  'bg-foreground/7 relative flex items-center justify-center rounded-xl',
                  key === 'api' && 'transition-[width] ease-in-out motion-reduce:transition-none',
                  becomesVm ? 'h-11 w-27 sm:h-14 sm:w-35 md:h-16 md:w-38' : 'size-11 sm:size-14 md:size-16',
                )}
                style={{ transitionDuration: `${foldTimeline.morph}s`, transitionDelay: `${becomesVm ? vmAt.fold : 0}s` }}
              >
                <motion.div
                  initial={false}
                  animate={{ opacity: becomesVm ? 0 : 1 }}
                  transition={{ delay: becomesVm ? vmAt.fold : foldTimeline.swap, duration: foldTimeline.swap }}
                >
                  <Icon className="size-5 sm:size-7 md:size-8" />
                </motion.div>
                {key === 'api' && (
                  <>
                    {/* The workers run inside the API process, so they show as names: an icon would read as a line's endpoint. */}
                    <div
                      aria-hidden={!isVm}
                      className="absolute inset-0 flex items-center justify-center gap-1 overflow-hidden rounded-xl sm:gap-1.5"
                    >
                      {vmWorkers.map((worker) => (
                        <motion.span
                          key={worker.key}
                          initial={false}
                          animate={{ opacity: isVm ? 1 : 0 }}
                          transition={isVm ? { delay: vmAt.workers, duration: foldTimeline.fade } : fadeMotion.transition}
                          className="bg-foreground/9 rounded-md px-1.5 py-1 text-xs leading-none font-medium sm:px-2 sm:py-1.5"
                        >
                          {worker.label}
                        </motion.span>
                      ))}
                    </div>
                    <motion.span
                      aria-hidden={!isVm}
                      initial={false}
                      animate={{ opacity: isVm ? 1 : 0 }}
                      transition={isVm ? { delay: vmAt.workers, duration: foldTimeline.swap } : fadeMotion.transition}
                      className="text-muted-foreground absolute bottom-full left-1/2 mb-2 -translate-x-1/2 text-xs whitespace-nowrap"
                    >
                      {t('about:sync_diagram.one_vm')}
                    </motion.span>
                  </>
                )}
              </div>
              <span
                className={cn('text-muted-foreground truncate text-xs transition-opacity', becomesVm && 'opacity-0')}
                style={{ transitionDuration: `${foldTimeline.swap}s`, transitionDelay: `${becomesVm ? vmAt.fold : 0}s` }}
              >
                {label}
              </span>
            </motion.div>
          );
        })}
      </div>
    </div>
  );
}
