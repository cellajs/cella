// review:unreviewed

import { isIP } from 'node:net';
import { z } from '@hono/zod-openapi';
import { linkCardKinds } from 'shared/documents/blocknote-schema-configs';
import { parseMediaRef } from 'shared/documents/media-ref';
import { isCardPlayer, isLinkCardUrl, linkCardTextMax } from 'shared/documents/validate-block-media-urls';
import { schemaTags } from '#/core/openapi-helpers';
import { mockLinkCard } from '#/modules/link-cards/link-cards-mocks';
import { maxLength, translatedError, validUrlSchema } from '#/schemas';
import { isPublicDestination } from '#/utils/ip-subnet';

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

/** An image the API copied into the public bucket as WebP, by its URL. */
const assetUrlSchema = z
  .string()
  .max(maxLength.url)
  .refine((ref) => parseMediaRef(ref, {}).kind === 'asset', translatedError('error:invalid_link_url'));

/** What a link shows of its page; the resolve response and a link attachment hold the same card, and the page's title is the row's `name`. */
export const linkCardSchema = z
  .object({
    url: z
      .string()
      .max(maxLength.url)
      .refine(isLinkCardUrl, translatedError('error:invalid_link_url'))
      .describe('The URL given, or where a redirect to another site ended, as a short link does.'),
    kind: z
      .enum(linkCardKinds)
      .describe(
        '`video` for a page whose `og:type` is a video, `signIn` for a page that asks for a sign-in (401, 403, or a sign-in on another site).',
      ),
    description: z.string().max(linkCardTextMax.description).describe('Plain-text page description; empty when none is provided.'),
    image: z.union([assetUrlSchema, z.null()]).describe('Asset URL of the WebP copy of the preview image, or null.'),
    icon: z.union([assetUrlSchema, z.null()]).describe('Asset URL of the WebP copy of the site icon, or null.'),
    playerUrl: z
      .union([z.string().max(maxLength.url), z.null()])
      .describe('HTTPS page of the player a `video` page declares on its own site, or null; a click loads it in a frame.'),
  })
  .refine((card) => card.playerUrl === null || isCardPlayer(card), {
    ...translatedError('error:invalid_link_url'),
    path: ['playerUrl'],
  })
  .openapi('LinkCard', {
    description:
      'What a link attachment shows of its page. Images are WebP copies in the public bucket; no field holds a URL the page chose for another site.',
    example: mockLinkCard(),
    'x-tags': schemaTags('embedded', 'link-cards', 'cella'),
  });

export type LinkCard = z.infer<typeof linkCardSchema>;

export const linkCardResponseSchema = z.object({
  title: z
    .string()
    .describe("Plain-text page title; empty when the page asks for a sign-in, shows no picture and no description, or only repeats the site's name."),
  card: linkCardSchema,
});

export type LinkCardResponse = z.infer<typeof linkCardResponseSchema>;
