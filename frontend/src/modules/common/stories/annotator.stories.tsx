// review:unreviewed

import type { Meta, StoryObj } from '@storybook/react-vite';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { expect, fn, waitFor } from 'storybook/test';
import type { AnnotationLayer } from '~/modules/common/annotator/annotation-layer';
import type { AnnotatorTool } from '~/modules/common/annotator/annotator';
import {
  AnnotatorHistory,
  AnnotatorOptions,
  AnnotatorSelectionActions,
  AnnotatorTools,
  useAnnotator,
} from '~/modules/common/annotator/annotator-controls';
import { Button } from '~/modules/ui/button';

const sampleWidth = 640;
const sampleHeight = 400;

/** A drawn stand-in for a screenshot: a header bar, a sidebar, a card and some text. */
const samplePicture = () => {
  const canvas = document.createElement('canvas');
  canvas.width = sampleWidth;
  canvas.height = sampleHeight;
  const context = canvas.getContext('2d');
  if (!context) return Promise.reject(new Error('Canvas 2D is unavailable'));
  context.fillStyle = '#f4f4f5';
  context.fillRect(0, 0, sampleWidth, sampleHeight);
  context.fillStyle = '#18181b';
  context.fillRect(0, 0, sampleWidth, 48);
  context.fillStyle = '#e4e4e7';
  context.fillRect(0, 48, 140, sampleHeight - 48);
  context.fillStyle = '#ffffff';
  context.fillRect(164, 72, 448, 304);
  context.fillStyle = '#fafafa';
  context.font = '600 18px sans-serif';
  context.fillText('Sample screenshot', 16, 30);
  context.fillStyle = '#3f3f46';
  context.font = '14px sans-serif';
  context.fillText('alex@example.com', 180, 100);
  context.fillText('Invoice 2026-114', 416, 100);
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('No blob'))), 'image/png'));
};

interface Saved {
  blob: Blob;
  layer: AnnotationLayer;
}

interface EditorProps {
  tool: AnnotatorTool;
  /** Width over height the crop holds, as an avatar's: the tools and the crop's options are left out. */
  cropAspectRatio?: number;
  onSave: (saved: Saved) => void;
}

function Editor({ picture, tool, cropAspectRatio, onSave }: EditorProps & { picture: Blob }) {
  const { t } = useTranslation();
  const { containerRef, annotator, state } = useAnnotator(picture, { tool, cropAspectRatio });

  const save = () => {
    if (annotator) void annotator.save().then(onSave, (error) => console.error('Failed to save the picture:', error));
  };

  return (
    <div className="flex h-140 w-200 max-w-full flex-col rounded-md border">
      <div className="flex items-center gap-2 p-3">
        {annotator && state && (
          <>
            {!cropAspectRatio && <AnnotatorTools annotator={annotator} state={state} />}
            <AnnotatorHistory annotator={annotator} state={state} />
          </>
        )}
        <span className="grow" />
        <Button size="xs" className="px-4" data-testid="annotator-save" disabled={!annotator} onClick={save}>
          {t('c:done')}
        </Button>
      </div>
      <div ref={containerRef} className="min-h-0 flex-1" />
      <div className="flex min-h-14 items-start justify-center px-2 pb-3">
        {annotator && state && (
          <>
            <AnnotatorOptions annotator={annotator} state={state} lockedCrop={!!cropAspectRatio} />
            <AnnotatorSelectionActions annotator={annotator} state={state} />
          </>
        )}
      </div>
    </div>
  );
}

function AnnotatorStory(props: EditorProps) {
  const [picture, setPicture] = useState<Blob | null>(null);

  useEffect(() => {
    void samplePicture().then(setPicture, (error) => console.error('Failed to draw the sample picture:', error));
  }, []);

  return picture && <Editor picture={picture} {...props} />;
}

const onSave = fn<(saved: Saved) => void>();

/**
 * The picture editor of the attachment viewer and of an avatar's crop: a crop, quarter turns, labels, pen strokes, arrows, boxes
 * and hidden areas over a picture, flattened into a file of the picture's own type on Done.
 */
const meta = {
  title: 'common/Annotator',
  component: AnnotatorStory,
  parameters: { layout: 'centered' },
  args: { tool: 'text', onSave },
} satisfies Meta<typeof AnnotatorStory>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Crop: Story = { args: { tool: 'crop' } };

/** An avatar's crop: the frame holds a square, and moves and takes another size. */
export const SquareCrop: Story = { args: { tool: 'crop', cropAspectRatio: 1 } };

const pointer = (target: EventTarget, type: string, x: number, y: number) =>
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId: 1, button: 0, isPrimary: true }));

export const DrawsABox: Story = {
  name: 'when dragging with Box, saves a picture of the source type and size and a layer with one box',
  tags: ['!dev', '!autodocs'],
  play: async ({ canvasElement, canvas, step }) => {
    const surface = await canvas.findByRole('application');
    // The picture takes the focus once it has decoded: a press before that draws nothing
    await waitFor(() => expect(surface).toHaveFocus());

    await step('pick Box and drag over the picture', async () => {
      const boxButton = canvasElement.querySelector('button[data-tool="box"]');
      if (!(boxButton instanceof HTMLButtonElement)) throw new Error('Box tool not rendered');
      boxButton.click();
      await waitFor(() => expect(boxButton).toHaveAttribute('aria-pressed', 'true'));
      const { left, top, width, height } = surface.getBoundingClientRect();
      pointer(surface, 'pointerdown', left + width / 2 - 60, top + height / 2 - 40);
      pointer(window, 'pointermove', left + width / 2 + 60, top + height / 2 + 40);
      pointer(window, 'pointerup', left + width / 2 + 60, top + height / 2 + 40);
    });

    await step('save', async () => {
      (await canvas.findByTestId('annotator-save')).click();
      // The PNG encode waits on a free main thread, which a busy runner can delay past the default 1s
      await waitFor(() => expect(onSave).toHaveBeenCalled(), { timeout: 10_000 });
      const [saved] = onSave.mock.lastCall ?? [];
      if (!saved) throw new Error('No saved picture');

      await expect(saved.blob.type).toBe('image/png');
      const flattened = await createImageBitmap(saved.blob);
      await expect([flattened.width, flattened.height]).toEqual([sampleWidth, sampleHeight]);

      await expect(saved.layer.shapes).toHaveLength(1);
      const [shape] = saved.layer.shapes;
      await expect(shape.type).toBe('box');
      // 120 by 80 screen pixels, in picture pixels: within the picture and wider than tall
      await expect(shape.width).toBeGreaterThan(shape.height);
      await expect(shape.width).toBeLessThan(sampleWidth);
    });
  },
};
