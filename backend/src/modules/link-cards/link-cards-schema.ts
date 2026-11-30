import { isIP } from 'node:net';
import { z } from '@hono/zod-openapi';
import { schemaTags } from '#/core/openapi-helpers';
import { mockImageAsset } from '#/modules/link-cards/link-cards-mocks';
import { translatedError, validUrlSchema } from '#/schemas';
import { isPublicDestination } from '#/utils/ip-subnet';

/** A card's text caps, in characters. */
export const linkCardTextMax = { title: 300, description: 1000, publisher: 200 } as const;

const imageAssetContentTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const;
export type ImageAssetContentType = (typeof imageAssetContentTypes)[number];

const linkCardTypes = ['link', 'article', 'video'] as const;
export type LinkCardType = (typeof linkCardTypes)[number];

/** On the default port, without sign-in details, and a host that is a name or a public address. */
const isLinkUrl = (value: string) => {
  if (!URL.canParse(value)) return false;
  const { username, password, port, hostname } = new URL(value);
  const literal = hostname.replace(/^\[(.*)\]$/, '$1');
  return !username && !password && !port && (!isIP(literal) || isPublicDestination(literal));
};

const linkUrlSchema = validUrlSchema.refine(isLinkUrl, translatedError('error:invalid_link_url'));

export const linkCardBodySchema = z.object({
  url: linkUrlSchema.describe('The page, an https URL on the default port'),
  refresh: z.boolean().optional().describe('Reads the page again, past a card or a failure the cache holds'),
});

export const linkImageBodySchema = z.object({ url: linkUrlSchema.describe('The image, an https URL on the default port') });

export const imageAssetSchema = z
  .object({
    url: z.string().describe('Its URL on the media asset origin, named by the SHA-256 of its bytes'),
    width: z.number().int().describe('In pixels'),
    height: z.number().int().describe('In pixels'),
    contentType: z.enum(imageAssetContentTypes),
  })
  .openapi('ImageAsset', {
    description:
      'An image the app copied from another site into its public bucket: a JPEG, PNG, GIF or WebP of at most 2 MB, served under the hash of its bytes and never changed. A media block may reference it by its URL.',
    example: mockImageAsset(),
    'x-tags': schemaTags('embedded', 'link-cards', 'cella'),
  });

export const linkCardSchema = z.object({
  url: z.string().describe('The URL that answered: the one requested, or where its redirects ended'),
  type: z.enum(linkCardTypes).describe("From the page's `og:type`"),
  title: z.string().describe('Plain text; empty when the page names none'),
  description: z.string().describe('Plain text; empty when the page names none'),
  publisher: z.string().describe("The page's `og:site_name`, or else its hostname"),
  image: z.union([imageAssetSchema, z.null()]).describe("The copy of the page's preview image"),
  icon: z.union([imageAssetSchema, z.null()]).describe("The copy of the page's icon"),
  fetchedAt: z.string().describe('When the API read the page'),
  cached: z.boolean().describe('Whether the card came from the cache, without reading the page'),
});
