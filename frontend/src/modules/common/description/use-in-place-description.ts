import { type MouseEvent, type RefObject, useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { useLatestRef } from '~/hooks/use-latest-ref';
import type { BlockNoteContentApi } from '~/modules/common/blocknote/blocknote-editor';

/** Upper bound on holding the outgoing editor while the static renders. */
const holdTimeoutMs = 250;
/** A warm reason not renewed for this long cools. */
const warmIdleMs = 30_000;
/** Warm editors per tab outside editing; the least recently warmed beyond this cool. */
const maxWarmEditors = 2;
/** The hook's own warm reason: a checklist toggle waiting for its editor. */
const toggleReason = 'toggle';

type Point = { x: number; y: number };

/** Where the cursor goes once the editor is live: a click point, or the end of the summary. */
type Cursor = Point | 'end';

/** The editor's content at a hand-off or toggle, with the description it replaced. */
type Handoff = { content: string; base: string | null };

/** Descriptions warm outside editing in this tab, least recently warmed first; each value cools its description. */
const warmDescriptions = new Map<object, () => void>();

/** Registers a description as the most recently warmed and cools the least recent ones beyond the cap. */
function registerWarm(key: object, cool: () => void) {
  warmDescriptions.delete(key);
  warmDescriptions.set(key, cool);
  for (const [other, coolOther] of warmDescriptions) {
    if (warmDescriptions.size <= maxWarmEditors) break;
    warmDescriptions.delete(other);
    coolOther();
  }
  return () => {
    warmDescriptions.delete(key);
  };
}

/** Moves a registered description to the most recently warmed end. */
function touchWarm(key: object) {
  const cool = warmDescriptions.get(key);
  if (!cool) return;
  warmDescriptions.delete(key);
  warmDescriptions.set(key, cool);
}

interface UseInPlaceDescriptionOptions {
  /** Whether the editor is live; the app owns when editing starts and ends. */
  editing: boolean;
  /** Edit rights: without them nothing warms and the static takes no toggles. */
  canEdit: boolean;
  /** The cached description, which decides when the hand-off override drops. */
  description: string | null;
  /** Whether leaving editing holds the editor until the static is ready, read on that transition. Defaults to true. */
  holdOnExit?: boolean;
  /** Whether a text click places the cursor at its point: only where the static's layout matches the editor's. */
  cursorAtPoint?: boolean;
  /** Whether mounting while editing places the cursor, which focuses the editor. Defaults to true. */
  cursorOnMount?: boolean;
}

export interface InPlaceDescription {
  /** The editor's `contentApiRef`. */
  apiRef: RefObject<BlockNoteContentApi | null>;
  /** The editor's `onEditorReady`: a frame later, applies queued toggles, then the pending cursor. Stable. */
  onEditorReady: () => void;
  /** The static's `onReady`: releases the held editor. Stable. */
  onStaticReady: () => void;
  /** What the static shows over `description` after a hand-off or toggle, until the cache has it; the app picks the view. */
  staticOverride: string | undefined;
  /** Warms the editor behind the static for a reason; a reason not renewed within 30 s cools. Stable. */
  warm: (reason: string) => void;
  /** Releases a reason; the editor cools once none is left. Stable. */
  cool: (reason: string) => void;
  /** The layers' click capture: a checklist checkbox on the static toggles through the editor, a text click marks the cursor. Stable. */
  onClickCapture: (event: MouseEvent<HTMLElement>) => void;
  /** Whether the editor renders: warm, editing or held. */
  editorMounted: boolean;
  /** Whether the editor takes the layout: editing or held. A warm one overlays the static invisibly. */
  editorInFlow: boolean;
  /** Whether the static renders: outside editing. */
  staticMounted: boolean;
  /** Whether the static renders invisibly under the held editor. */
  holding: boolean;
}

/**
 * The lifecycle of a description shown in place, with one editor instance: the static, the editor warmed invisibly
 * behind it, the live editor, and the hand-off back without a blink. The app owns `editing`, its warm triggers, how
 * editing ends and both views; `<DescriptionLayers>` stacks them. The hook cools idle editors itself: never without
 * edit rights, none in a hidden tab, a reason after 30 s idle, and at most two per tab outside editing. The hook places
 * and focuses the cursor itself, so its editor takes no `autoFocus`: that focuses the start after the hook's cursor.
 * An editor left while a file uploads stays until the upload settles.
 */
export function useInPlaceDescription({
  editing,
  canEdit,
  description,
  holdOnExit = true,
  cursorAtPoint = false,
  cursorOnMount = true,
}: UseInPlaceDescriptionOptions): InPlaceDescription {
  // Reads and writes refs during render, so the editor hands over to the static view within one render.
  'use no memo';
  const [wasEditing, setWasEditing] = useState(editing);
  const [holding, setHolding] = useState(false);
  const [handoff, setHandoff] = useState<Handoff | null>(null);
  const [reasons, setReasons] = useState<ReadonlySet<string>>(() => new Set());
  const [instanceKey] = useState(() => ({}));

  const apiRef = useRef<BlockNoteContentApi | null>(null);
  const pendingCursorRef = useRef<Cursor | null>(editing && cursorOnMount ? 'end' : null);
  // A text click's point, kept for an editing start in the same task.
  const clickPointRef = useRef<Point | null>(null);
  const pendingTogglesRef = useRef<string[]>([]);
  const idleTimersRef = useRef(new Map<string, number>());
  // A ref, set in the render that leaves editing: a state update there can be lost to another pending update of that state.
  const uploadsSettlingRef = useRef<Promise<void> | null>(null);
  const [, uploadsSettled] = useReducer((count: number) => count + 1, 0);
  const optionsRef = useLatestRef({ editing, canEdit, description, cursorAtPoint });

  // During render, so the editor never unmounts for a frame between the two views.
  if (wasEditing !== editing) {
    setWasEditing(editing);
    if (editing) {
      pendingCursorRef.current = clickPointRef.current ?? 'end';
      setHandoff(null);
      setHolding(false);
    } else {
      pendingCursorRef.current = null;
      // The static shows the editor's content until the cache has it; a transition without a hold shows the cache.
      const content = holdOnExit ? apiRef.current?.getContent() : undefined;
      setHandoff(content !== undefined && content !== description ? { content, base: description } : null);
      setHolding(holdOnExit);
      // In this render already: the editor writes a file's reference only while it is mounted
      const settling = canEdit ? apiRef.current?.uploadsSettled() : undefined;
      if (settling) uploadsSettlingRef.current = settling;
    }
  } else if (handoff && (description === handoff.content || description !== handoff.base)) {
    // The cache has the content, or moved past the value it replaced: a newer write, a rollback.
    setHandoff(null);
  }
  const staticOverride = handoff && description === handoff.base ? handoff.content : undefined;

  useEffect(() => {
    if (!holding) return;
    const timer = window.setTimeout(() => setHolding(false), holdTimeoutMs);
    return () => clearTimeout(timer);
  }, [holding]);

  const coolReasons = useCallback((drop: (reason: string) => boolean) => {
    for (const [reason, timer] of idleTimersRef.current) {
      if (!drop(reason)) continue;
      clearTimeout(timer);
      idleTimersRef.current.delete(reason);
    }
    if (drop(toggleReason)) pendingTogglesRef.current = [];
    setReasons((current) => {
      const next = new Set([...current].filter((reason) => !drop(reason)));
      return next.size === current.size ? current : next;
    });
  }, []);

  const cool = useCallback((reason: string) => coolReasons((held) => held === reason), [coolReasons]);

  const warm = useCallback(
    (reason: string) => {
      if (!optionsRef.current.canEdit) return;
      clearTimeout(idleTimersRef.current.get(reason));
      const idleTimer = window.setTimeout(() => cool(reason), warmIdleMs);
      idleTimersRef.current.set(reason, idleTimer);
      setReasons((current) => (current.has(reason) ? current : new Set(current).add(reason)));
      touchWarm(instanceKey);
    },
    [cool, optionsRef, instanceKey],
  );

  const flushCursor = useCallback(() => {
    const cursor = pendingCursorRef.current;
    const api = apiRef.current;
    if (!cursor || !api) return;
    pendingCursorRef.current = null;
    if (cursor === 'end') api.focusSummaryEnd();
    else api.placeCursorAtPoint(cursor.x, cursor.y);
  }, []);

  // A toggle is an edit: it commits as blur does, and the static shows it until the cache has it.
  const flushToggles = useCallback(() => {
    const api = apiRef.current;
    if (!api || pendingTogglesRef.current.length === 0) return;
    const toggled = pendingTogglesRef.current.splice(0).filter((checkboxId) => api.toggleChecklist(checkboxId));
    if (toggled.length > 0) {
      api.commit();
      const content = api.getContent();
      const base = optionsRef.current.description;
      if (content !== base) setHandoff({ content, base });
    }
    cool(toggleReason);
  }, [cool, optionsRef]);

  // A warm editor drew its toggles before the static opened or closed any: it takes their state before it shows.
  useLayoutEffect(() => {
    if (editing) apiRef.current?.syncToggles();
  }, [editing]);

  // An editor warm before editing started is ready already: the cursor goes once it is in the layout.
  useEffect(() => {
    if (!editing) return;
    const frame = requestAnimationFrame(flushCursor);
    return () => cancelAnimationFrame(frame);
  }, [editing, flushCursor]);

  // A frame after ready, once the editor's first effect pass is over: a remount of its view in dev StrictMode would drop
  // the focus and selection the cursor flush places.
  const readyFrameRef = useRef(0);
  const onEditorReady = useCallback(() => {
    cancelAnimationFrame(readyFrameRef.current);
    readyFrameRef.current = requestAnimationFrame(() => {
      flushToggles();
      flushCursor();
    });
  }, [flushToggles, flushCursor]);
  useEffect(() => () => cancelAnimationFrame(readyFrameRef.current), []);

  const onStaticReady = useCallback(() => setHolding(false), []);

  const onClickCapture = useCallback(
    (event: MouseEvent<HTMLElement>) => {
      const { editing, canEdit, cursorAtPoint } = optionsRef.current;
      if (editing || !canEdit) return;

      const checkboxWrapper = event.target instanceof Element ? event.target.closest('.checklist-checkbox-wrapper') : null;
      const checkboxId = checkboxWrapper?.querySelector<HTMLInputElement>('input.checklist-checkbox')?.dataset.checkboxId;
      if (checkboxId) {
        // The editor toggles it, so the static's input stays as rendered and the click starts no editing.
        event.preventDefault();
        event.stopPropagation();
        pendingTogglesRef.current.push(checkboxId);
        if (apiRef.current) flushToggles();
        else warm(toggleReason);
        return;
      }

      if (!cursorAtPoint) return;
      // The app's own click handler may start editing; a point no editing took within this task expires.
      const point: Point = { x: event.clientX, y: event.clientY };
      clickPointRef.current = point;
      window.setTimeout(() => {
        if (clickPointRef.current === point) clickPointRef.current = null;
      });
    },
    [flushToggles, optionsRef, warm],
  );

  const hasReasons = reasons.size > 0;
  const isWarm = canEdit && hasReasons;

  // Without edit rights nothing stays warm, a queued toggle included.
  useEffect(() => {
    if (!canEdit && hasReasons) coolReasons(() => true);
  }, [canEdit, hasReasons, coolReasons]);

  // A hidden tab keeps no editor warm for the app; a queued toggle still waits for its editor.
  useEffect(() => {
    if (!hasReasons) return;
    const handleVisibilityChange = () => {
      if (document.hidden) coolReasons((reason) => reason !== toggleReason);
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [hasReasons, coolReasons]);

  const uploadsSettling = canEdit ? uploadsSettlingRef.current : null;
  useEffect(() => {
    if (!uploadsSettling) return;
    let current = true;
    void uploadsSettling.then(() => {
      if (!current || uploadsSettlingRef.current !== uploadsSettling) return;
      uploadsSettlingRef.current = null;
      uploadsSettled();
    });
    return () => {
      current = false;
    };
  }, [uploadsSettling]);

  // The cap counts warm editors only: never one editing, held, waiting to apply a queued toggle or for its uploads.
  const capped = isWarm && !editing && !holding && !reasons.has(toggleReason) && !uploadsSettling;
  useEffect(() => {
    if (!capped) return;
    return registerWarm(instanceKey, () => coolReasons((reason) => reason !== toggleReason));
  }, [capped, instanceKey, coolReasons]);

  useEffect(() => {
    const timers = idleTimersRef.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  return {
    apiRef,
    onEditorReady,
    onStaticReady,
    staticOverride,
    warm,
    cool,
    onClickCapture,
    editorMounted: isWarm || !!uploadsSettling || editing || holding,
    editorInFlow: editing || holding,
    staticMounted: !editing,
    holding,
  };
}
