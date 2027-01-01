import assert from 'node:assert/strict';

import formController from '../../controllers/form';
import {
  evaluateConditional,
  parseRatingNumber,
  partitionFieldsByVisibility,
  ratingEmptyScaleError,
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
  const rows: Array<{
    data: Record<string, unknown>;
    metadata: Record<string, unknown>;
    updatedAt?: string;
  }> = [];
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
        // Strapi stamps updatedAt on create; save & resume expiry reads it.
        rows.push({
          data: data.data,
          metadata: data.metadata,
          updatedAt: new Date().toISOString(),
        });
      },
      findMany: async () => rows,
      update: async () => undefined,
    }),
    config: { get: (_key: string, fallback: unknown) => fallback },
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

  // ===== Final review round =====

  // --- (1) visibility and validation agree on '00' (and other aliases) ---
  const requiredWhy = {
    id: 'f-why',
    type: 'textarea',
    name: 'why',
    label: 'Why?',
    required: true,
    conditional: { field: 'score', operator: 'equals' as const, value: '0' },
  };
  const requiredFile = {
    id: 'f-proof',
    type: 'file',
    name: 'proof',
    label: 'Proof',
    required: true,
    conditional: { field: 'score', operator: 'equals' as const, value: '0' },
  };
  const npsWithFollowUps = [{ id: 'f-score', ...nps() }, requiredWhy, requiredFile];
  for (const alias of ['00', ' 0', '+0', 0]) {
    const data = { score: alias };
    const { visible } = partitionFieldsByVisibility(npsWithFollowUps, data);
    assert.deepEqual(
      visible.map((f) => f.name),
      ['score', 'why', 'proof']
    );
    // Both the submit path (visible subset + full form) and a whole-form call
    // enforce the visible required follow-ups.
    assert.deepEqual(validation.validate(visible, data, npsWithFollowUps).errors.why, [
      'Why? is required',
    ]);
    assert.deepEqual(validation.validate(npsWithFollowUps, data).errors.why, ['Why? is required']);
    assert.deepEqual(validation.validateFiles(visible, {}, data, npsWithFollowUps).errors.proof, [
      'Proof is required',
    ]);
    assert.deepEqual(validation.validateFiles(npsWithFollowUps, {}, data).errors.proof, [
      'Proof is required',
    ]);
    // Step validation of the follow-up alone (source on an earlier step).
    assert.deepEqual(validation.validateSubset(npsWithFollowUps, ['f-why'], data).errors.why, [
      'Why? is required',
    ]);
  }
  // A hidden follow-up is never validated, whichever entry point is used.
  for (const data of [{ score: '5' }, { score: '' }, { score: false }]) {
    assert.equal(validation.validate(npsWithFollowUps, data).errors.why, undefined);
    assert.equal(validation.validateFiles(npsWithFollowUps, {}, data).errors.proof, undefined);
    assert.equal(
      validation.validateSubset(npsWithFollowUps, ['f-why'], data).errors.why,
      undefined
    );
  }

  // --- (2) every min/max rule applies; strictest wins; decimals never widen ---
  const twoMax = rating({
    validation: [
      { type: 'max', value: 10 },
      { type: 'max', value: 5 },
    ],
  });
  assert.deepEqual(errorsFor(twoMax, 6), ['Rating must be a whole number between 1 and 5']);
  assert.deepEqual(errorsFor(twoMax, 5), []);
  const twoMin = rating({
    validation: [
      { type: 'min', value: 0 },
      { type: 'min', value: 3 },
    ],
  });
  assert.deepEqual(errorsFor(twoMin, 2), ['Rating must be a whole number between 3 and 10']);
  const decimalMax = rating({ validation: [{ type: 'max', value: 5.5 }] });
  assert.deepEqual(errorsFor(decimalMax, 6), ['Rating must be a whole number between 1 and 5']);
  assert.deepEqual(errorsFor(decimalMax, 5), []);
  assert.deepEqual(ratingScale([{ type: 'max', value: '5.5' }]), { min: 1, max: 5 });
  const decimalMin = rating({ validation: [{ type: 'min', value: 1.5 }] });
  assert.deepEqual(errorsFor(decimalMin, 1), ['Rating must be a whole number between 2 and 10']);
  assert.deepEqual(errorsFor(decimalMin, 2), []);
  assert.deepEqual(ratingScale([{ type: 'min', value: 0.5 }]), { min: 1, max: 10 });

  // Create rejects decimal bounds and empty ranges across all rules.
  assert.match(
    ratingScaleConfigError([rating({ validation: [{ type: 'max', value: 5.5 }] })]) ?? '',
    /maximum value must be a whole number/
  );
  assert.match(
    ratingScaleConfigError([
      rating({
        validation: [
          { type: 'min', value: 3 },
          { type: 'max', value: 8 },
          { type: 'max', value: 2 },
        ],
      }),
    ]) ?? '',
    /empty scale: minimum 3 is greater than maximum 2/
  );
  // Update: an unchanged legacy decimal bound stays saveable; a changed one is checked.
  const legacy = { id: 'r1', ...rating({ validation: [{ type: 'max', value: 5.5 }] }) };
  assert.equal(ratingScaleConfigError([legacy], [legacy]), null);
  assert.equal(
    ratingScaleConfigError([{ ...legacy, label: 'Renamed' }], [legacy]),
    null,
    'other edits to the field are fine'
  );
  assert.match(
    ratingScaleConfigError([{ ...legacy, validation: [{ type: 'max', value: 6.5 }] }], [legacy]) ??
      '',
    /whole number/
  );
  assert.match(
    ratingScaleConfigError([{ ...legacy, id: 'new-field' }], [legacy]) ?? '',
    /whole number/,
    'a new field is checked'
  );
  const legacyCtx = ctx({ fields: [legacy] }, { id: 'f1' });
  const legacyStrapi: any = {
    plugin: () => ({
      service: () => ({
        findOne: async () => ({ documentId: 'f1', fields: [legacy] }),
        update: async () => ({ documentId: 'f1' }),
        can: () => true,
      }),
    }),
    log: { error() {} },
  };
  const legacyResult: any = await formController({ strapi: legacyStrapi }).update(legacyCtx as any);
  assert.equal(legacyCtx.status, 200);
  assert.deepEqual(legacyResult.data, { documentId: 'f1' });

  // --- (3) custom min/max messages are kept ---
  const custom = rating({
    validation: [
      { type: 'min', value: 0, message: '' },
      { type: 'max', value: 5, message: 'Pick 5 or less' },
      { type: 'min', value: 2, message: 'Pick at least 2' },
    ],
  });
  assert.deepEqual(errorsFor(custom, 7), ['Pick 5 or less']);
  assert.deepEqual(errorsFor(custom, 1), ['Pick at least 2']);
  assert.deepEqual(errorsFor(custom, 3), []);
  // Values that are not whole numbers, or that only break the 0–10 limits,
  // get the scale message.
  assert.deepEqual(errorsFor(custom, 'abc'), ['Rating must be a whole number between 2 and 5']);
  assert.deepEqual(
    errorsFor(rating({ validation: [{ type: 'max', value: 20, message: 'Too high' }] }), 11),
    ['Rating must be a whole number between 1 and 10']
  );
  // Number fields keep their own custom messages too.
  assert.deepEqual(
    validation.validate(
      [
        {
          type: 'number',
          name: 'n',
          label: 'N',
          validation: [{ type: 'max', value: 3, message: 'Max 3' }],
        },
      ],
      { n: 4 }
    ).errors.n,
    ['Max 3']
  );

  // ===== Merge-readiness round =====

  // --- (1) legacy numeric-string bounds such as '5e0' are still enforced ---
  assert.deepEqual(ratingScale([{ type: 'max', value: '5e0' }]), { min: 1, max: 5 });
  assert.deepEqual(ratingScale([{ type: 'max', value: ' 5 ' }]), { min: 1, max: 5 });
  assert.deepEqual(
    ratingScale([
      { type: 'max', value: '5e0' },
      { type: 'max', value: 8 },
      { type: 'min', value: '2e0' },
    ]),
    { min: 2, max: 5 },
    'strictest bound wins'
  );
  assert.deepEqual(errorsFor(rating({ validation: [{ type: 'max', value: '5e0' }] }), 6), [
    'Rating must be a whole number between 1 and 5',
  ]);
  assert.deepEqual(ratingScale([{ type: 'max', value: 'abc' }]), { min: 1, max: 10 });

  // --- (2) copied field objects are matched by id or name, not reference ---
  for (const alias of ['00', 0]) {
    const data = { score: alias };
    const copies = npsWithFollowUps.map((f) => ({ ...f }));
    const copiedSubset = partitionFieldsByVisibility(npsWithFollowUps, data).visible.map((f) => ({
      ...f,
    }));
    assert.deepEqual(validation.validate(copiedSubset, data, npsWithFollowUps).errors.why, [
      'Why? is required',
    ]);
    assert.deepEqual(validation.validate(copies, data, npsWithFollowUps).errors.why, [
      'Why? is required',
    ]);
    assert.deepEqual(
      validation.validateFiles(copiedSubset, {}, data, npsWithFollowUps).errors.proof,
      ['Proof is required']
    );
    // Fields without ids match by name.
    const noIds = npsWithFollowUps.map(({ id: _id, ...rest }) => rest);
    assert.deepEqual(
      validation.validate(
        noIds.map((f) => ({ ...f })),
        data,
        noIds
      ).errors.why,
      ['Why? is required']
    );
  }
  // Copies of hidden fields are still skipped.
  const hiddenCopies = npsWithFollowUps.map((f) => ({ ...f }));
  assert.equal(
    validation.validate(hiddenCopies, { score: '5' }, npsWithFollowUps).errors.why,
    undefined
  );

  // --- (3) update checks only changed bound values ---
  const legacyMax = {
    id: 'r9',
    ...rating({ validation: [{ type: 'max', value: 5.5, message: '' }] }),
  };
  assert.equal(
    ratingScaleConfigError(
      [{ ...legacyMax, validation: [{ type: 'max', value: 5.5, message: 'Max 5' }] }],
      [legacyMax]
    ),
    null,
    'message-only edit of a legacy bound is allowed'
  );
  assert.equal(
    ratingScaleConfigError(
      [
        {
          ...legacyMax,
          validation: [...legacyMax.validation, { type: 'min', value: 2, message: '' }],
        },
      ],
      [legacyMax]
    ),
    null,
    'adding a valid bound keeps the unchanged legacy one'
  );
  assert.match(
    ratingScaleConfigError(
      [{ ...legacyMax, validation: [...legacyMax.validation, { type: 'min', value: 2.5 }] }],
      [legacyMax]
    ) ?? '',
    /minimum value must be a whole number/,
    'a new decimal bound is rejected'
  );
  assert.match(
    ratingScaleConfigError(
      [{ ...legacyMax, validation: [...legacyMax.validation, { type: 'min', value: 7 }] }],
      [legacyMax]
    ) ?? '',
    /empty scale: minimum 7 is greater than maximum 5/,
    'a changed bound that empties the scale is rejected'
  );

  // --- (4) duplication refuses an empty scale ---
  const emptyLegacy = rating({
    validation: [
      { type: 'min', value: 7 },
      { type: 'max', value: 3 },
    ],
  });
  assert.match(ratingEmptyScaleError([emptyLegacy]) ?? '', /empty scale/);
  assert.equal(ratingEmptyScaleError([legacyMax]), null, 'a legacy decimal bound can be copied');
  let duplicated = false;
  const duplicateStrapi: any = {
    plugin: () => ({
      service: () => ({
        prepareDuplicate: async () => ({
          title: 'Copy',
          slug: 'copy',
          fields: [{ id: 'd1', ...emptyLegacy }],
        }),
        create: async () => {
          duplicated = true;
          return { documentId: 'copy' };
        },
        can: () => true,
      }),
    }),
    log: { error() {} },
  };
  const duplicateCtx = ctx({}, { id: 'f1' });
  const duplicateResult: any = await formController({ strapi: duplicateStrapi }).duplicate(
    duplicateCtx as any
  );
  assert.equal(duplicateCtx.status, 400);
  assert.match(duplicateResult.error.message, /empty scale/);
  assert.equal(duplicated, false);

  // --- `contains` keeps its released semantics (number targets never match) ---
  // The plugin and SDK ship independently, so this must not change here: a new
  // plugin paired with an old SDK (or the reverse) would disagree on which
  // follow-ups are visible.
  const containsZero = { field: 'score', operator: 'contains' as const, value: '0' };
  assert.equal(evaluateConditional(containsZero, { score: 10 }), false);
  assert.equal(evaluateConditional(containsZero, { score: '10' }), true);
  const containsFollowUp = { ...requiredWhy, conditional: containsZero };
  assert.equal(
    validation.validate([{ id: 'f-score', ...nps() }, containsFollowUp], { score: 10 }).errors.why,
    undefined,
    'JSON number: follow-up hidden, as released'
  );
  assert.deepEqual(
    validation.validate([{ id: 'f-score', ...nps() }, containsFollowUp], { score: '10' }).errors
      .why,
    ['Why? is required'],
    'string: follow-up shown and enforced, as released'
  );

  console.log('rating-scale tests passed');
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
