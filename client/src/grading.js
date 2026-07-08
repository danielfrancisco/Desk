import { fmtScore } from "./i18n.js";

// Grade DISPLAY formatting through the organization's grading scheme
// (branding.grading_scheme, set by the admin). Raw points are the stored truth
// everywhere — these helpers only change how a value is shown, so every grade
// the UI renders must pass through here rather than string-building its own.

const round = (value, decimals = 1, mode = "half_up") => {
  const f = 10 ** decimals;
  const n = value * f;
  const r = mode === "down" ? Math.floor(n) : mode === "up" ? Math.ceil(n) : Math.round(n);
  return String(Number((r / f).toFixed(decimals)));
};

const bandLabel = (pct, bands = []) =>
  (bands.find((b) => pct >= b.min) || bands[bands.length - 1])?.label ?? "—";

// One grade against its assignment maximum → display string.
// `bare` skips the "/max" suffix of the points default (for gradebook cells
// whose column header already carries the maximum).
export function formatGrade(grade, maxPoints, scheme, { bare = false } = {}) {
  if (grade == null) return "—";
  const max = Number(maxPoints) || 0;
  const pct = max > 0 ? (Number(grade) / max) * 100 : 0;
  switch (scheme?.type) {
    case "percentage":
      return `${round(pct, scheme.decimals ?? 0, scheme.rounding)}%`;
    case "scale":
      return round(scheme.min + (pct / 100) * (scheme.max - scheme.min), scheme.decimals ?? 1, scheme.rounding);
    case "letter":
      return bandLabel(pct, scheme.bands);
    default:
      return bare ? String(fmtScore(grade)) : `${fmtScore(grade)}/${fmtScore(max)}`;
  }
}

// An aggregate percentage (course overall) → display string in the scheme.
export function formatPercent(pct, scheme) {
  if (pct == null) return "—";
  switch (scheme?.type) {
    case "scale":
      return round(scheme.min + (pct / 100) * (scheme.max - scheme.min), scheme.decimals ?? 1, scheme.rounding);
    case "letter":
      return bandLabel(pct, scheme.bands);
    case "percentage":
      return `${round(pct, scheme.decimals ?? 0, scheme.rounding)}%`;
    default:
      return `${fmtScore(pct)}%`;
  }
}

// True when the scheme changes what a raw score looks like — used to decide
// whether to also show the underlying points next to a converted grade.
export const schemeConverts = (scheme) => scheme != null && scheme.type !== "points";
