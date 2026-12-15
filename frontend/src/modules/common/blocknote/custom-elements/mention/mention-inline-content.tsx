// review:unreviewed

import type { StyleSchema } from '@blocknote/core';
import { createReactInlineContentSpec, type ReactCustomInlineContentRenderProps } from '@blocknote/react';
import { mentionConfig } from 'shared/documents/blocknote-schema-configs';

function Mention({ inlineContent }: ReactCustomInlineContentRenderProps<typeof mentionConfig, StyleSchema>) {
  const { id, name } = inlineContent.props;
  return <span data-mention-id={id}>@ {name}</span>;
}

// Both keep `data-mention-id`: the server reads mentions from the stored HTML, and tailwind.css styles by it.
export const mentionInlineContent = createReactInlineContentSpec(mentionConfig, {
  render: Mention,
  toExternalHTML: (props) => {
    const { id, name } = props.inlineContent.props;
    return <span data-mention-id={id}>@{name}</span>;
  },
});
