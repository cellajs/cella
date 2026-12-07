import { appConfig } from 'shared';
import { mockUuid, withFakerSeed } from '#/mocks';

/** A content-hash name in an organization's folder, as the asset writer gives it: the SHA-256 of the copied bytes. */
const mockAssetUrl = (seed: string, extension: string) =>
  `${appConfig.mediaAssetOrigin}/${withFakerSeed('link-cards:organization', mockUuid)}/link-cards/${seed.repeat(64 / seed.length)}.${extension}`;

export const mockImageAsset = () => ({ url: mockAssetUrl('3f1a', 'jpg'), width: 1200, height: 630, contentType: 'image/jpeg' as const });

export const mockLinkCardBody = () => ({ url: 'https://example.org/post/42' });

export const mockLinkCardResponse = () => ({
  url: 'https://example.org/post/42',
  type: 'article' as const,
  title: 'How we moved our planning into one board',
  description: 'Three teams, one board and a weekly review: what changed after a quarter.',
  publisher: 'Example',
  image: mockImageAsset(),
  icon: { url: mockAssetUrl('9c0d', 'png'), width: 180, height: 180, contentType: 'image/png' as const },
  fetchedAt: '2026-10-21T09:03:11.000Z',
  cached: false,
});
