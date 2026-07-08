// The grading-scheme primitive. Raw points remain the single stored truth
// (assignments.points, submissions.grade, per-question scores); a scheme is a
// pure DISPLAY/normalization layer applied by the client (client/src/grading.js),
// so adding or switching schemes never migrates data. The organization row
// stores one resolved scheme object; NULL means the points default.
//
// Shape: { preset, type: points|percentage|scale|letter,
//          min?, max?, pass_mark?, decimals?, rounding?,
//          bands?: [{ min: <percent 0-100>, label }] (letter, high→low) }

export const GRADING_PRESETS = {
  points: { type: "points" },
  percentage: { type: "percentage", decimals: 0 },
  us_letter: {
    type: "letter",
    bands: [
      { min: 90, label: "A" },
      { min: 80, label: "B" },
      { min: 70, label: "C" },
      { min: 60, label: "D" },
      { min: 0, label: "F" },
    ],
  },
  es_0_10: { type: "scale", min: 0, max: 10, pass_mark: 5, decimals: 1 },
  latam_1_10: { type: "scale", min: 1, max: 10, pass_mark: 6, decimals: 1 },
};

const TYPES = ["points", "percentage", "scale", "letter"];
const ROUNDINGS = ["half_up", "down", "up"];

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

// A preset name or a custom scheme object → { scheme } (normalized, ready to
// store) or { error }. The custom path is the escape hatch that covers any
// country's system without new code — presets are just conveniences.
export function normalizeScheme(input) {
  if (typeof input === "string") {
    const preset = GRADING_PRESETS[input];
    return preset
      ? { scheme: { preset: input, ...preset } }
      : { error: `Unknown grading preset "${input}"` };
  }
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { error: "grading_scheme must be a preset name or a scheme object" };
  }
  if (!TYPES.includes(input.type)) {
    return { error: `type must be one of: ${TYPES.join(", ")}` };
  }
  const out = { preset: "custom", type: input.type };
  if (input.decimals !== undefined) {
    if (!Number.isInteger(input.decimals) || input.decimals < 0 || input.decimals > 2) {
      return { error: "decimals must be an integer between 0 and 2" };
    }
    out.decimals = input.decimals;
  }
  if (input.rounding !== undefined) {
    if (!ROUNDINGS.includes(input.rounding)) {
      return { error: `rounding must be one of: ${ROUNDINGS.join(", ")}` };
    }
    out.rounding = input.rounding;
  }
  if (input.type === "scale") {
    if (!isNum(input.min) || !isNum(input.max) || input.min >= input.max) {
      return { error: "a scale needs numeric min and max with min < max" };
    }
    out.min = input.min;
    out.max = input.max;
    if (input.pass_mark !== undefined) {
      if (!isNum(input.pass_mark) || input.pass_mark < input.min || input.pass_mark > input.max) {
        return { error: "pass_mark must sit between min and max" };
      }
      out.pass_mark = input.pass_mark;
    }
  }
  if (input.type === "letter") {
    const bands = input.bands;
    if (!Array.isArray(bands) || bands.length === 0) {
      return { error: 'a letter scheme needs bands like [{ "min": 90, "label": "A" }]' };
    }
    for (const b of bands) {
      const okLabel = typeof b?.label === "string" && b.label.trim() && b.label.trim().length <= 8;
      if (!b || !isNum(b.min) || b.min < 0 || b.min > 100 || !okLabel) {
        return { error: "each band needs a min percent (0–100) and a short label" };
      }
    }
    out.bands = [...bands]
      .sort((a, b) => b.min - a.min)
      .map((b) => ({ min: b.min, label: b.label.trim() }));
  }
  return { scheme: out };
}
