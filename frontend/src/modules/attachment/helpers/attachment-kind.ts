// review:unreviewed

import { LinkIcon } from 'lucide-react';
import type { AttachmentKind } from 'shared/file-kind';
import { type FileKind, fileKindView } from '~/modules/common/file-placeholder';

const linkKind: FileKind = { icon: LinkIcon, label: 'c:link' };

/** The icon and label of a kind the attachments table names. */
export const attachmentKindView = (kind: AttachmentKind) => (kind === 'link' ? linkKind : fileKindView(kind));
