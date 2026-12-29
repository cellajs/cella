// review:unreviewed

import { type ReactNode, Suspense } from 'react';
import { sheeter } from '~/modules/common/sheeter/sheeter-store';
import { PageSpinner } from '~/modules/common/spinner';

interface DocsSheetOptions {
  id: string;
  title: string;
  trigger: HTMLButtonElement | HTMLAnchorElement;
  content: ReactNode;
}

export const openDocsSheet = ({ id, title, trigger, content }: DocsSheetOptions) =>
  sheeter.getState().create(
    <Suspense fallback={<PageSpinner />}>
      <div className="container pt-3 pb-[50vh]">{content}</div>
    </Suspense>,
    { id, title, triggerRef: { current: trigger }, side: 'right' },
  );
