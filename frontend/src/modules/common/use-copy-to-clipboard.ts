// review:reviewed by:flipvanhaaren (2026-12-12, 7a16de7c)

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { announce } from '~/modules/common/announce';

/** `copyToClipboard` announces `doneText` from the live region around `element`, the control that copied. */
export function useCopyToClipboard(timeoutMs = 3000) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const timeoutRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  const copyToClipboard = async (text: string, element: Element, doneText: string = t('c:copied')) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return false;
    }
    setCopied(true);
    announce(element, doneText);
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    timeoutRef.current = setTimeout(() => setCopied(false), timeoutMs);
    return true;
  };

  useEffect(
    () => () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    },
    [],
  );

  return { copied, copyToClipboard };
}
