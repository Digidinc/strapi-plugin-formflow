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

const bound = (rules: unknown, type: 'min' | 'max'): unknown =>
  (Array.isArray(rules) ? rules : []).find(
    (rule) => typeof rule === 'object' && rule !== null && rule.type === type
  )?.value;

/** Effective scale: 1–10 by default, min/max rules narrow it within 0–10. */
export const ratingScale = (rules: unknown): { min: number; max: number } => {
  const min = parseRatingNumber(bound(rules, 'min'));
  const max = parseRatingNumber(bound(rules, 'max'));
  return {
    min: min === null ? 1 : Math.max(0, min),
    max: max === null ? 10 : Math.min(10, max),
  };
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
