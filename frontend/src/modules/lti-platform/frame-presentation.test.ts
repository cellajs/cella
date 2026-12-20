// review:unreviewed

import { presentationAnswerSchema } from 'shared/embedded-presentation';
import { describe, expect, it } from 'vitest';
import { answerPresentationMessage, type FramePresentation } from '~/modules/lti-platform/frame-presentation';

// The answers an LTI tool built from the template in another app reads, and a page that is not the frame's.
describe('answerPresentationMessage', () => {
  // Sources compare by identity alone: a port stands in for each window.
  const frame = new MessageChannel().port1;
  const otherWindow = new MessageChannel().port1;
  const toolOrigin = 'https://peer-review.example.com';
  const presentation: FramePresentation = { color_scheme: 'dark', covered: true, cover_timeout_ms: 8000 };

  const send = (data: unknown, { origin = toolOrigin, source = frame } = {}) =>
    answerPresentationMessage({ data, origin, source }, { frame, presentation: () => presentation });

  it('ignores a message from any window but the frame, and one from an opaque origin no reply can address', () => {
    const question = { subject: 'embed.presentation', message_id: '1' };
    expect(send(question, { source: otherWindow })).toBeNull();
    expect(send(question, { origin: 'null' })).toBeNull();
  });

  it('answers the question in the shape the framed app parses, at the origin that asked', () => {
    const reply = send({ subject: 'embed.presentation', message_id: '1' });
    expect(reply?.targetOrigin).toBe(toolOrigin);
    expect(presentationAnswerSchema.parse(reply?.message)).toEqual({ subject: 'embed.presentation.response', message_id: '1', ...presentation });
  });

  it('answers ready with its subject and id alone, and leaves any other subject to the storage answers', () => {
    expect(send({ subject: 'embed.ready', message_id: 2 })).toEqual({
      subject: 'embed.ready',
      message: { subject: 'embed.ready.response', message_id: 2 },
      targetOrigin: toolOrigin,
    });
    expect(send({ subject: 'lti.capabilities', message_id: '3' })).toBeNull();
    expect(send({ subject: 'embed.ready' })).toBeNull();
  });
});
