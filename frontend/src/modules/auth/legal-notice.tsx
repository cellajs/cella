// review:unreviewed

import { type ReactNode, Suspense, useEffect, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { dialoger } from '~/modules/common/dialoger/dialoger-store';
import { InlineLinkButton } from '~/modules/common/inline-link-button';
import { Spinner } from '~/modules/common/spinner';
import { type LegalPageId, legalConfig } from '~/modules/legal/legal-config';
import { LegalDialogNavContext } from '~/modules/legal/legal-cross-link';
import { legalTextComponents } from '~/modules/legal/legal-text-components';
import { cn } from '~/utils/cn';
import { tw } from '~/utils/tw';

const legalDialogId = 'legal';

/** A cross-link swaps terms and privacy in place, without navigating to /legal. */
function LegalDialog({ initialPage }: { initialPage: LegalPageId }) {
  const { t } = useTranslation();
  const [page, setPage] = useState(initialPage);
  const PageText = legalTextComponents[page];

  useEffect(() => {
    dialoger.getState().update(legalDialogId, { title: t(legalConfig[page].label) });
    dialoger.getState().scrollToTop(legalDialogId);
  }, [page, t]);

  return (
    <LegalDialogNavContext value={setPage}>
      <Suspense fallback={<Spinner size="lg" className="mt-10" />}>
        <div className="prose max-w-none">
          <PageText />
        </div>
      </Suspense>
    </LegalDialogNavContext>
  );
}

/** `Trans` passes the link text as `children`. */
function LegalNoticeLink({ page, children }: { page: LegalPageId; children?: ReactNode }) {
  const { t } = useTranslation();
  const triggerRef = useRef<HTMLButtonElement>(null);

  const openDialog = () =>
    dialoger.getState().create(<LegalDialog initialPage={page} />, {
      id: legalDialogId,
      triggerRef,
      title: t(legalConfig[page].label),
      className: tw('p-6 sm:max-w-4xl'),
      layout: 'page',
    });

  return (
    <InlineLinkButton ref={triggerRef} onClick={openDialog}>
      {children}
    </InlineLinkButton>
  );
}

// Fetched while the notice is read, so the dialog opens at full height with no spinner.
const linkedTexts = [legalTextComponents.terms, legalTextComponents.privacy];

const noticeKeys = {
  continue: 'c:legal_notice_continue.text',
  waitlist: 'c:legal_notice_waitlist.text',
} as const;

interface LegalNoticeProps {
  mode: keyof typeof noticeKeys;
  className?: string;
}

export function LegalNotice({ mode, className }: LegalNoticeProps) {
  const { t } = useTranslation();
  useEffect(() => {
    for (const text of linkedTexts) void text.preload();
  }, []);

  return (
    <p className={cn('text-center', className)}>
      <Trans t={t} i18nKey={noticeKeys[mode]} components={{ terms: <LegalNoticeLink page="terms" />, privacy: <LegalNoticeLink page="privacy" /> }} />
    </p>
  );
}
