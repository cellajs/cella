// review status:unreviewed

import manifest from './seed-assets.json' with { type: 'json' };

/** Bucket prefix of the seed assets; its objects never change: a changed set ships under the next version. */
export const seedAssetsPrefix = 'seed/v1';

/** One seeded attachment, as `pnpm --filter backend seed:assets` writes it from `seeds/assets/<basename>/<variant>.<ext>`. */
export interface SeedAsset {
  filename: string;
  contentType: string;
  /** MIME type of the `converted` variant, null when the asset folder has none. */
  convertedContentType: string | null;
  /** Byte size of `original`. */
  size: number;
  keys: { original: string; thumbnail?: string; preview?: string; converted?: string };
}

export const seedAssets: SeedAsset[] = manifest;
