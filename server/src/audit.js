import { query } from "./db.js";

// Org-scoped audit trail. Fire-and-forget by design: recording history must
// never fail or slow down the action it records, so this doesn't await the
// insert and swallows (but logs) write errors.
//
// `req` supplies the actor (req.user), org and IP; pass overrides in `opts`
// for events without a signed-in user (failed logins, webhooks).
export function audit(req, action, opts = {}) {
  const user = opts.user ?? req?.user ?? null;
  const orgId = opts.orgId ?? user?.organization_id ?? null;
  query(
    `INSERT INTO audit_log (organization_id, user_id, user_name, action, entity_type, entity_id, details, ip)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      orgId,
      user?.id ?? null,
      user?.name ?? null,
      action,
      opts.entityType ?? null,
      opts.entityId ?? null,
      JSON.stringify(opts.details ?? {}),
      req?.ip ?? null,
    ]
  ).catch((err) => console.error("audit write failed:", err.message));
}
