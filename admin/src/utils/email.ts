import { isValidEmail } from '../../../server/src/utils/email';

/**
 * Email settings fields (to, cc, bcc, reply-to): blank and template values such as
 * `{{field.email}}` are allowed; anything else must pass the server's email check.
 */
export const isValidEmailSetting = (email: string): boolean =>
  !email || email.includes('{{') || isValidEmail(email);
