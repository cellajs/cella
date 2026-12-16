// review:unreviewed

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
import { useBeforeUnload } from '~/hooks/use-before-unload';
import { draftStore, useDraftStore } from '~/modules/common/form/draft-store';
import { defaultOnInvalid } from '~/modules/common/form/form-on-invalid';
import { flushKvWrites } from '~/query/idb-kv-storage';
import { onPageHide } from '~/utils/on-page-hide';

/** Hands `onValid` the fields whose raw value differs from the default: a blank that resolves to null is no change. */
type HandleChanges<TFieldValues extends FieldValues> = (
  onValid: (changes: Partial<TFieldValues>, values: TFieldValues, event?: BaseSyntheticEvent) => unknown,
  onInvalid?: SubmitErrorHandler<TFieldValues>,
) => (event?: BaseSyntheticEvent) => Promise<void>;

const changedKeys = (values: FieldValues, defaults: FieldValues = {}) =>
  Object.keys(values).filter((key) => JSON.stringify(values[key]) !== JSON.stringify(defaults[key]));

/** A create form submits through `handleSubmit`, an update form through `handleChanges`; a dirty form holds the unload. */
export function useFormWithDraft<TFieldValues extends FieldValues = FieldValues>(
  formId: string,
  options?: {
    formOptions?: UseFormProps<TFieldValues>;
    /** Runs after a draft written from outside loads, to remount an editor that reads its value only at creation. */
    onDraftLoad?: () => void;
  },
): UseFormReturn<TFieldValues> & { isDirty: boolean; loading: boolean; handleChanges: HandleChanges<TFieldValues> } {
  const { formOptions, onDraftLoad } = options || {};

  const getDraftForm = useDraftStore((state) => state.getForm);
  const setDraftForm = useDraftStore((state) => state.setForm);
  const resetDraftForm = useDraftStore((state) => state.resetForm);

  const form = useForm<TFieldValues>(formOptions);

  const [loading, setLoading] = useState(true);
  const isResettingRef = useRef(false);
  const draftTimeoutRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  const { isDirty } = useFormState({ control: form.control });
  useBeforeUnload(isDirty);

  // Uses the subscribed `isDirty`: `form.formState.isDirty` lags after the first edit and after a reset.
  const saveDraft = useEffectEvent(() => {
    if (isDirty) {
      const values = form.getValues();
      const keys = changedKeys(values, form.formState.defaultValues).filter((key) => values[key] !== undefined);
      if (keys.length > 0) setDraftForm(formId, structuredClone(Object.fromEntries(keys.map((key) => [key, values[key]]))));
    } else {
      resetDraftForm(formId);
    }
    // Skips the storage debounce: a reload would lose the write it still holds.
    flushKvWrites();
  });

  useEffect(() => {
    const unsubscribe = form.subscribe({
      formState: { values: true },
      callback: () => {
        if (isResettingRef.current) return;

        if (draftTimeoutRef.current !== undefined) return;
        draftTimeoutRef.current = setTimeout(() => {
          draftTimeoutRef.current = undefined;
          saveDraft();
        }, 300);
      },
    });

    const flushPendingDraft = () => {
      if (draftTimeoutRef.current === undefined) return;
      clearTimeout(draftTimeoutRef.current);
      draftTimeoutRef.current = undefined;
      saveDraft();
    };

    const stopHideFlush = onPageHide(flushPendingDraft);

    return () => {
      unsubscribe();
      stopHideFlush();
      flushPendingDraft();
    };
  }, [form]);

  useEffect(() => {
    // Only when dirty: a clean mount would clear the stored draft before the restore below reads it.
    if (isDirty) saveDraft();
  }, [isDirty]);

  const loadDraft = (draftData: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(draftData))
      form.setValue(key as FieldPath<TFieldValues>, value as FieldPathValue<TFieldValues, FieldPath<TFieldValues>>, { shouldDirty: true });
  };

  const restoreDraft = useEffectEvent(() => {
    const draftData = getDraftForm(formId);
    if (draftData) loadDraft(draftData);
    setLoading(false);
  });
  useEffect(() => {
    restoreDraft();
  }, []);

  // A draft that arrives while the form is clean came from outside: this hook writes drafts only while dirty.
  const loadLateDraft = useEffectEvent((draftData: Record<string, unknown>) => {
    if (isDirty) return;
    loadDraft(draftData);
    onDraftLoad?.();
  });

  useEffect(
    () =>
      draftStore.subscribe((state, prev) => {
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
      form.reset(values, keepStateOptions);
      isResettingRef.current = false;
    },
  };
}
