import { appConfig } from 'shared';
import { safeFileName } from 'shared/bundle/entries';
import type { BundleModel } from '#/modules/bundle/bundle-db';

type BundlePlace = Pick<BundleModel, 'id' | 'tenantId' | 'organizationId' | 'createdBy'>;

/** The object key of a volume's zip, under its creator's upload prefix in the organization: the stored-file cleanup deletes only such keys. */
export const bundleVolumeKey = (bundle: BundlePlace, volume: number) =>
  `${bundle.organizationId}/${bundle.createdBy}/bundles/${bundle.id}/volume-${volume}.zip`;

/** Where Transloadit posts a volume's outcome; the token binds the post to that volume of that bundle. */
export const bundleNotifyUrl = (bundle: BundlePlace, volume: number, token: string) => {
  const url = new URL(`${appConfig.backendUrl}/tenants/${bundle.tenantId}/organizations/${bundle.organizationId}/bundles:notify`);
  url.search = new URLSearchParams({ bundleId: bundle.id, volume: String(volume), token }).toString();
  return url.href;
};

/** The name a volume's zip saves under: the bundle's name and the volume number, as one safe file name. */
export const bundleVolumeFileName = (name: string, volume: number) => safeFileName(`${name}-${volume}.zip`);
