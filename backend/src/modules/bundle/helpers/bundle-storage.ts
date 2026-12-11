// review status:unreviewed

import { appConfig } from 'shared';
import { safeFileName } from 'shared/bundle/entries';
import type { BundleModel } from '#/modules/bundle/bundle-db';

type BundlePlace = Pick<BundleModel, 'id' | 'tenantId' | 'organizationId' | 'createdBy'>;

/** A volume zip's key sits under its creator's upload prefix: the stored-file cleanup deletes only such keys. */
export const bundleVolumeKey = (bundle: BundlePlace, volume: number) =>
  `${bundle.organizationId}/${bundle.createdBy}/bundles/${bundle.id}/volume-${volume}.zip`;

/** Where Transloadit posts a volume's outcome; the token ties the post to that volume of that bundle. */
export const bundleNotifyUrl = (bundle: BundlePlace, volume: number, token: string) => {
  const url = new URL(`${appConfig.apiUrl}/tenants/${bundle.tenantId}/organizations/${bundle.organizationId}/bundles:notify`);
  url.search = new URLSearchParams({ bundleId: bundle.id, volume: String(volume), token }).toString();
  return url.href;
};

/** The file name a volume's zip saves under. */
export const bundleVolumeFileName = (name: string, volume: number) => safeFileName(`${name}-${volume}.zip`);
