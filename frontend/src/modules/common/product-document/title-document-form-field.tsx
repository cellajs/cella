// review:unreviewed

import '~/modules/common/product-document/product-document.css';
import { Suspense } from 'react';
import type { FieldValues } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import type { EditorMedia, EditorProps } from '~/modules/common/blocknote/types';
import type { BlockNoteContentFormFieldProps } from '~/modules/common/form-fields/blocknote-form-field';
import { LazyBlockNoteContentFormField } from '~/modules/common/form-fields/lazy-blocknote-form-field';
import { productTitleLevel } from '~/modules/common/product-document/product-static-document';
import { Spinner } from '~/modules/common/spinner';
import { cn } from '~/utils/cn';

interface TitleDocumentFormFieldProps<TFieldValues extends FieldValues>
  extends Pick<BlockNoteContentFormFieldProps<TFieldValues>, 'control' | 'name' | 'contentApiRef'>,
    Required<Pick<EditorProps, 'id' | 'ariaLabel'>>,
    Pick<EditorProps, 'members' | 'className'> {
  /** Files and uploads of the new product: `productEditorMedia` with its home, as a draft. */
  media: EditorMedia;
}

/**
 * The document field of a create form, as the product's card shows it afterwards: block 0 is the title. The form's schema
 * is `titleDocumentSchema`. Give it a new `key` to drop the editor's document, after `discardPendingWrite`.
 */
export function TitleDocumentFormField<TFieldValues extends FieldValues>({
  control,
  name,
  contentApiRef,
  media,
  className,
  ...editor
}: TitleDocumentFormFieldProps<TFieldValues>) {
  const { t } = useTranslation();

  return (
    <Suspense fallback={<Spinner className="my-8" />}>
      <LazyBlockNoteContentFormField
        contentApiRef={contentApiRef}
        control={control}
        name={name}
        autoFocus
        // The host's border frames it, as the card does the editor in place
        framed={false}
        baseBlockNoteProps={{
          ...editor,
          files: { organizationId: media.organizationId },
          upload: media.upload,
          titlePlaceholder: t('c:title'),
          headingLevels: [productTitleLevel],
          dense: true,
          trailingBlock: true,
          className: cn('product-document py-2 [&>.bn-editor]:min-h-24', className),
        }}
      />
    </Suspense>
  );
}
