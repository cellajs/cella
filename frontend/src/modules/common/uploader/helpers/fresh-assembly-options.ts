// review:unreviewed

// biome-ignore lint/style/noRestrictedImports: runtime token fetch inside an Uppy assembly callback, not eligible for a React Query hook.
import { getUploadToken } from 'sdk';
import type { UploadTokenQuery } from '~/modules/common/uploader/types';

/** Signed params for one assembly, asked when it starts: they expire within minutes. */
export async function freshAssemblyOptions(tokenQuery: UploadTokenQuery) {
  const { signed } = await getUploadToken({ query: tokenQuery });
  if (!signed) throw new Error('Failed to get upload token');
  return signed;
}
