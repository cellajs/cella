-- review:reviewed by:flipvanhaaren (2026-12-16, d757213b)
-- In the custom migration of step 2: a bind before the upgrade stamped the invitee as the invitation's writer, which
-- the accept now reads as its sender. Its creator sends it again.
UPDATE invitations SET updated_by = created_by WHERE status <> 'declined' AND updated_by = user_id;
