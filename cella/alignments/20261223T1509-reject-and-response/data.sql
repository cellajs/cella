-- review:unreviewed
-- In place of the generated `DROP CONSTRAINT "lti_contexts_import_issue_check", ADD CONSTRAINT ...` statement: these two lines,
-- then the generated statement with its `DROP CONSTRAINT "lti_contexts_import_issue_check", ` part removed.
-- The old check rejects the new values and the new check rejects the old ones: the check goes, the rows change, the check returns.
ALTER TABLE "lti_contexts" DROP CONSTRAINT "lti_contexts_import_issue_check";--> statement-breakpoint
UPDATE "lti_contexts" SET "import_issue" = replace("import_issue", '_refused', '_rejected') WHERE "import_issue" LIKE '%\_refused';--> statement-breakpoint
