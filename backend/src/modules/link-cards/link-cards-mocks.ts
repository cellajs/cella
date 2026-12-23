// review:unreviewed

import { appConfig } from 'shared';
import { mockUuid, withFakerSeed } from '#/mocks';

/** Mirrors the copy's key: the SHA-256 of the WebP copy, in the organization's folder. */
const mockAssetUrl = (seed: string) =>
  `${appConfig.mediaAssetOrigin}/${withFakerSeed('link-cards:organization', mockUuid)}/link-cards/${seed.repeat(64 / seed.length)}.webp`;

export const mockLinkCardBody = () => ({ url: 'https://example.org/post/42' });

export const mockLinkCard = () => ({
  url: 'https://example.org/post/42',
  kind: 'page' as const,
  description: 'Three teams, one board and a weekly review: what changed after a quarter.',
  image: mockAssetUrl('3f1a'),
  icon: mockAssetUrl('9c0d'),
  playerUrl: null,
});

export const mockLinkCardResponse = () => ({ title: 'How we moved our planning into one board', card: mockLinkCard() });
