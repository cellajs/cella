// review:unreviewed

import { useEffect, useLayoutEffect, useRef } from 'react';
import { useLatestCallback } from '~/hooks/use-latest-ref';
import type { CustomBlockNoteEditor } from '~/modules/common/blocknote/types';
import { settledDocument, waitingFallbackIds } from '~/modules/common/blocknote/uploads/settled-document';
import { subscribeBeforeLoad } from '~/routes/-router-instance';
import { onPageHide } from '~/utils/on-page-hide';

// A write while a paste uploads takes tens of ms (`settledDocument`): such a write waits for a typing pause.
const settleDelays = { pauseMs: 400, maxWaitMs: 3000 };

interface DocumentCommitOptions {
  editor: CustomBlockNoteEditor;
  /** The stored description the editor opens with. */
  defaultValue: string;
  onCommit: (strBlocks: string) => void;
  editable: boolean;
  collaborative: boolean;
  commitOnEveryChange: boolean;
  /** Runs before every write, a skipped one included. */
  checkUntrustedMedia: (document: CustomBlockNoteEditor['document']) => void;
}

/**
 * When the document goes to `onCommit`, and what skips it:
 * - a change, with `commitOnEveryChange`: at once, or after a typing pause while a paste uploads
 * - blur, Escape, Cmd+Enter, `commit()`: not for an untouched standalone or an empty collaborative editor
 * - unmount: a touched editor without `commitOnEveryChange`; a pending write always
 * - the next route load: a touched standalone editor; page hide: a pending write
 * Any write equal to `defaultValue` or to the last write is skipped.
 */
export function useDocumentCommit({
  editor,
  defaultValue,
  onCommit,
  editable,
  collaborative,
  commitOnEveryChange,
  checkUntrustedMedia,
}: DocumentCommitOptions) {
  // Escape and blur both commit the same document; the second call is skipped.
  const lastCommittedRef = useRef<string | null>(null);
  const pendingWriteRef = useRef<{ timer: ReturnType<typeof setTimeout>; since: number }>(undefined);
  const waitingRef = useRef('');
  // Set by a user change: an untouched standalone editor never writes back a stale or re-serialized document.
  const touchedRef = useRef(false);

  const discardPendingWrite = () => {
    clearTimeout(pendingWriteRef.current?.timer);
    pendingWriteRef.current = undefined;
  };

  // Yjs stores a collaborative document with its uploading blocks; a standalone editor stores what `onCommit` gets.
  const write = () => {
    discardPendingWrite();
    // Before the skip: a failed paste puts in what a form's stored unsaved values already held
    checkUntrustedMedia(editor.document);
    const strBlocks = JSON.stringify(collaborative ? editor.document : settledDocument(editor));
    if (strBlocks === defaultValue || strBlocks === lastCommittedRef.current) return;

    lastCommittedRef.current = strBlocks;
    onCommit(strBlocks);
  };

  const writePending = useLatestCallback(() => {
    if (pendingWriteRef.current) write();
  });

  const commit = useLatestCallback(() => {
    if (collaborative ? editor.isEmpty : !touchedRef.current) return;
    write();
  });

  const onChange = () => {
    const waiting = waitingFallbackIds(editor).join();
    const uploading = !!waiting;
    const uploadsChanged = waiting !== waitingRef.current;
    waitingRef.current = waiting;
    const since = pendingWriteRef.current?.since ?? Date.now();
    const waitedTooLong = Date.now() - since >= settleDelays.maxWaitMs;
    // The host does not hold our last write: the first change, an emptied document, a form reset. A form turns dirty at once.
    const hostBehind = lastCommittedRef.current !== defaultValue;
    if (!uploading || uploadsChanged || waitedTooLong || hostBehind) {
      write();
      return;
    }
    clearTimeout(pendingWriteRef.current?.timer);
    pendingWriteRef.current = { since, timer: setTimeout(writePending, settleDelays.pauseMs) };
  };

  const onBlur = () => (commitOnEveryChange ? writePending() : commit());

  // A layout cleanup writes while the editor is mounted; on page hide this write goes ahead of the form's own flush
  useLayoutEffect(() => writePending, [writePending]);
  useEffect(() => (commitOnEveryChange ? onPageHide(writePending, { first: true }) : undefined), [commitOnEveryChange, writePending]);

  useEffect(
    () =>
      editor.onChange(() => {
        touchedRef.current = true;
      }, false),
    [editor],
  );

  // An outside press unmounts a focused editor without a blur; back, forward and a programmatic navigation blur nothing.
  useEffect(() => {
    if (!editable || commitOnEveryChange) return;
    const unsubscribe = collaborative ? undefined : subscribeBeforeLoad(() => commit());
    return () => {
      unsubscribe?.();
      if (touchedRef.current) commit();
    };
  }, [editable, commitOnEveryChange, collaborative, commit]);

  return { commit, onBlur, onChange, discardPendingWrite };
}
