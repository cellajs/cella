import type { ChannelBundleScope, ExportDefinition } from '~/modules/bundle/types';

/** `<scope name> <yyyy-mm-dd>`, the date local. */
export const defaultExportName = (scope: { name: string }, date = new Date()) =>
  `${scope.name} ${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** The generic export of a channel: every product type readable in it, its reader loaded when the export starts. */
export const channelExportDefinition = (scope: ChannelBundleScope, name = defaultExportName(scope)): ExportDefinition => ({
  name,
  scope,
  async *entries(options) {
    const { channelBundleEntries } = await import('~/modules/bundle/on-demand/channel-bundle');
    return yield* channelBundleEntries(scope, options);
  },
});
