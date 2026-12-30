// review:unreviewed

import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { parseBlocks } from 'shared/documents/text-from-block';
import { estimateDocumentHeight } from '~/modules/common/blocknote/helpers/document-height';
import { Button } from '~/modules/ui/button';

// In em of the document's font size: a phone's larger type clamps at the same number of lines.
const clampEm = 18;
const fadeEm = 5;
/** Twice the clamp: a document only a little taller than the preview shows whole. */
const clampFromEm = 36;

interface Box {
  width: number;
  fontSize: number;
  contentHeight: number;
}

const sameBox = (a: Box, b: Box) => a.width === b.width && a.fontSize === b.fontSize && a.contentHeight === b.contentHeight;

interface DocumentClampProps {
  /** The stored block document the children render at text-sm. */
  document: string;
  expanded: boolean;
  onExpand: () => void;
  children: ReactNode;
}

/**
 * Cuts a long static document to a preview with "Show all". Long is its estimated height at the measured width, which
 * puts the clamp in place before the document's HTML arrives. A document that renders shorter than the preview gets no button.
 */
export function DocumentClamp({ document, expanded, onExpand, children }: DocumentClampProps) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  const blocks = useMemo(() => parseBlocks(document), [document]);

  // Before paint, so a long document never shows whole for a frame.
  useLayoutEffect(() => {
    const element = ref.current;
    const content = contentRef.current;
    if (!element || !content) return;
    const measure = () => {
      const next = {
        width: element.clientWidth,
        fontSize: Number.parseFloat(getComputedStyle(element).fontSize),
        contentHeight: content.offsetHeight,
      };
      setBox((prev) => (prev && sameBox(prev, next) ? prev : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  // A box without width (a hidden container) estimates nothing until it lays out.
  const clamped = !expanded && !!box && box.width > 0 && estimateDocumentHeight(blocks, box.width, box.fontSize) > clampFromEm * box.fontSize;
  // A media block that renders nothing leaves less than the estimate: nothing is cut, so no fade and no button.
  const cut = clamped && !(box.contentHeight > 0 && box.contentHeight <= clampEm * box.fontSize + 1);

  return (
    <div ref={ref} className="relative text-sm">
      <div
        className={clamped ? 'overflow-clip' : undefined}
        style={
          clamped
            ? { maxHeight: `${clampEm}em`, maskImage: cut ? `linear-gradient(to bottom, black calc(100% - ${fadeEm}em), transparent)` : undefined }
            : undefined
        }
      >
        <div ref={contentRef}>{children}</div>
      </div>
      {cut && (
        <div className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center">
          <Button variant="outline" size="xs" className="pointer-events-auto rounded-full shadow-xs" onClick={onExpand}>
            {t('c:show_all')}
          </Button>
        </div>
      )}
    </div>
  );
}
