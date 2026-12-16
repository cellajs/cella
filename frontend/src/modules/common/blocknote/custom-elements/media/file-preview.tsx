// review:unreviewed

import { FileCode, FileTable, FormattedText } from '~/modules/common/blocknote/custom-elements/media/file-content';
import { fromCsv } from '~/modules/common/blocknote/helpers/csv';
import { excerptLength, excerptPreview, formattedTextHeader, textFormatOf } from '~/modules/common/blocknote/helpers/text-file';

// `rows` counts the rows below the header.
const tablePreview = { rows: 4, columns: 8 };

interface FilePreviewProps {
  name: string;
  mimeType: string;
  excerpt: string;
  size: number;
  /** True in a mounted editor, which colors code after the first render; the static render keeps it plain. */
  live: boolean;
}

/** Shows a text file's first lines in the form "Put in" inserts them. */
export function FilePreview({ name, mimeType, excerpt, size, live }: FilePreviewProps) {
  const format = textFormatOf(name, mimeType, excerpt);
  // A formatted text excerpt starts with its header, which the length checks below leave out
  const body = format?.type === 'formatted' ? excerpt.slice(formattedTextHeader.length).replace(/^\n/, '') : excerpt;
  // Any client may store an excerpt: it is cut at `excerptLength`, like a long file's
  const kept = body.slice(0, excerptLength);
  if (!format || format.type === 'text') return <pre className="bn-file-text bn-file-plain bn-file-preview">{kept}</pre>;

  const text = excerptPreview(kept, kept.length < body.length ? Number.POSITIVE_INFINITY : size - (excerpt.length - body.length));
  if (!text.trim()) return null;
  if (format.type === 'table') {
    const rows = (fromCsv(text, { maxRows: tablePreview.rows + 1 }) ?? []).map((cells) => cells.slice(0, tablePreview.columns));
    return rows.length > 0 && <FileTable rows={rows} className="bn-file-preview" />;
  }
  if (format.type === 'code') return <FileCode text={text} language={format.language} live={live} className="bn-file-preview" />;
  return <FormattedText source={text} parseMarkdown={format.type === 'markdown'} className="bn-file-preview" />;
}
