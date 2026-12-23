// review:unreviewed

import { appConfig } from 'shared';
import { mockUuid, withFakerSeed } from '#/mocks';

/** Mirrors the copy's key: the SHA-256 of the WebP copy, in the organization's folder. */
const mockAssetUrl = (seed: string) =>
  `${appConfig.mediaAssetOrigin}/${withFakerSeed('link-cards:organization', mockUuid)}/link-cards/${seed.repeat(64 / seed.length)}.webp`;

export const mockImageAsset = () => ({ url: mockAssetUrl('3f1a'), width: 1200, height: 630 });

export const mockLinkCardBody = () => ({ url: 'https://example.org/post/42' });

export const mockLinkCardResponse = () => ({
  url: 'https://example.org/post/42',
  type: 'article' as const,
  title: 'How we moved our planning into one board',
  description: 'Three teams, one board and a weekly review: what changed after a quarter.',
  publisher: 'Example',
  image: mockImageAsset(),
  icon: { url: mockAssetUrl('9c0d'), width: 64, height: 64 },
  playerUrl: null,
  fetchedAt: '2026-10-21T09:03:11.000Z',
});
