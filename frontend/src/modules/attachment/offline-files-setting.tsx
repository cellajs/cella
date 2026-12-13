// review status:unreviewed

import { Slider as SliderPrimitive } from '@base-ui/react/slider';
import { TriangleAlertIcon } from 'lucide-react';
import { type PointerEvent, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatBytes } from 'shared/utils/format-bytes';
import {
  defaultOfflineFilesTier,
  type OfflineFilesTier,
  offlineFilesRules,
  offlineFilesTiers,
  useOfflineFilesStore,
} from '~/modules/attachment/offline/offline-files-store';
import { percentFull, useOfflineFootprint } from '~/modules/attachment/offline/use-offline-footprint';
import { NamedText } from '~/modules/common/named-text';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';
import { dateRelative } from '~/utils/date-mini';

export const offlineFilesTierText = {
  off: { label: 'c:offline_files.off', text: 'c:offline_files.off.text', store: 'c:offline_files.store_none' },
  previews: { label: 'c:offline_files.previews', text: 'c:offline_files.previews.text', store: 'c:offline_files.store_previews' },
  recent: { label: 'c:offline_files.recent', text: 'c:offline_files.recent.text', store: 'c:offline_files.store_recent' },
  all: { label: 'c:offline_files.all', text: 'c:offline_files.all.text', store: 'c:offline_files.store_all' },
} as const satisfies Record<OfflineFilesTier, { label: string; text: string; store: string }>;

const lastIndex = offlineFilesTiers.length - 1;
const budgets = offlineFilesTiers.map((tier) => offlineFilesRules(tier).budget);

/** A slight overshoot: the thumb and the caret settle on a stop. */
const snapEase = 'ease-overshoot';

const stopPercent = (index: number) => (index / lastIndex) * 100;

/** Where a byte count sits on the track: each stop at its tier's budget, linear in between. */
function trackPercent(bytes: number) {
  for (let index = 1; index <= lastIndex; index++) {
    if (bytes > budgets[index]) continue;
    const span = budgets[index] - budgets[index - 1];
    return stopPercent(index - 1 + (span > 0 ? Math.max(0, bytes - budgets[index - 1]) / span : 1));
  }
  return 100;
}

/** A tier that removes stored files waits for a confirmation; any other applies at once. */
export function OfflineFilesSetting() {
  const { t } = useTranslation();
  const descriptionId = useId();
  const confirmId = useId();
  const thumbInputRef = useRef<HTMLInputElement>(null);
  const tier = useOfflineFilesStore((state) => state.tier) ?? defaultOfflineFilesTier();
  const setTier = useOfflineFilesStore((state) => state.setTier);
  const footprint = useOfflineFootprint();
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [pendingIndex, setPendingIndex] = useState<number | null>(null);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [keyboardFocus, setKeyboardFocus] = useState(false);
  // The confirmation keeps its amount while it fades out
  const [lastAskedBytes, setLastAskedBytes] = useState(0);

  const currentIndex = offlineFilesTiers.indexOf(tier);
  const exploredIndex = draggedIndex ?? pendingIndex ?? hoveredIndex ?? currentIndex;
  const storedBytes = footprint?.bytes ?? 0;
  const droppedBytesAt = (index: number) => footprint?.droppedBytes[index] ?? 0;
  const keptPercent = trackPercent(storedBytes - droppedBytesAt(exploredIndex));
  const askedBytes = pendingIndex === null ? lastAskedBytes : droppedBytesAt(pendingIndex);
  // Shown once the thumb rests on the tier it asks about; a drag explains the tiers it passes
  const confirming = pendingIndex !== null && draggedIndex === null;
  // Off has no budget to fill, so its own explanation stays
  const showStatus = draggedIndex === null && pendingIndex === null && hoveredIndex === null && !keyboardFocus && budgets[currentIndex] > 0;
  const showsTier = (index: number) => !showStatus && !confirming && index === exploredIndex;

  const apply = (index: number) => {
    const next = offlineFilesTiers[index];
    setTier(next);
    // Asked when the user chooses to keep files: without it the browser may clear them under storage pressure.
    if (offlineFilesRules(next).files) void navigator.storage?.persist?.();
  };

  const choose = (index: number) => {
    setDraggedIndex(null);
    const asks = index !== currentIndex && droppedBytesAt(index) > 0;
    setPendingIndex(asks ? index : null);
    if (asks) setLastAskedBytes(droppedBytesAt(index));
    else if (index !== currentIndex) apply(index);
  };

  // Focus returns to the thumb: the confirmation turns inert under a focused button
  const cancel = () => {
    setPendingIndex(null);
    thumbInputRef.current?.focus();
  };

  const confirm = () => {
    if (pendingIndex === null) return;
    apply(pendingIndex);
    cancel();
  };

  const hover = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'mouse' || event.buttons) return;
    const rect = event.currentTarget.getBoundingClientRect();
    setHoveredIndex(Math.round(Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)) * lastIndex));
  };

  const valueText = (index: number) => {
    const label = t(offlineFilesTierText[offlineFilesTiers[index]].label);
    if (!budgets[index]) return label;
    return `${label}. ${t('c:offline_files.usage', { used: formatBytes(storedBytes), budget: formatBytes(budgets[index]) })}`;
  };

  // The leaving state fades out fast and the next fades in just after: two texts never cross.
  const fadeClass = (active: boolean) =>
    cn(
      'col-start-1 row-start-1 transition-opacity',
      active ? 'opacity-100 delay-75 duration-200 ease-out' : 'pointer-events-none opacity-0 duration-150 ease-in',
    );

  return (
    <div className="[--bar-width:min(100%,28.75rem)]">
      <SliderPrimitive.Root
        value={draggedIndex ?? pendingIndex ?? currentIndex}
        max={lastIndex}
        onValueChange={(value) => {
          setDraggedIndex(value);
          setHoveredIndex(null);
          // An open confirmation follows the thumb among tiers that remove files and closes on one that removes none
          if (value === currentIndex || droppedBytesAt(value) === 0) setPendingIndex(null);
        }}
        onValueCommitted={choose}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && pendingIndex !== null) cancel();
        }}
        onFocus={(event) => setKeyboardFocus(event.target.matches(':focus-visible'))}
        onBlur={() => setKeyboardFocus(false)}
        className="group/slider mx-auto w-(--bar-width) touch-none select-none"
      >
        <SliderPrimitive.Control
          onPointerMove={hover}
          onPointerLeave={() => setHoveredIndex(null)}
          className="relative flex w-full cursor-pointer flex-col gap-3 pb-1"
        >
          <div className="relative h-9 text-sm max-sm:text-xs" aria-hidden="true">
            {offlineFilesTiers.map((value, index) => (
              <span
                key={value}
                className={cn(
                  'text-muted-foreground absolute top-0 flex -translate-x-1/2 flex-col items-center whitespace-nowrap transition-colors first:translate-x-0 first:items-start last:-translate-x-full last:items-end',
                  (index === exploredIndex || index === currentIndex) && 'text-foreground',
                  index === currentIndex && 'font-medium',
                )}
                style={{ left: `${stopPercent(index)}%` }}
              >
                {t(offlineFilesTierText[value].label)}
                {budgets[index] > 0 && <span className="text-muted-foreground text-xs font-normal">{formatBytes(budgets[index])}</span>}
              </span>
            ))}
          </div>
          <SliderPrimitive.Track className="relative h-2 w-full">
            {/* h-full: the indicator inherits its height, and an inset box computes to auto */}
            <div className="bg-muted absolute inset-0 h-full overflow-hidden rounded-full">
              <div
                className="bg-primary/10 absolute inset-y-0 left-0 transition-[width] duration-300 motion-reduce:transition-none"
                style={{ width: `${stopPercent(exploredIndex)}%` }}
              />
              <SliderPrimitive.Indicator
                className={cn(
                  'bg-primary/20 absolute inset-y-0 transition-[width] duration-300 group-data-dragging/slider:duration-150 motion-reduce:transition-none',
                  snapEase,
                )}
              />
              <div
                className="bg-primary absolute inset-y-0 left-0 transition-[width] duration-500 ease-out motion-reduce:transition-none"
                style={{ width: `${keptPercent}%`, minWidth: storedBytes - droppedBytesAt(exploredIndex) > 0 ? 3 : 0 }}
              />
              <div
                className="absolute inset-y-0 transition-[left,width] duration-500 ease-out [background:repeating-linear-gradient(135deg,var(--destructive)_0_3px,color-mix(in_oklab,var(--destructive)_25%,transparent)_3px_6px)] motion-reduce:transition-none"
                style={{
                  left: `${keptPercent}%`,
                  width: `${trackPercent(storedBytes) - keptPercent}%`,
                  minWidth: droppedBytesAt(exploredIndex) > 0 ? 3 : 0,
                }}
              />
            </div>
            {offlineFilesTiers.map((value, index) => (
              <span
                key={value}
                aria-hidden="true"
                className={cn(
                  'bg-input absolute bottom-[calc(100%+2px)] h-1 w-0.5 -translate-x-1/2 rounded-full',
                  index === 0 && 'translate-x-0',
                  index === lastIndex && '-translate-x-full',
                )}
                style={{ left: `${stopPercent(index)}%` }}
              />
            ))}
            <SliderPrimitive.Thumb
              inputRef={thumbInputRef}
              aria-label={t('c:offline_files')}
              aria-describedby={confirming ? confirmId : descriptionId}
              getAriaValueText={(_, value) => valueText(value)}
              className={cn(
                'focus-within-effect border-primary hover:ring-ring/30 has-focus-visible:ring-offset-background z-10 block h-5 w-2.5 rounded-full border bg-white shadow-sm transition-[inset-inline-start,background-color,border-color] duration-400 hover:ring-4 data-dragging:duration-150 motion-reduce:transition-none',
                snapEase,
                pendingIndex !== null && 'border-destructive bg-card',
              )}
            />
          </SliderPrimitive.Track>
        </SliderPrimitive.Control>
      </SliderPrimitive.Root>

      <div className={cn('bg-background relative mt-4 rounded-lg border p-4 transition-colors', pendingIndex !== null && 'border-destructive/50')}>
        <span
          aria-hidden="true"
          className={cn(
            'bg-background absolute -top-1.75 size-3 -translate-x-1/2 rotate-45 rounded-tl-[3px] border-t border-l transition-[left,border-color] duration-300 motion-reduce:transition-none',
            snapEase,
            pendingIndex !== null && 'border-destructive/50',
          )}
          style={{ left: `clamp(1rem, calc(50% + var(--bar-width) * ${(stopPercent(exploredIndex) - 50) / 100}), calc(100% - 1rem))` }}
        />
        {/* The tallest state sets the cell's height, so the dialog never resizes */}
        <div className="grid text-sm">
          <p id={showStatus ? descriptionId : undefined} aria-hidden={!showStatus} className={fadeClass(showStatus)}>
            {t('c:offline_files.status', {
              percent: percentFull(storedBytes, budgets[currentIndex]),
              used: formatBytes(storedBytes),
              budget: formatBytes(budgets[currentIndex]),
            })}
            {footprint?.lastStoredAt && ` ${t('c:offline_files.last_saved', { time: dateRelative(footprint.lastStoredAt) })}`}
          </p>
          {offlineFilesTiers.map((value, index) => (
            <p key={value} id={showsTier(index) ? descriptionId : undefined} aria-hidden={!showsTier(index)} className={fadeClass(showsTier(index))}>
              {t(offlineFilesTierText[value].text, { budget: formatBytes(budgets[index]) })}
            </p>
          ))}
          <div
            inert={!confirming}
            onKeyDown={(event) => {
              if (event.key === 'Escape') cancel();
            }}
            className={cn(fadeClass(confirming), 'flex flex-wrap items-center gap-x-3 gap-y-2')}
          >
            <p className="flex min-w-48 flex-1 gap-2" aria-hidden="true">
              <TriangleAlertIcon className="text-destructive mt-0.5 size-4 shrink-0" />
              <span>
                <NamedText i18nKey="c:confirm.remove_offline_files" name={formatBytes(askedBytes)} />
              </span>
            </p>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" onClick={cancel}>
                {t('c:cancel')}
              </Button>
              <Button size="sm" variant="destructive" onClick={confirm}>
                {t('c:remove_resource', { resource: formatBytes(askedBytes) })}
              </Button>
            </div>
          </div>
        </div>
        {/* Mounted and empty until a confirmation, so each one is announced */}
        <p id={confirmId} role="status" className="sr-only">
          {confirming && <NamedText i18nKey="c:confirm.remove_offline_files" name={formatBytes(askedBytes)} />}
        </p>
      </div>
    </div>
  );
}
