import { isDeepStrictEqual } from 'node:util';

/**
 * Shared validation-rule catalog and helpers.
 *
 * This module is the single source of truth describing which validation rules
 * apply to which field type (mirroring the "Validation System" matrix in
 * architecture.md) and the conditional-display logic used to decide whether a
 * field is currently visible. The validation service imports from here so the
 * matrix lives in one place and can be reused by other layers (e.g. an admin
 * rule editor) later.
 */

/**
 * Operators supported by a field's conditional-display rule.
 */
export type ConditionalOperator =
  | 'equals'
  | 'not_equals'
  | 'contains'
  | 'is_empty'
  | 'is_not_empty';

/**
 * Conditional display logic attached to a field. When present, the field is
 * only shown (and therefore only validated) if the rule evaluates truthy
 * against the rest of the submitted data.
 */
export interface ConditionalRule {
  /** Name of the other field whose value is inspected. */
  field: string;
  /** Comparison operator. */
  operator: ConditionalOperator;
  /** Value to compare against (unused for is_empty / is_not_empty). */
  value?: unknown;
}

/**
 * Field types that render layout/content only and never carry a value to
 * validate or sanitize (heading, paragraph, divider).
 */
export const LAYOUT_FIELD_TYPES = ['heading', 'paragraph', 'divider'] as const;

/**
 * Returns true when the given field type is a layout-only type.
 *
 * @param type - Field type to test
 */
export const isLayoutField = (type: string): boolean =>
  (LAYOUT_FIELD_TYPES as readonly string[]).includes(type);

/**
 * Validation rule matrix: maps each validation rule type to the set of field
 * types it may legitimately be applied to. Mirrors the matrix documented in
 * architecture.md ("Validation System" → "Validation Rules").
 *
 * The validation service applies any rule that is present on a field, but this
 * catalog lets callers (e.g. the admin UI or future schema validators)
 * determine which rules are meaningful for a given field type.
 */
export const VALIDATION_RULE_MATRIX: Record<string, readonly string[]> = {
  minLength: ['text', 'textarea', 'password'],
  maxLength: ['text', 'textarea', 'password'],
  min: ['number', 'rating'],
  max: ['number', 'rating'],
  pattern: ['text', 'phone'],
  email: ['email'],
  url: ['url'],
  matches: ['text', 'textarea', 'email', 'password', 'phone', 'url', 'number'],
  minDate: ['date', 'datetime'],
  maxDate: ['date', 'datetime'],
  minTime: ['time'],
  maxTime: ['time'],
  minSelected: ['checkbox'],
  maxSelected: ['checkbox'],
  maxSize: ['file'],
  allowedTypes: ['file'],
};

/**
 * Returns true when a validation rule type is applicable to the given field
 * type, per VALIDATION_RULE_MATRIX. Unknown rule types are treated as
 * applicable (permissive) so custom/unmatched rules are not silently dropped.
 *
 * @param ruleType - Validation rule type (e.g. 'minLength')
 * @param fieldType - Field type (e.g. 'text')
 */
export const isRuleApplicable = (ruleType: string, fieldType: string): boolean => {
  const applicableTypes = VALIDATION_RULE_MATRIX[ruleType];
  if (!applicableTypes) {
    return true;
  }
  return applicableTypes.includes(fieldType);
};

/**
 * Minimal metadata describing an uploaded file, taken from the multipart parser
 * (formidable). Only the fields needed for server-side validation are required;
 * different parsers expose slightly different property names so we accept the
 * common aliases.
 */
export interface UploadedFileMeta {
  /** Original file name as provided by the client (formidable: originalFilename). */
  originalFilename?: string | null;
  /** Alternative name field used by some parsers. */
  name?: string | null;
  /** Declared MIME type (formidable: mimetype). */
  mimetype?: string | null;
  /** Alternative MIME field used by some parsers. */
  type?: string | null;
  /** File size in bytes. */
  size?: number;
}

/**
 * Extract the file name and declared MIME type from an uploaded file regardless
 * of which multipart parser produced it.
 *
 * @param file - Uploaded file metadata
 */
export const getUploadedFileInfo = (
  file: UploadedFileMeta
): { fileName: string; mimeType: string; size: number } => ({
  fileName: file.originalFilename || file.name || 'file',
  mimeType: (file.mimetype || file.type || '').toLowerCase(),
  size: typeof file.size === 'number' ? file.size : 0,
});

/**
 * Test whether a file's MIME type (and extension as a fallback) is permitted by
 * a comma-separated allow list. Supports wildcard categories (e.g. `image/*`)
 * and bare extensions (e.g. `.pdf` / `pdf`).
 *
 * @param mimeType - The file's declared MIME type (lowercased)
 * @param fileName - The file's original name (used for extension matching)
 * @param allowedTypesRaw - Comma-separated list of allowed MIME types / extensions
 */
export const isFileTypeAllowed = (
  mimeType: string,
  fileName: string,
  allowedTypesRaw: string
): boolean => {
  const allowedTypes = allowedTypesRaw
    .split(',')
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t.length > 0);

  if (allowedTypes.length === 0) {
    // No constraint configured -> allow.
    return true;
  }

  const lowerName = fileName.toLowerCase();

  return allowedTypes.some((allowed) => {
    if (allowed.endsWith('/*')) {
      // Wildcard category, e.g. image/* matches image/png.
      const category = allowed.slice(0, -1); // keep trailing slash -> "image/"
      return mimeType.startsWith(category);
    }
    if (allowed.startsWith('.')) {
      // Bare extension, e.g. ".pdf".
      return lowerName.endsWith(allowed);
    }
    if (!allowed.includes('/')) {
      // Bare extension without dot, e.g. "pdf".
      return lowerName.endsWith(`.${allowed}`);
    }
    // Exact MIME type match.
    return mimeType === allowed;
  });
};

/**
 * Validate a single uploaded file against a field's `maxSize` / `allowedTypes`
 * validation rules. `maxSize` is expressed in MEGABYTES (matching the admin
 * rule editor and the existing validation-service convention).
 *
 * @param file - Uploaded file metadata from the multipart parser
 * @param rules - The field's validation rules (only maxSize/allowedTypes apply)
 * @returns An array of human-readable error messages (empty when the file is valid)
 */
export const validateUploadedFile = (
  file: UploadedFileMeta,
  rules: Array<{ type: string; value?: unknown; message?: string }> = []
): string[] => {
  const errors: string[] = [];
  const { fileName, mimeType, size } = getUploadedFileInfo(file);

  for (const rule of rules) {
    if (rule.type === 'maxSize') {
      const maxSizeMb = Number(rule.value);
      if (!Number.isNaN(maxSizeMb) && maxSizeMb > 0) {
        const maxSizeBytes = maxSizeMb * 1024 * 1024;
        if (size > maxSizeBytes) {
          errors.push(
            rule.message || `File "${fileName}" exceeds the maximum size of ${maxSizeMb}MB`
          );
        }
      }
    } else if (rule.type === 'allowedTypes') {
      if (typeof rule.value === 'string' && rule.value.trim().length > 0) {
        if (!isFileTypeAllowed(mimeType, fileName, rule.value)) {
          errors.push(
            rule.message || `File "${fileName}" type is not allowed. Accepted types: ${rule.value}`
          );
        }
      }
    }
  }

  return errors;
};

/**
 * Determine whether a value counts as "empty" for conditional/required checks.
 * Kept consistent with the validation service's isEmpty semantics.
 *
 * @param value - Value to test
 */
export const isEmptyValue = (value: unknown): boolean => {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string' && value.trim() === '') return true;
  if (Array.isArray(value) && value.length === 0) return true;
  return false;
};

/** Hard bounds of any rating scale; NPS uses the full 0–10 range. */
export const RATING_SCALE_LIMITS = { min: 0, max: 10 } as const;

/** Default scale of a rating field with no min/max rule (the original 1–10). */
export const DEFAULT_RATING_SCALE = { min: 1, max: 10 } as const;

/**
 * Parse a rating value or a rating min/max bound. Only a finite whole number
 * or a string holding one (e.g. `'0'`, `' 7 '`) is accepted. Booleans, arrays,
 * objects, blank strings, decimals and anything else return `null`, so `false`,
 * `[null]` or `''` can never turn into a 0 score.
 */
export const parseRatingNumber = (value: unknown): number | null => {
  let parsed: number;
  if (typeof value === 'number') {
    parsed = value;
  } else if (typeof value === 'string' && /^[+-]?\d+$/.test(value.trim())) {
    parsed = Number(value.trim());
  } else {
    return null;
  }
  // `+ 0` turns -0 into 0.
  return Number.isSafeInteger(parsed) ? parsed + 0 : null;
};

const isRuleRecord = (rule: unknown): rule is { type?: unknown; value?: unknown } =>
  typeof rule === 'object' && rule !== null && !Array.isArray(rule);

/**
 * A field's validation rules as a clean list. Tolerates legacy data where
 * `validation` is `null`/missing or contains `null` entries.
 */
export const validationRuleList = <T>(rules: unknown): T[] =>
  (Array.isArray(rules) ? rules.filter(isRuleRecord) : []) as T[];

type RatingRule = { type?: unknown; value?: unknown; message?: unknown };

/**
 * Parse a stored rating min/max bound. Accepts a finite number or a numeric
 * string, including decimals kept by older forms (e.g. `5.5`); anything else
 * (blank, booleans, arrays) is `null` and ignored.
 */
const parseRatingBound = (value: unknown): number | null => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && /^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(value.trim())) {
    return Number(value.trim());
  }
  return null;
};

const ratingBoundRules = (rules: unknown, type: 'min' | 'max') =>
  validationRuleList<RatingRule>(rules).filter(
    (rule) => rule.type === type && parseRatingBound(rule.value) !== null
  );

/**
 * Effective scale of a rating field. Without rules it is 1–10 (unchanged for
 * existing forms). A `min` rule of 0 (or lower) opens it to 0 (NPS). Every
 * min/max rule applies and the strictest wins, always clamped to 0–10. A
 * decimal bound from an older form is rounded inwards (max 5.5 allows up to 5),
 * so it is never widened. `min > max` means an empty scale.
 */
export const ratingScale = (rules: unknown): { min: number; max: number } => {
  const mins = ratingBoundRules(rules, 'min').map((rule) =>
    Math.ceil(parseRatingBound(rule.value) as number)
  );
  const maxes = ratingBoundRules(rules, 'max').map((rule) =>
    Math.floor(parseRatingBound(rule.value) as number)
  );
  return {
    min: mins.length ? Math.max(RATING_SCALE_LIMITS.min, ...mins) : DEFAULT_RATING_SCALE.min,
    max: maxes.length ? Math.min(RATING_SCALE_LIMITS.max, ...maxes) : DEFAULT_RATING_SCALE.max,
  };
};

/**
 * Error for a non-empty rating value, or `null` when it is a whole number on
 * the field's scale. An out-of-scale answer gets the custom message of the
 * first min/max rule it breaks, falling back to the scale message.
 */
export const ratingValueError = (value: unknown, rules: unknown): string | null => {
  const scale = ratingScale(rules);
  const n = parseRatingNumber(value);
  if (n !== null && n >= scale.min && n <= scale.max) return null;
  if (n !== null) {
    const broken = validationRuleList<RatingRule>(rules).find((rule) => {
      const bound = parseRatingBound(rule.value);
      if (bound === null || typeof rule.message !== 'string' || rule.message === '') return false;
      return (rule.type === 'min' && n < bound) || (rule.type === 'max' && n > bound);
    });
    if (broken) return broken.message as string;
  }
  return `Rating must be a whole number between ${scale.min} and ${scale.max}`;
};

/**
 * Save-time check of rating scales. Returns an error for the first rating
 * field with a min/max rule that is not a whole number, or with an empty scale
 * (`min > max`); a blank bound is allowed. When `previousFields` is given
 * (updates), a field whose rules are unchanged from the stored form is not
 * re-checked, so older forms with a decimal bound stay saveable.
 */
export const ratingScaleConfigError = (
  fields: unknown,
  previousFields: unknown = []
): string | null => {
  const previousById = new Map<unknown, unknown>();
  for (const field of Array.isArray(previousFields) ? previousFields : []) {
    if (isRuleRecord(field)) previousById.set((field as { id?: unknown }).id, field);
  }
  for (const field of Array.isArray(fields) ? fields : []) {
    if (!isRuleRecord(field) || field.type !== 'rating') continue;
    const { id, name, validation } = field as {
      id?: unknown;
      name?: unknown;
      validation?: unknown;
    };
    const previous = id === undefined ? undefined : previousById.get(id);
    if (
      isRuleRecord(previous) &&
      previous.type === 'rating' &&
      isDeepStrictEqual((previous as { validation?: unknown }).validation, validation)
    ) {
      continue;
    }
    const label = typeof name === 'string' ? name : '';
    for (const rule of validationRuleList<RatingRule>(validation)) {
      if (rule.type !== 'min' && rule.type !== 'max') continue;
      const raw = rule.value;
      if (raw !== undefined && raw !== null && raw !== '' && parseRatingNumber(raw) === null) {
        return `Rating field "${label}": the ${rule.type === 'min' ? 'minimum' : 'maximum'} value must be a whole number.`;
      }
    }
    const scale = ratingScale(validation);
    if (scale.min > scale.max) {
      return `Rating field "${label}" has an empty scale: minimum ${scale.min} is greater than maximum ${scale.max}.`;
    }
  }
  return null;
};

/**
 * Normalize a value for an equals/not_equals conditional comparison. Values of
 * a rating source (and the rule's own value) that parse as a whole number are
 * compared by number, so `'0'`, `' 0'`, `'00'` and `0` all match a rule on 0.
 * Everything else keeps the original string comparison.
 */
export const conditionalComparable = (value: unknown, sourceType?: string): string => {
  if (sourceType === 'rating') {
    const parsed = parseRatingNumber(value);
    if (parsed !== null) return String(parsed);
  }
  return String(value ?? '');
};

/**
 * Evaluate a field's conditional rule against the full submission data.
 *
 * @param conditional - The conditional rule to evaluate
 * @param data - The full submitted data, keyed by field name
 * @param sourceType - Type of the source field, when known (enables rating
 *   number normalization for equals/not_equals)
 * @returns true if the condition is satisfied (field should be shown), false otherwise
 */
export const evaluateConditional = (
  conditional: ConditionalRule,
  data: Record<string, unknown>,
  sourceType?: string
): boolean => {
  const target = data[conditional.field];

  switch (conditional.operator) {
    case 'equals':
      // Compare as strings for type-agnostic equality (form values arrive as strings).
      return (
        conditionalComparable(target, sourceType) ===
        conditionalComparable(conditional.value, sourceType)
      );

    case 'not_equals':
      return (
        conditionalComparable(target, sourceType) !==
        conditionalComparable(conditional.value, sourceType)
      );

    case 'contains': {
      const needle = String(conditional.value ?? '');
      if (Array.isArray(target)) {
        return target.map((v) => String(v)).includes(needle);
      }
      if (typeof target === 'string') {
        return target.includes(needle);
      }
      return false;
    }

    case 'is_empty':
      return isEmptyValue(target);

    case 'is_not_empty':
      return !isEmptyValue(target);

    default:
      // Invalid persisted/runtime configuration must not reveal a field.
      return false;
  }
};

/**
 * Evaluate one rule directly against submission data. This flat helper cannot
 * determine whether the referenced source field is itself visible; callers
 * evaluating a form must use {@link partitionFieldsByVisibility}, which is the
 * authoritative graph-aware entry point.
 *
 * Decide whether a field is currently visible given the submission data.
 * A field with no conditional rule is always visible. A field with a
 * conditional rule is visible only when that rule evaluates truthy.
 *
 * Hidden fields should be skipped entirely during validation (no required
 * enforcement, no rule evaluation).
 *
 * @param conditional - The field's optional conditional rule
 * @param data - The full submitted data
 * @returns true if the field is visible, false if hidden by its condition
 */
export const isFieldVisible = (
  conditional: ConditionalRule | undefined,
  data: Record<string, unknown>
): boolean => {
  if (!conditional || !conditional.field) {
    return true;
  }
  return evaluateConditional(conditional, data);
};

/**
 * Partition fields in their original order while resolving conditional
 * dependencies as a graph. A conditional field is visible only when its named
 * source resolves to exactly one visible value-bearing field and its own rule
 * passes. Missing, ambiguous, layout-only, and cyclic sources fail closed.
 */
export const partitionFieldsByVisibility = <
  T extends {
    name: string;
    type?: string;
    conditional?: ConditionalRule;
  },
>(
  fields: T[],
  data: Record<string, unknown>
): { visible: T[]; hidden: T[] } => {
  const visible: T[] = [];
  const hidden: T[] = [];
  const fieldIndexesByName = new Map<string, number[]>();
  const visibility = new Array<'visiting' | 'visible' | 'hidden' | undefined>(fields.length);

  for (const [index, field] of fields.entries()) {
    const matchingIndexes = fieldIndexesByName.get(field.name) || [];
    matchingIndexes.push(index);
    fieldIndexesByName.set(field.name, matchingIndexes);
  }

  const resolveVisibility = (index: number): boolean => {
    const resolved = visibility[index];
    if (resolved === 'visible') return true;
    if (resolved === 'hidden') return false;
    if (resolved === 'visiting') {
      visibility[index] = 'hidden';
      return false;
    }

    const field = fields[index];
    const conditional = field.conditional;

    if (!conditional) {
      visibility[index] = 'visible';
      return true;
    }

    visibility[index] = 'visiting';
    const sourceIndexes = conditional.field ? fieldIndexesByName.get(conditional.field) : undefined;
    const sourceIndex = sourceIndexes?.length === 1 ? sourceIndexes[0] : undefined;
    const isVisible =
      sourceIndex !== undefined &&
      !isLayoutField(fields[sourceIndex].type || '') &&
      resolveVisibility(sourceIndex) &&
      evaluateConditional(conditional, data, fields[sourceIndex].type);
    visibility[index] = isVisible ? 'visible' : 'hidden';
    return isVisible;
  };

  for (const [index, field] of fields.entries()) {
    (resolveVisibility(index) ? visible : hidden).push(field);
  }

  return { visible, hidden };
};

/**
 * Visibility predicate for validators. It answers exactly like
 * {@link partitionFieldsByVisibility} over `allFields` (same graph, same
 * rating-aware comparison), so a field validation skips is a field the
 * submission hides, and vice versa. Only when a field's conditional source is
 * not in `allFields` at all (an ad-hoc single-field check) does it fall back to
 * the flat {@link isFieldVisible} rule.
 */
export const visibilityChecker = <
  T extends { name: string; type?: string; conditional?: ConditionalRule },
>(
  allFields: T[],
  data: Record<string, unknown>
): ((field: T) => boolean) => {
  const visible = new Set(partitionFieldsByVisibility(allFields, data).visible);
  const names = new Set(allFields.map((field) => field.name));
  return (field) =>
    !field.conditional ||
    (names.has(field.conditional.field)
      ? visible.has(field)
      : isFieldVisible(field.conditional, data));
};
