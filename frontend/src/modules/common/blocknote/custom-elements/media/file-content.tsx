// review:unreviewed

import '~/modules/common/blocknote/custom-elements/media/file-content.css';

import { markdownToHTML } from '@blocknote/core';
import DOMPurify from 'dompurify';
import { useEffect, useState } from 'react';
import { codeBlockConfig } from 'shared/documents/blocknote-schema-configs';
import { unhandled } from 'shared/utils/unhandled';
import { fromCsv } from '~/modules/common/blocknote/helpers/csv';
import { unixLines } from '~/modules/common/blocknote/helpers/pasted-text';
import { formattedTextHeader, textFormatOf, withoutBom } from '~/modules/common/blocknote/helpers/text-file';
import type { HighlightedLanguage } from '~/modules/common/blocknote/syntax-highlighter';
import { cn } from '~/utils/cn';

/** A table past this many cells shows as plain text. */
const maxTableCells = 10_000;
/** Code past this many characters keeps one color. */
const maxHighlightedChars = 100_000;

// Text structure: no tag here loads, links, runs or styles itself
const structureTags = [
  'p',
  'br',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'strong',
  'b',
  'em',
  'i',
  's',
  'del',
  'code',
  'pre',
  'blockquote',
  'hr',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
];

const withoutObjectCharacters = (html: string) => html.replaceAll('￼', '');

/** HTML of an excerpt any uploader wrote and every reader sees unasked: text structure without an attribute. */
const excerptHtml = (html: string) =>
  DOMPurify.sanitize(html, { ALLOWED_TAGS: structureTags, ALLOWED_ATTR: [], ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false });

const layoutAttributes = ['type', 'checked', 'start', 'colspan', 'rowspan'];

/** HTML of a file a reader opened: its links open in a new tab, a picture becomes a link to it, and nothing loads. */
const openedHtml = (html: string) => {
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  for (const image of body.querySelectorAll('img')) {
    const source = image.getAttribute('src') ?? '';
    const link = document.createElement('a');
    link.setAttribute('href', source);
    link.textContent = image.alt || source;
    image.replaceWith(image.closest('a') ? image.alt : link);
  }
  const clean = DOMPurify.sanitize(body.innerHTML, {
    ALLOWED_TAGS: [...structureTags, 'a', 'u', 'input'],
    ALLOWED_ATTR: ['href', ...layoutAttributes],
    ADD_URI_SAFE_ATTR: layoutAttributes,
    ALLOWED_URI_REGEXP: /^(?:https?:|mailto:)/i,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    RETURN_DOM: true,
  });
  if (!clean) return '';
  for (const link of clean.querySelectorAll('a')) {
    // A path beside the file leads nowhere from here
    if (!link.hasAttribute('href')) link.replaceWith(...link.childNodes);
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  }
  for (const input of clean.querySelectorAll('input')) {
    if (input.type === 'checkbox') input.disabled = true;
    else input.remove();
  }
  return clean.innerHTML;
};

interface FormattedTextProps {
  /** `markdown` as written, or the HTML a formatted paste was saved as. */
  source: string;
  parseMarkdown: boolean;
  /** True once a reader opened the file: links work and task boxes show. */
  opened?: boolean;
  className?: string;
}

/** Synchronous: the static render's first pass draws a preview too. */
export function FormattedText({ source, parseMarkdown, opened = false, className }: FormattedTextProps) {
  const html = parseMarkdown ? markdownToHTML(source) : withoutObjectCharacters(source);
  return (
    <div
      className={cn('bn-file-text bn-file-markdown', className)}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: sanitized to text structure, and to plain links in an opened file
      dangerouslySetInnerHTML={{ __html: opened ? openedHtml(html) : excerptHtml(html) }}
    />
  );
}

interface FileTableProps {
  /** The header row first; a lone row is no header. */
  rows: string[][];
  className?: string;
}

export function FileTable({ rows, className }: FileTableProps) {
  const [header, ...body] = rows;
  return (
    <div className={cn('bn-file-text bn-file-table', className)}>
      <table>
        {body.length > 0 && (
          <thead>
            <tr>
              {header.map((cell, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a column has no identity of its own
                <th key={index}>{cell}</th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {(body.length > 0 ? body : [header]).map((row, rowIndex) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the rows are a file's, which does not change
            <tr key={rowIndex}>
              {row.map((cell, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a column has no identity of its own
                <td key={index}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const isHighlightedLanguage = (language: string): language is HighlightedLanguage =>
  language !== 'text' && Object.hasOwn(codeBlockConfig.supportedLanguages, language);

type Tokens = Awaited<ReturnType<typeof import('~/modules/common/blocknote/syntax-highlighter').highlightCode>>;

// The highlighter loads with the first code that needs it: the static render's previews never do.
const highlight = (code: string, language: HighlightedLanguage) =>
  import('~/modules/common/blocknote/syntax-highlighter').then(({ highlightCode }) => highlightCode(code, language));

function useHighlightedCode(code: string, language: HighlightedLanguage | null, live: boolean) {
  const [highlighted, setHighlighted] = useState<{ code: string; tokens: Tokens } | null>(null);
  useEffect(() => {
    if (!live || !language || code.length > maxHighlightedChars) return;
    let cancelled = false;
    highlight(code, language)
      .then((tokens) => {
        if (!cancelled) setHighlighted({ code, tokens });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [code, language, live]);
  return highlighted?.code === code ? highlighted.tokens : null;
}

const italic = 1;

interface FileCodeProps {
  text: string;
  language: string;
  /** True where code takes its colors after the first render; the static render keeps it plain. */
  live: boolean;
  className?: string;
}

export function FileCode({ text, language, live, className }: FileCodeProps) {
  const tokens = useHighlightedCode(text, isHighlightedLanguage(language) ? language : null, live);
  return (
    <pre className={cn('bn-file-text bn-file-code', className)}>
      <code>
        {/* Line ends are text nodes, colored or not: both lay out alike. */}
        {tokens
          ? tokens.map((line, lineIndex) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the lines are a file's, which does not change
              <span key={lineIndex}>
                {lineIndex > 0 && '\n'}
                {line.map((token, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: tokens have no identity of their own
                  <span key={index} style={{ color: token.color, fontStyle: (token.fontStyle ?? 0) & italic ? 'italic' : undefined }}>
                    {token.content}
                  </span>
                ))}
              </span>
            ))
          : text}
      </code>
    </pre>
  );
}

interface FileContentProps {
  name: string;
  mimeType?: string;
  /** The whole file. */
  text: string;
  className?: string;
}

/** A whole text file in the form "Put in" inserts it: formatted, as a table, as code or as written. */
export function FileContent({ name, mimeType, text: file, className }: FileContentProps) {
  const format = textFormatOf(name, mimeType, file);
  const text = unixLines(withoutBom(file));
  const asWritten = <pre className={cn('bn-file-text bn-file-plain', className)}>{text}</pre>;
  switch (format?.type) {
    case 'table': {
      const rows = fromCsv(text, { maxCells: maxTableCells });
      return rows?.length ? <FileTable rows={rows} className={className} /> : asWritten;
    }
    case 'markdown':
      return <FormattedText source={text} parseMarkdown opened className={className} />;
    case 'formatted':
      return <FormattedText source={text.slice(formattedTextHeader.length)} parseMarkdown={false} opened className={className} />;
    case 'code':
      return <FileCode text={text} language={format.language} live className={className} />;
    case 'text':
    case undefined:
      return asWritten;
    default:
      return unhandled(format);
  }
}
