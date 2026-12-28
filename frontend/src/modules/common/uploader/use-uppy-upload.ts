// review:unreviewed

import { t } from 'i18next';
import { type RefObject, useEffect, useEffectEvent, useRef, useState } from 'react';
import type { UploadTemplateId } from 'shared';
import type { LinkAttachment } from '~/modules/attachment/helpers/link-attachment';
import { toaster } from '~/modules/common/toaster/toaster';
import { createUppy, registerUppyPlugins } from '~/modules/common/uploader/helpers/uppy-helpers';
import { keptUploadsStore } from '~/modules/common/uploader/kept-uploads-store';
import {
  type CustomUppy,
  type CustomUppyFile,
  type Plugins,
  type UploadRestrictions,
  type UploadResults,
  uploadResultsOf,
} from '~/modules/common/uploader/types';

export interface UppyRequest {
  templateId: UploadTemplateId;
  /** Absent for a personal or system upload. */
  organizationId?: string;
  restrictions: UploadRestrictions;
  plugins: Plugins;
  /** Keeps the queue through a close for the browser tab's life; the dialogs of one place pass one key. Absent, a close discards it. */
  keepId?: string;
}

/** Where the Link tab's pages become links: it reads the page first, then adds the link once it has a name. */
export interface LinkSource {
  /** Resolves null for an address that is no page, whose file the tab then adds. */
  read: (url: string) => Promise<LinkAttachment | null>;
  /** Rejects when no row was created: the tab then keeps the address. */
  add: (link: LinkAttachment) => Promise<void>;
}

export interface UppyEvents {
  onFileAdded?: (file: CustomUppyFile) => void;
  onComplete: (results: UploadResults<UploadTemplateId>) => void | Promise<void>;
  /** Offered where a web page becomes a link. */
  link?: LinkSource;
  /** Closes the dialog: after the toast when Uppy cannot start, and once a link is added to an empty queue. */
  onClose: () => void;
}

/** An Uppy and the sources its dialog offers. */
export interface ReadyUppy {
  uppy: CustomUppy;
  plugins: Plugins;
}

/** The events of the dialog that opened it last: a kept queue uploads, and a recording joins it, after a close. */
interface OpenedUppy extends ReadyUppy {
  events: RefObject<UppyEvents>;
}

const keptUppies = new Map<string, OpenedUppy>();

const hasFiles = (uppy: CustomUppy) => Object.keys(uppy.getState().files).length > 0;

const complete = (events: UppyEvents, results: UploadResults<UploadTemplateId>) => {
  // Inside the chain, so a handler that throws at once also reaches the toast
  void Promise.resolve()
    .then(() => events.onComplete(results))
    .catch((error) => {
      console.error('onComplete handler failed:', error);
      toaster.error(t('c:upload_failed'));
    });
};

const openUppy = async ({ templateId, organizationId, restrictions, plugins }: UppyRequest, events: RefObject<UppyEvents>) => {
  const uppy = await createUppy(restrictions, { templateId, organizationId });
  const opened: OpenedUppy = { uppy, plugins, events };

  uppy
    .on('error', (error) => console.error('Upload error:', error))
    .on('file-added', (file) => opened.events.current.onFileAdded?.(file))
    // A batch goes on top of the queue in the order it was picked: the queue shows the order it uploads in
    .on('files-added', (added) => {
      const { files } = uppy.getState();
      const addedIds = new Set(added.map(({ id }) => id));
      const older = Object.entries(files).filter(([id]) => !addedIds.has(id));
      uppy.setState({ files: Object.fromEntries([...added.map(({ id }) => [id, files[id]] as const), ...older]) });
    })
    .on('transloadit:complete', (assembly) => {
      // A failed or canceled assembly reports through the error events
      if (assembly.ok === 'ASSEMBLY_COMPLETED') complete(opened.events.current, uploadResultsOf(assembly));
    })
    // The files that failed stay for a retry
    .on('complete', ({ successful = [] }) => uppy.removeFiles(successful.map((file) => file.id)));

  registerUppyPlugins(uppy, plugins);
  return opened;
};

const keep = (keepId: string, opened: OpenedUppy) => {
  keptUppies.set(keepId, opened);
  opened.uppy.on('state-update', (_prev, next) => keptUploadsStore.getState().setCount(keepId, Object.keys(next.files).length));
};

/**
 * A kept queue with files opens as it was, under the restrictions and sources of this open that it registered.
 * An empty one starts over, with the connection and upload token as they are now.
 */
const reopenKept = (keepId: string, { restrictions, plugins }: UppyRequest, events: RefObject<UppyEvents>): ReadyUppy | null => {
  const kept = keptUppies.get(keepId);
  if (!kept) return null;
  if (!hasFiles(kept.uppy)) {
    kept.uppy.destroy();
    keptUppies.delete(keepId);
    return null;
  }
  kept.events = events;
  kept.uppy.setOptions({ restrictions: { ...kept.uppy.opts.restrictions, allowedFileTypes: restrictions.allowedFileTypes } });
  return { uppy: kept.uppy, plugins: kept.plugins.filter((plugin) => plugins.includes(plugin)) };
};

/** Uppy for `request`, null until it is ready; a new request object opens another. */
export function useUppyUpload(request: UppyRequest, events: UppyEvents) {
  const [ready, setReady] = useState<ReadyUppy | null>(null);
  const eventsRef = useRef(events);

  useEffect(() => {
    eventsRef.current = events;
  });

  const failed = useEffectEvent((error: unknown) => {
    console.error('Failed to initialize upload:', error);
    toaster.error(t('c:upload_failed'));
    events.onClose();
  });

  useEffect(() => {
    const { keepId } = request;
    const kept = keepId ? reopenKept(keepId, request, eventsRef) : null;
    if (kept) {
      setReady(kept);
      return () => setReady(null);
    }

    let isMounted = true;
    let created: CustomUppy | null = null;
    void openUppy(request, eventsRef)
      .then((opened) => {
        // An Uppy that started after its dialog closed holds no files
        if (!isMounted) return opened.uppy.destroy();
        created = opened.uppy;
        if (keepId) keep(keepId, opened);
        setReady(opened);
      })
      .catch((error) => {
        if (isMounted) failed(error);
      });

    return () => {
      isMounted = false;
      setReady(null);
      if (!keepId) created?.destroy();
    };
  }, [request]);

  return ready;
}
