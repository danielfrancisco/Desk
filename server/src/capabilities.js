import { query } from "./db.js";
import { currentOrgId } from "./middleware/auth.js";

// The institution-type capability layer: ONE map declaring which modules exist
// for which kind of institution. Server route guards (requireCapability) and
// the client (which receives the resolved map via /api/branding) read the same
// source, so gating can never drift between API and UI. The vocabulary swap
// (teacher vs professor) is the client i18n overlay keyed off the same
// institution_type.
//
// Every module shipped today is available to every institution type; the map
// earns its keep as profile-specific modules land (parent portal & attendance
// are school-only; terms/GPA/catalog are college/university). Declare a
// capability here FIRST, then build the feature behind requireCapability(...)
// — never ship an ungated profile feature.

export const INSTITUTION_TYPES = ["school", "college", "university"];

const ALL = INSTITUTION_TYPES;
const SCHOOL_ONLY = ["school"];
const HIGHER_ED = ["college", "university"];

const CAPABILITIES = {
  // Shared core — everything shipped today.
  courses: ALL,
  assignments: ALL,
  tests: ALL,
  files: ALL,
  materials: ALL,
  announcements: ALL,
  meetings: ALL,
  grades: ALL,
  assistant: ALL,
  // School profile (declared ahead of implementation; nothing built yet).
  parent_portal: SCHOOL_ONLY,
  attendance: SCHOOL_ONLY,
  lesson_planning: SCHOOL_ONLY,
  // College/university profile (declared ahead of implementation).
  terms: HIGHER_ED,
  gpa_credits: HIGHER_ED,
  course_catalog: HIGHER_ED,
  sections: HIGHER_ED,
  departments: HIGHER_ED,
};

export const isInstitutionType = (t) => INSTITUTION_TYPES.includes(t);

// The resolved boolean map for one institution type — what /api/branding
// ships to the client for nav/module gating.
export function capabilitiesFor(institutionType) {
  const type = isInstitutionType(institutionType) ? institutionType : "school";
  return Object.fromEntries(
    Object.entries(CAPABILITIES).map(([cap, types]) => [cap, types.includes(type)])
  );
}

export async function orgInstitutionType(orgId) {
  if (orgId == null) return "school";
  const { rows } = await query("SELECT institution_type FROM organizations WHERE id = $1", [
    orgId,
  ]);
  return rows[0]?.institution_type || "school";
}

// Route guard for a module. Answers 404, not 403: to an org whose institution
// type lacks the module, the feature does not exist at all.
export function requireCapability(cap) {
  if (!(cap in CAPABILITIES)) throw new Error(`Unknown capability: ${cap}`);
  return async (req, res, next) => {
    try {
      const type = await orgInstitutionType(await currentOrgId(req));
      if (!CAPABILITIES[cap].includes(type)) {
        return res.status(404).json({ error: "Not found" });
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}
