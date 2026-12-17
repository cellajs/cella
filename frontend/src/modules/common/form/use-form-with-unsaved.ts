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
import { defaultOnInvalid } from '~/modules/common/form/form-on-invalid';
import { unsavedStore } from '~/modules/common/form/unsaved-store';
import { flushKvWrites } from '~/query/idb-kv-storage';
import { onPageHide } from '~/utils/on-page-hide';

/** Hands `onValid` the fields whose raw value differs from the default: a blank that resolves to null is no change. */
type HandleChanges<TFieldValues extends FieldValues> = (
  onValid: (changes: Partial<TFieldValues>, values: TFieldValues, event?: BaseSyntheticEvent) => unknown,
  onInvalid?: SubmitErrorHandler<TFieldValues>,
) => (event?: BaseSyntheticEvent) => Promise<void>;

const changedKeys = (values: FieldValues, defaults: FieldValues = {}) =>
  Object.keys(values).filter((key) => JSON.stringify(values[key]) !== JSON.stringify(defaults[key]));

interface UseFormWithUnsavedOptions<TFieldValues extends FieldValues> {
  formOptions?: UseFormProps<TFieldValues>;
  /** Runs after unsaved values written from outside load, to remount an editor that reads its value only at creation. */
  onUnsavedLoad?: () => void;
}

/** A create form submits through `handleSubmit`, an update form through `handleChanges`; a dirty form holds the unload. */
export function useFormWithUnsaved<TFieldValues extends FieldValues = FieldValues>(
  formId: string,
  { formOptions, onUnsavedLoad }: UseFormWithUnsavedOptions<TFieldValues> = {},
): UseFormReturn<TFieldValues> & { isDirty: boolean; loading: boolean; handleChanges: HandleChanges<TFieldValues> } {
  const form = useForm<TFieldValues>(formOptions);

  const [loading, setLoading] = useState(true);
  const isResettingRef = useRef(false);
  const unsavedTimeoutRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  const { isDirty } = useFormState({ control: form.control });
  useBeforeUnload(isDirty);

  // Uses the subscribed `isDirty`: `form.formState.isDirty` lags after the first edit and after a reset.
  const storeUnsaved = useEffectEvent(() => {
    if (isDirty) {
      const values = form.getValues();
      const keys = changedKeys(values, form.formState.defaultValues).filter((key) => values[key] !== undefined);
      if (keys.length > 0) unsavedStore.getState().setForm(formId, structuredClone(Object.fromEntries(keys.map((key) => [key, values[key]]))));
    } else {
      unsavedStore.getState().resetForm(formId);
    }
    // Skips the storage debounce: a reload would lose the write it still holds.
    flushKvWrites();
  });

  useEffect(() => {
    const unsubscribe = form.subscribe({
      formState: { values: true },
      callback: () => {
        if (isResettingRef.current) return;

        if (unsavedTimeoutRef.current !== undefined) return;
        unsavedTimeoutRef.current = setTimeout(() => {
          unsavedTimeoutRef.current = undefined;
          storeUnsaved();
        }, 300);
      },
    });

    const flushUnsaved = () => {
      if (unsavedTimeoutRef.current === undefined) return;
      clearTimeout(unsavedTimeoutRef.current);
      unsavedTimeoutRef.current = undefined;
      storeUnsaved();
    };

    const stopHideFlush = onPageHide(flushUnsaved);

    return () => {
      unsubscribe();
      stopHideFlush();
      flushUnsaved();
    };
  }, [form]);

  useEffect(() => {
    // Only when dirty: a clean mount would clear the stored values before the restore below reads it.
    if (isDirty) storeUnsaved();
  }, [isDirty]);

  const loadUnsaved = (unsavedValues: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(unsavedValues))
      form.setValue(key as FieldPath<TFieldValues>, value as FieldPathValue<TFieldValues, FieldPath<TFieldValues>>, { shouldDirty: true });
  };

  const restoreUnsaved = useEffectEvent(() => {
    const unsavedValues = unsavedStore.getState().getForm(formId);
    if (unsavedValues) loadUnsaved(unsavedValues);
    setLoading(false);
  });
  useEffect(() => {
    restoreUnsaved();
  }, []);

  // Unsaved values that arrive while the form is clean came from outside: this hook writes them only while dirty.
  const loadLateUnsaved = useEffectEvent((unsavedValues: Record<string, unknown>) => {
    if (isDirty) return;
    loadUnsaved(unsavedValues);
    onUnsavedLoad?.();
  });

  useEffect(
    () =>
      unsavedStore.subscribe((state, prev) => {
        const unsavedValues = state.forms[formId];
        if (unsavedValues && unsavedValues !== prev.forms[formId]) loadLateUnsaved(unsavedValues);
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
      clearTimeout(unsavedTimeoutRef.current);
      unsavedTimeoutRef.current = undefined;
      unsavedStore.getState().resetForm(formId);
      flushKvWrites();
      form.reset(values, keepStateOptions);
      isResettingRef.current = false;
    },
  };
}
