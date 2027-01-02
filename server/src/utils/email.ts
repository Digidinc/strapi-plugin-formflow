/**
 * Accepts exactly what `/^[^\s@]+@[^\s@]+\.[^\s@]+$/` accepted, in linear time.
 * The old pattern backtracked quadratically because `.` matched both sides of
 * the domain dot; here the domain's first character is free, then `[^\s@.]*`
 * runs up to the first later dot, so every input has one way to match.
 * Keep in sync with admin/src/components/FormSettings/EmailSettings.tsx and
 * the SDK's packages/core/src/validation.ts.
 */
export const EMAIL_REGEX = /^[^\s@]+@[^\s@][^\s@.]*\.[^\s@]+$/;

export const isValidEmail = (email: string): boolean => EMAIL_REGEX.test(email);
