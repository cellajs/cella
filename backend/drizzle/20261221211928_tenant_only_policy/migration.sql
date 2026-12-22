ALTER POLICY "attachments_tenant_policy" ON "attachments" TO public USING (
  COALESCE((SELECT current_setting('app.tenant_id', true)), '') != ''
  AND "attachments"."tenant_id" = (SELECT current_setting('app.tenant_id', true))
);--> statement-breakpoint
ALTER POLICY "bundles_tenant_policy" ON "bundles" TO public USING (
  COALESCE((SELECT current_setting('app.tenant_id', true)), '') != ''
  AND "bundles"."tenant_id" = (SELECT current_setting('app.tenant_id', true))
);--> statement-breakpoint
ALTER POLICY "yjs_documents_tenant_policy" ON "yjs_documents" TO public USING (
  COALESCE((SELECT current_setting('app.tenant_id', true)), '') != ''
  AND "yjs_documents"."tenant_id" = (SELECT current_setting('app.tenant_id', true))
);--> statement-breakpoint
ALTER POLICY "yjs_updates_tenant_policy" ON "yjs_updates" TO public USING (
  COALESCE((SELECT current_setting('app.tenant_id', true)), '') != ''
  AND "yjs_updates"."tenant_id" = (SELECT current_setting('app.tenant_id', true))
);