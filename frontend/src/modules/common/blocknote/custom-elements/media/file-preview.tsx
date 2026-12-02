import { markdownToHTML } from '@blocknote/core';
import DOMPurify from 'dompurify';
import { useEffect, useState } from 'react';
import { codeBlockConfig } from 'shared/utils/blocknote-schema-configs';
import { fromCsv } from '~/modules/common/blocknote/helpers/csv';
import { excerptLength } from '~/modules/common/blocknote/helpers/pasted-text';
import { excerptPreview, formattedTextHeader, textFormatOf } from '~/modules/common/blocknote/helpers/text-file';
import type { HighlightedLanguage } from '~/modules/common/blocknote/syntax-highlighter';

// `rows` counts the rows below the header.
const tablePreview = { rows: 4, columns: 8 };

const isHighlightedLanguage = (language: string): language is HighlightedLanguage =>
  language !== 'text' && Object.hasOwn(codeBlockConfig.supportedLanguages, language);

// Anyone who may upload wrote the excerpt and every reader sees it: no element that loads, links, runs or styles itself, no attribute.
const markdownPreviewConfig = {
  ALLOWED_TAGS: [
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
  ],
  ALLOWED_ATTR: [],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
};

/** A Markdown excerpt as sanitized HTML, synchronous: the static render's first pass draws it too. */
export const markdownPreviewHtml = (text: string) => DOMPurify.sanitize(markdownToHTML(text), markdownPreviewConfig);

// A blank line holds the object replacement character, which keeps it through a parse and shows as a box
const formattedPreviewHtml = (text: string) => DOMPurify.sanitize(text.replaceAll('\uFFFC', ''), markdownPreviewConfig);

function TablePreview({ text, truncated }: { text: string; truncated: boolean }) {
  const [header, ...rows] = (fromCsv(text, { maxRows: tablePreview.rows + 2 }) ?? []).map((cells) => cells.slice(0, tablePreview.columns));
  if (!header) return null;
  return (
    <div className="bn-file-preview bn-file-preview-table" data-truncated={truncated || rows.length > tablePreview.rows || undefined}>
      <table>
        {rows.length > 0 && (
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
          {(rows.length > 0 ? rows.slice(0, tablePreview.rows) : [header]).map((row, rowIndex) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the rows are a fixed excerpt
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

function FormattedPreview({ html, truncated }: { html: string; truncated: boolean }) {
  return (
    <div
      className="bn-file-preview bn-file-preview-markdown"
      data-truncated={truncated || undefined}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: sanitized to text structure only (markdownPreviewConfig)
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

type Tokens = Awaited<ReturnType<typeof import('~/modules/common/blocknote/syntax-highlighter').highlightCode>>;

// The highlighter loads with the first preview that needs it: the static render never does.
const highlight = (code: string, language: HighlightedLanguage) =>
  import('~/modules/common/blocknote/syntax-highlighter').then(({ highlightCode }) => highlightCode(code, language));

function useHighlightedCode(code: string, language: HighlightedLanguage | null, live: boolean) {
  const [highlighted, setHighlighted] = useState<{ code: string; tokens: Tokens } | null>(null);
  useEffect(() => {
    if (!live || !language) return;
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

function CodePreview({ text, language, truncated, live }: { text: string; language: string; truncated: boolean; live: boolean }) {
  const tokens = useHighlightedCode(text, isHighlightedLanguage(language) ? language : null, live);
  // Line ends are text nodes, colored or not: both lay out alike.
  const lines = tokens
    ? tokens.map((line) =>
        line.map((token, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: tokens have no identity of their own
          <span key={index} style={{ color: token.color, fontStyle: (token.fontStyle ?? 0) & italic ? 'italic' : undefined }}>
            {token.content}
          </span>
        )),
      )
    : text.split('\n');
  return (
    <pre className="bn-file-preview bn-file-preview-code" data-truncated={truncated || undefined}>
      <code>
        {lines.map((line, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the lines are a fixed excerpt
          <span key={index}>
            {index > 0 && '\n'}
            {line}
          </span>
        ))}
      </code>
    </pre>
  );
}

interface FilePreviewProps {
  name: string;
  mimeType: string;
  excerpt: string;
  size: number;
  /** True in a mounted editor, which colors code after the first render; the static render keeps it plain. */
  live: boolean;
}

/** A text file's first lines as its kind shows them (a table, formatted Markdown or formatted text, code, else plain text), the kind "Put in" uses. */
export function FilePreview({ name, mimeType, excerpt, size, live }: FilePreviewProps) {
  const format = textFormatOf(name, mimeType, excerpt);
  // A file of formatted text keeps its header before the excerpt proper, which it does not count
  const body = format?.type === 'formatted' ? excerpt.slice(formattedTextHeader.length).replace(/^\n/, '') : excerpt;
  // Any client may store an excerpt: past its length it is cut, as a long file's is
  const kept = body.slice(0, excerptLength);
  if (!format || format.type === 'text') return <pre className="bn-file-row-excerpt">{kept}</pre>;

  const { text, truncated } = excerptPreview(kept, kept.length < body.length ? Number.POSITIVE_INFINITY : size - (excerpt.length - body.length));
  if (!text.trim()) return null;
  if (format.type === 'table') return <TablePreview text={text} truncated={truncated} />;
  if (format.type === 'markdown') return <FormattedPreview html={markdownPreviewHtml(text)} truncated={truncated} />;
  if (format.type === 'formatted') return <FormattedPreview html={formattedPreviewHtml(text)} truncated={truncated} />;
  return <CodePreview text={text} language={format.language} truncated={truncated} live={live} />;
}
