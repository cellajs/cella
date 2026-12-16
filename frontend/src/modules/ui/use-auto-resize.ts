// review:reviewed by:flipvanhaaren (2026-12-12, de14b020)

import { useEffect, useRef } from 'react';

/** A new `value` measures again: a change from code fires no `input` event. */
export const useAutoResize = (autoResize: boolean, value: unknown) => {
  const areaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const textarea = areaRef.current;
    if (!textarea || !autoResize) return;

    const updateAreaHeight = () => {
      textarea.style.height = 'auto';
      textarea.style.height = `${textarea.scrollHeight}px`;
    };

    updateAreaHeight();
    textarea.addEventListener('input', updateAreaHeight);
    return () => textarea.removeEventListener('input', updateAreaHeight);
  }, [autoResize, value]);

  return { areaRef };
};
