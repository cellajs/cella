// review status:unreviewed

import { MDXProvider } from '@mdx-js/react';
import { notFound } from '@tanstack/react-router';
import { Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig } from 'shared';
import { spyPrefix } from '~/hooks/scroll-spy-store';
import { RegisterSpySections } from '~/hooks/use-scroll-spy';
import { Spinner } from '~/modules/common/spinner';
import { DocsTileCard } from '~/modules/docs/docs-landing-page';
import { type DocReview, getDocPageComponent, pageSectionId, useChildDocPages, useDocPage } from '~/modules/page/content';
import { mdxComponents } from '~/modules/page/mdx-components';
import { TocAside } from '~/modules/page/toc-aside';
import { cn } from '~/utils/cn';
import { dateShort } from '~/utils/date-short';

/** Who reviewed the page and when; while no person has, a link to the README's AI policy where the app names its repository. */
function ReviewNote({ review }: { review: DocReview }) {
  const { t } = useTranslation();
  if (review.status === 'unreviewed') {
    if (!appConfig.repositoryUrl) return t('c:not_reviewed_yet');
    return (
      <a href={`${appConfig.repositoryUrl}#ai-policy`} target="_blank" rel="noreferrer">
        {t('c:not_reviewed_yet')}
      </a>
    );
  }
  const values = { names: review.reviewers.join(', '), date: dateShort(review.date, 'day') };
  return review.status === 'reviewed' ? t('c:reviewed_by_on', values) : t('c:partly_reviewed_by_on', values);
}

export function ViewPage({ slug }: { slug: string }) {
  const { t } = useTranslation();
  const page = useDocPage(slug);
  const Content = getDocPageComponent(slug);

  if (!page || !Content) throw notFound();

  // The aside lists h2 only; deeper levels stay reachable through anchors.
  const tocHeadings = page.headings.filter((heading) => heading.depth === 2);
  // The page section comes first, so the intro above the first heading counts as the page itself
  const spyIds = [pageSectionId, ...tocHeadings.map((heading) => heading.id)];
  const renderMode = page.renderMode;
  const wide = page.layout === 'wide';
  const showToc = !wide && renderMode !== 'nodeOnly' && tocHeadings.length >= 2;

  return (
    <div className="container">
      <div className="mx-auto flex max-w-4xl justify-center gap-10 lg:max-w-292">
        <div className={cn('min-w-0 flex-1', wide ? 'max-w-292' : 'max-w-208')}>
          <div id={`${spyPrefix}${pageSectionId}`} className="prose dark:prose-invert max-w-none">
            <h1 className="pt-6">{page.name}</h1>
            <p className="text-muted-foreground text-sm">
              {page.updatedAt && `${t('c:last_edited')} ${dateShort(page.updatedAt)} · `}
              <ReviewNote review={page.review} />
            </p>

            {renderMode !== 'nodeOnly' && (
              <Suspense fallback={<Spinner className="my-16" />}>
                <MDXProvider components={mdxComponents}>
                  <Content />
                </MDXProvider>
                <RegisterSpySections ids={spyIds} />
              </Suspense>
            )}
            {renderMode !== 'default' && <ChildPagesList parentSlug={slug} />}
          </div>
        </div>

        {!wide && (
          <aside className="w-52 shrink-0 max-lg:hidden print:hidden">
            {showToc && (
              <div className="sticky top-3 z-10 max-h-[calc(100dvh-1.5rem)] overflow-y-auto pt-8">
                <TocAside headings={tocHeadings} />
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}

function ChildPagesList({ parentSlug }: { parentSlug: string }) {
  const { t } = useTranslation();
  const childPages = useChildDocPages(parentSlug);

  if (childPages.length === 0) return <p className="text-muted-foreground text-sm">{t('c:no_child_pages')}</p>;

  return (
    <div className="not-prose mt-6 grid gap-3">
      {childPages.map((page) => (
        <DocsTileCard key={page.id} tile={{ label: page.name, description: page.description, to: `/docs/page/${page.id}` }} />
      ))}
    </div>
  );
}
