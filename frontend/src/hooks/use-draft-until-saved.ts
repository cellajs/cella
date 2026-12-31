// review:unreviewed

import { notifyManager } from '@tanstack/react-query';
import { useRef, useState } from 'react';

/**
 * A value that is edited in place and saved whole. An edit shows at once, and the next one builds on it.
 * Saves run one at a time, so that a slow one never overwrites a later one; edits made meanwhile go out together.
 * When the last save has settled, `saved` shows again: with the edits in it, or without them after a failure.
 */
export function useDraftUntilSaved<T>(saved: T, save: (next: T) => Promise<unknown>) {
  const [draft, setDraft] = useState<{ value: T } | null>(null);
  const waiting = useRef<{ value: T } | null>(null);
  const isSaving = useRef(false);

  const saveWaiting = async () => {
    isSaving.current = true;
    while (waiting.current) {
      const { value } = waiting.current;
      waiting.current = null;
      // The save reports its own failure
      await save(value).catch(() => undefined);
    }
    isSaving.current = false;
    // After the cache has told its readers: dropped earlier, the old value would show for a frame
    notifyManager.schedule(() => setDraft((current) => (waiting.current || isSaving.current ? current : null)));
  };

  const edit = (next: T) => {
    setDraft({ value: next });
    waiting.current = { value: next };
    if (!isSaving.current) void saveWaiting();
  };

  return [draft ? draft.value : saved, edit] as const;
}
