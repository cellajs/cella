// review:unreviewed

import type { MutationMeta } from '@tanstack/react-query';
import { asRecord } from 'shared/utils/as-record';
import { unsavedStore } from '~/modules/common/form/unsaved-store';
import { longWaitMs } from '~/utils/waits';

// A rejected create waits under a key of its own until its form holds no unsaved values.
const waitingPrefix = (formId: string) => `${formId}~`;

// Copies of a form between their submit and their unmount: one deletes the unsaved values it sent as it unmounts
const closingCopies = new Map<string, number>();

// Called once, with whether the waiting create landed in its form.
const settleByUnsavedKey = new Map<string, (landed: boolean) => void>();

// A read of the stored values replaces those in memory. A failed one never reports its end.
let readingUnsaved = false;
unsavedStore.persist.onHydrate(() => {
  readingUnsaved = true;
});
unsavedStore.persist.onFinishHydration(() => {
  readingUnsaved = false;
});

/** The mutation meta of a create a form sends: persisted with a paused create, so a replay after a reload finds the form. */
export const unsavedFormMeta = (formId: string): MutationMeta => ({ unsavedFormId: formId });

/** The stored meta of a create an older client paused holds its form id under `draftFormId`. */
export const unsavedFormIdOf = (meta: MutationMeta | undefined) => {
  if (!meta) return null;
  const { draftFormId } = asRecord(meta);
  return meta.unsavedFormId ?? (typeof draftFormId === 'string' ? draftFormId : null);
};

/** Moves a form's oldest waiting create into its unsaved values, once they are empty and no submitted copy is closing. */
export const landRejectedValues = (formId: string) => {
  if (closingCopies.has(formId)) return;
  const { forms, resetForm, setForm } = unsavedStore.getState();
  const keys = Object.keys(forms).filter((key) => key.startsWith(waitingPrefix(formId)));
  const landing = forms[formId] ? undefined : keys[0];
  if (landing) {
    const values = forms[landing];
    resetForm(landing);
    setForm(formId, values);
  }
  for (const key of keys) {
    const settle = settleByUnsavedKey.get(key);
    settleByUnsavedKey.delete(key);
    settle?.(key === landing);
  }
};

/** Counts a submitted copy of a form as closing until the returned release, which lets its waiting creates land. */
export const holdRejectedValues = (formId: string) => {
  closingCopies.set(formId, (closingCopies.get(formId) ?? 0) + 1);
  let isReleased = false;
  return () => {
    if (isReleased) return;
    isReleased = true;
    const count = (closingCopies.get(formId) ?? 1) - 1;
    if (count > 0) closingCopies.set(formId, count);
    else closingCopies.delete(formId);
    landRejectedValues(formId);
  };
};

/** Keeps a rejected create's values for its form; `settle` hears whether they landed or wait behind unsaved values. */
export const restoreRejectedValues = (formId: string, values: { id: string } & Record<string, unknown>, settle: (landed: boolean) => void) => {
  const store = () => {
    const key = `${waitingPrefix(formId)}${values.id}`;
    unsavedStore.getState().setForm(key, values);
    settleByUnsavedKey.set(key, settle);
    landRejectedValues(formId);
  };
  if (!readingUnsaved) return store();
  let isStored = false;
  const storeOnce = () => {
    if (isStored) return;
    isStored = true;
    unsubscribe();
    clearTimeout(timer);
    store();
  };
  const unsubscribe = unsavedStore.persist.onFinishHydration(storeOnce);
  const timer = setTimeout(storeOnce, longWaitMs);
};
