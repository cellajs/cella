// review status:unreviewed

import { type BaseSyntheticEvent, useEffect, useEffectEvent, useRef, useState } from 'react';
import {
  type FieldPath,
  type FieldPathValue,
  type FieldValues,
  type SubmitErrorHandler,
  type UseFormProps,
  type UseFormReturn,
  useForm,
  useFormState,
} from 'react-hook-form';
import { useDraftStore } from '~/modules/common/form-draft/draft-store';
import { flushKvWrites } from '~/query/idb-kv-storage';
import { defaultOnInvalid } from '~/utils/form-on-invalid';
import { onPageHide } from '~/utils/on-page-hide';

/** Hands `onValid` the fields whose raw value differs from the default: a blank that resolves to null is no change. */
type HandleChanges<TFieldValues extends FieldValues> = (
  onValid: (changes: Partial<TFieldValues>, values: TFieldValues, event?: BaseSyntheticEvent) => unknown,
  onInvalid?: SubmitErrorHandler<TFieldValues>,
) => (event?: BaseSyntheticEvent) => Promise<void>;

const changedKeys = (values: FieldValues, defaults: FieldValues = {}) =>
  Object.keys(values).filter((key) => JSON.stringify(values[key]) !== JSON.stringify(defaults[key]));

/** A create form submits through `handleSubmit`, an update form through `handleChanges`. */
// biome-ignore lint/suspicious/noExplicitAny: Can be any form context
export function useFormWithDraft<TFieldValues extends FieldValues = FieldValues, TContext = any>(
  formId: string,
  options?: {
    formOptions?: UseFormProps<TFieldValues, TContext>;
    /** The element that gets `.unsaved-changes`; default `formId`. */
    formContainerId?: string;
    /** Runs after a draft written from outside loads, to remount an editor that reads its value only at creation. */
    onDraftLoad?: () => void;
  },
): UseFormReturn<TFieldValues, TContext, TFieldValues> & { isDirty: boolean; loading: boolean; handleChanges: HandleChanges<TFieldValues> } {
  const { formOptions, formContainerId, onDraftLoad } = options || {};

  const getDraftForm = useDraftStore((state) => state.getForm);
  const setDraftForm = useDraftStore((state) => state.setForm);
  const resetDraftForm = useDraftStore((state) => state.resetForm);

  const form = useForm<TFieldValues, TContext, TFieldValues>(formOptions);

  const [loading, setLoading] = useState(true);
  const isResettingRef = useRef(false);
  const draftTimeoutRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Subscribes to `isDirty` alone: the form re-renders only when the flag flips.
  const { isDirty } = useFormState({ control: form.control });

  const toggleUnsavedBadge = (show: boolean) => {
    const container = document.getElementById(formContainerId || formId);
    if (!container) return;
    container.classList.toggle('unsaved-changes', show);
  };

  // Uses the subscribed `isDirty`: `form.formState.isDirty` lags after the first edit and after a reset.
  const saveDraft = useEffectEvent(() => {
    if (isDirty) {
      const values = form.getValues();
      const keys = changedKeys(values, form.formState.defaultValues).filter((key) => values[key] !== undefined);
      // A copy: the draft store freezes what it keeps, and the form cannot edit a frozen array.
      if (keys.length > 0) setDraftForm(formId, structuredClone(Object.fromEntries(keys.map((key) => [key, values[key]]))));
    } else {
      resetDraftForm(formId);
    }
    // Skips the storage debounce: this hook already waits 300 ms, and a reload loses a write the debounce still holds.
    flushKvWrites();
  });

  // Subscribe directly to form changes so the delayed save does not rerender the form tree.
  useEffect(() => {
    const unsubscribe = form.subscribe({
      formState: { values: true },
      callback: () => {
        if (isResettingRef.current) return;

        // The save runs 300 ms after the first unsaved edit: later edits never postpone it.
        if (draftTimeoutRef.current !== undefined) return;
        draftTimeoutRef.current = setTimeout(() => {
          draftTimeoutRef.current = undefined;
          saveDraft();
        }, 300);
      },
    });

    // With no timer armed, the draft store is already current.
    const flushPendingDraft = () => {
      if (draftTimeoutRef.current === undefined) return;
      clearTimeout(draftTimeoutRef.current);
      draftTimeoutRef.current = undefined;
      saveDraft();
    };

    // A write issued during unload never commits: a reload loses at most the last 300 ms of edits.
    const stopHideFlush = onPageHide(flushPendingDraft);

    return () => {
      unsubscribe();
      stopHideFlush();
      flushPendingDraft();
    };
  }, [form]);

  useEffect(() => {
    toggleUnsavedBadge(isDirty);
    // At once: a reload inside the 300 ms wait keeps the first edit.
    // Only when dirty: a clean mount must not clear the stored draft before the restore below reads it.
    if (isDirty) saveDraft();
  }, [isDirty]);

  const loadDraft = (draftData: Record<string, unknown>) => {
    // The store keeps drafts untyped; their values were taken from this form's fields.
    for (const [key, value] of Object.entries(draftData))
      form.setValue(key as FieldPath<TFieldValues>, value as FieldPathValue<TFieldValues, FieldPath<TFieldValues>>, { shouldDirty: true });
  };

  useEffect(() => {
    const draftData = getDraftForm(formId);
    if (draftData) loadDraft(draftData);
    setLoading(false);
  }, []);

  // A draft that arrives while the form is clean came from outside: this hook writes drafts only while dirty.
  const loadLateDraft = useEffectEvent((draftData: Record<string, unknown>) => {
    if (isDirty) return;
    loadDraft(draftData);
    onDraftLoad?.();
  });

  useEffect(
    () =>
      useDraftStore.subscribe((state, prev) => {
        const draftData = state.forms[formId];
        if (draftData && draftData !== prev.forms[formId]) loadLateDraft(draftData);
      }),
    [formId],
  );

  return {
    ...form,
    isDirty,
    loading,
    handleSubmit: (onValid, onInvalid = defaultOnInvalid) => form.handleSubmit(onValid, onInvalid),
    handleChanges: (onValid, onInvalid = defaultOnInvalid) =>
      form.handleSubmit(async (values, event) => {
        const changes: Partial<TFieldValues> = {};
        for (const key of changedKeys(form.getValues(), form.formState.defaultValues)) {
          if (key in values) Object.assign(changes, { [key]: values[key] });
        }
        await onValid(changes, values, event);
      }, onInvalid),
    reset: (values, keepStateOptions) => {
      isResettingRef.current = true;
      clearTimeout(draftTimeoutRef.current);
      draftTimeoutRef.current = undefined;
      resetDraftForm(formId);
      flushKvWrites();
      toggleUnsavedBadge(false);
      form.reset(values, keepStateOptions);
      // reset() has notified its watchers synchronously; re-arm so later edits persist again.
      isResettingRef.current = false;
    },
  };
}
