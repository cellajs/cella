// review:unreviewed

import type { UploadTemplateId } from 'shared';

/** Templates that take one cropped image, by the width over height they crop to. */
const imageAspectRatios: Partial<Record<UploadTemplateId, number>> = { thumbnail: 1, banner: 3 };

export const isImageTemplate = (templateId: UploadTemplateId) => templateId in imageAspectRatios;

/** The aspect ratio a template's one image is cropped to; undefined for a template that takes files as they are. */
export const imageAspectRatioOf = (templateId: UploadTemplateId) => imageAspectRatios[templateId];
