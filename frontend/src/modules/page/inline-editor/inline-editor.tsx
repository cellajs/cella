// review:unreviewed

import { useLocation } from '@tanstack/react-router';
import { BoldIcon, CodeIcon, LinkIcon } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { type BlockSession, renderBlocks } from '~/modules/page/inline-editor/block-session';
import type { SaveConflict } from '~/modules/page/inline-editor/doc-blocks';
import {
  type BarMark,
  dismissHint,
  leaveBlock,
  leavePage,
  linkSelected,
  openAt,
  resolveConflict,
  toggleSelected,
  useEditorHint,
  useInlineEditor,
} from '~/modules/page/inline-editor/inline-editor-store';
import { Button } from '~/modules/ui/button';
import { Input } from '~/modules/ui/input';
import { Kbd } from '~/modules/ui/kbd';

const uiSelector = '[data-docs-editor-ui]';

const altKeyLabel = navigator.userAgent.includes('Mac') ? '⌥' : 'Alt';

/** Marks every text that can be opened. An outline takes no room, which keeps the page from moving. */
const textOutlines = `
[data-doc-block] { outline: 1px dashed color-mix(in oklab, var(--foreground) 28%, transparent); cursor: text; }
[data-doc-block]:hover { outline: 2px solid color-mix(in oklab, var(--foreground) 65%, transparent); }
[data-doc-block]:not(td, th) { outline-offset: 4px; border-radius: 4px; }
[data-doc-block] a { cursor: text; }
`;

const blockOf = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>('[data-doc-block]') : null);

const pointIn = (block: HTMLElement, event: MouseEvent) => {
  const { left, top } = block.getBoundingClientRect();
  return { x: event.clientX - left, y: event.clientY - top };
};

/** Text selected across blocks is there to be copied. */
const isSelectedBeyond = (block: HTMLElement) => {
  const selection = document.getSelection();
  return !!selection && !selection.isCollapsed && !(block.contains(selection.anchorNode) && block.contains(selection.focusNode));
};

function listenForEdits(onAltKey: (altKeyDown: boolean) => void) {
  let press: { block: HTMLElement; x: number; y: number } | undefined;

  const listeners = new AbortController();
  const options = { capture: true, signal: listeners.signal };

  document.addEventListener(
    'pointerdown',
    (event) => {
      const block = blockOf(event.target);
      press = block ? { block, ...pointIn(block, event) } : undefined;
    },
    options,
  );

  document.addEventListener(
    'click',
    (event) => {
      const { target } = event;
      if (!(target instanceof Element) || target.closest(uiSelector)) return;
      const { session } = useInlineEditor.getState();
      if (session?.host.contains(target)) {
        // The link holds its target as the source writes it, which is no address of this app
        if (target.closest('a')) event.preventDefault();
        return;
      }
      const block = event.altKey ? blockOf(target) : null;
      if (!block || target.closest('button, input') || isSelectedBeyond(block)) {
        void leaveBlock();
        return;
      }
      // A browser downloads a link clicked with this key
      event.preventDefault();
      event.stopPropagation();
      const to = pointIn(block, event);
      void openAt(block, press?.block === block ? press : to, to);
    },
    options,
  );

  const readAltKey = (event: KeyboardEvent | PointerEvent) => onAltKey(event.altKey);
  document.addEventListener('keydown', readAltKey, options);
  document.addEventListener('keyup', readAltKey, options);
  // The key can go down or up while another window has the focus
  document.addEventListener('pointerover', readAltKey, options);
  window.addEventListener('blur', () => onAltKey(false), { signal: listeners.signal });

  window.addEventListener(
    'beforeunload',
    (event) => {
      if (useInlineEditor.getState().session?.isChanged) event.preventDefault();
    },
    { signal: listeners.signal },
  );
  return () => listeners.abort();
}

/**
 * Edits the docs pages in place: a click with ⌥ (Alt) held opens a paragraph, heading, list or table cell, and leaving it
 * writes the block to its source file. Any other click does what the page does with it. Dev only, in plain English.
 */
export function InlineEditor() {
  const session = useInlineEditor((state) => state.session);
  const conflict = useInlineEditor((state) => state.conflict);
  const [altKeyDown, setAltKeyDown] = useState(false);
  const pathname = useLocation({ select: (location) => location.pathname });

  useEffect(() => listenForEdits(setAltKeyDown), []);

  // Also by key or by the back button
  useEffect(() => () => void leavePage(), [pathname]);

  return (
    <>
      {/* In an open text ⌥ moves the caret by a word */}
      {altKeyDown && !session && <style>{textOutlines}</style>}
      {createPortal(<Hint />, document.body)}
      {session && !conflict && createPortal(<SelectionBar />, document.body)}
      {session && conflict && <ConflictPanel session={session} conflict={conflict} />}
    </>
  );
}

/** Tells how to open a text, on a page that has one, until that is done once or the hint is dismissed. */
function Hint() {
  const dismissed = useEditorHint((state) => state.dismissed);
  if (dismissed) return null;
  return (
    <div
      data-docs-editor-ui
      className="bg-popover text-popover-foreground fixed bottom-20 left-1/2 z-50 hidden -translate-x-1/2 items-center gap-4 rounded-md border py-2 pr-2 pl-4 text-sm whitespace-nowrap shadow-md in-[body:has([data-doc-block])]:flex print:hidden"
    >
      <span>
        Hold <Kbd>{altKeyLabel}</Kbd> and click a text to edit it
      </span>
      <Button size="xs" variant="outline" onClick={dismissHint}>
        Got it
      </Button>
    </div>
  );
}

function BarButton({ mark, isActive, label, children }: { mark: BarMark; isActive: boolean; label: string; children: ReactNode }) {
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label={label}
      aria-pressed={isActive}
      className="aria-pressed:bg-accent"
      onClick={() => toggleSelected(mark)}
    >
      {children}
    </Button>
  );
}

function SelectionBar() {
  const selected = useInlineEditor((state) => state.selected);
  const [isLinking, setIsLinking] = useState(false);
  if (!selected) return null;
  const { left, top, marks, href } = selected;

  return (
    <div
      data-docs-editor-ui
      role="toolbar"
      aria-label="Format"
      className="bg-popover text-popover-foreground absolute z-50 flex -translate-y-full items-center gap-0.5 rounded-md border p-0.5 shadow-md"
      style={{ left, top: top - 6 }}
      // Keeps the text selected under a click on a button
      onMouseDown={(event) => event.target instanceof HTMLInputElement || event.preventDefault()}
    >
      <BarButton mark="strong" label="Bold" isActive={marks.includes('strong')}>
        <BoldIcon className="size-4" />
      </BarButton>
      <BarButton mark="code" label="Code" isActive={marks.includes('code')}>
        <CodeIcon className="size-4" />
      </BarButton>
      <Button variant="ghost" size="icon-xs" aria-label="Link" aria-expanded={isLinking} onClick={() => setIsLinking((isOpen) => !isOpen)}>
        <LinkIcon className="size-4" />
      </Button>
      {isLinking && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            linkSelected(String(new FormData(event.currentTarget).get('href') ?? '').trim());
            setIsLinking(false);
          }}
        >
          <Input
            autoFocus
            name="href"
            aria-label="Link target"
            placeholder="./GUIDE.md#heading or https://"
            defaultValue={href}
            className="h-8 w-72"
            onKeyDown={(event) => event.key === 'Escape' && setIsLinking(false)}
          />
        </form>
      )}
    </div>
  );
}

function ConflictPanel({ session, conflict }: { session: BlockSession; conflict: SaveConflict }) {
  const { theirs, mine } = conflict;
  return (
    <>
      {createPortal(
        <div data-docs-editor-ui className="not-prose text-muted-foreground mb-2 text-sm">
          {mine.length ? 'Yours, not written yet' : 'You removed this text'}
        </div>,
        session.above,
      )}
      {createPortal(
        <div data-docs-editor-ui>
          <div className="not-prose mt-2 flex flex-wrap gap-2">
            <Button size="xs" onClick={() => void resolveConflict('mine')}>
              Use mine
            </Button>
            <Button size="xs" variant="outline" onClick={() => void resolveConflict('edit')}>
              Go on editing mine
            </Button>
          </div>
          <div className="mt-4 border-t pt-3">
            <div className="not-prose text-muted-foreground mb-2 text-sm">
              {theirs.source
                ? `In ${conflict.target.file} now, changed while you were typing`
                : `Removed from ${conflict.target.file} while you were typing`}
            </div>
            {theirs.blocks ? (
              <div
                ref={(mount) => {
                  if (!mount || !theirs.blocks) return;
                  const view = renderBlocks(mount, theirs.blocks, session.base);
                  return () => view.destroy();
                }}
              />
            ) : (
              <pre>{theirs.source}</pre>
            )}
            <Button className="mt-2" size="xs" variant="outline" onClick={() => void resolveConflict('theirs')}>
              {theirs.source ? 'Use this one' : 'Leave it removed'}
            </Button>
          </div>
        </div>,
        session.below,
      )}
    </>
  );
}
