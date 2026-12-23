// review:unreviewed

import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { spyAnchorId } from '~/hooks/scroll-spy';
import type { TKey } from '~/lib/i18n-locales';
import { HashUrlButton } from '~/modules/common/hash-url-button';
import { KeyedTrans } from '~/modules/common/keyed-trans';
import { cn } from '~/utils/cn';

interface AboutSectionHeaderProps {
  title?: TKey;
  text?: TKey;
  /** Elements `<Trans>` interpolates into `text`, such as links. */
  textComponents?: readonly ReactElement[] | Record<string, ReactElement>;
  /** Section id the title's copy-link button links to: a title without one gets no button. */
  hash?: string;
  className?: string;
}

interface AboutSectionProps extends Omit<AboutSectionHeaderProps, 'className' | 'hash'> {
  /** Gives the section the anchor id the scroll spy observes. */
  sectionId?: string;
  children?: ReactNode;
  alternate?: boolean;
}

/** @public */
export function AboutSectionHeader({ title, text, textComponents, hash, className }: AboutSectionHeaderProps) {
  const { t } = useTranslation();

  if (!title && !text) return null;

  return (
    <div className={cn('max-w-measure mx-auto flex flex-col gap-4', className)}>
      {title && (
        <h2 className="group/hash-url font-heading text-2xl leading-[1.1] font-semibold sm:text-center sm:text-3xl md:text-4xl">
          {t(title)}
          {/* The negative end margin keeps the button out of the centered line's width */}
          {hash && <HashUrlButton className="ms-2 align-middle sm:-me-10 pointer-coarse:hidden" hash={hash} />}
        </h2>
      )}
      {text && (
        <p className="text-muted-foreground sm:text-center sm:text-lg sm:leading-7">
          <KeyedTrans i18nKey={text} components={textComponents} />
        </p>
      )}
    </div>
  );
}

interface AboutStatementProps {
  text: TKey;
  className?: string;
}

/** A statement whose `<strong>` and `<em>` parts carry the message in the foreground color; `glow-underline` marks only `<strong>`. */
export function AboutStatement({ text, className }: AboutStatementProps) {
  return (
    <p
      className={cn(
        'text-muted-foreground mx-auto max-w-3xl text-center text-2xl leading-tight font-semibold text-balance md:text-3xl lg:text-4xl',
        className,
      )}
    >
      <KeyedTrans
        i18nKey={text}
        components={{ strong: <strong className="text-foreground font-semibold" />, em: <em className="text-foreground not-italic" /> }}
      />
    </p>
  );
}

export function AboutSection({ title, text, textComponents, sectionId, children, alternate }: AboutSectionProps) {
  return (
    <section
      id={sectionId ? spyAnchorId(sectionId) : undefined}
      className={cn('overflow-hidden px-4 py-8 md:py-12 lg:py-20', alternate && 'bg-accent/40 dark:bg-transparent')}
    >
      <AboutSectionHeader title={title} text={text} textComponents={textComponents} hash={sectionId} className="mb-12" />
      {children}
    </section>
  );
}
