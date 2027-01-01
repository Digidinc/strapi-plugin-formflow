import assert from 'node:assert/strict';

import formController from '../../controllers/form';
import {
  parseRatingNumber,
  partitionFieldsByVisibility,
  ratingScale,
  ratingScaleConfigError,
} from '../../utils/validation-rules';
import exportService from '../export';
import formService from '../form';
import submissionService from '../submission';
import validationService, { type ValidatableField } from '../validation';

const validation = validationService({ strapi: {} as any });

const rating = (extra: Partial<ValidatableField> = {}): ValidatableField => ({
  type: 'rating',
  name: 'score',
  label: 'Score',
  ...extra,
});
const NPS_RULES = [
  { type: 'min', value: 0 },
  { type: 'max', value: 10 },
];
const nps = (extra: Partial<ValidatableField> = {}) => rating({ validation: NPS_RULES, ...extra });

const errorsFor = (field: ValidatableField, value: unknown) =>
  validation.validate([field], { score: value }).errors.score ?? [];

const run = async () => {
  // --- Scale: default 1–10 is unchanged; a min rule of 0 opens NPS 0–10 ---
  assert.deepEqual(ratingScale(undefined), { min: 1, max: 10 });
  assert.deepEqual(ratingScale(NPS_RULES), { min: 0, max: 10 });
  assert.deepEqual(ratingScale([{ type: 'min', value: '0' }]), { min: 0, max: 10 });
  assert.deepEqual(ratingScale([{ type: 'min', value: '' }]), { min: 1, max: 10 });
  assert.deepEqual(
    ratingScale([
      { type: 'min', value: -5 },
      { type: 'max', value: 20 },
    ]),
    {
      min: 0,
      max: 10,
    }
  );
  assert.deepEqual(errorsFor(rating(), 0), ['Rating must be a whole number between 1 and 10']);
  assert.deepEqual(errorsFor(rating(), 1), []);
  assert.deepEqual(errorsFor(rating(), 10), []);
  assert.equal(errorsFor(rating(), 11).length, 1);
  for (const value of [0, '0', ' 0 ', '00', 5, 10]) {
    assert.deepEqual(errorsFor(nps(), value), [], `NPS accepts ${JSON.stringify(value)}`);
  }
  for (const value of [-1, 11, 2.5, '2.5', 'abc', '0x0', '1e1']) {
    assert.deepEqual(
      errorsFor(nps(), value),
      ['Rating must be a whole number between 0 and 10'],
      `NPS rejects ${JSON.stringify(value)}`
    );
  }
  // min/max narrow the scale with one message (no duplicate generic min/max error).
  const stars = rating({
    validation: [
      { type: 'min', value: 1 },
      { type: 'max', value: '5' },
    ],
  });
  assert.deepEqual(errorsFor(stars, 6), ['Rating must be a whole number between 1 and 5']);
  assert.deepEqual(errorsFor(stars, 0), ['Rating must be a whole number between 1 and 5']);
  assert.deepEqual(errorsFor(stars, 5), []);

  // --- (2) booleans, arrays and blanks are never a 0 score ---
  assert.equal(parseRatingNumber(false), null);
  assert.equal(parseRatingNumber(true), null);
  assert.equal(parseRatingNumber([null]), null);
  assert.equal(parseRatingNumber([0]), null);
  assert.equal(parseRatingNumber(''), null);
  assert.equal(parseRatingNumber(Infinity), null);
  assert.equal(Object.is(parseRatingNumber('-0'), 0), true);
  for (const value of [false, true, [null], [0], ['5'], {}]) {
    assert.deepEqual(
      errorsFor(nps(), value),
      ['Rating must be a whole number between 0 and 10'],
      `NPS rejects ${JSON.stringify(value)}`
    );
  }
  // Bounds are parsed the same way: a boolean/array bound is ignored.
  assert.deepEqual(ratingScale([{ type: 'min', value: false }]), { min: 1, max: 10 });
  assert.deepEqual(ratingScale([{ type: 'max', value: [3] }]), { min: 1, max: 10 });

  // --- required: 0 is an answer; missing, blank and [] are not ---
  assert.deepEqual(errorsFor(nps({ required: true }), 0), []);
  assert.deepEqual(errorsFor(nps({ required: true }), '0'), []);
  for (const missing of [undefined, null, '', []]) {
    assert.deepEqual(errorsFor(nps({ required: true }), missing), ['Score is required']);
  }
  assert.equal(
    validation.validateSubset([nps({ required: true })], ['score'], { score: 0 }).valid,
    true
  );

  // --- (3) validation: null and legacy null rule entries ---
  assert.deepEqual(errorsFor(rating({ validation: null as any }), 5), []);
  assert.deepEqual(errorsFor(rating({ validation: null as any }), 0).length, 1);
  assert.deepEqual(
    errorsFor(rating({ validation: [null, { type: 'min', value: 0 }] as any }), 0),
    []
  );
  assert.deepEqual(ratingScale(null), { min: 1, max: 10 });
  assert.deepEqual(ratingScale([null, undefined, 'x']), { min: 1, max: 10 });
  assert.deepEqual(
    validation.validate([{ type: 'text', name: 'a', label: 'A', validation: [null] as any }], {
      a: 'x',
    }).valid,
    true
  );

  // --- (1) storage: an explicit 0 is 0, an untouched rating stays missing ---
  assert.deepEqual(validation.sanitize([nps()], { score: 0 }), { score: 0 });
  assert.deepEqual(validation.sanitize([nps()], { score: '0' }), { score: 0 });
  assert.deepEqual(validation.sanitize([nps()], { score: '' }), { score: null });
  assert.deepEqual(validation.sanitize([nps()], { score: false }), { score: null });
  assert.deepEqual(validation.sanitize([nps()], {}), {});

  // Save & resume: an untouched required rating is saved as null and resumes as
  // missing, so it still fails `required` instead of passing as 0.
  const draftForm = {
    documentId: 'draft-form',
    slug: 'nps',
    title: 'NPS',
    isActive: true,
    updatedAt: '2026-01-01T00:00:00.000Z',
    fields: [{ id: 'f-score', ...nps({ required: true }) }],
  };
  const rows: Array<{ data: Record<string, unknown>; metadata: Record<string, unknown> }> = [];
  const draftStrapi: any = {
    plugin: () => ({
      service: (name: string) =>
        name === 'license'
          ? { can: () => true }
          : name === 'form'
            ? { findBySlug: async () => draftForm }
            : validation,
    }),
    documents: () => ({
      create: async ({ data }: any) => {
        rows.push({ data: data.data, metadata: data.metadata });
      },
      findMany: async () => rows,
      update: async () => undefined,
    }),
  };
  const submissions = submissionService({ strapi: draftStrapi });
  const untouched = await submissions.savePartial('nps', { score: '' }, {} as any);
  assert.equal(rows[0].data.score, null);
  const resumed = await submissions.getPartial('nps', untouched.resumeToken);
  assert.equal(resumed?.data.score, null);
  assert.deepEqual(validation.validate(draftForm.fields, resumed!.data).errors.score, [
    'Score is required',
  ]);
  const chosen = await submissions.savePartial('nps', { score: 0 }, {} as any);
  assert.equal((await submissions.getPartial('nps', chosen.resumeToken))?.data.score, 0);

  // --- (5) conditional follow-ups: zero aliases match a rule on 0 ---
  const followUp = {
    type: 'textarea',
    name: 'why',
    label: 'Why?',
    conditional: { field: 'score', operator: 'equals' as const, value: '0' },
  };
  const notZero = {
    ...followUp,
    name: 'thanks',
    conditional: { ...followUp.conditional, operator: 'not_equals' as const },
  };
  for (const alias of [0, '0', ' 0', '00', '+0', '-0']) {
    const { visible } = partitionFieldsByVisibility([nps(), followUp, notZero], { score: alias });
    assert.deepEqual(
      visible.map((f) => f.name),
      ['score', 'why'],
      `alias ${JSON.stringify(alias)} shows the 0 follow-up`
    );
  }
  const ruleOnZeroNumber = { ...followUp, conditional: { ...followUp.conditional, value: 0 } };
  assert.equal(
    partitionFieldsByVisibility([nps(), ruleOnZeroNumber], { score: '00' }).visible.length,
    2
  );
  // false / '' are not 0, and non-rating sources keep string comparison.
  assert.equal(partitionFieldsByVisibility([nps(), followUp], { score: false }).visible.length, 1);
  assert.equal(partitionFieldsByVisibility([nps(), followUp], { score: '' }).visible.length, 1);
  const textSource = { type: 'text', name: 'score', label: 'Code' };
  assert.equal(
    partitionFieldsByVisibility([textSource, followUp], { score: '00' }).visible.length,
    1
  );

  // --- (4) empty ranges are rejected when the form is saved ---
  assert.equal(ratingScaleConfigError([nps()]), null);
  assert.equal(ratingScaleConfigError([rating()]), null);
  assert.equal(ratingScaleConfigError([rating({ validation: null as any })]), null);
  assert.equal(
    ratingScaleConfigError([rating({ validation: [{ type: 'min', value: '' }] })]),
    null
  );
  assert.match(
    ratingScaleConfigError([
      rating({
        validation: [
          { type: 'min', value: 7 },
          { type: 'max', value: 3 },
        ],
      }),
    ]) ?? '',
    /empty scale: minimum 7 is greater than maximum 3/
  );
  assert.match(
    ratingScaleConfigError([rating({ validation: [{ type: 'min', value: 11 }] })]) ?? '',
    /empty scale/
  );
  assert.match(
    ratingScaleConfigError([rating({ validation: [{ type: 'max', value: 'abc' }] })]) ?? '',
    /maximum value must be a whole number/
  );
  // Non-rating min/max (e.g. number fields) are not checked here.
  assert.equal(
    ratingScaleConfigError([
      {
        type: 'number',
        name: 'n',
        validation: [
          { type: 'min', value: 7 },
          { type: 'max', value: 3 },
        ],
      },
    ]),
    null
  );

  let created = false;
  let updated = false;
  const controllerStrapi: any = {
    plugin: () => ({
      service: () => ({
        findOne: async () => ({ documentId: 'f1', fields: [] }),
        create: async () => {
          created = true;
        },
        update: async () => {
          updated = true;
        },
        can: () => true,
      }),
    }),
    log: { error() {} },
  };
  const controller = formController({ strapi: controllerStrapi });
  const emptyRange = [
    {
      id: 'r',
      type: 'rating',
      name: 'score',
      label: 'Score',
      validation: [
        { type: 'min', value: 8 },
        { type: 'max', value: 2 },
      ],
    },
  ];
  const ctx = (body: unknown, params: Record<string, string> = {}) => ({
    request: { body },
    params,
    status: 200,
    throw(status: number, error: unknown): never {
      throw Object.assign(error as object, { status });
    },
    notFound() {
      this.status = 404;
    },
  });
  const createCtx = ctx({ title: 'Form', fields: emptyRange });
  const createResult: any = await controller.create(createCtx as any);
  assert.equal(createCtx.status, 400);
  assert.match(createResult.error.message, /empty scale/);
  assert.equal(created, false);
  const updateCtx = ctx({ fields: emptyRange }, { id: 'f1' });
  const updateResult: any = await controller.update(updateCtx as any);
  assert.equal(updateCtx.status, 400);
  assert.match(updateResult.error.message, /empty scale/);
  assert.equal(updated, false);

  // --- (6) NPS preset in the builder catalog; generic rating stays 1–10 ---
  const catalog = formService({ strapi: {} as any }).getFieldTypes();
  const ratingEntries = catalog.filter((entry) => entry.type === 'rating');
  assert.deepEqual(
    ratingEntries.map((entry) => entry.preset),
    [undefined, 'nps']
  );
  assert.ok(ratingEntries.every((entry) => entry.tier === 'pro'));

  // --- Public schema tolerates null validation lists/entries ---
  const publicForm = formService({
    strapi: {
      plugin: () => ({ service: () => ({ recordEvent: () => undefined }) }),
      documents: () => ({
        findMany: async () => [
          {
            documentId: 'p',
            slug: 'p',
            title: 'P',
            isActive: true,
            settings: {},
            fields: [
              { id: 'a', type: 'rating', name: 'a', label: 'A', validation: null },
              {
                id: 'b',
                type: 'rating',
                name: 'b',
                label: 'B',
                validation: [null, { type: 'min', value: 0 }],
              },
            ],
          },
        ],
      }),
    } as any,
  });
  const schema: any = await publicForm.getPublicSchema('p');
  assert.deepEqual(schema.fields[0].validation, []);
  assert.deepEqual(
    schema.fields[1].validation.map((rule: any) => rule.type),
    ['min']
  );

  // --- Exports keep 0 as 0 and a missing rating blank ---
  const exportForm = {
    documentId: 'f1',
    title: 'NPS',
    slug: 'nps',
    fields: [{ type: 'rating', name: 'score', label: 'Score' }],
  };
  const stored = [
    {
      documentId: 's1',
      status: 'new',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '',
      data: { score: 0 },
    },
    {
      documentId: 's2',
      status: 'new',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '',
      data: { score: null },
    },
  ];
  const exporter = exportService({
    strapi: {
      plugin: () => ({
        service: (name: string) =>
          name === 'form' ? { findOne: async () => exportForm } : { find: async () => stored },
      }),
    } as any,
  });
  const csvRows = (await exporter.exportToCSV('f1')).trim().split('\n');
  assert.equal(csvRows[1], 's1,2026-01-01 00:00:00,new,0');
  assert.equal(csvRows[2], 's2,2026-01-01 00:00:00,new,');
  const json = JSON.parse(await exporter.exportToJSON('f1'));
  assert.equal(json.submissions[0].data.score, 0);
  assert.equal(json.submissions[1].data.score, null);

  console.log('rating-scale tests passed');
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
