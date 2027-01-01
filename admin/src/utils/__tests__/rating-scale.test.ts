import assert from 'node:assert/strict';

import * as server from '../../../../server/src/utils/validation-rules';
import { parseRatingNumber, presetValidation, ratingScale, ratingSteps } from '../rating-scale';

// The admin copy must parse values and compute scales exactly like the server.
const values: unknown[] = [
  0,
  '0',
  ' 7 ',
  '00',
  '-0',
  2.5,
  '2.5',
  '',
  ' ',
  'abc',
  false,
  true,
  [0],
  null,
  undefined,
  {},
  1e21,
  Infinity,
];
for (const value of values) {
  assert.equal(parseRatingNumber(value), server.parseRatingNumber(value), `parse ${String(value)}`);
}
const ruleSets: unknown[] = [
  undefined,
  null,
  [],
  [null],
  [{ type: 'min', value: 0 }],
  [{ type: 'min', value: '' }],
  [{ type: 'min', value: false }],
  [
    { type: 'min', value: -3 },
    { type: 'max', value: 20 },
  ],
  [
    { type: 'min', value: 7 },
    { type: 'max', value: '3' },
  ],
  [{ type: 'max', value: 5 }],
  [
    { type: 'max', value: 10 },
    { type: 'max', value: 5 },
  ],
  [
    { type: 'min', value: 0 },
    { type: 'min', value: 3 },
  ],
  [{ type: 'max', value: 5.5 }],
  [{ type: 'max', value: '5.5' }],
  [{ type: 'min', value: 1.5 }],
  [{ type: 'min', value: true }],
  [{ type: 'max', value: '5e0' }],
  [
    { type: 'max', value: '5e0' },
    { type: 'max', value: 8 },
  ],
  [{ type: 'max', value: ' 0x5 ' }],
  [{ type: 'max', value: 'abc' }],
];
for (const rules of ruleSets) {
  assert.deepEqual(ratingScale(rules), server.ratingScale(rules), JSON.stringify(rules));
}

// NPS preset = 0–10; a generic rating field gets no rules and stays 1–10.
assert.deepEqual(ratingScale(presetValidation('rating', 'nps')), { min: 0, max: 10 });
assert.deepEqual(presetValidation('rating'), []);
assert.deepEqual(ratingScale(presetValidation('rating')), { min: 1, max: 10 });
assert.deepEqual(presetValidation('number', 'nps'), []);
assert.equal(
  server.ratingScaleConfigError([
    { type: 'rating', name: 'nps', validation: presetValidation('rating', 'nps') },
  ]),
  null
);

// The builder preview shows every score of the scale: 0–10 for the NPS preset.
assert.deepEqual(
  ratingSteps(presetValidation('rating', 'nps')),
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
);
assert.deepEqual(ratingSteps([]), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
assert.deepEqual(ratingSteps([{ type: 'max', value: 5.5 }]), [1, 2, 3, 4, 5]);
assert.deepEqual(
  ratingSteps([
    { type: 'min', value: 7 },
    { type: 'max', value: 3 },
  ]),
  []
);

console.log('admin rating-scale tests passed');
