// review status:unreviewed

import type { UploadTemplateId } from 'shared';
import { create } from 'zustand';
import type { CustomUppyOptions, Plugins, UploadResults } from '~/modules/common/uploader/types';

interface UploadData {
  templateId: UploadTemplateId;
  /** Absent for a personal upload. */
  organizationId?: string;
  plugins?: Plugins;
  restrictions?: Partial<CustomUppyOptions['restrictions']>;
  onComplete?: (results: UploadResults<UploadTemplateId>) => void | Promise<void>;
  /** Without it the dialog is named "Upload" for screen readers only. */
  title?: string;
  description?: string;
  /** Replaces the description with a link that deletes the image being changed. */
  onDeleteImage?: () => void;
}

interface UploadStoreState {
  uploadData: UploadData | null;

  create: (data: UploadData) => void;
  remove: () => void;
}

export const useUploader = create<UploadStoreState>((set) => ({
  uploadData: null,

  create: (data) => set({ uploadData: data }),

  remove: () => set({ uploadData: null }),
}));

export { useUploader as uploader };
