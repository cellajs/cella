// review:unreviewed

import { type MouseEvent, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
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

interface Point {
  x: number;
  y: number;
}

/** Where the cursor goes once the editor is live: a click point, or the end of the summary. */
type Cursor = Point | 'end';

/** The editor's content at a hand-off or toggle, with the description it replaced. */
interface Handoff {
  content: string;
  base: string | null;
}

/** Descriptions warm outside editing in this tab, least recently warmed first; each value cools its description. */
const warmDescriptions = new Map<object, () => void>();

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

function touchWarm(key: object) {
  const cool = warmDescriptions.get(key);
  if (!cool) return;
  warmDescriptions.delete(key);
  warmDescriptions.set(key, cool);
}

interface UseInPlaceDescriptionOptions {
  editing: boolean;
  /** Edit rights: without them nothing warms and the static takes no toggles. */
  canEdit: boolean;
  /** The cached description, which decides when the hand-off override drops. */
  description: string | null;
  /** Whether leaving editing holds the editor until the static is ready; read only on that transition. */
  holdOnExit?: boolean;
  /** Whether a text click places the cursor at its point: only where the static's layout matches the editor's. */
  cursorAtPoint?: boolean;
  /** Whether mounting while editing places the cursor, which focuses the editor. */
  cursorOnMount?: boolean;
}

export interface InPlaceDescription {
  /** The editor's `contentApiRef`. */
  apiRef: RefObject<BlockNoteContentApi | null>;
  /** The editor's `onEditorReady`: a frame later, applies queued toggles, then the pending cursor. */
  onEditorReady: () => void;
  /** The static's `onReady`: releases the held editor. Stable. */
  onStaticReady: () => void;
  /** Shown on the static in place of `description` after a hand-off or toggle, until the cache has this content. */
  staticOverride: string | undefined;
  /** Warms the editor behind the static for a reason; a reason not renewed within 30 s cools. */
  warm: (reason: string) => void;
  /** Releases a reason; the editor cools once none is left. Stable. */
  cool: (reason: string) => void;
  /** The layers' click capture: a static checkbox toggles through the editor, a text click marks the cursor. */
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

type EditingTransitionOptions = Required<Omit<UseInPlaceDescriptionOptions, 'cursorAtPoint'>>;

/** Reads the outgoing editor while `editing` flips, in that render: the editor never unmounts for a frame between the two views. */
function useEditingTransition({ editing, canEdit, description, holdOnExit, cursorOnMount }: EditingTransitionOptions) {
  'use no memo';
  const apiRef = useRef<BlockNoteContentApi | null>(null);
  const pendingCursorRef = useRef<Cursor | null>(editing && cursorOnMount ? 'end' : null);
  // A text click's point, kept for an editing start in the same task.
  const clickPointRef = useRef<Point | null>(null);
  const [wasEditing, setWasEditing] = useState(editing);
  const [holding, setHolding] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [handoff, setHandoff] = useState<Handoff | null>(null);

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
      // The editor writes a file's reference only while it is mounted.
      if (canEdit && apiRef.current?.hasUploads()) setUploading(true);
    }
  } else if (handoff && (description === handoff.content || description !== handoff.base)) {
    // The cache has the content, or moved past the value it replaced: a newer write, a rollback.
    setHandoff(null);
  }

  return { apiRef, pendingCursorRef, clickPointRef, holding, setHolding, uploading, setUploading, handoff, setHandoff };
}

/** Places the cursor itself: an editor `autoFocus` would run later and move the cursor to the start. */
export function useInPlaceDescription({
  editing,
  canEdit,
  description,
  holdOnExit = true,
  cursorAtPoint = false,
  cursorOnMount = true,
}: UseInPlaceDescriptionOptions): InPlaceDescription {
  const { apiRef, pendingCursorRef, clickPointRef, holding, setHolding, uploading, setUploading, handoff, setHandoff } = useEditingTransition({
    editing,
    canEdit,
    description,
    holdOnExit,
    cursorOnMount,
  });
  const [reasons, setReasons] = useState<ReadonlySet<string>>(() => new Set());
  const [instanceKey] = useState(() => ({}));
  const pendingTogglesRef = useRef<string[]>([]);
  const idleTimersRef = useRef(new Map<string, number>());
  const readyFrameRef = useRef(0);
  // A toggle is flushed a frame after ready: the cache can have moved since that render.
  const descriptionRef = useLatestRef(description);

  const staticOverride = handoff && description === handoff.base ? handoff.content : undefined;

  useEffect(() => {
    if (!holding) return;
    const timer = window.setTimeout(() => setHolding(false), holdTimeoutMs);
    return () => clearTimeout(timer);
  }, [holding, setHolding]);

  const coolReasons = (drop: (reason: string) => boolean) => {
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
  };

  const cool = (reason: string) => coolReasons((held) => held === reason);

  const warm = (reason: string) => {
    if (!canEdit) return;
    clearTimeout(idleTimersRef.current.get(reason));
    const idleTimer = window.setTimeout(() => cool(reason), warmIdleMs);
    idleTimersRef.current.set(reason, idleTimer);
    setReasons((current) => (current.has(reason) ? current : new Set(current).add(reason)));
    touchWarm(instanceKey);
  };

  const flushCursor = () => {
    const cursor = pendingCursorRef.current;
    const api = apiRef.current;
    if (!cursor || !api) return;
    pendingCursorRef.current = null;
    if (cursor === 'end') api.focusSummaryEnd();
    else api.placeCursorAtPoint(cursor.x, cursor.y);
  };

  // A toggle is an edit: it commits like a blur, and the static shows it until the cache has it.
  const flushToggles = () => {
    const api = apiRef.current;
    if (!api || pendingTogglesRef.current.length === 0) return;
    const toggled = pendingTogglesRef.current.splice(0).filter((blockId) => api.toggleChecklist(blockId));
    if (toggled.length > 0) {
      api.commit();
      const content = api.getContent();
      const base = descriptionRef.current;
      if (content !== base) setHandoff({ content, base });
    }
    cool(toggleReason);
  };

  // A warm editor drew its toggles before the static opened or closed any: it takes their state before it shows.
  useLayoutEffect(() => {
    if (editing) apiRef.current?.syncToggles();
  }, [editing, apiRef]);

  // An editor warm before editing started is ready already: the cursor goes once it is in the layout.
  useEffect(() => {
    if (!editing) return;
    const frame = requestAnimationFrame(flushCursor);
    return () => cancelAnimationFrame(frame);
  }, [editing, flushCursor]);

  // A frame after ready: a dev StrictMode remount of the editor's view would drop a cursor placed before it.
  const onEditorReady = () => {
    cancelAnimationFrame(readyFrameRef.current);
    readyFrameRef.current = requestAnimationFrame(() => {
      flushToggles();
      flushCursor();
    });
  };
  useEffect(() => () => cancelAnimationFrame(readyFrameRef.current), []);

  const onStaticReady = () => setHolding(false);

  const onClickCapture = (event: MouseEvent<HTMLElement>) => {
    if (editing || !canEdit) return;

    const checkboxWrapper = event.target instanceof Element ? event.target.closest('.checklist-checkbox-wrapper') : null;
    const blockId = checkboxWrapper?.closest<HTMLElement>('.bn-block-outer')?.dataset.id;
    if (blockId) {
      // The editor toggles it: the static's input stays as rendered and the click starts no editing.
      event.preventDefault();
      event.stopPropagation();
      pendingTogglesRef.current.push(blockId);
      if (apiRef.current) flushToggles();
      else warm(toggleReason);
      return;
    }

    if (!cursorAtPoint) return;
    // The app's own click handler may start editing; the point expires unless editing starts in this task.
    const point: Point = { x: event.clientX, y: event.clientY };
    clickPointRef.current = point;
    window.setTimeout(() => {
      if (clickPointRef.current === point) clickPointRef.current = null;
    });
  };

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

  // Subscribes only once committed: a discarded render leaves no subscription behind.
  const awaitingUploads = canEdit && uploading;
  useEffect(() => {
    if (!awaitingUploads) return;
    const settled = apiRef.current?.uploadsSettled();
    if (!settled) return setUploading(false);
    let current = true;
    void settled.then(() => {
      if (current) setUploading(false);
    });
    return () => {
      current = false;
    };
  }, [awaitingUploads, apiRef, setUploading]);

  // The cap skips an editor that is editing, held, or waiting on a queued toggle or its uploads.
  const capped = isWarm && !editing && !holding && !reasons.has(toggleReason) && !awaitingUploads;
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
    editorMounted: isWarm || awaitingUploads || editing || holding,
    editorInFlow: editing || holding,
    staticMounted: !editing,
    holding,
  };
}
