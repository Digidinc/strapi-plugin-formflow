import { isDeepStrictEqual } from 'node:util';

/**
 * Length limits for translated text in a form's `locales` map. A placeholder
 * matches the form title limit (255); a label fits a consent sentence; help
 * text, paragraph text and the success message get room for a few paragraphs.
 */
export const LOCALE_TEXT_LIMITS = {
  label: 1000,
  placeholder: 255,
  description: 5000,
  content: 5000,
  successMessage: 5000,
} as const;

export type LocaleTextKey = keyof typeof LOCALE_TEXT_LIMITS;

const FIELD_TEXT_KEYS = ['label', 'placeholder', 'description', 'content'] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const asRecord = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {});

/** The translated text when it is a string within its limit, else `undefined`. */
export const localeText = (key: LocaleTextKey, value: unknown): string | undefined =>
  typeof value === 'string' && value.length <= LOCALE_TEXT_LIMITS[key] ? value : undefined;

const problem = (key: LocaleTextKey, value: unknown): string | null => {
  if (value === undefined) return null;
  if (typeof value !== 'string') return 'must be a string';
  if (value.length > LOCALE_TEXT_LIMITS[key]) {
    return `must be at most ${LOCALE_TEXT_LIMITS[key]} characters`;
  }
  return null;
};

/**
 * First invalid translated text in `locales`, as a message for a 400, or null.
 * Values equal to the stored ones (`oldLocales`) are accepted, so a form saved
 * before this check stays saveable; the public schema ignores invalid text.
 */
export function localeOverridesError(locales: unknown, oldLocales?: unknown): string | null {
  if (!isRecord(locales)) return null;
  const old = asRecord(oldLocales);
  const changed = (value: unknown, oldValue: unknown) => !isDeepStrictEqual(value, oldValue);

  for (const [code, content] of Object.entries(locales)) {
    if (!changed(content, old[code])) continue;
    if (!isRecord(content)) return `locales.${code} must be an object.`;
    const oldContent = asRecord(old[code]);

    if (changed(content.successMessage, oldContent.successMessage)) {
      const issue = problem('successMessage', content.successMessage);
      if (issue) return `locales.${code}.successMessage ${issue}.`;
    }

    if (content.fields === undefined) continue;
    if (!isRecord(content.fields)) return `locales.${code}.fields must be an object.`;
    const oldFields = asRecord(oldContent.fields);
    for (const [fieldId, override] of Object.entries(content.fields)) {
      if (!changed(override, oldFields[fieldId])) continue;
      if (!isRecord(override)) return `locales.${code}.fields.${fieldId} must be an object.`;
      const oldOverride = asRecord(oldFields[fieldId]);
      for (const key of FIELD_TEXT_KEYS) {
        if (!changed(override[key], oldOverride[key])) continue;
        const issue = problem(key, override[key]);
        if (issue) return `locales.${code}.fields.${fieldId}.${key} ${issue}.`;
      }
    }
  }
  return null;
}
