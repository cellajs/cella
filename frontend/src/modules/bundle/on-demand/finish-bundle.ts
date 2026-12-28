// review:unreviewed

import { appConfig } from 'shared';
import { type BundleEntry, type BundleFileEntry, type BundleTextEntry, byPath, isFileEntry, utf8Length } from 'shared/bundle/entries';
import type { BundleLimits } from 'shared/bundle/limits';
import {
  type BundleFileLine,
  type BundleManifest,
  type BundleManifestContent,
  bundleFileListPath,
  bundleManifestFormat,
  bundleManifestPath,
  bundleManifestVersion,
  bundleReadme,
  bundleReadmePath,
} from 'shared/bundle/manifest';
import { type BundleVolume, planVolumes, type VolumePlan } from '~/modules/bundle/on-demand/volumes';

type FinishedBundle = { volumes: BundleVolume[]; manifest: BundleManifest } | Extract<VolumePlan, { rejection: unknown }>;

/** JSON Lines: one JSON value per line, each line ending in a line break. */
export const jsonLines = (rows: readonly unknown[]): string => rows.map((row) => `${JSON.stringify(row)}\n`).join('');

/** JSON Lines in parts of at most `maxPartBytes` UTF-8 bytes, a longer line alone in its part; none for no rows. */
export const jsonLinesParts = (rows: readonly unknown[], maxPartBytes: number): string[] => {
  const parts: string[] = [];
  let lines: string[] = [];
  let bytes = 0;
  for (const row of rows) {
    const line = `${JSON.stringify(row)}\n`;
    const lineBytes = utf8Length(line);
    if (lines.length && bytes + lineBytes > maxPartBytes) {
      parts.push(lines.join(''));
      lines = [];
      bytes = 0;
    }
    lines.push(line);
    bytes += lineBytes;
  }
  if (lines.length) parts.push(lines.join(''));
  return parts;
};

/** A bundle's entries and the manifest content its source returned once done. */
export async function collectBundle(
  source: AsyncGenerator<BundleEntry, BundleManifestContent>,
): Promise<{ entries: BundleEntry[]; content: BundleManifestContent }> {
  const entries: BundleEntry[] = [];
  for (let next = await source.next(); ; next = await source.next()) {
    if (next.done) return { entries, content: next.value };
    entries.push(next.value);
  }
}

/** Plans a bundle into volumes and adds its manifest, file list and readme to volume 1. */
export function finishBundle(entries: readonly BundleEntry[], content: BundleManifestContent, limits: BundleLimits): FinishedBundle {
  const files = entries.filter(isFileEntry).sort(byPath);
  const write = (volumeCount: number, volumeOf: (file: BundleFileEntry) => number) => {
    const manifest: BundleManifest = {
      format: bundleManifestFormat,
      version: bundleManifestVersion,
      app: { slug: appConfig.slug, name: appConfig.name },
      ...content,
      fileList: bundleFileListPath,
      fileCount: files.length,
      volumeCount,
    };
    const lines = files.map((file): BundleFileLine => ({ path: file.path, attachmentId: file.attachmentId, volume: volumeOf(file) }));
    const written: BundleTextEntry[] = [
      { path: bundleManifestPath, text: `${JSON.stringify(manifest, null, 2)}\n` },
      { path: bundleFileListPath, text: jsonLines(lines) },
      { path: bundleReadmePath, text: bundleReadme },
    ];
    return { manifest, written };
  };

  // Planned with the highest volume number in every place: the true numbers are never longer, and the plan holds
  const widest = write(limits.volumesPerBundle, () => limits.volumesPerBundle).written;
  const plan = planVolumes(entries, limits, widest);
  if ('rejection' in plan) return plan;

  const volumeOf = new Map<BundleFileEntry, number>();
  for (const [index, volume] of plan.volumes.entries()) for (const file of volume.fileEntries) volumeOf.set(file, index + 1);
  const { manifest, written } = write(plan.volumes.length, (file) => volumeOf.get(file) ?? 1);

  const [first] = plan.volumes;
  const replaced = new Map(widest.map((entry, index) => [entry, written[index]]));
  first.textEntries = first.textEntries.map((entry) => replaced.get(entry) ?? entry);
  first.bytes += written.reduce((sum, { text }) => sum + utf8Length(text), 0) - widest.reduce((sum, { text }) => sum + utf8Length(text), 0);
  return { volumes: plan.volumes, manifest };
}
