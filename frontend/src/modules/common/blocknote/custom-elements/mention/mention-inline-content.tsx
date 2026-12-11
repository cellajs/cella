// review status:unreviewed

import { createReactInlineContentSpec } from '@blocknote/react';
import { mentionConfig } from 'shared/documents/blocknote-schema-configs';

// Both keep `data-mention-id`: the server reads mentions from the stored HTML, and tailwind.css styles by it.
export const mentionInlineContent = createReactInlineContentSpec(mentionConfig, {
  render: (props) => {
    const { id, name } = props.inlineContent.props;
    return <span data-mention-id={id}>@ {name}</span>;
  },
  toExternalHTML: (props) => {
    const { id, name } = props.inlineContent.props;
    return <span data-mention-id={id}>@{name}</span>;
  },
});
