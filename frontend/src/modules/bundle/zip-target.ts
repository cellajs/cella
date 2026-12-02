import { downloadFile } from '~/lib/export';

/** Where a zip's bytes go: a file the browser streams to disk, or memory in a browser without a save picker. */
export interface ZipTarget {
  /** True when no byte is held in memory, which lifts the size limit of an export with files. */
  streamsToDisk: boolean;
  write: (chunk: Uint8Array<ArrayBuffer>) => Promise<void>;
  /** Ends the file; a target in memory hands the browser its download. */
  close: () => Promise<void>;
  /** Drops what was written. */
  abort: () => Promise<void>;
}

type SavePickerOptions = { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] };
type SavePicker = (options: SavePickerOptions) => Promise<FileSystemFileHandle>;

// lib.dom has no type for the File System Access save picker, which only Chromium on a desktop ships
const hasSavePicker = (target: Window): target is Window & { showSaveFilePicker: SavePicker } => 'showSaveFilePicker' in target;

// A frame of another origin, or a click whose user activation has lapsed, may not show the picker
const pickerRefusals = new Set(['SecurityError', 'NotAllowedError']);

/** Opens the target of a zip named `fileName` in the click's own task, which the save picker needs; null when the user closed the picker. */
export async function openZipTarget(fileName: string): Promise<ZipTarget | null> {
  if (hasSavePicker(window)) {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: fileName,
        types: [{ description: 'Zip', accept: { 'application/zip': ['.zip'] } }],
      });
      const writable = await handle.createWritable();
      return {
        streamsToDisk: true,
        write: (chunk) => writable.write(chunk),
        close: () => writable.close(),
        abort: () => writable.abort(),
      };
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;
      if (error.name === 'AbortError') return null;
      if (!pickerRefusals.has(error.name)) throw error;
    }
  }

  return memoryZipTarget(fileName);
}

/** A target in memory, never a save picker: closed, the zip downloads as `fileName`. */
export function memoryZipTarget(fileName: string): ZipTarget {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  return {
    streamsToDisk: false,
    write: async (chunk) => {
      parts.push(chunk);
    },
    close: async () => {
      const zip = new Blob(parts, { type: 'application/zip' });
      parts.length = 0;
      downloadFile(fileName, zip);
    },
    abort: async () => {
      parts.length = 0;
    },
  };
}
