import assert from 'node:assert/strict';

import exportService from '../export';
import validationService, { ratingScaleFloor, type ValidatableField } from '../validation';

const validation = validationService({ strapi: {} as any });

const rating = (extra: Partial<ValidatableField> = {}): ValidatableField => ({
  type: 'rating',
  name: 'score',
  label: 'Score',
  ...extra,
});
const nps = (extra: Partial<ValidatableField> = {}) =>
  rating({ validation: [{ type: 'min', value: 0 }], ...extra });

const errorsFor = (field: ValidatableField, value: unknown) =>
  validation.validate([field], { score: value }).errors.score ?? [];

// Default scale is unchanged: 1–10, so 0 is still rejected.
assert.equal(ratingScaleFloor(), 1);
assert.deepEqual(errorsFor(rating(), 0), ['Rating must be a whole number between 1 and 10']);
assert.deepEqual(errorsFor(rating(), 1), []);
assert.deepEqual(errorsFor(rating(), 10), []);
assert.equal(errorsFor(rating(), 11).length, 1);

// A `min` rule of 0 (number or string, as stored by the admin) opts into NPS 0–10.
assert.equal(ratingScaleFloor([{ type: 'min', value: '0' }]), 0);
assert.equal(ratingScaleFloor([{ type: 'min', value: '' }]), 1, 'blank min rule keeps default');
assert.equal(ratingScaleFloor([{ type: 'min', value: 3 }]), 1);
for (const value of [0, '0', 5, 10]) {
  assert.deepEqual(errorsFor(nps(), value), [], `NPS accepts ${JSON.stringify(value)}`);
}
assert.deepEqual(errorsFor(rating({ validation: [{ type: 'min', value: '0' }] }), 0), []);

// Out-of-range and non-integer values are still rejected on an NPS scale.
assert.ok(errorsFor(nps(), -1).includes('Rating must be a whole number between 0 and 10'));
assert.ok(errorsFor(nps(), 11).includes('Rating must be a whole number between 0 and 10'));
assert.ok(errorsFor(nps(), 2.5).length > 0);
assert.ok(errorsFor(nps(), 'abc').length > 0);

// min/max rules narrow the scale (e.g. 1–5 stars).
const stars = rating({
  validation: [
    { type: 'min', value: 1 },
    { type: 'max', value: 5 },
  ],
});
assert.ok(errorsFor(stars, 0).length > 0);
assert.ok(errorsFor(stars, 6).length > 0);
assert.deepEqual(errorsFor(stars, 5), []);

// `required` does not treat 0 as missing; it still rejects a missing value.
assert.deepEqual(errorsFor(nps({ required: true }), 0), []);
assert.deepEqual(errorsFor(nps({ required: true }), '0'), []);
assert.deepEqual(errorsFor(nps({ required: true }), undefined), ['Score is required']);
assert.deepEqual(errorsFor(nps({ required: true }), ''), ['Score is required']);

// Step validation uses the same rules.
assert.equal(
  validation.validateSubset([nps({ required: true })], ['score'], { score: 0 }).valid,
  true
);

// Stored submission keeps 0 as the number 0.
assert.deepEqual(validation.sanitize([nps()], { score: 0 }), { score: 0 });
assert.deepEqual(validation.sanitize([nps()], { score: '0' }), { score: 0 });

// Exports keep 0 (not blank) in CSV and JSON.
const form = {
  documentId: 'f1',
  title: 'NPS',
  slug: 'nps',
  fields: [{ type: 'rating', name: 'score', label: 'Score' }],
};
const submissions = [
  {
    documentId: 's1',
    status: 'new',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    data: { score: 0 },
  },
];
const strapi: any = {
  plugin: () => ({
    service: (name: string) =>
      name === 'form' ? { findOne: async () => form } : { find: async () => submissions },
  }),
};
const exporter = exportService({ strapi });

(async () => {
  const csv = await exporter.exportToCSV('f1');
  assert.equal(csv.trim().split('\n')[1], 's1,2026-01-01 00:00:00,new,0');

  const json = JSON.parse(await exporter.exportToJSON('f1'));
  assert.equal(json.submissions[0].data.score, 0);

  console.log('rating-scale tests passed');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
