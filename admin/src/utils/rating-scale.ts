/**
 * Rating scale helpers for the admin builder. Mirrors `ratingScale` /
 * `parseRatingNumber` in `server/src/utils/validation-rules.ts` (the admin
 * bundle cannot import server code); a parity test keeps them aligned.
 */

/** Parse a whole number or a string holding one; anything else is `null`. */
export const parseRatingNumber = (value: unknown): number | null => {
  let parsed: number;
  if (typeof value === 'number') {
    parsed = value;
  } else if (typeof value === 'string' && /^[+-]?\d+$/.test(value.trim())) {
    parsed = Number(value.trim());
  } else {
    return null;
  }
  return Number.isSafeInteger(parsed) ? parsed + 0 : null;
};

// Same as the server: any numeric string older versions enforced still counts.
const parseBound = (value: unknown): number | null => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const bound = Number(value);
    return Number.isFinite(bound) ? bound : null;
  }
  return null;
};

const bounds = (rules: unknown, type: 'min' | 'max'): number[] =>
  (Array.isArray(rules) ? rules : [])
    .filter((rule) => typeof rule === 'object' && rule !== null && rule.type === type)
    .map((rule) => parseBound(rule.value))
    .filter((bound): bound is number => bound !== null);

/**
 * Effective scale: 1–10 by default; every min/max rule applies (strictest
 * wins, decimals rounded inwards), clamped to 0–10.
 */
export const ratingScale = (rules: unknown): { min: number; max: number } => {
  const mins = bounds(rules, 'min').map(Math.ceil);
  const maxes = bounds(rules, 'max').map(Math.floor);
  return {
    min: mins.length ? Math.max(0, ...mins) : 1,
    max: maxes.length ? Math.min(10, ...maxes) : 10,
  };
};

/** The scores a rating field offers, e.g. [0, 1, …, 10] for NPS. */
export const ratingSteps = (rules: unknown): number[] => {
  const { min, max } = ratingScale(rules);
  return Array.from({ length: Math.max(0, max - min + 1) }, (_, i) => min + i);
};

/** Validation rules a field gets from a builder preset (e.g. NPS = 0–10). */
export const presetValidation = (
  type: string,
  preset?: string
): Array<{ type: string; value: number; message: string }> =>
  type === 'rating' && preset === 'nps'
    ? [
        { type: 'min', value: 0, message: '' },
        { type: 'max', value: 10, message: '' },
      ]
    : [];
