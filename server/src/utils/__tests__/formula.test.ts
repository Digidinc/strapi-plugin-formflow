import assert from 'node:assert/strict';

import { findFormEntitlementBlock } from '../form-entitlements';
import {
  FORMULA_MAX_DEPTH,
  evaluateFormula,
  FORMULA_MAX_LENGTH,
  formulaConfigError,
  formulaIssues,
  parseFormula,
  renameFormulaReference,
  resolveFormulas,
  type FormulaField,
} from '../formula';
import { partitionFieldsByVisibility } from '../validation-rules';
import vectors from './formula-vectors.json';
import formService from '../../services/form';
import submissionService, { type SubmittableForm } from '../../services/submission';
import validationService from '../../services/validation';

const calc = (name: string, formula: unknown, extra: Partial<FormulaField> = {}): FormulaField => ({
  id: name,
  type: 'calculated',
  name,
  attributes: { formula },
  ...extra,
});
const num = (name: string, type = 'number'): FormulaField => ({ id: name, type, name });

/** Resolve formulas with every field visible, or only the names in `visible`. */
const compute = (fields: FormulaField[], values: Record<string, unknown>, visible?: Set<string>) =>
  resolveFormulas(fields, values, (all) =>
    visible ? all.filter((field) => visible.has(field.name)) : all
  );

/** Evaluate one formula over number fields a, b, c (and any value in `values`). */
const run = (formula: string, values: Record<string, unknown> = {}) =>
  compute([num('a'), num('b'), num('c'), calc('out', formula)], values).get('out');

// ---- arithmetic, precedence, functions ----
assert.equal(run('1 + 2 * 3'), 7);
assert.equal(run('(1 + 2) * 3'), 9);
assert.equal(run('10 - 4 - 3'), 3, 'left associative');
assert.equal(run('12 / 4 / 3'), 1);
assert.equal(run('-a + +b', { a: 2, b: 5 }), 3);
assert.equal(run('--2'), 2);
assert.equal(run('0.1 + 0.2'), 0.3, 'binary noise is rounded away');
assert.equal(run('.5 * 4'), 2);
assert.equal(run('a * b', { a: '3', b: ' 2.5 ' }), 7.5, 'numeric strings are numbers');
assert.equal(run('min(a, b, 7)', { a: 4, b: 9 }), 4);
assert.equal(run('MAX(a, b)', { a: 4, b: 9 }), 9, 'function names ignore case');
assert.equal(run('round(2.5)'), 3);
assert.equal(run('round(-2.5)'), -3, 'half away from zero');
assert.equal(run('round(1.005, 2)'), 1.01);
assert.equal(run('round(a, 1)', { a: 2.449 }), 2.4);
assert.equal(run('round(1, 11)'), null, 'digits are limited to 0-10');
assert.equal(run('round(1, 1.5)'), null);
assert.equal(run('if(a > 10, a * 0.9, a)', { a: 20 }), 18);
assert.equal(run('if(a > 10, a * 0.9, a)', { a: 5 }), 5);
assert.equal(run('(a >= 1) + (a == 1) + (a != 1) + (a < 1) + (a <= 1)', { a: 1 }), 3);
assert.equal(run('if(0.1 + 0.2 == 0.3, 1, 0)'), 1, 'comparisons use the rounded values');
assert.ok(Object.is(run('-0 * 5'), 0), 'no negative zero');

// ---- empty, non-numeric, division by zero ----
assert.equal(run('a + b', { a: 4 }), 4, 'a missing input counts as 0');
assert.equal(run('a + b', { a: 4, b: '' }), 4, 'a blank input counts as 0');
assert.equal(run('a + b', { a: 4, b: null }), 4);
assert.equal(run('a + b', { a: 4, b: 'abc' }), null, 'non-numeric input: no value');
assert.equal(run('a + b', { a: 4, b: true }), null);
assert.equal(run('a + b', { a: 4, b: ['1'] }), null);
assert.equal(run('a + b', { a: 4, b: 'Infinity' }), null);
assert.equal(run('a / b', { a: 4, b: 0 }), null, 'division by zero: no value');
assert.equal(run('a / b', { a: 4 }), null, 'empty divisor is 0');
assert.equal(run('if(b == 0, 0, a / b)', { a: 4, b: 0 }), 0, 'only the chosen branch runs');
assert.equal(run('if(a, 1, 2)', { a: 'x' }), null);
assert.equal(run('min(1, a)', { a: 'x' }), null);
assert.equal(run('a * 10', { a: 1e308 }), null, 'overflow: no value');
assert.equal(run('a', { constructor: 5 }), 0, 'prototype keys are not values');

// ---- syntax errors and limits ----
const parseError = (formula: unknown) => {
  const result = parseFormula(formula);
  assert.equal(result.ok, false, `expected an error for ${JSON.stringify(formula)}`);
  return (result as { error: string }).error;
};
assert.match(parseError(''), /empty/);
assert.match(parseError('   '), /empty/);
assert.match(parseError(42), /text/);
assert.match(parseError('a +'), /ends unexpectedly/);
assert.match(parseError('(a'), /Expected "\)"/);
assert.match(parseError('a b'), /Unexpected "b"/);
assert.match(parseError('a = 1'), /==/);
assert.match(parseError('a < b < c'), /chained/);
assert.match(parseError('1.2.3'), /not a number/);
assert.match(parseError('a.b'), /not a number/);
assert.match(
  formulaConfigError([calc('x', '1e3')]) ?? '',
  /Unknown field "1e3"/,
  'no exponent notation'
);
assert.match(parseError('a ^ 2'), /Unexpected character/);
assert.match(parseError('alert(1)'), /Unknown function "alert"/);
assert.match(parseError('constructor(1)'), /Unknown function/);
assert.match(parseError('if(1, 2)'), /if\(\) takes three/);
assert.match(parseError('round()'), /round\(\)/);
assert.match(parseError('min()'), /min\(\)/);
assert.match(parseError('process.exit()'), /not a number/);
assert.match(parseError('a'.repeat(FORMULA_MAX_LENGTH + 1)), /too long/);
const deep = FORMULA_MAX_DEPTH + 1;
assert.match(parseError(`${'('.repeat(deep)}1${')'.repeat(deep)}`), /too deeply/);
assert.match(parseError(`${'-'.repeat(deep)}1`), /too deeply/);
assert.equal(parseFormula(`${'('.repeat(10)}1${')'.repeat(10)}`).ok, true);
// A long flat chain stays within the length limit and evaluates.
assert.equal(
  run(
    Array(FORMULA_MAX_LENGTH / 4)
      .fill('1')
      .join(' + ')
  ),
  FORMULA_MAX_LENGTH / 4
);
assert.deepEqual((parseFormula('qty * price + qty') as { refs: string[] }).refs, ['qty', 'price']);
assert.deepEqual((parseFormula('2nd_item + 2') as { refs: string[] }).refs, ['2nd_item']);

// ---- references between formulas, hidden inputs, cycles ----
{
  const fields = [
    num('qty'),
    num('price'),
    calc('subtotal', 'qty * price'),
    calc('total', 'subtotal * 1.2'),
  ];
  const results = compute(fields, { qty: 2, price: 5, subtotal: 999, total: 1 });
  assert.equal(results.get('subtotal'), 10, 'client values of formula fields are ignored');
  assert.equal(results.get('total'), 12);
  const visible = new Set(['price', 'subtotal', 'total']);
  assert.equal(
    compute(fields, { qty: 2, price: 5 }, visible).get('total'),
    0,
    'a hidden input reads as empty'
  );
  assert.equal(
    compute([calc('x', 'y + 1'), calc('y', 'x + 1')], {}).get('x'),
    null,
    'cycle: no value'
  );
  assert.equal(
    compute([calc('legacy', ''), calc('x', 'legacy * 2')], { legacy: '4' }).get('x'),
    8,
    'a formula-less calculated field is read as submitted'
  );
  assert.equal(
    compute([{ type: 'text', name: 't' }, calc('x', 't')], { t: '4' }).get('x'),
    null,
    'non-numeric field types are never read'
  );
  assert.equal(
    compute([num('a'), calc('bad', 'a / 0'), calc('x', 'bad + 1')], { a: 1 }).get('x'),
    null,
    '"no value" propagates'
  );
}

// ---- resolveFormulas: visibility resolved on computed values ----
{
  const fields = [
    { id: 'price', type: 'number', name: 'price', label: 'Price' },
    { id: 'express', type: 'radio', name: 'express', label: 'Express' },
    {
      id: 'fee',
      type: 'number',
      name: 'fee',
      label: 'Fee',
      conditional: { field: 'express', operator: 'equals' as const, value: '1' },
    },
    {
      id: 'total',
      type: 'calculated',
      name: 'total',
      label: 'Total',
      attributes: { formula: 'price + fee' },
    },
    {
      id: 'big',
      type: 'calculated',
      name: 'big',
      label: 'Big',
      attributes: { formula: 'total * 2' },
      conditional: { field: 'total', operator: 'equals' as const, value: '100' },
    },
  ];
  const visible = (all: typeof fields, values: Record<string, unknown>) =>
    partitionFieldsByVisibility(all, values).visible;
  const shown = resolveFormulas(fields, { price: 90, express: '1', fee: 10 }, visible);
  assert.equal(shown.get('total'), 100);
  assert.equal(shown.get('big'), 200, 'a condition on a computed value');
  const hidden = resolveFormulas(fields, { price: 90, express: '0', fee: 10 }, visible);
  assert.equal(hidden.get('total'), 90, 'a hidden fee is not added');
  assert.equal(hidden.get('big'), null, 'a hidden calculated field has no value');
  assert.equal(resolveFormulas([num('a')], { a: 1 }, () => []).size, 0, 'no formulas: no work');
}

// ---- save-time config checks ----
{
  const fields: FormulaField[] = [
    num('qty'),
    num('rate', 'rating'),
    num('choice', 'select'),
    { id: 'email', type: 'email', name: 'email' },
    calc('ok', 'qty * rate + choice'),
    calc('legacy', ''),
    calc('legacy_null', null),
    calc('syntax', 'qty +'),
    calc('unknown', 'qty + missing'),
    calc('text_source', 'email * 2'),
    calc('self', 'self + 1'),
    calc('c1', 'c2 + 1'),
    calc('c2', 'c3 + 1'),
    calc('c3', 'c1 + 1'),
    calc('after_cycle', 'c1 + 1'),
    calc('not_text', 5),
  ];
  const byField = Object.fromEntries(
    formulaIssues(fields).map((issue) => [issue.fieldName, issue.message])
  );
  assert.deepEqual(Object.keys(byField).sort(), [
    'c1',
    'c2',
    'c3',
    'not_text',
    'self',
    'syntax',
    'text_source',
    'unknown',
  ]);
  assert.match(byField.unknown, /Unknown field "missing"/);
  assert.match(byField.text_source, /"email" \(email\) cannot be used/);
  assert.match(byField.self, /own field/);
  assert.match(byField.c1, /cycle: c1 → c2 → c3 → c1/);
  assert.match(byField.not_text, /must be text/);
  assert.equal(formulaConfigError([num('a'), calc('x', 'a * 2')]), null);
  assert.equal(formulaConfigError([calc('x', '')]), null, 'legacy calculated fields stay saveable');
  assert.equal(formulaConfigError(undefined), null);
  assert.equal(
    formulaConfigError([calc('x', 'nope')]),
    'Calculated field "x": Unknown field "nope".'
  );
}

// ---- shared vectors (identical copy run by @formflowjs/core) ----
for (const [formula, values, expected] of vectors.evaluate as unknown as Array<
  [string, Record<string, unknown>, number | null]
>) {
  assert.equal(run(formula, values), expected, `${formula} with ${JSON.stringify(values)}`);
}
for (const formula of vectors.invalid) {
  assert.equal(
    parseFormula(formula).ok,
    false,
    `expected "${formula.slice(0, 30)}" to be rejected`
  );
}
for (const group of vectors.resolve as unknown as Array<{
  name: string;
  fields: any[];
  cases: Array<[Record<string, unknown>, Record<string, unknown>, string[]?]>;
}>) {
  for (const [values, expected, visibleNames] of group.cases) {
    const results = resolveFormulas(
      group.fields,
      values,
      (all, current) => partitionFieldsByVisibility(all, current).visible
    );
    assert.deepEqual(
      Object.fromEntries(Object.keys(expected).map((name) => [name, results.get(name)])),
      expected,
      `${group.name}: ${JSON.stringify(values)}`
    );
    if (visibleNames) {
      // What the submission service evaluates: "no value" removes the key.
      const stored: Record<string, unknown> = { ...values };
      for (const [name, result] of results) {
        if (result === null) delete stored[name];
        else stored[name] = result;
      }
      assert.deepEqual(
        partitionFieldsByVisibility(group.fields, stored).visible.map((field: any) => field.name),
        visibleNames,
        `${group.name} (visible): ${JSON.stringify(values)}`
      );
    }
  }
}

// ---- review regressions ----
{
  // Overflow never reaches storage: literals must be finite and rounding cannot overflow.
  assert.match((parseFormula(`1${'0'.repeat(400)}`) as { error: string }).error, /too large/);
  assert.equal(run('a', { a: Number.MAX_VALUE }), null);

  // A field named like a number would silently turn a reference into a constant.
  const renamed = [num('2027'), num('price'), calc('total', '2027 * price')];
  assert.match(formulaConfigError(renamed) ?? '', /"2027" reads as a number/);

  // Cycles through a formula and a condition are rejected at save time.
  const mixed = [
    calc('total', 'fee'),
    { ...num('fee'), conditional: { field: 'total', operator: 'equals', value: '0' } },
  ];
  assert.match(
    formulaConfigError(mixed) ?? '',
    /Formulas and conditions form a cycle: total → fee → total/
  );
  assert.equal(
    formulaConfigError([num('a'), calc('t', 'a'), { ...num('b'), conditional: { field: 't' } }]),
    null
  );

  // Long chains resolve iteratively (no recursion across fields).
  const chain: FormulaField[] = [num('c0')];
  for (let i = 1; i <= 3000; i += 1) chain.push(calc(`c${i}`, `c${i - 1} + 1`));
  assert.equal(compute(chain, { c0: 1 }).get('c3000'), 3001);
  assert.equal(formulaIssues(chain).length, 0);
}

// ---- recheck regressions ----
{
  // A read callback that returns Infinity never enters a formula (min would hide it).
  const parsed = parseFormula('min(a, 1)') as { ast: any };
  assert.equal(
    evaluateFormula(parsed.ast, () => Infinity),
    null
  );
  assert.equal(
    evaluateFormula(parsed.ast, () => -Infinity),
    null
  );

  // Renames rewrite reference tokens only, never number literals.
  assert.equal(renameFormulaReference('qty + 2027', 'qty', 'quantity'), 'quantity + 2027');
  assert.equal(
    renameFormulaReference('qty + 2027', 'qty', '2027'),
    'qty + 2027',
    'a digits-only name cannot be a reference: keep the old one (reported as unknown)'
  );
  assert.equal(
    renameFormulaReference('qty + 2027', '2027', 'quantity'),
    'qty + 2027',
    'correcting a rejected numeric rename leaves the literal alone'
  );
  assert.equal(renameFormulaReference('a1 + 1.5 + a1_b', 'a1', 'b'), 'b + 1.5 + a1_b');
  assert.equal(
    renameFormulaReference('qty +', 'qty', 'n'),
    'n +',
    'works on an unfinished formula'
  );

  // Pro gate: a lapsed licence cannot add or change a formula on a retained field.
  const denyAll = () => false;
  const base = [
    { id: 'ida', type: 'number', name: 'a' },
    { id: 'idc', type: 'calculated', name: 'c', attributes: { formula: 'a * 2' } },
  ];
  const withFormula = (formula: unknown, aName = 'a') => ({
    fields: [
      { id: 'ida', type: 'number', name: aName },
      { id: 'idc', type: 'calculated', name: 'c', attributes: { formula } },
    ],
  });
  const gate = (oldFields: unknown[], next: { fields: unknown[] }, can = denyAll) =>
    findFormEntitlementBlock({ fields: oldFields } as any, next as any, can)?.feature ?? null;
  assert.equal(gate(base, withFormula('a * 2')), null, 'unchanged formula');
  assert.equal(gate(base, withFormula('b * 2', 'b')), null, 'renaming the field it reads');
  assert.equal(gate(base, withFormula('a * 3')), 'fields.calculated', 'changed formula');
  assert.equal(gate(base, withFormula('')), null, 'removing a formula');
  const legacy = [base[0], { id: 'idc', type: 'calculated', name: 'c' }];
  assert.equal(gate(legacy, withFormula('a * 2')), 'fields.calculated', 'adding a formula');
  assert.equal(
    gate(legacy, withFormula('a * 2'), () => true),
    null,
    'entitled'
  );
}

// ---- rename ----
assert.equal(
  renameFormulaReference('qty * price + qty2 + min(qty, 1)', 'qty', 'amount'),
  'amount * price + qty2 + min(amount, 1)'
);
assert.equal(
  renameFormulaReference('min + min (1, 2)', 'min', 'low'),
  'low + min (1, 2)',
  'function names are kept'
);

// ---- server integration: submit, step validation, drafts, public schema ----
const fields = [
  { id: 'qty', type: 'number', name: 'qty', label: 'Quantity' },
  { id: 'price', type: 'number', name: 'price', label: 'Price' },
  {
    id: 'total',
    type: 'calculated',
    name: 'total',
    label: 'Total',
    required: true,
    attributes: { formula: 'qty * price' },
  },
  {
    id: 'per_item',
    type: 'calculated',
    name: 'per_item',
    label: 'Per item',
    attributes: { formula: 'total / qty' },
  },
  { id: 'legacy', type: 'calculated', name: 'legacy', label: 'Legacy' },
];
const form = {
  documentId: 'formula-form',
  slug: 'formula-form',
  title: 'Formula form',
  isActive: true,
  updatedAt: '2026-01-01T00:00:00.000Z',
  fields,
  settings: {
    layout: 'multi-step',
    steps: [{ id: 's1', title: 'One', fields: ['qty', 'price', 'total'] }],
  },
} as unknown as SubmittableForm;
const created: Array<Record<string, any>> = [];
let actualValidation: ReturnType<typeof validationService>;
const strapi: any = {
  plugin: () => ({
    service(name: string) {
      if (name === 'form') {
        return { findBySlug: async () => form, incrementSubmissionCount: async () => {} };
      }
      if (name === 'validation') return actualValidation;
      if (name === 'license') return { can: () => true };
      if (name === 'analytics') return { recordEvent() {} };
      if (name === 'upload') return { upload: async () => [] };
      throw new Error(`Unknown service ${name}`);
    },
  }),
  documents: () => ({
    create: async (args: { data: Record<string, any> }) => {
      created.push(args.data);
      return { documentId: `row-${created.length}`, ...args.data };
    },
    update: async (args: unknown) => args,
    findMany: async () => [],
    findFirst: async () => null,
  }),
  config: { get: (_key: string, fallback: unknown) => fallback ?? {} },
  log: { error() {}, warn() {}, info() {} },
};
actualValidation = validationService({ strapi });
const submissions = submissionService({ strapi });
const metadata = { ipAddress: '127.0.0.1', submittedAt: '2026-01-01T00:00:00.000Z' };

void (async () => {
  await submissions.submit(
    form.slug,
    { qty: '3', price: '2.5', total: 1, per_item: 'junk', legacy: 'kept' },
    metadata
  );
  const stored = created[0].data as Record<string, unknown>;
  assert.equal(stored.total, 7.5, 'the server value replaces the client value');
  assert.equal(stored.per_item, 2.5);
  assert.equal(stored.legacy, 'kept', 'a calculated field without a formula is stored as sent');

  await submissions.submit(form.slug, { qty: '0', price: '2', per_item: 42 }, metadata);
  const zero = created[1].data as Record<string, unknown>;
  assert.equal(zero.total, 0);
  assert.equal('per_item' in zero, false, 'division by zero stores no value, not the client one');

  await assert.rejects(
    submissions.submit(form.slug, { qty: '2', price: 'abc', total: 5 }, metadata),
    (error: any) => Boolean(error.details?.total?.[0]?.includes('required')),
    'a required formula with no value fails validation'
  );

  const step = await submissions.validateStep(form.slug, { qty: 'x', total: 3 }, 's1');
  assert.ok(step.errors.total, 'step validation uses the computed value');

  await submissions.savePartial(form.slug, { qty: 4, price: 2, total: 1 }, metadata);
  const draft = created[created.length - 1].data as Record<string, unknown>;
  assert.equal(draft.total, 8, 'drafts store the computed value');
  await submissions.savePartial(form.slug, { qty: 'abc', price: 2, total: 1 }, metadata);
  const junkDraft = created[created.length - 1].data as Record<string, unknown>;
  assert.deepEqual(
    [junkDraft.qty, junkDraft.total],
    [0, 0],
    'the draft total is computed from the sanitized values it stores'
  );

  const publicForms = formService({
    strapi: {
      ...strapi,
      documents: () => ({ findMany: async () => [{ ...form, settings: {} }] }),
    } as any,
  });
  const schema: any = await publicForms.getPublicSchema(form.slug);
  const byName = Object.fromEntries(schema.fields.map((field: any) => [field.name, field]));
  assert.deepEqual(byName.total.attributes, { formula: 'qty * price' });
  assert.equal(byName.legacy.attributes, undefined, 'no formula, no attributes');
  assert.equal(byName.qty.attributes, undefined);

  console.log('formula tests passed');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
