// review:unreviewed

import type { Attachment } from 'sdk';
import { appConfig } from 'shared';
import { getPresignedUrlBatched } from '~/modules/attachment/helpers/presign-batch';
import type { BlobVariant } from '~/modules/attachment/offline/attachments-db';

export type CloudFileVariant = keyof Attachment['keys'];

type CloudKeyFields = Pick<Attachment, 'keys' | 'publicBucket'>;

export const getPublicFileUrl = (key: string): string => `${appConfig.s3.publicCDNUrl}/${key}`;

export async function getCloudUrl(
  attachment: CloudKeyFields & Pick<Attachment, 'id' | 'organizationId'>,
  variant: CloudFileVariant,
): Promise<string | null> {
  const key = getVariantKey(attachment, variant);
  if (!key) return null;

  if (attachment.publicBucket) return getPublicFileUrl(key);
  return getPresignedUrlBatched(attachment.id, variant, attachment.organizationId);
}

/** 'raw' is the local-only file before processing: it never has a cloud key. */
export function getVariantKey(attachment: CloudKeyFields, variant: BlobVariant | CloudFileVariant): string | null {
  if (variant === 'raw') return null;
  return attachment.keys[variant] || null;
}
