// review:unreviewed

import type { TFunction } from 'i18next';
import { appConfig } from 'shared';
import { formatBytes } from 'shared/utils/format-bytes';
import type { TKey } from '~/lib/i18n-locales';
import type { UploadRestrictions } from '~/modules/common/uploader/types';
import { formatList } from '~/utils/format-list';

const kindTypes: [TKey, string[]][] = [
  ['c:image_other', ['image/*', '.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.svg']],
  ['c:video_other', ['video/*', '.mp4', '.mov', '.avi', '.mkv', '.webm']],
  ['c:audio', ['audio/*', '.mp3', '.wav', '.ogg', '.m4a']],
];
const everyKind: TKey[] = [...kindTypes.map(([kind]) => kind), 'c:file_other'];

const kindOf = (type: string) => kindTypes.find(([, types]) => types.includes(type))?.[0] ?? 'c:file_other';

/** The kinds, count and size an upload dialog takes, as its description. */
export const restrictionNote = (t: TFunction, { allowedFileTypes, maxNumberOfFiles }: UploadRestrictions) => {
  const kinds = allowedFileTypes.includes('*/*') ? everyKind : [...new Set(allowedFileTypes.map(kindOf))];

  const labels: string[] = [];
  // Allowing every kind is no restriction
  if (kinds.length && kinds.length < everyKind.length) {
    const names = kinds.map((kind) => t('c:upload_note.kind', { kind: t(kind) }));
    labels.push(t('c:upload_note.only', { kinds: formatList(names) }));
  }
  labels.push(t('c:upload_note.max_files', { count: maxNumberOfFiles }));
  labels.push(t('c:upload_note.max_size', { size: formatBytes(appConfig.uploads.maxFileBytes) }));

  return labels.join(' · ');
};
