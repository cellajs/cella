// review status:unreviewed

import { type ReactNode, Suspense } from 'react';
import { sheeter } from '~/modules/common/sheeter/use-sheeter';
import { Spinner } from '~/modules/common/spinner';

interface DocsSheetOptions {
  id: string;
  title: string;
  trigger: HTMLButtonElement | HTMLAnchorElement;
  content: ReactNode;
}

export const openDocsSheet = ({ id, title, trigger, content }: DocsSheetOptions) =>
  sheeter.getState().create(
    <Suspense fallback={<Spinner size="lg" className="mt-[40vh]" />}>
      <div className="container pt-3 pb-[50vh]">{content}</div>
    </Suspense>,
    { id, title, triggerRef: { current: trigger }, side: 'right' },
  );
