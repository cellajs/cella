// review status:unreviewed

import type { TFunction } from 'i18next';
import { Children, type ReactNode, use } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import type { TKey } from '~/lib/i18n-locales';
import { MiddleCut } from '~/modules/common/middle-cut';
import { DrawerLeadContext } from '~/modules/ui/drawer';

// Names past this many are counted: a large selection keeps its question short
const maxListedNames = 3;

/** Takes `t` and `language` from the render: the React Compiler's memo cannot see the i18n singleton's language. */
function listParts(names: string[], t: TFunction, language: string | undefined) {
  const listed = names.slice(0, maxListedNames);
  const rest = names.length - listed.length;
  const items = rest > 0 ? [...listed, t('c:counted_more', { count: rest })] : listed;
  return new Intl.ListFormat(language, { type: 'conjunction' }).formatToParts(items);
}

type ListParts = ReturnType<typeof listParts>;

function CutName({ text }: { text: string }) {
  // A box that cannot wrap moves to the next line whole when the words before it leave too little room
  if (use(DrawerLeadContext)) return <strong className="text-foreground font-semibold wrap-break-word">{text}</strong>;

  return (
    <strong className="text-foreground font-semibold">
      {/* 1ch less than the line keeps the sentence's closing "?" on a cut name's line */}
      <MiddleCut text={text} className="max-w-[calc(100%-1ch)]" />
    </strong>
  );
}

interface StrongProps {
  /** Keyed by a list's interpolated text. */
  lists: Map<string, ListParts>;
  name?: string;
  children?: ReactNode;
}

/** A list of names marks each name apart: the list wraps between names. */
function Strong({ lists, name, children }: StrongProps) {
  const nodes = Children.toArray(children);
  const text = nodes.every((node) => typeof node === 'string') ? nodes.join('') : undefined;
  if (text !== undefined && text === name) return <CutName text={text} />;

  const parts = text === undefined ? undefined : lists.get(text);
  if (!parts) return <strong className="text-foreground inline-block max-w-full font-semibold wrap-break-word">{children}</strong>;

  return parts.map((part, index) =>
    // biome-ignore lint/suspicious/noArrayIndexKey: list parts are positional and never reordered.
    part.type === 'element' ? <CutName key={index} text={part.value} /> : part.value,
  );
}

interface NamedTextProps {
  /** A sentence whose translation wraps what it names in `<strong>`. */
  i18nKey: TKey;
  /** Interpolated as `{{name}}`. */
  name?: string;
  /** A list of names shows the first three and counts the rest. */
  values?: Record<string, string | number | string[]>;
}

/** `name` and listed names are cut in the middle, except in a drawer's lead, where they wrap. */
export function NamedText({ i18nKey, name, values = {} }: NamedTextProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;

  const lists = new Map<string, ListParts>();
  const interpolated = Object.fromEntries(
    Object.entries(values).map(([key, value]) => {
      if (!Array.isArray(value)) return [key, value];
      const parts = listParts(value, t, language);
      const text = parts.map((part) => part.value).join('');
      lists.set(text, parts);
      return [key, text];
    }),
  );
  if (name !== undefined) interpolated.name = name;

  // `as never`: the prop already checks the key, and Trans cannot represent the union of all keys a second time
  return <Trans t={t} i18nKey={i18nKey as never} values={interpolated} components={{ strong: <Strong lists={lists} name={name} /> }} />;
}
