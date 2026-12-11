// review status:unreviewed

import {
  FileArchiveIcon,
  FileBracesIcon,
  FileHeadphoneIcon,
  FileIcon,
  FileImageIcon,
  FilePlayIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  PresentationIcon,
} from 'lucide-react';
import { type FileKindName, fileKindOf, textFileTypeOf } from 'shared/file-kind';
import type { TKey } from '~/lib/i18n-locales';
import type { IconComponent } from '~/modules/common/icons/types';

interface FileKind {
  icon: IconComponent;
  label: TKey;
}

const fileKinds: Record<FileKindName, FileKind> = {
  spreadsheet: { icon: FileSpreadsheetIcon, label: 'c:file_kind_spreadsheet' },
  presentation: { icon: PresentationIcon, label: 'c:file_kind_presentation' },
  archive: { icon: FileArchiveIcon, label: 'c:file_kind_archive' },
  image: { icon: FileImageIcon, label: 'c:image' },
  video: { icon: FilePlayIcon, label: 'c:video' },
  audio: { icon: FileHeadphoneIcon, label: 'c:audio' },
  json: { icon: FileBracesIcon, label: 'c:file_kind_json' },
  pdf: { icon: FileTextIcon, label: 'c:file_kind_pdf' },
  document: { icon: FileTextIcon, label: 'c:file_kind_document' },
  text: { icon: FileTextIcon, label: 'c:file_kind_text' },
  file: { icon: FileIcon, label: 'c:file' },
};

/** Uses `name` for a text format; an unknown or absent content type gives a plain file. */
export const getFileKind = (contentType?: string, name?: string): FileKind => fileKinds[fileKindOf(contentType, name)];

export const fileKindView = (kind: FileKindName): FileKind => fileKinds[kind];

export const getFileIcon = (contentType?: string) => getFileKind(contentType).icon;

/** Whether a file's content reads as text: plain text, Markdown, CSV, JSON or code. */
export const isTextFile = (contentType?: string, name?: string) => {
  const type = textFileTypeOf(name) ?? contentType;
  return !!type && (type.startsWith('text/') || type.includes('json'));
};

interface FilePlaceholderProps {
  contentType?: string;
  strokeWidth?: number;
  className?: string;
}

export function FilePlaceholder({ contentType, strokeWidth, className = 'size-5' }: FilePlaceholderProps) {
  const FileIconComponent = getFileIcon(contentType);
  return <FileIconComponent strokeWidth={strokeWidth} className={className} />;
}
