// review:unreviewed

import { isIP } from 'node:net';
import { z } from '@hono/zod-openapi';
import { linkCardTypes } from 'shared/documents/blocknote-schema-configs';
import { schemaTags } from '#/core/openapi-helpers';
import { mockImageAsset } from '#/modules/link-cards/link-cards-mocks';
import { translatedError, validUrlSchema } from '#/schemas';
import { isPublicDestination } from '#/utils/ip-subnet';

const imageAssetContentTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const;
export type ImageAssetContentType = (typeof imageAssetContentTypes)[number];

export type LinkCardType = (typeof linkCardTypes)[number];

/** True for a URL on the default port, without sign-in details, whose host is a name or a public address. */
const isLinkUrl = (value: string) => {
  if (!URL.canParse(value)) return false;
  const { username, password, port, hostname } = new URL(value);
  const literal = hostname.replace(/^\[(.*)\]$/, '$1');
  return !username && !password && !port && (!isIP(literal) || isPublicDestination(literal));
};

const linkUrlSchema = validUrlSchema.refine(isLinkUrl, translatedError('error:invalid_link_url'));

export const linkCardBodySchema = z.object({
  url: linkUrlSchema.describe('Target page HTTPS URL on the default port.'),
  refresh: z.boolean().optional().describe('Refetch the page, bypassing any cached link card or cached failure.'),
});

export const linkImageBodySchema = z.object({ url: linkUrlSchema.describe('Target image HTTPS URL on the default port.') });

export const imageAssetSchema = z
  .object({
    url: z.string().describe('Immutable URL on the media asset origin, keyed by the SHA-256 hash of the image bytes.'),
    width: z.number().int().describe('Image width in pixels.'),
    height: z.number().int().describe('Image height in pixels.'),
    contentType: z.enum(imageAssetContentTypes),
  })
  .openapi('ImageAsset', {
    description:
      'External image copied into the public asset bucket (JPEG, PNG, GIF, or WebP up to 2 MB), served immutably under its content hash for use in media blocks.',
    example: mockImageAsset(),
    'x-tags': schemaTags('embedded', 'link-cards', 'cella'),
  });

export const linkCardSchema = z.object({
  url: z.string().describe('Final URL that responded after following redirects.'),
  type: z.enum(linkCardTypes).describe('Link card type derived from the page `og:type`.'),
  title: z.string().describe('Plain-text page title; empty when none is provided.'),
  description: z.string().describe('Plain-text page description; empty when none is provided.'),
  publisher: z.string().describe('Site name from `og:site_name`, or the page hostname.'),
  image: z.union([imageAssetSchema, z.null()]).describe('Cached copy of the page preview image, or null.'),
  icon: z.union([imageAssetSchema, z.null()]).describe('Cached copy of the page site icon, or null.'),
  fetchedAt: z.string().describe('Timestamp when the API fetched the page metadata.'),
});
