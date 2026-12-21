<!-- review:unreviewed -->
# shared/src/documents

## BlockNote schemas

[blocknote-schema-configs.ts](./blocknote-schema-configs.ts) provides React-free BlockNote schema configs shared by the frontend editor and backend Y.Doc conversion. ProseMirror node specs (names, attributes, content) stay identical on both sides, allowing lossless round-trips between server conversion and client editing. Render implementations stay in the frontend; the server pairs these configs with minimal renders never called during block-to-Y.Doc conversion.

The four file-carrying blocks share common file metadata: attachment ID, image pixel dimensions, MIME type, byte size, and a text file's leading characters.

## Media references

[media-ref.ts](./media-ref.ts) defines one grammar for media block `url` values: an attachment ID, a storage key under the document's organization, or an asset URL on the configured `mediaAssetOrigin`. Everything else (including external URLs) is `invalid`. Client writes reject invalid values, collaborative description materialization blanks them, and renderers (editor and static render) display nothing for them. Write-time and render-time checks stay aligned.
