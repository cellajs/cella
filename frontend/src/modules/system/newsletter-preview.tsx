// review:unreviewed

import { Suspense } from 'react';
import { appConfig } from 'shared';
import { systemUploadPrefix } from 'shared/upload-visibility';
import { LazyBlockNoteFullHtml } from '~/modules/common/blocknote/lazy-full-html';
import { useUnsavedStore } from '~/modules/common/form/unsaved-store';
import { Spinner } from '~/modules/common/spinner';
import { newsletterFormId } from '~/modules/system/create-newsletter-form';

export function NewsletterPreview() {
  // The write tab stores its unsaved values when it unmounts: the store holds what it last showed.
  const unsaved = useUnsavedStore((state) => state.getForm(newsletterFormId));
  const subject = typeof unsaved?.subject === 'string' ? unsaved.subject : '';
  const content = typeof unsaved?.content === 'string' ? unsaved.content : '';

  return (
    <section className="mt-5 rounded-lg border p-6 leading-normal">
      <h2 className="text-muted-foreground mb-4 text-lg font-semibold">{subject}</h2>

      <Suspense fallback={<Spinner className="my-16" noDelay />}>
        <LazyBlockNoteFullHtml
          id={`${appConfig.name}-newsletter-preview-content`}
          defaultValue={content}
          className="text-muted-foreground"
          files={{ organizationId: systemUploadPrefix, opensPreview: true }}
        />
      </Suspense>
    </section>
  );
}
