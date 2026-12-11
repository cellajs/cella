// review status:unreviewed

import type { MutationMeta } from '@tanstack/react-query';
import { draftStore } from '~/modules/common/form-draft/draft-store';
import { longWaitMs } from '~/utils/wait-for';

// A form keeps one draft: a refused create waits under a key of its own, stored as drafts are, until that draft is free
const waitingPrefix = (formId: string) => `${formId}~`;

// Copies of a form between their submit and their unmount: one deletes a draft holding the values it sent as it unmounts
const closingCopies = new Map<string, number>();

// Told once whether a waiting create landed, at the first try no closing copy holds back
const onSettle = new Map<string, (landed: boolean) => void>();

// A read of the stored drafts replaces the drafts in memory. A failed one never reports its end.
let readingDrafts = false;
draftStore.persist.onHydrate(() => {
  readingDrafts = true;
});
draftStore.persist.onFinishHydration(() => {
  readingDrafts = false;
});

/** The mutation meta of a create a form sends: persisted with a paused create, so a replay after a reload finds the form. */
export const draftFormMeta = (formId: string): MutationMeta => ({ draftFormId: formId });

/** The form whose draft a refused create goes back to; null for a create no form sent. */
export const draftFormIdOf = (meta: MutationMeta | undefined) => meta?.draftFormId ?? null;

/** Lands a form's oldest waiting refused create in its draft when the draft is empty and no submitted copy of it is closing. */
export const landRefusedDrafts = (formId: string) => {
  if (closingCopies.has(formId)) return;
  const { forms, resetForm, restoreForm } = draftStore.getState();
  const keys = Object.keys(forms).filter((key) => key.startsWith(waitingPrefix(formId)));
  const landing = forms[formId] ? undefined : keys[0];
  if (landing) {
    const values = forms[landing];
    resetForm(landing);
    restoreForm(formId, values);
  }
  for (const key of keys) {
    const settle = onSettle.get(key);
    onSettle.delete(key);
    settle?.(key === landing);
  }
};

/** Counts a submitted copy of a form as closing until the returned release, which lets its waiting creates land. */
export const holdRefusedDrafts = (formId: string) => {
  closingCopies.set(formId, (closingCopies.get(formId) ?? 0) + 1);
  let isReleased = false;
  return () => {
    if (isReleased) return;
    isReleased = true;
    const count = (closingCopies.get(formId) ?? 1) - 1;
    if (count > 0) closingCopies.set(formId, count);
    else closingCopies.delete(formId);
    landRefusedDrafts(formId);
  };
};

/**
 * Keeps a refused create's form values to come back in its form; `settle` hears whether they landed or wait behind a draft.
 * A replay after a reload can be refused while the stored drafts are read: the values go in once that read is done.
 */
export const restoreRefusedDraft = (formId: string, values: { id: string } & Record<string, unknown>, settle: (landed: boolean) => void) => {
  const store = () => {
    const key = `${waitingPrefix(formId)}${values.id}`;
    draftStore.getState().setForm(key, values);
    onSettle.set(key, settle);
    landRefusedDrafts(formId);
  };
  if (!readingDrafts) return store();
  let isStored = false;
  const storeOnce = () => {
    if (isStored) return;
    isStored = true;
    unsubscribe();
    clearTimeout(timer);
    store();
  };
  const unsubscribe = draftStore.persist.onFinishHydration(storeOnce);
  const timer = setTimeout(storeOnce, longWaitMs);
};
