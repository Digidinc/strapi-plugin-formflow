import assert from 'node:assert/strict';

import emailService from '../../services/email';
import validationService from '../../services/validation';
import { isValidEmailSetting } from '../../../../admin/src/utils/email';
import { isValidEmail } from '../email';

// The pattern every release up to 1.7.0 used. Kept only as the reference the
// new check must agree with; never run it on untrusted input.
const LEGACY = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const validation = validationService({ strapi: {} as any });
const mailer = emailService({ strapi: {} as any });

const entryPoints: Array<[string, (value: string) => boolean]> = [
  ['isValidEmail', isValidEmail],
  ['validation.validateFieldType', (v) => validation.validateFieldType('email', v) === null],
  ['email service isValidEmail', (v) => mailer.isValidEmail(v)],
];

const VALID = [
  'a@b.co',
  'user@example.com',
  'first.last@example.com',
  'first.last+tag@sub.example.co.uk',
  'USER_123@EXAMPLE.ORG',
  "o'brien@example.ie",
  'x@y.z',
  'a@.b.c', // a domain starting with a dot was always accepted
  'a@..b',
  'a@b..c',
  'a@b.c.',
  'a.@b.c',
  '.a@b.c',
  'a"b@c.d',
  '"quoted"@example.com',
  'a@[127.0.0.1]',
  'пользователь@пример.рф',
  '用户@例子.广告',
  `${'a'.repeat(64)}@${'b'.repeat(63)}.com`,
];

const INVALID = [
  '',
  'plain',
  '@example.com',
  'user@',
  'user@example',
  'user@.com', // the only dot is the domain's first character
  'user@com.', // the only dot is the domain's last character
  'user@.',
  'user@..',
  'a@b@c.d',
  'a@@b.c',
  'user @example.com',
  'user@exa mple.com',
  ' user@example.com',
  'user@example.com ',
  'user@example.com\n',
  '\nuser@example.com',
  'user@example.com\t',
  'user\u00a0@example.com', // a non-breaking space counts as whitespace
  'user@example.com\u2028',
  'user@example.com\ufeff',
];

for (const [name, check] of entryPoints) {
  for (const email of VALID) {
    assert.equal(LEGACY.test(email), true, `legacy accepts ${JSON.stringify(email)}`);
    assert.equal(check(email), true, `${name} accepts ${JSON.stringify(email)}`);
  }
  for (const email of INVALID) {
    assert.equal(LEGACY.test(email), false, `legacy rejects ${JSON.stringify(email)}`);
    assert.equal(check(email), false, `${name} rejects ${JSON.stringify(email)}`);
  }
}

// Exhaustive parity with the legacy pattern on every string up to length 7
// over an alphabet that exercises each branch of both patterns.
const ALPHABET = ['a', '.', '@', ' ', '\u00a0', '\n', 'é'];
let checked = 0;
const sweep = (prefix: string, depth: number) => {
  assert.equal(isValidEmail(prefix), LEGACY.test(prefix), `parity for ${JSON.stringify(prefix)}`);
  checked += 1;
  if (depth === 0) return;
  for (const ch of ALPHABET) sweep(prefix + ch, depth - 1);
};
sweep('', 7);
assert.ok(checked > 900_000, `swept ${checked} strings`);

// Adversarial inputs: the legacy pattern needs seconds on the first ones
// (quadratic); the new one must stay linear. 100k characters, 50 ms per call.
const N = 100_000;
const ADVERSARIAL = [
  `a@${'.'.repeat(N)} `,
  `a@${'.'.repeat(N)}`,
  `a@a${'.'.repeat(N)}\n`,
  `a@${'a.'.repeat(N / 2)} `,
  `a@${'a'.repeat(N)}`,
  `a@${'a'.repeat(N)}@`,
  'a'.repeat(N),
  `${'a'.repeat(N)} @b.c`,
  '@'.repeat(N),
  'a@'.repeat(N / 2),
];
for (const [name, check] of entryPoints) {
  for (const input of ADVERSARIAL) {
    const started = process.hrtime.bigint();
    check(input);
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    assert.ok(
      ms < 50,
      `${name} took ${ms.toFixed(1)} ms on a ${input.length}-char adversarial input`
    );
  }
}

// The admin email settings (to, cc, bcc, reply-to) share the same check and
// also allow blank and template values.
assert.equal(isValidEmailSetting(''), true, 'admin allows a blank setting');
assert.equal(isValidEmailSetting('{{field.email}}'), true, 'admin allows a template token');
assert.equal(
  isValidEmailSetting('{{ field.email }}'),
  true,
  'admin allows a spaced template token'
);
for (const email of VALID) {
  assert.equal(isValidEmailSetting(email), true, `admin accepts ${JSON.stringify(email)}`);
}
for (const email of INVALID.filter(Boolean)) {
  assert.equal(isValidEmailSetting(email), false, `admin rejects ${JSON.stringify(email)}`);
}
for (const input of ADVERSARIAL) {
  const started = process.hrtime.bigint();
  isValidEmailSetting(input);
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  assert.ok(
    ms < 50,
    `admin setting check took ${ms.toFixed(1)} ms on a ${input.length}-char input`
  );
}

console.log(
  `email validation: ${VALID.length} valid, ${INVALID.length} invalid, ${checked} parity strings, ` +
    `${ADVERSARIAL.length} adversarial inputs x ${entryPoints.length} entry points - all passed`
);
