// review:unreviewed

import type { Attachment } from 'sdk';
import { appConfig } from 'shared';
import type { BlobVariant } from '~/modules/attachment/offline/attachments-db';
import { getPresignedUrlBatched } from '~/modules/attachment/presign-batch';

export type CloudFileVariant = keyof Attachment['keys'];

type CloudKeyFields = Pick<Attachment, 'keys' | 'publicBucket'>;

/** 'raw' is the local-only file before processing: it never has a cloud key. */
export function getVariantKey(attachment: CloudKeyFields, variant: BlobVariant | CloudFileVariant): string | null {
  if (variant === 'raw') return null;
  return attachment.keys[variant] || null;
}

export const getPublicFileUrl = (key: string): string => `${appConfig.s3.publicCDNUrl}/${key}`;

export async function getCloudUrl(
  attachment: CloudKeyFields & Pick<Attachment, 'id' | 'tenantId' | 'organizationId'>,
  variant: CloudFileVariant,
): Promise<string | null> {
  const key = getVariantKey(attachment, variant);
  if (!key) return null;

  if (attachment.publicBucket) return getPublicFileUrl(key);
  return getPresignedUrlBatched(attachment.id, variant, attachment.tenantId, attachment.organizationId);
}
