import { appConfig } from '../config-builder/app-config.ts';
import { jsonLines } from './csv.ts';
import { type BundleEntry, type BundleFileEntry, type BundleTextEntry, isFileEntry, utf8Length } from './entries.ts';
import { type BundleLimits, bundleLimits } from './limits.ts';
import {
  type BundleFileLine,
  type BundleManifest,
  type BundleManifestContent,
  bundleFileListPath,
  bundleManifestFormat,
  bundleManifestPath,
  bundleManifestVersion,
} from './manifest.ts';
import { bundleReadme, bundleReadmePath } from './readme.ts';
import { type BundleVolume, planVolumes, type VolumePlan } from './volumes.ts';

export type FinishedBundle = { volumes: BundleVolume[]; manifest: BundleManifest } | Extract<VolumePlan, { refusal: unknown }>;

/** The paths `finishBundle` writes into volume 1: an entry that takes one, in any letter case, is refused. */
export const bundleReservedPaths = [bundleManifestPath, bundleFileListPath, bundleReadmePath] as const;

const byPath = (a: BundleFileEntry, b: BundleFileEntry) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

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

/** Plans a bundle into volumes and adds to volume 1 its manifest, file list and readme, which state the volume count and each file's volume. */
export function finishBundle(entries: readonly BundleEntry[], content: BundleManifestContent, limits: BundleLimits = bundleLimits): FinishedBundle {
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
    const lines = files.map(
      (file): BundleFileLine => ({ path: file.path, attachmentId: file.attachmentId, variant: file.variant ?? 'original', volume: volumeOf(file) }),
    );
    const written: BundleTextEntry[] = [
      { path: bundleManifestPath, text: `${JSON.stringify(manifest, null, 2)}\n` },
      { path: bundleFileListPath, text: jsonLines(lines) },
      { path: bundleReadmePath, text: bundleReadme(manifest, entries) },
    ];
    return { manifest, written };
  };

  // Planned with the highest volume number in each place, the readme's count too: the true numbers are as long or shorter, and the plan holds
  const widest = write(limits.volumesPerBundle, () => limits.volumesPerBundle).written;
  const plan = planVolumes(entries, limits, widest);
  if ('refusal' in plan) return plan;

  const volumeOf = new Map<BundleFileEntry, number>();
  for (const [index, volume] of plan.volumes.entries()) for (const file of volume.fileEntries) volumeOf.set(file, index + 1);
  const { manifest, written } = write(plan.volumes.length, (file) => volumeOf.get(file) ?? 1);

  const [first] = plan.volumes;
  const replaced = new Map(widest.map((entry, index) => [entry, written[index]]));
  first.textEntries = first.textEntries.map((entry) => replaced.get(entry) ?? entry);
  first.bytes += written.reduce((sum, { text }) => sum + utf8Length(text), 0) - widest.reduce((sum, { text }) => sum + utf8Length(text), 0);
  return { volumes: plan.volumes, manifest };
}
