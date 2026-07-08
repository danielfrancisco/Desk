import { query } from "./db.js";
import config from "./config.js";

// Boot-time migration for deployments that predate multi-tenancy: any user,
// course or invite with no organization is folded into a single "Default
// Organization", seeded from the old deployment-wide app_settings branding.
// Idempotent — it only touches rows whose organization_id is still NULL, so it
// no-ops on fresh installs and on every subsequent boot.
export async function backfillTenancy() {
  const { rows } = await query(
    "SELECT count(*)::int AS n FROM users WHERE organization_id IS NULL"
  );
  if (rows[0].n === 0) return;

  console.log("Backfilling tenancy: moving existing data into a Default Organization...");

  const existing = await query("SELECT id FROM organizations WHERE join_code = 'DEFAULTORG'");
  let orgId = existing.rows[0]?.id;
  if (!orgId) {
    const legacy =
      (
        await query(
          "SELECT theme_color, icon_stored_name, icon_mime, font_family, font_size FROM app_settings WHERE id = 1"
        )
      ).rows[0] || {};
    orgId = (
      await query(
        `INSERT INTO organizations (name, join_code, theme_color, icon_stored_name, icon_mime, font_family, font_size)
         VALUES ('Default Organization', 'DEFAULTORG', $1, $2, $3, $4, $5) RETURNING id`,
        [
          legacy.theme_color || null,
          legacy.icon_stored_name || null,
          legacy.icon_mime || null,
          legacy.font_family || null,
          legacy.font_size || null,
        ]
      )
    ).rows[0].id;
  }

  await query("UPDATE users   SET organization_id = $1 WHERE organization_id IS NULL", [orgId]);
  await query("UPDATE courses SET organization_id = $1 WHERE organization_id IS NULL", [orgId]);
  await query("UPDATE invites SET organization_id = $1 WHERE organization_id IS NULL", [orgId]);

  console.log("Tenancy backfill complete.");
}

// Boot-time migration for deployments that predate org-level billing: any
// organization with no subscription state yet (created before the columns
// existed) gets a full trial so an in-place upgrade never locks a school out
// mid-semester. Idempotent — once status leaves 'none' it never matches again.
export async function backfillOrgBilling() {
  const { rowCount } = await query(
    `UPDATE organizations
     SET subscription_status = 'trialing',
         subscription_ends_at = now() + ($1 || ' days')::interval
     WHERE subscription_status = 'none' AND subscription_ends_at IS NULL`,
    [String(config.billing.trialDays)]
  );
  if (rowCount > 0) {
    console.log(`Org billing backfill: started a trial for ${rowCount} existing organization(s).`);
  }
}
