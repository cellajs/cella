// review:unreviewed

import { defaultBundleSection } from '~/modules/bundle/helpers/sections';
import type { BundleSection } from '~/modules/bundle/types';

// Where and how the file is stored: of no use outside this deployment
const storageFields = new Set(['keys', 'bucketName', 'publicBucket']);

export const attachmentBundleSection: BundleSection = {
  version: 1,
  folder: 'attachments',
  record: (row) => Object.fromEntries(Object.entries(defaultBundleSection.record(row)).filter(([key]) => !storageFields.has(key))),
  documents: (row, context) => {
    const own = context.file(row.id);
    return [...(own ? [own] : []), ...defaultBundleSection.documents(row, context)];
  },
};
