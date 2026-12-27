// review:unreviewed

import {
  BasicTextStyleButton,
  CreateLinkButton,
  FormattingToolbar,
  FormattingToolbarController,
  useBlockNoteEditor,
  useSelectedBlocks,
} from '@blocknote/react';
import { editorBlockNoteSchema } from '~/modules/common/blocknote/blocknote-schema';
import { isMediaBlockType } from '~/modules/common/blocknote/types';

/** A selected file shows no toolbar: its actions are on the file itself. */
function FormattingToolbarContent() {
  const editor = useBlockNoteEditor(editorBlockNoteSchema);
  const selectedBlocks = useSelectedBlocks(editor);
  if (selectedBlocks.length === 1 && isMediaBlockType(selectedBlocks[0].type)) return null;

  return (
    <FormattingToolbar>
      <BasicTextStyleButton basicTextStyle="bold" />
      <BasicTextStyleButton basicTextStyle="italic" />
      <BasicTextStyleButton basicTextStyle="code" />
      <BasicTextStyleButton basicTextStyle="strike" />
      <BasicTextStyleButton basicTextStyle="underline" />
      <CreateLinkButton />
    </FormattingToolbar>
  );
}

export function CustomFormattingToolbar() {
  return <FormattingToolbarController formattingToolbar={FormattingToolbarContent} />;
}
