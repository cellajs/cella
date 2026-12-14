// review:flipvanhaaren status:reviewed (2026-12-14, 7b38ae57)

import type { Plugin } from 'vite';
import { brand } from '../../shared/config/brand.gen.ts';
import { appConfig } from '../../shared/index.ts';

/** Emits `manifest.webmanifest` from appConfig and the brand, and links it from index.html. */
export const webManifest = (): Plugin => ({
  name: 'web-manifest',
  apply: 'build',
  generateBundle() {
    const manifest = {
      name: appConfig.name,
      short_name: appConfig.name,
      description: appConfig.description,
      start_url: '/',
      display: 'standalone',
      background_color: brand.appIconGround,
      // A manifest holds one color for both modes: the light background, matching Themer's theme-color meta.
      theme_color: '#ffffff',
      lang: 'en',
      scope: '/',
      icons: brand.manifestIcons,
      ...(appConfig.shareTarget ? { share_target: { ...appConfig.shareTarget, method: 'POST', enctype: 'multipart/form-data' } } : {}),
    };
    this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source: `${JSON.stringify(manifest)}\n` });
  },
  transformIndexHtml: () => [{ tag: 'link', attrs: { rel: 'manifest', href: '/manifest.webmanifest' }, injectTo: 'head' }],
});
