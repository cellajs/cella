// review:unreviewed

import { useTranslation } from 'react-i18next';
import type { GenComponentSchema, GenTagsByKind } from 'sdk/docs-types';
import type { TableColumn } from '~/modules/common/data-table/types';
import { schemaAnchor } from '~/modules/docs/helpers/reference-links';
import { TagBadges, TagHashLink, TagTable } from '~/modules/docs/tag-table';
import { upperFirst } from '~/utils/upper-first';

interface TagSchemasTableProps {
  schemas: GenComponentSchema[];
  tagName: string;
  tagKinds: (keyof GenTagsByKind)[];
}

export function TagSchemasTable({ schemas, tagName, tagKinds }: TagSchemasTableProps) {
  const columns = useColumns(tagName, tagKinds);

  return <TagTable<GenComponentSchema> resource="c:schema" rows={schemas} columns={columns} rowKeyGetter={(row) => row.name} />;
}

function useColumns(tagName: string, tagKinds: (keyof GenTagsByKind)[]): TableColumn<GenComponentSchema>[] {
  const { t } = useTranslation();

  const tagKindColumns: TableColumn<GenComponentSchema>[] = tagKinds.map((kind) => ({
    key: `tag-${kind}`,
    name: upperFirst(kind),
    minBreakpoint: 'md',
    width: 140,
    placeholderValue: '-',
    renderCell: ({ row }) => {
      const values = row.tagsByKind[kind];
      return values?.length ? <TagBadges kind={kind} values={values} /> : null;
    },
  }));

  return [
    {
      key: 'name',
      name: t('c:name'),
      minWidth: 200,
      renderCell: ({ row, tabIndex }) => (
        <TagHashLink reference="schemas" tagName={tagName} hash={schemaAnchor(row)} tabIndex={tabIndex}>
          {row.name}
        </TagHashLink>
      ),
    },
    ...tagKindColumns,
  ];
}
